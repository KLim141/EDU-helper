import { LEGACY_SETTINGS_KEYS, sanitizeSettings } from './settings';
import type { ExtensionSettings } from './types';

export const SETTINGS_STORAGE_KEY = 'edu_helper_settings';
export const WIDGETS_HIDDEN_STORAGE_KEY = 'edu_helper_widgets_hidden';
const LEGACY_TRACE_STORAGE_KEY = 'providerTrace';

let settingsWriteQueue: Promise<unknown> = Promise.resolve();

function withSettingsWriteLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = settingsWriteQueue.then(fn, fn);
  settingsWriteQueue = run.catch(() => undefined);
  return run;
}

export async function loadSettings(): Promise<ExtensionSettings> {
  const result = await browser.storage.local.get(SETTINGS_STORAGE_KEY);
  return sanitizeSettings(result[SETTINGS_STORAGE_KEY]);
}

export function saveSettings(
  partial: Partial<ExtensionSettings>,
): Promise<ExtensionSettings> {
  return withSettingsWriteLock(async () => {
    const current = await loadSettings();
    const next = sanitizeSettings({ ...current, ...partial });
    await browser.storage.local.set({ [SETTINGS_STORAGE_KEY]: next });
    return next;
  });
}

export async function loadWidgetsHidden(): Promise<boolean> {
  const result = await browser.storage.local.get(WIDGETS_HIDDEN_STORAGE_KEY);
  return Boolean(result[WIDGETS_HIDDEN_STORAGE_KEY]);
}

export async function saveWidgetsHidden(hidden: boolean): Promise<void> {
  await browser.storage.local.set({ [WIDGETS_HIDDEN_STORAGE_KEY]: hidden });
}

/**
 * One-time cleanup on extension install/update: strips removed appearance/logo
 * fields (potentially up to 512 KB base64) and legacy providerTrace from storage.local.
 */
export async function migrateLegacyStorage(): Promise<void> {
  try {
    const result = await browser.storage.local.get([
      SETTINGS_STORAGE_KEY,
      LEGACY_TRACE_STORAGE_KEY,
    ]);

    const rawSettings = result[SETTINGS_STORAGE_KEY];
    if (rawSettings && typeof rawSettings === 'object' && !Array.isArray(rawSettings)) {
      const record = rawSettings as Record<string, unknown>;
      const hasLegacyKey = LEGACY_SETTINGS_KEYS.some((key) => key in record);
      if (hasLegacyKey) {
        const cleaned = sanitizeSettings(record);
        await browser.storage.local.set({ [SETTINGS_STORAGE_KEY]: cleaned });
      }
    }

    if (LEGACY_TRACE_STORAGE_KEY in result) {
      await browser.storage.local.remove(LEGACY_TRACE_STORAGE_KEY);
    }
  } catch {
    // Migration must never block extension startup
  }
}
