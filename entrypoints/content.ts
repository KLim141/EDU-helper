import { findQuestionElements } from '../src/moodle/parser';
import {
  applyWidgetsVisibility,
  isQuestionMounted,
  mountQuestionWidget,
  refreshWidgetsToolbarMeta,
  setStealthMode,
  triggerWidgetAsk,
} from '../src/moodle/widget';
import {
  loadSettings,
  loadWidgetsHidden,
  saveWidgetsHidden,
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
  if (hidden) {
    applyWidgetsVisibility(true);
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

    void loadWidgetsHidden().then((hidden) => {
      widgetsHidden = hidden;
      applyWidgetsVisibility(widgetsHidden);
    });

    void loadSettings().then((settings) => {
      setStealthMode(Boolean(settings.stealthMode));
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

    const onDomReady = (): void => mountAllQuestions(document, widgetsHidden);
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
        applyWidgetsVisibility(widgetsHidden);
        void saveWidgetsHidden(widgetsHidden);
        return;
      }
      // Alt+1 / Alt+2 — «Спросить ИИ» и «Спросить скриншотом» без мыши;
      // работают и при скрытых виджетах (Alt+E) и в стелс-режиме.
      if (
        event.altKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.shiftKey &&
        (event.code === 'Digit1' || event.code === 'Digit2')
      ) {
        event.preventDefault();
        triggerWidgetAsk(event.code === 'Digit1' ? 'ask' : 'screenshot');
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
        applyWidgetsVisibility(widgetsHidden);
      }
      if (changes[SETTINGS_STORAGE_KEY]) {
        refreshWidgetsToolbarMeta();
        const next = changes[SETTINGS_STORAGE_KEY].newValue as
          | { stealthMode?: boolean }
          | undefined;
        setStealthMode(Boolean(next?.stealthMode));
      }
    };

    window.addEventListener('keydown', onKeyDown);
    browser.storage.onChanged.addListener(onStorageChanged);

    ctx.onInvalidated(() => {
      observer.disconnect();
      document.removeEventListener('DOMContentLoaded', onDomReady);
      window.removeEventListener('keydown', onKeyDown);
      browser.storage.onChanged.removeListener(onStorageChanged);
      if (debounceTimer !== undefined) {
        window.clearTimeout(debounceTimer);
      }
    });
  },
});
