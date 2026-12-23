import { describe, expect, it } from 'vitest';
import {
  getActiveModelName,
  getEffectiveIncludeImages,
  isProviderConfigured,
  isProviderCycleCandidate,
  parseHistoryWindowSize,
  parseSessionRotation,
  parseStealthDotDuration,
  sanitizeSettings,
} from '../src/shared/settings';
import { saveSettings, SETTINGS_STORAGE_KEY } from '../src/shared/storage';
import { DEFAULT_SETTINGS, DEFAULT_SYSTEM_PROMPT } from '../src/shared/types';

describe('sanitizeSettings', () => {
  it('returns clean defaults for null, undefined, or non-object input', () => {
    expect(sanitizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings(undefined)).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings('invalid')).toEqual(DEFAULT_SETTINGS);
  });

  it('strips removed legacy appearance/logo fields and validates enum values', () => {
    const legacyPayload = {
      provider: 'claude',
      claudeApiKey: 'sk-ant-test',
      widgetTheme: 'blend',
      showWidgetLogo: true,
      customLogoDataUrl: 'data:image/png;base64,HUGE_LOGO',
      historyWindowSize: '10',
      stealthDotDuration: '3000',
      opencodeSessionRotation: '25',
      geminiThinkingLevel: 'INVALID',
      autoAsk: false,
      screenshotAsk: true,
      providerIncludeImages: {
        gemini: false,
        bogus: true,
        claude: 'not-bool',
      },
      contextProfiles: [
        { id: 'p1', name: 'Math', content: 'notes', updatedAt: 123 },
        { id: '', name: 'Bad', content: 'x', updatedAt: 1 },
        null,
      ],
    };

    const clean = sanitizeSettings(legacyPayload);
    expect(clean.provider).toBe('claude');
    expect(clean.claudeApiKey).toBe('sk-ant-test');
    expect(clean.historyWindowSize).toBe(10);
    expect(clean.stealthDotDuration).toBe(3000);
    expect(clean.opencodeSessionRotation).toBe(25);
    expect(clean.geminiThinkingLevel).toBe(DEFAULT_SETTINGS.geminiThinkingLevel);
    // screenshotAsk must be false whenever autoAsk is false
    expect(clean.screenshotAsk).toBe(false);
    expect(clean.providerIncludeImages).toEqual({ gemini: false });
    expect(clean.contextProfiles).toEqual([
      { id: 'p1', name: 'Math', content: 'notes', updatedAt: 123 },
    ]);

    expect('widgetTheme' in clean).toBe(false);
    expect('showWidgetLogo' in clean).toBe(false);
    expect('customLogoDataUrl' in clean).toBe(false);
  });

  it('restores default systemPrompt if stored prompt is blank whitespace', () => {
    const clean = sanitizeSettings({ systemPrompt: '   \n  ' });
    expect(clean.systemPrompt).toBe(DEFAULT_SYSTEM_PROMPT);
  });
});

describe('scalar parsers', () => {
  it('parses history window, stealth duration, and session rotation safely', () => {
    expect(parseHistoryWindowSize('5')).toBe(5);
    expect(parseHistoryWindowSize(10)).toBe(10);
    expect(parseHistoryWindowSize('99')).toBe(0);

    expect(parseStealthDotDuration('1000')).toBe(1000);
    expect(parseStealthDotDuration(5000)).toBe(5000);
    expect(parseStealthDotDuration('999')).toBe(0);

    expect(parseSessionRotation('0')).toBe(0);
    expect(parseSessionRotation(15)).toBe(15);
    expect(parseSessionRotation('42')).toBe(DEFAULT_SETTINGS.opencodeSessionRotation);
  });
});

describe('provider configuration & model helpers', () => {
  it('resolves per-provider includeImages with fallback to global includeImages', () => {
    const s = sanitizeSettings({
      includeImages: true,
      providerIncludeImages: { opencode: false },
    });
    expect(getEffectiveIncludeImages(s, 'opencode')).toBe(false);
    expect(getEffectiveIncludeImages(s, 'gemini')).toBe(true);
  });

  it('returns active model name with default fallback', () => {
    const s = sanitizeSettings({ geminiModel: '  ', claudeModel: 'claude-4' });
    expect(getActiveModelName(s, 'gemini')).toBe(DEFAULT_SETTINGS.geminiModel);
    expect(getActiveModelName(s, 'claude')).toBe('claude-4');
  });

  it('distinguishes auto-ask readiness from Alt+A cycle candidates cleanly', () => {
    // Default settings have local Ollama URL & model but no API keys
    expect(isProviderConfigured(DEFAULT_SETTINGS, 'openai-compat')).toBe(true);
    expect(isProviderCycleCandidate(DEFAULT_SETTINGS, 'openai-compat')).toBe(false);

    // OpenCode requires BOTH baseUrl and token
    const urlOnly = sanitizeSettings({ opencodeBaseUrl: 'https://oc.local', opencodeToken: '' });
    const tokenOnly = sanitizeSettings({ opencodeBaseUrl: '', opencodeToken: 'secret' });
    const both = sanitizeSettings({
      opencodeBaseUrl: 'https://oc.local',
      opencodeToken: 'secret',
    });

    expect(isProviderConfigured(urlOnly, 'opencode')).toBe(false);
    expect(isProviderConfigured(tokenOnly, 'opencode')).toBe(false);
    expect(isProviderConfigured(both, 'opencode')).toBe(true);

    expect(isProviderCycleCandidate(urlOnly, 'opencode')).toBe(false);
    expect(isProviderCycleCandidate(tokenOnly, 'opencode')).toBe(false);
    expect(isProviderCycleCandidate(both, 'opencode')).toBe(true);
  });

  it('serializes concurrent saveSettings calls without losing disjoint field updates', async () => {
    const store = new Map<string, unknown>([
      [SETTINGS_STORAGE_KEY, { ...DEFAULT_SETTINGS }],
    ]);
    const prevBrowser = (globalThis as { browser?: unknown }).browser;

    (globalThis as { browser?: unknown }).browser = {
      storage: {
        local: {
          async get(key: string) {
            await new Promise((r) => setTimeout(r, 15));
            return store.has(key) ? { [key]: store.get(key) } : {};
          },
          async set(items: Record<string, unknown>) {
            await new Promise((r) => setTimeout(r, 15));
            for (const [k, v] of Object.entries(items)) {
              store.set(k, v);
            }
          },
        },
      },
    };

    try {
      await Promise.all([
        saveSettings({ stealthMode: true }),
        saveSettings({ geminiModel: 'gemini-4-hydrogen' }),
        saveSettings({ provider: 'claude' }),
      ]);

      const finalSettings = sanitizeSettings(store.get(SETTINGS_STORAGE_KEY));
      expect(finalSettings.stealthMode).toBe(true);
      expect(finalSettings.geminiModel).toBe('gemini-4-hydrogen');
      expect(finalSettings.provider).toBe('claude');
    } finally {
      (globalThis as { browser?: unknown }).browser = prevBrowser;
    }
  });
});
