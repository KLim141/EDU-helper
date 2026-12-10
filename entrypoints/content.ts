import { findQuestionElements } from '../src/moodle/parser';
import { mountQuestionWidget } from '../src/moodle/widget';
import {
  loadWidgetsHidden,
  saveWidgetsHidden,
  WIDGETS_HIDDEN_STORAGE_KEY,
} from '../src/shared/storage';

const MUTATION_DEBOUNCE_MS = 50;

function applyWidgetsVisibility(hidden: boolean): void {
  const hosts = document.querySelectorAll<HTMLElement>('.edu-helper-host');
  for (const host of hosts) {
    host.style.display = hidden ? 'none' : '';
  }
}

function mountAllQuestions(root: ParentNode = document, hidden = false): void {
  const questions = findQuestionElements(root);
  for (const queEl of questions) {
    mountQuestionWidget(queEl);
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
      if (node.classList.contains('edu-helper-host')) continue;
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
      }
    };

    const onStorageChanged = (
      changes: Record<string, { newValue?: unknown }>,
      areaName: string,
    ): void => {
      if (areaName !== 'local') return;
      const change = changes[WIDGETS_HIDDEN_STORAGE_KEY];
      if (!change) return;
      widgetsHidden = Boolean(change.newValue);
      applyWidgetsVisibility(widgetsHidden);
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
