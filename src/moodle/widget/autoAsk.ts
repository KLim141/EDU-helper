import {
  getEffectiveIncludeImages,
  isProviderConfigured,
} from '../../shared/settings';
import type { ExtensionSettings } from '../../shared/types';

export interface AutoAskTask {
  host: HTMLElement;
  queEl: HTMLElement;
  canRun: () => boolean;
  loadSettings: () => Promise<ExtensionSettings>;
  run: (useScreenshot: boolean) => Promise<void>;
}

// Не ждём DOMContentLoaded (на Moodle он тормозит на 4–5 с из-за скриптов в
// подвале): короткой паузы + проверки закрытия блока `.que` достаточно.
const AUTO_ASK_SETTLE_MS = 60;
const AUTO_ASK_POLL_MS = 50;
const AUTO_ASK_MAX_WAIT_MS = 3000;

let autoAskEnabled = false;
let autoAskScreenshot = false;
let autoAskQueueRunning = false;
let autoAskDrainTimer: number | undefined;

const autoAskQueue: AutoAskTask[] = [];
const activeDomWaiters = new Set<() => void>();

export function isAutoAskEnabled(): boolean {
  return autoAskEnabled;
}

export function isAutoAskScreenshot(): boolean {
  return autoAskScreenshot;
}

export function setAutoAskScreenshot(value: boolean): void {
  autoAskScreenshot = value;
}

function clearAutoAskTimer(): void {
  if (autoAskDrainTimer !== undefined) {
    window.clearTimeout(autoAskDrainTimer);
    autoAskDrainTimer = undefined;
  }
}

function flushActiveDomWaiters(): void {
  for (const finish of Array.from(activeDomWaiters)) {
    finish();
  }
  activeDomWaiters.clear();
}

export function setAutoAskEnabled(value: boolean): void {
  autoAskEnabled = value;
  if (!value) {
    clearAutoAskTimer();
    autoAskQueue.length = 0;
    flushActiveDomWaiters();
  }
}

export function stopAutoAsk(): void {
  setAutoAskEnabled(false);
}

export function isQuestionDomComplete(queEl: HTMLElement): boolean {
  if (document.readyState !== 'loading') return true;
  if (queEl.nextElementSibling !== null) return true;
  if (queEl.parentElement?.nextElementSibling !== null) return true;
  if (document.querySelector('.submitbtns, #page-footer') !== null) return true;
  return false;
}

export function waitForQuestionComplete(queEl: HTMLElement): Promise<void> {
  if (isQuestionDomComplete(queEl)) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const startedAt = Date.now();
    let timerId: number | undefined;
    let settled = false;

    const finish = (): void => {
      if (settled) return;
      settled = true;
      activeDomWaiters.delete(finish);
      if (timerId !== undefined) {
        window.clearInterval(timerId);
        timerId = undefined;
      }
      document.removeEventListener('DOMContentLoaded', finish);
      resolve();
    };

    activeDomWaiters.add(finish);
    document.addEventListener('DOMContentLoaded', finish, { once: true });
    timerId = window.setInterval(() => {
      if (
        !autoAskEnabled ||
        !queEl.isConnected ||
        isQuestionDomComplete(queEl) ||
        Date.now() - startedAt >= AUTO_ASK_MAX_WAIT_MS
      ) {
        finish();
      }
    }, AUTO_ASK_POLL_MS);
  });
}

function scheduleAutoAskDrain(): void {
  if (!autoAskEnabled || autoAskQueueRunning || autoAskQueue.length === 0) {
    return;
  }
  if (autoAskDrainTimer !== undefined) {
    return;
  }
  autoAskDrainTimer = window.setTimeout(() => {
    autoAskDrainTimer = undefined;
    void drainAutoAskQueue();
  }, AUTO_ASK_SETTLE_MS);
}

async function drainAutoAskQueue(): Promise<void> {
  if (autoAskQueueRunning) return;
  autoAskQueueRunning = true;
  try {
    while (autoAskEnabled && autoAskQueue.length > 0) {
      const nextItem = autoAskQueue.shift();
      if (!nextItem) break;

      await waitForQuestionComplete(nextItem.queEl);
      if (!autoAskEnabled || !nextItem.queEl.isConnected || !nextItem.canRun()) {
        continue;
      }

      try {
        const settings = await nextItem.loadSettings();
        if (
          !autoAskEnabled ||
          !nextItem.queEl.isConnected ||
          !nextItem.canRun() ||
          !isProviderConfigured(settings)
        ) {
          continue;
        }
        // Скриншот-режим завязан на изображения: если у активного провайдера
        // они выключены, падаем в обычный текстовый автозапрос.
        const useScreenshot =
          autoAskScreenshot && getEffectiveIncludeImages(settings);
        await nextItem.run(useScreenshot);
      } catch (err) {
        console.warn('[EDU-helper] Auto-ask task failed:', err);
      }
    }
  } finally {
    autoAskQueueRunning = false;
    if (autoAskEnabled && autoAskQueue.length > 0) {
      scheduleAutoAskDrain();
    }
  }
}

export function enqueueAutoAsk(task: AutoAskTask): void {
  if (!autoAskEnabled || !task.queEl.isConnected || !task.canRun()) {
    return;
  }
  if (autoAskQueue.some((item) => item.host === task.host)) {
    return;
  }
  autoAskQueue.push(task);
  scheduleAutoAskDrain();
}
