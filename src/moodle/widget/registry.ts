import { loadSettings } from '../../shared/storage';
import type { ExtensionSettings } from '../../shared/types';
import {
  isAutoAskEnabled,
  setAutoAskEnabled,
  setAutoAskScreenshot as setAutoAskScreenshotFlag,
  stopAutoAsk,
} from './autoAsk';
import { clearAllStealthDots } from './stealth';

export interface HostEntry {
  host: HTMLElement;
  parent: Node;
  next: Node | null;
  applySettings: (settings: ExtensionSettings) => void;
  syncStealthDot: () => void;
  scheduleAutoAsk: () => void;
  dispose: () => void;
}

export interface WidgetTrigger {
  queEl: HTMLElement;
  ask: () => void;
  screenshot: () => void;
  deep: () => void;
}

const mountedQuestions = new WeakSet<HTMLElement>();
let hostEntries: HostEntry[] = [];
let widgetTriggers: WidgetTrigger[] = [];
let cachedSettings: ExtensionSettings | null = null;
let settingsLoadPromise: Promise<ExtensionSettings> | null = null;

// Флаг Alt+E живёт здесь, чтобы setStealthMode не «раскрывал» скрытые виджеты.
let widgetsHidden = false;
// Стелс-режим: виджеты не вставляются в DOM, но триггеры Alt+1/Alt+2/Alt+3/Alt+S живут.
let stealthMode = false;

// Последняя позиция мыши — чтобы Alt+1/2/3 били по тому вопросу, который
// сейчас перед глазами, а не по первому в документе.
let lastPointer: { x: number; y: number } | null = null;
let globalListenersAttached = false;

const onPointerMove = (event: MouseEvent): void => {
  lastPointer = { x: event.clientX, y: event.clientY };
};

// При прокрутке клиентские координаты устаревают — сбрасываем, чтобы
// Alt+1/2/3 не били по старому месту.
const onScroll = (): void => {
  lastPointer = null;
};

function attachGlobalListeners(): void {
  if (
    globalListenersAttached ||
    typeof document === 'undefined' ||
    typeof window === 'undefined'
  ) {
    return;
  }
  document.addEventListener('mousemove', onPointerMove, { passive: true });
  window.addEventListener('scroll', onScroll, { passive: true });
  globalListenersAttached = true;
}

attachGlobalListeners();

export function isQuestionMounted(queEl: HTMLElement): boolean {
  return mountedQuestions.has(queEl);
}

export function markQuestionMounted(queEl: HTMLElement): void {
  mountedQuestions.add(queEl);
}

export function registerHostEntry(entry: HostEntry): void {
  attachGlobalListeners();
  hostEntries.push(entry);
}

export function registerWidgetTrigger(trigger: WidgetTrigger): void {
  // На вопрос с несколькими якорями триггер один, иначе было бы N запросов.
  if (!widgetTriggers.some((t) => t.queEl === trigger.queEl)) {
    widgetTriggers.push(trigger);
  }
}

export function getConnectedHostsIn(
  queEl: HTMLElement,
  extraHost?: HTMLElement,
): HTMLElement[] {
  const hosts = new Set<HTMLElement>();
  if (extraHost) {
    hosts.add(extraHost);
  }
  for (const entry of hostEntries) {
    if (entry.host.isConnected && queEl.contains(entry.host)) {
      hosts.add(entry.host);
    }
  }
  return Array.from(hosts);
}

export function getCachedSettings(): ExtensionSettings | null {
  return cachedSettings;
}

export function setCachedSettings(settings: ExtensionSettings): void {
  cachedSettings = settings;
}

export function ensureSettingsLoaded(): Promise<ExtensionSettings> {
  if (cachedSettings) {
    return Promise.resolve(cachedSettings);
  }
  if (!settingsLoadPromise) {
    settingsLoadPromise = loadSettings()
      .then((settings) => {
        cachedSettings = settings;
        for (const entry of hostEntries) {
          entry.applySettings(settings);
          // Настройки могли загрузиться уже после включения стелса —
          // переприменить точки, чтобы подхватить stealthDotDuration.
          entry.syncStealthDot();
        }
        return settings;
      })
      .finally(() => {
        settingsLoadPromise = null;
      });
  }
  return settingsLoadPromise;
}

export function refreshWidgetsToolbarMeta(settings?: ExtensionSettings): void {
  if (settings) {
    cachedSettings = settings;
    for (const entry of hostEntries) {
      entry.applySettings(settings);
    }
    return;
  }
  cachedSettings = null;
  void ensureSettingsLoaded();
}

