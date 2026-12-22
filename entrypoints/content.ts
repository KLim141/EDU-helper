import { findQuestionElements } from '../src/moodle/parser';
import {
  cycleModelPreset,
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
} from '../src/moodle/widget';
import { sanitizeSettings } from '../src/shared/settings';
import {
  loadSettings,
  loadWidgetsHidden,
  saveSettings,
  saveWidgetsHidden,
  SETTINGS_STORAGE_KEY,
  WIDGETS_HIDDEN_STORAGE_KEY,
} from '../src/shared/storage';

const MUTATION_DEBOUNCE_MS = 50;

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    target.isContentEditable
  );
}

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
    let initialStateReady = false;
    let invalidated = false;
    let debounceTimer: number | undefined;

    // Загружаем флаги видимости/стелса/настроек до первого монтирования, чтобы
    // в скрытом или стелс-режиме виджеты не мелькали в DOM в первые миллисекунды.
    void Promise.allSettled([loadWidgetsHidden(), loadSettings()]).then(
      ([hiddenResult, settingsResult]) => {
        if (invalidated) return;

        if (hiddenResult.status === 'fulfilled') {
          widgetsHidden = hiddenResult.value;
          setWidgetsHidden(widgetsHidden);
        }

        if (settingsResult.status === 'fulfilled') {
          const settings = settingsResult.value;
          refreshWidgetsToolbarMeta(settings);
          setStealthMode(Boolean(settings.stealthMode));
          // Флаг скриншот-режима до автозапроса: очередь планируется сразу.
          setAutoAskScreenshot(Boolean(settings.screenshotAsk));
          setAutoAsk(Boolean(settings.autoAsk));
        }

        initialStateReady = true;
        mountAllQuestions(document, widgetsHidden);
      },
    );

    const scheduleMount = (): void => {
      if (!initialStateReady || invalidated) return;
      if (debounceTimer !== undefined) {
        window.clearTimeout(debounceTimer);
      }
      debounceTimer = window.setTimeout(() => {
        debounceTimer = undefined;
        if (!initialStateReady || invalidated) return;
        mountAllQuestions(document, widgetsHidden);
      }, MUTATION_DEBOUNCE_MS);
    };

    const target = document.documentElement;
    const observer = target
      ? new MutationObserver((mutations) => {
          if (!isRelevantMutation(mutations)) return;
          scheduleMount();
        })
      : null;

    if (observer && target) {
      observer.observe(target, {
        childList: true,
        subtree: true,
      });
    }

    const onDomReady = (): void => {
      if (!initialStateReady || invalidated) return;
      mountAllQuestions(document, widgetsHidden);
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
        if (event.repeat || isEditableTarget(event.target)) return;
        event.preventDefault();
        const next = !getStealthMode();
        // Оптимистично применяем сразу (идемпотентно с обработчиком
        // storage.onChanged), иначе двойное нажатие читало бы старое значение.
        setStealthMode(next);
        void saveSettings({ stealthMode: next });
        return;
      }

      // Alt+A — цикл по пресетам провайдеров по кругу; с Shift — в обратном.
      if (
        event.altKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        event.code === 'KeyA'
      ) {
        if (event.repeat || isEditableTarget(event.target)) return;
        event.preventDefault();
        cycleModelPreset(event.shiftKey);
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
        if (isEditableTarget(event.target)) return;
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
        const nextSettings = sanitizeSettings(
          changes[SETTINGS_STORAGE_KEY].newValue,
        );
        refreshWidgetsToolbarMeta(nextSettings);
        setStealthMode(Boolean(nextSettings.stealthMode));
        setAutoAskScreenshot(Boolean(nextSettings.screenshotAsk));
        setAutoAsk(Boolean(nextSettings.autoAsk));
      }
    };

    window.addEventListener('keydown', onKeyDown);
    browser.storage.onChanged.addListener(onStorageChanged);

    ctx.onInvalidated(() => {
      invalidated = true;
      observer?.disconnect();
      document.removeEventListener('DOMContentLoaded', onDomReady);
      window.removeEventListener('keydown', onKeyDown);
      detachGlobalListeners();
      browser.storage.onChanged.removeListener(onStorageChanged);
      if (debounceTimer !== undefined) {
        window.clearTimeout(debounceTimer);
        debounceTimer = undefined;
      }
    });
  },
});
