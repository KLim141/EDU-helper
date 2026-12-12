import { DEFAULT_SETTINGS, type ExtensionSettings } from './types';

export const SETTINGS_STORAGE_KEY = 'edu_helper_settings';
export const WIDGETS_HIDDEN_STORAGE_KEY = 'edu_helper_widgets_hidden';

export async function loadSettings(): Promise<ExtensionSettings> {
  const result = await browser.storage.local.get(SETTINGS_STORAGE_KEY);
  const stored = result[SETTINGS_STORAGE_KEY] as Partial<ExtensionSettings> | undefined;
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
  await browser.storage.local.set({ [SETTINGS_STORAGE_KEY]: next });
  return next;
}

export async function loadWidgetsHidden(): Promise<boolean> {
  const result = await browser.storage.local.get(WIDGETS_HIDDEN_STORAGE_KEY);
  return Boolean(result[WIDGETS_HIDDEN_STORAGE_KEY]);
}

export async function saveWidgetsHidden(hidden: boolean): Promise<void> {
  await browser.storage.local.set({ [WIDGETS_HIDDEN_STORAGE_KEY]: hidden });
}
