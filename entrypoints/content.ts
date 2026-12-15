import { findQuestionElements } from '../src/moodle/parser';
import {
  detachGlobalListeners,
  getStealthMode,
  isQuestionMounted,
  mountQuestionWidget,
  refreshWidgetsToolbarMeta,
  setAutoAsk,
  setAutoAskScreenshot,
  setStealthMode,
  setWidgetsHidden,
  triggerWidgetAsk,
  cycleRecentModel,
  noteCurrentModel,
  seedRecentModels,
} from '../src/moodle/widget';
import {
  loadSettings,
  loadWidgetsHidden,
  saveSettings,
  saveWidgetsHidden,
  loadRecentModels,
  SETTINGS_STORAGE_KEY,
  WIDGETS_HIDDEN_STORAGE_KEY,
} from '../src/shared/storage';

const MUTATION_DEBOUNCE_MS = 50;

function mountAllQuestions(root: ParentNode = document, hidden = false): void {
  const questions = findQuestionElements(root);
  for (const queEl of questions) {
    if (isQuestionMounted(queEl)) continue;
    mountQuestionWidget(queEl, hidden);
  }
}

function isRelevantMutation(mutations: MutationRecord[]): boolean {
  for (const mutation of mutations) {
    if (mutation.type !== 'childList' || mutation.addedNodes.length === 0) {
      continue;
    }
    for (const node of mutation.addedNodes) {
      if (!(node instanceof HTMLElement)) continue;
      if (node.matches('.que') || node.querySelector('.que')) {
        return true;
      }
    }
  }
  return false;
}

