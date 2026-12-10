import { DEFAULT_SETTINGS, type ExtensionSettings } from './types';

const STORAGE_KEY = 'edu_helper_settings';

export async function loadSettings(): Promise<ExtensionSettings> {
  const result = await browser.storage.local.get(STORAGE_KEY);
  const stored = result[STORAGE_KEY] as Partial<ExtensionSettings> | undefined;
  return {
    ...DEFAULT_SETTINGS,
    ...(stored ?? {}),
  };
}

export async function saveSettings(
  partial: Partial<ExtensionSettings>,
): Promise<ExtensionSettings> {
  const current = await loadSettings();
  const next: ExtensionSettings = { ...current, ...partial };
  await browser.storage.local.set({ [STORAGE_KEY]: next });
  return next;
}
