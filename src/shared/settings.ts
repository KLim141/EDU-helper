import {
  DEFAULT_SETTINGS,
  DEFAULT_SYSTEM_PROMPT,
  type ContextProfile,
  type ExtensionSettings,
  type HistoryWindowSize,
  type OpenAiReasoningEffort,
  type ProviderId,
  type StealthDotDuration,
  type ThinkingLevel,
} from './types';

/** Removed settings keys that may still exist in older browser.storage.local payloads. */
export const LEGACY_SETTINGS_KEYS = [
  'widgetTheme',
  'showWidgetLogo',
  'customLogoDataUrl',
] as const;

export function isProviderId(value: unknown): value is ProviderId {
  return (
    value === 'gemini' ||
    value === 'openai-compat' ||
    value === 'claude' ||
    value === 'opencode'
  );
}

export function isThinkingLevel(value: unknown): value is ThinkingLevel {
  return (
    value === 'MINIMAL' ||
    value === 'LOW' ||
    value === 'MEDIUM' ||
    value === 'HIGH'
  );
}

export function isOpenAiReasoningEffort(
  value: unknown,
): value is OpenAiReasoningEffort {
  return (
    value === '' ||
    value === 'none' ||
    value === 'minimal' ||
    value === 'low' ||
    value === 'medium' ||
    value === 'high' ||
    value === 'xhigh'
  );
}

export function parseHistoryWindowSize(value: unknown): HistoryWindowSize {
  const num = Number(value);
  if (num === 5 || num === 10) return num;
  return 0;
}

export function parseStealthDotDuration(value: unknown): StealthDotDuration {
  const num = Number(value);
  if (num === 1000 || num === 3000 || num === 5000) return num;
  return DEFAULT_SETTINGS.stealthDotDuration;
}

export function parseSessionRotation(value: unknown): number {
  const num = Number(value);
  if (num === 0 || num === 10 || num === 15 || num === 25 || num === 30) {
    return num;
  }
  return DEFAULT_SETTINGS.opencodeSessionRotation;
}

function sanitizeContextProfiles(raw: unknown): ContextProfile[] {
  if (!Array.isArray(raw)) return [];
  const profiles: ContextProfile[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const candidate = item as Partial<ContextProfile>;
    if (typeof candidate.id !== 'string' || !candidate.id.trim()) continue;
    if (typeof candidate.name !== 'string') continue;
    if (typeof candidate.content !== 'string') continue;
    profiles.push({
      id: candidate.id,
      name: candidate.name,
      content: candidate.content,
      updatedAt:
        typeof candidate.updatedAt === 'number' && Number.isFinite(candidate.updatedAt)
          ? candidate.updatedAt
          : 0,
    });
  }
  return profiles;
}

function sanitizeProviderIncludeImages(
  raw: unknown,
): Partial<Record<ProviderId, boolean>> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const result: Partial<Record<ProviderId, boolean>> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (isProviderId(key) && typeof value === 'boolean') {
      result[key] = value;
    }
  }
  return result;
}

function stringOrDefault(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value : fallback;
}