export default defineContentScript({
  matches: ['https://edu.stankin.ru/*'],
  runAt: 'document_start',
  main(ctx) {
    let widgetsHidden = false;

    void loadWidgetsHidden()
      .then((hidden) => {
        widgetsHidden = hidden;
        setWidgetsHidden(hidden);
      })
      .catch(() => {
        // storage недоступен — остаёмся видимыми
      });

    void loadSettings()
      .then((settings) => {
        setStealthMode(Boolean(settings.stealthMode));
        setAutoAsk(Boolean(settings.autoAsk));
        setAutoAskScreenshot(Boolean(settings.screenshotAsk));
        void loadRecentModels()
          .then((list) => {
            seedRecentModels(list);
            noteCurrentModel(settings);
          })
          .catch(() => {
            // storage недоступен — MRU останется пустым, цикл по пресетам.
          });
      })
      .catch(() => {
        // storage недоступен — остаёмся в обычном режиме
      });

    mountAllQuestions(document, widgetsHidden);

    const target = document.documentElement;
    if (!target) return;

    let debounceTimer: number | undefined;

    const scheduleMount = (): void => {
      if (debounceTimer !== undefined) {
        window.clearTimeout(debounceTimer);
      }
      debounceTimer = window.setTimeout(() => {
        debounceTimer = undefined;
        mountAllQuestions(document, widgetsHidden);
      }, MUTATION_DEBOUNCE_MS);
    };

    const observer = new MutationObserver((mutations) => {
      if (!isRelevantMutation(mutations)) return;
      scheduleMount();
    });

    observer.observe(target, {
      childList: true,
      subtree: true,
    });

    const onDomReady = (): void => {
      mountAllQuestions(document, widgetsHidden);
      // К моменту DOMContentLoaded тема ЭОС уже применилась — перечитать
      // настройки и пересемплировать фон/шрифт страницы для blend-темы.
      refreshWidgetsToolbarMeta();
    };
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', onDomReady, { once: true });
    }

    const onKeyDown = (event: KeyboardEvent): void => {
      if (
        event.altKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.shiftKey &&
        event.code === 'KeyE'
      ) {
        event.preventDefault();
        widgetsHidden = !widgetsHidden;
        setWidgetsHidden(widgetsHidden);
        void saveWidgetsHidden(widgetsHidden);
        return;
      }
      // Alt+S — переключение стелс-режима с клавиатуры (дубль галочки в
      // настройках). Состояние зеркалится в storage, попап синхронизируется.
      if (
        event.altKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.shiftKey &&
        event.code === 'KeyS'
      ) {
        if (event.repeat) return;
        const targetEl = event.target as HTMLElement | null;
        const tag = targetEl?.tagName;
        if (
          tag === 'INPUT' ||
          tag === 'TEXTAREA' ||
          tag === 'SELECT' ||
          targetEl?.isContentEditable
        ) {
          return;
        }
        event.preventDefault();
        const next = !getStealthMode();
        // Оптимистично применяем сразу (идемпотентно с обработчиком
        // storage.onChanged), иначе двойное нажатие читало бы старое значение.
        setStealthMode(next);
        void saveSettings({ stealthMode: next });
        return;
      }
      // Alt+A — как алт-таб: следующая из последних использованных моделей
      // (если их меньше двух — цикл по всем четырём пресетам).
      if (
        event.altKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.shiftKey &&
        event.code === 'KeyA'
      ) {
        if (event.repeat) return;
        const targetEl = event.target as HTMLElement | null;
        const tag = targetEl?.tagName;
        if (
          tag === 'INPUT' ||
          tag === 'TEXTAREA' ||
          tag === 'SELECT' ||
          targetEl?.isContentEditable
        ) {
          return;
        }
        event.preventDefault();
        cycleRecentModel();
        return;
      }
      // Alt+1 / Alt+2 / Alt+3 — «Спросить ИИ», «Спросить скриншотом» и «Глубже (HIGH)»
      // без мыши; работают и при скрытых виджетах (Alt+E), и в стелс-режиме.
      if (
        event.altKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.shiftKey &&
        (event.code === 'Digit1' ||
          event.code === 'Digit2' ||
          event.code === 'Digit3')
      ) {
        const targetEl = event.target as HTMLElement | null;
        const tag = targetEl?.tagName;
        if (
          tag === 'INPUT' ||
          tag === 'TEXTAREA' ||
          tag === 'SELECT' ||
          targetEl?.isContentEditable
        ) {
          return;
        }
        event.preventDefault();
        const mode =
          event.code === 'Digit1'
            ? 'ask'
            : event.code === 'Digit2'
              ? 'screenshot'
              : 'deep';
        triggerWidgetAsk(mode);
      }
    };

    const onStorageChanged = (
      changes: Record<string, { newValue?: unknown }>,
      areaName: string,
    ): void => {
      if (areaName !== 'local') return;
      const hiddenChange = changes[WIDGETS_HIDDEN_STORAGE_KEY];
      if (hiddenChange) {
        widgetsHidden = Boolean(hiddenChange.newValue);
        setWidgetsHidden(widgetsHidden);
      }
      if (changes[SETTINGS_STORAGE_KEY]) {
        refreshWidgetsToolbarMeta();
        const next = changes[SETTINGS_STORAGE_KEY].newValue as
          | { stealthMode?: boolean; autoAsk?: boolean; screenshotAsk?: boolean }
          | undefined;
        setStealthMode(Boolean(next?.stealthMode));
        setAutoAsk(Boolean(next?.autoAsk));
        setAutoAskScreenshot(Boolean(next?.screenshotAsk));
        // MRU для Alt+A: любое изменение настроек (попап, дропдаун, Alt+A)
        // обновляет список последних использованных моделей.
        void loadSettings().then(noteCurrentModel).catch(() => undefined);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    browser.storage.onChanged.addListener(onStorageChanged);

    ctx.onInvalidated(() => {
      observer.disconnect();
      document.removeEventListener('DOMContentLoaded', onDomReady);
      window.removeEventListener('keydown', onKeyDown);
      detachGlobalListeners();
      browser.storage.onChanged.removeListener(onStorageChanged);
      if (debounceTimer !== undefined) {
        window.clearTimeout(debounceTimer);
      }
    });
  },
});