/**
 * Shows/hides every mounted widget. When hidden the host is detached from the
 * DOM entirely (no trace left); when shown it is re-inserted at its old spot.
 */
function applyWidgetsVisibility(): void {
  const hide = widgetsHidden || stealthMode;

  // Чистим записи вопросов, которые уже удалены из страницы, иначе массив
  // только растёт на SPA-навигации; попутно освобождаем их ресурсы.
  const alive: HostEntry[] = [];
  for (const entry of hostEntries) {
    if (entry.parent.isConnected || entry.host.parentNode) {
      alive.push(entry);
    } else {
      try {
        entry.dispose();
      } catch {
        // Ignore cleanup errors for detached hosts
      }
    }
  }
  hostEntries = alive;

  for (const entry of hostEntries) {
    if (hide) {
      if (entry.host.parentNode) entry.host.remove();
    } else if (!entry.host.parentNode && entry.parent.isConnected) {
      const next =
        entry.next && entry.next.parentNode === entry.parent
          ? entry.next
          : null;
      entry.parent.insertBefore(entry.host, next);
    }
  }
}

export function setWidgetsHidden(value: boolean): void {
  widgetsHidden = value;
  applyWidgetsVisibility();
}

export function getWidgetsHidden(): boolean {
  return widgetsHidden;
}

export function setStealthMode(value: boolean): void {
  stealthMode = value;
  if (value) {
    for (const entry of hostEntries) {
      entry.syncStealthDot();
    }
  } else {
    clearAllStealthDots();
  }
  applyWidgetsVisibility();
}

/** Текущее состояние стелс-режима — для переключения по Alt+S. */
export function getStealthMode(): boolean {
  return stealthMode;
}

export function setAutoAsk(value: boolean): void {
  const wasEnabled = isAutoAskEnabled();
  setAutoAskEnabled(value);
  if (value && !wasEnabled) {
    for (const entry of hostEntries) {
      entry.scheduleAutoAsk();
    }
  }
}

/** Режим автозапроса скриншотом — читается при выполнении каждого вопроса очереди. */
export function setAutoAskScreenshot(value: boolean): void {
  setAutoAskScreenshotFlag(value);
}

/** Alt+1 / Alt+2 / Alt+3: запуск «Спросить ИИ» / «Спросить скриншотом» / «Глубже (HIGH)» для активного вопроса. */
export function triggerWidgetAsk(mode: 'ask' | 'screenshot' | 'deep'): void {
  // Чистим отсоединённые вопросы, чтобы не бить по detached-элементам.
  widgetTriggers = widgetTriggers.filter((t) => t.queEl.isConnected);
  if (widgetTriggers.length === 0) return;

  let target: WidgetTrigger | undefined;
  if (lastPointer) {
    const pointer = lastPointer;
    target = widgetTriggers.find((t) => {
      const r = t.queEl.getBoundingClientRect();
      return (
        pointer.x >= r.left &&
        pointer.x <= r.right &&
        pointer.y >= r.top &&
        pointer.y <= r.bottom
      );
    });
  }
  if (!target) {
    // Фолбэк: вопрос, ближайший к центру вьюпорта.
    const cx = window.innerWidth / 2;
    const cy = window.innerHeight / 2;
    let best = Number.POSITIVE_INFINITY;
    for (const t of widgetTriggers) {
      const r = t.queEl.getBoundingClientRect();
      const dx = (r.left + r.right) / 2 - cx;
      const dy = (r.top + r.bottom) / 2 - cy;
      const dist = dx * dx + dy * dy;
      if (dist < best) {
        best = dist;
        target = t;
      }
    }
  }
  if (!target) return;

  if (mode === 'screenshot') target.screenshot();
  else if (mode === 'deep') target.deep();
  else target.ask();
}

/** Снять слушатели, освободить ресурсы всех виджетов и убрать стелс-точки при инвалидации контент-скрипта. */
export function detachGlobalListeners(): void {
  if (globalListenersAttached) {
    document.removeEventListener('mousemove', onPointerMove);
    window.removeEventListener('scroll', onScroll);
    globalListenersAttached = false;
  }
  lastPointer = null;
  stopAutoAsk();

  const entries = hostEntries;
  hostEntries = [];
  widgetTriggers = [];
  cachedSettings = null;
  settingsLoadPromise = null;

  for (const entry of entries) {
    try {
      entry.dispose();
    } catch {
      // Dispose errors must not block cleanup of remaining widgets
    }
  }

  clearAllStealthDots();
}