function booleanOrDefault(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

/**
 * Normalizes untrusted or legacy storage objects into a clean ExtensionSettings
 * object, dropping removed fields (such as old widgetTheme or base64 logos).
 */
export function sanitizeSettings(raw: unknown): ExtensionSettings {
  const obj =
    raw && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};

  const autoAsk = booleanOrDefault(obj.autoAsk, DEFAULT_SETTINGS.autoAsk);
  const systemPromptRaw = stringOrDefault(
    obj.systemPrompt,
    DEFAULT_SYSTEM_PROMPT,
  );

  return {
    provider: isProviderId(obj.provider)
      ? obj.provider
      : DEFAULT_SETTINGS.provider,
    geminiApiKey: stringOrDefault(obj.geminiApiKey, DEFAULT_SETTINGS.geminiApiKey),
    geminiModel: stringOrDefault(obj.geminiModel, DEFAULT_SETTINGS.geminiModel),
    geminiThinkingLevel: isThinkingLevel(obj.geminiThinkingLevel)
      ? obj.geminiThinkingLevel
      : DEFAULT_SETTINGS.geminiThinkingLevel,
    openaiBaseUrl: stringOrDefault(
      obj.openaiBaseUrl,
      DEFAULT_SETTINGS.openaiBaseUrl,
    ),
    openaiApiKey: stringOrDefault(obj.openaiApiKey, DEFAULT_SETTINGS.openaiApiKey),
    openaiModel: stringOrDefault(obj.openaiModel, DEFAULT_SETTINGS.openaiModel),
    openaiReasoningEffort: isOpenAiReasoningEffort(obj.openaiReasoningEffort)
      ? obj.openaiReasoningEffort
      : DEFAULT_SETTINGS.openaiReasoningEffort,
    claudeApiKey: stringOrDefault(obj.claudeApiKey, DEFAULT_SETTINGS.claudeApiKey),
    claudeModel: stringOrDefault(obj.claudeModel, DEFAULT_SETTINGS.claudeModel),
    opencodeBaseUrl: stringOrDefault(
      obj.opencodeBaseUrl,
      DEFAULT_SETTINGS.opencodeBaseUrl,
    ),
    opencodeToken: stringOrDefault(
      obj.opencodeToken,
      DEFAULT_SETTINGS.opencodeToken,
    ),
    opencodeModel: stringOrDefault(
      obj.opencodeModel,
      DEFAULT_SETTINGS.opencodeModel,
    ),
    opencodeLocation: stringOrDefault(
      obj.opencodeLocation,
      DEFAULT_SETTINGS.opencodeLocation,
    ),
    opencodeKeepSession: booleanOrDefault(
      obj.opencodeKeepSession,
      DEFAULT_SETTINGS.opencodeKeepSession,
    ),
    opencodeSessionRotation: parseSessionRotation(obj.opencodeSessionRotation),
    systemPrompt: systemPromptRaw.trim() ? systemPromptRaw : DEFAULT_SYSTEM_PROMPT,
    contextNotes: stringOrDefault(obj.contextNotes, DEFAULT_SETTINGS.contextNotes),
    contextProfiles: sanitizeContextProfiles(obj.contextProfiles),
    activeContextProfileId: stringOrDefault(
      obj.activeContextProfileId,
      DEFAULT_SETTINGS.activeContextProfileId,
    ),
    historyWindowSize: parseHistoryWindowSize(obj.historyWindowSize),
    includeImages: booleanOrDefault(
      obj.includeImages,
      DEFAULT_SETTINGS.includeImages,
    ),
    providerIncludeImages: sanitizeProviderIncludeImages(
      obj.providerIncludeImages,
    ),
    stealthMode: booleanOrDefault(obj.stealthMode, DEFAULT_SETTINGS.stealthMode),
    stealthDotDuration: parseStealthDotDuration(obj.stealthDotDuration),
    autoAsk,
    screenshotAsk: autoAsk
      ? booleanOrDefault(obj.screenshotAsk, DEFAULT_SETTINGS.screenshotAsk)
      : false,
  };
}

export function getEffectiveIncludeImages(
  settings: ExtensionSettings,
  provider: ProviderId = settings.provider,
): boolean {
  const perProvider = settings.providerIncludeImages?.[provider];
  if (typeof perProvider === 'boolean') {
    return perProvider;
  }
  return settings.includeImages;
}

export function getActiveModelName(
  settings: ExtensionSettings,
  provider: ProviderId = settings.provider,
): string {
  switch (provider) {
    case 'gemini':
      return settings.geminiModel.trim() || DEFAULT_SETTINGS.geminiModel;
    case 'openai-compat':
      return settings.openaiModel.trim() || DEFAULT_SETTINGS.openaiModel;
    case 'claude':
      return settings.claudeModel.trim() || DEFAULT_SETTINGS.claudeModel;
    case 'opencode':
      return settings.opencodeModel.trim() || DEFAULT_SETTINGS.opencodeModel;
  }
}

/**
 * Checks whether the given provider has the minimum configuration required
 * to make requests (used for auto-ask). Local OpenAI-compatible servers such as
 * Ollama work without an API key as long as baseUrl and model are set.
 */
export function isProviderConfigured(
  settings: ExtensionSettings,
  provider: ProviderId = settings.provider,
): boolean {
  switch (provider) {
    case 'gemini':
      return settings.geminiApiKey.trim().length > 0;
    case 'claude':
      return settings.claudeApiKey.trim().length > 0;
    case 'opencode':
      return (
        settings.opencodeBaseUrl.trim().length > 0 &&
        settings.opencodeToken.trim().length > 0
      );
    case 'openai-compat':
      return (
        settings.openaiBaseUrl.trim().length > 0 &&
        settings.openaiModel.trim().length > 0
      );
  }
}

/**
 * Filter for Alt+A provider cycling: requires an explicit API key/token (and
 * Base URL for OpenCode) so cycling does not land on an unused default local
 * Ollama URL.
 */
export function isProviderCycleCandidate(
  settings: ExtensionSettings,
  provider: ProviderId,
): boolean {
  switch (provider) {
    case 'gemini':
      return settings.geminiApiKey.trim().length > 0;
    case 'claude':
      return settings.claudeApiKey.trim().length > 0;
    case 'openai-compat':
      return settings.openaiApiKey.trim().length > 0;
    case 'opencode':
      return (
        settings.opencodeBaseUrl.trim().length > 0 &&
        settings.opencodeToken.trim().length > 0
      );
  }
}
