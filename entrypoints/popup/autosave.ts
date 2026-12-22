import { sanitizeSettings } from '../../src/shared/settings';
import { saveSettings } from '../../src/shared/storage';
import type { ExtensionSettings } from '../../src/shared/types';

export type ToastKind = 'success' | 'error';

export interface ToastController {
  show: (message: string, kind: ToastKind) => void;
}

export interface AutoSaveDeps {
  collect: () => ExtensionSettings;
  apply: (settings: ExtensionSettings) => void;
  showToast: (message: string, kind: ToastKind) => void;
  save?: (partial: Partial<ExtensionSettings>) => Promise<ExtensionSettings>;
  debounceMs?: number;
}

export interface AutoSaveController {
  markInitialized: (initialSettings?: ExtensionSettings) => void;
  schedule: () => void;
  flush: (toastMessage?: string) => void;
  saveExplicit: (saveBtn: HTMLButtonElement) => Promise<void>;
  handleExternalStorageChange: (rawNewValue: unknown) => void;
}

const TOAST_DURATION_MS = 2200;
const DEFAULT_DEBOUNCE_MS = 200;

/**
 * Deterministic JSON serialization with sorted object keys and stripped
 * `undefined` object properties.
 */
export function stableStringify(value: unknown): string {
  if (value === undefined) {
    return 'undefined';
  }
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value
      .map((item) => (item === undefined ? 'null' : stableStringify(item)))
      .join(',')}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries
    .map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`)
    .join(',')}}`;
}

export function createToastController(toastEl: HTMLSpanElement): ToastController {
  let toastTimer: ReturnType<typeof setTimeout> | undefined;

  return {
    show(message: string, kind: ToastKind): void {
      if (toastTimer !== undefined) {
        clearTimeout(toastTimer);
      }
      toastEl.textContent = message;
      toastEl.className = `toast visible ${kind}`;
      toastTimer = setTimeout(() => {
        toastTimer = undefined;
        toastEl.classList.remove('visible');
      }, TOAST_DURATION_MS);
    },
  };
}

export function createAutoSaveController(deps: AutoSaveDeps): AutoSaveController {
  const save = deps.save ?? saveSettings;
  const debounceMs = deps.debounceMs ?? DEFAULT_DEBOUNCE_MS;

  let isInitialized = false;
  let autoSaveTimer: ReturnType<typeof setTimeout> | undefined;
  let lastSelfSavedJson = '';
  let saveSeq = 0;

  const clearTimer = (): void => {
    if (autoSaveTimer !== undefined) {
      clearTimeout(autoSaveTimer);
      autoSaveTimer = undefined;
    }
  };

  const flush = (toastMessage?: string): void => {
    if (!isInitialized) return;
    clearTimer();

    const updated = deps.collect();
    const serialized = stableStringify(updated);
    if (serialized === lastSelfSavedJson) {
      if (toastMessage) {
        deps.showToast(toastMessage, 'success');
      }
      return;
    }

    const seq = ++saveSeq;
    lastSelfSavedJson = serialized;
    void save(updated)
      .then((saved) => {
        if (seq === saveSeq) {
          lastSelfSavedJson = stableStringify(saved);
        }
        if (toastMessage) {
          deps.showToast(toastMessage, 'success');
        }
      })
      .catch((error) => {
        console.error('[EDU-helper] Failed to auto-save settings:', error);
        if (seq === saveSeq) {
          lastSelfSavedJson = '';
        }
        deps.showToast('Ошибка автосохранения', 'error');
      });
  };

  const schedule = (): void => {
    if (!isInitialized) return;
    clearTimer();
    autoSaveTimer = setTimeout(() => {
      autoSaveTimer = undefined;
      flush();
    }, debounceMs);
  };

  const saveExplicit = async (saveBtn: HTMLButtonElement): Promise<void> => {
    clearTimer();
    saveBtn.disabled = true;
    const seq = ++saveSeq;

    try {
      const updated = deps.collect();
      lastSelfSavedJson = stableStringify(updated);
      const saved = await save(updated);
      if (seq === saveSeq) {
        lastSelfSavedJson = stableStringify(saved);
      }
      deps.apply(saved);
      deps.showToast('Сохранено!', 'success');
    } catch (error) {
      console.error('[EDU-helper] Failed to save settings:', error);
      if (seq === saveSeq) {
        lastSelfSavedJson = '';
      }
      deps.showToast('Ошибка сохранения', 'error');
    } finally {
      saveBtn.disabled = false;
    }
  };

  const handleExternalStorageChange = (rawNewValue: unknown): void => {
    const next = sanitizeSettings(rawNewValue);
    const serialized = stableStringify(next);
    if (serialized === lastSelfSavedJson) {
      return;
    }
    clearTimer();
    saveSeq += 1;
    lastSelfSavedJson = serialized;
    deps.apply(next);
  };

  const markInitialized = (initialSettings?: ExtensionSettings): void => {
    isInitialized = true;
    lastSelfSavedJson = stableStringify(initialSettings ?? deps.collect());
  };

  return {
    markInitialized,
    schedule,
    flush,
    saveExplicit,
    handleExternalStorageChange,
  };
}
