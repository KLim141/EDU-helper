import { getEffectiveIncludeImages, sanitizeSettings } from '../shared/settings';
import type { ExtensionSettings, ThinkingLevel } from '../shared/types';

export function buildTestConnectionSettings(
  rawSettings: ExtensionSettings,
): ExtensionSettings {
  return {
    ...sanitizeSettings(rawSettings),
    systemPrompt: 'Ответь одним словом: OK',
    contextNotes: '',
    contextProfiles: [],
    activeContextProfileId: '',
    includeImages: false,
    providerIncludeImages: {},
    // Тест не должен трогать живую сессию: иначе он создаёт сессию с
    // тестовым промптом или пишет ping в рабочую сессию.
    opencodeKeepSession: false,
  };
}

export function buildAskRequestSettings(
  baseSettings: ExtensionSettings,
  overrides: {
    thinkingLevelOverride?: ThinkingLevel;
    forceIncludeImages?: boolean;
  },
): ExtensionSettings {
  const { thinkingLevelOverride, forceIncludeImages } = overrides;
  return {
    ...baseSettings,
    geminiThinkingLevel: thinkingLevelOverride ?? baseSettings.geminiThinkingLevel,
    openaiReasoningEffort:
      thinkingLevelOverride === 'HIGH' &&
      baseSettings.openaiReasoningEffort &&
      baseSettings.openaiReasoningEffort !== 'xhigh'
        ? 'high'
        : baseSettings.openaiReasoningEffort,
    includeImages: forceIncludeImages
      ? true
      : getEffectiveIncludeImages(baseSettings),
  };
}
