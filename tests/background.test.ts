import { beforeEach, describe, expect, it } from 'vitest';
import {
  appendHistoryTurn,
  clearQuestionHistory,
  getHistoryForRequest,
} from '../src/background/history';
import {
  buildAskRequestSettings,
  buildTestConnectionSettings,
} from '../src/background/requestSettings';
import {
  clearAllRequestTraces,
  clearRequestTrace,
  createTraceLogger,
  getLastRequestTrace,
  initRequestTrace,
} from '../src/background/trace';
import { buildEffectiveSystemPrompt } from '../src/shared/prompt';
import { DEFAULT_SETTINGS, type ExtensionSettings } from '../src/shared/types';

describe('buildTestConnectionSettings', () => {
  it('strips activeContextProfileId, contextNotes, images, and opencodeKeepSession', () => {
    const userSettings: ExtensionSettings = {
      ...DEFAULT_SETTINGS,
      provider: 'gemini',
      geminiApiKey: 'key-123',
      contextNotes: 'Ручной конспект',
      contextProfiles: [
        { id: 'prof-1', name: 'КГ', content: 'ОГРОМНЫЙ КОНСПЕКТ 30КБ', updatedAt: 1 },
      ],
      activeContextProfileId: 'prof-1',
      includeImages: true,
      providerIncludeImages: { gemini: true },
      opencodeKeepSession: true,
    };

    const testSettings = buildTestConnectionSettings(userSettings);
    expect(testSettings.activeContextProfileId).toBe('');
    expect(testSettings.contextProfiles).toEqual([]);
    expect(testSettings.contextNotes).toBe('');
    expect(testSettings.includeImages).toBe(false);
    expect(testSettings.providerIncludeImages).toEqual({});
    expect(testSettings.opencodeKeepSession).toBe(false);

    const prompt = buildEffectiveSystemPrompt(testSettings);
    expect(prompt).toBe('Ответь одним словом: OK');
    expect(prompt).not.toContain('ОГРОМНЫЙ КОНСПЕКТ');
    expect(prompt).not.toContain('Ручной конспект');
  });
});

describe('buildAskRequestSettings', () => {
  it('upgrades openaiReasoningEffort to high on HIGH override unless empty or xhigh', () => {
    const low = { ...DEFAULT_SETTINGS, openaiReasoningEffort: 'low' as const };
    const empty = { ...DEFAULT_SETTINGS, openaiReasoningEffort: '' as const };
    const xhigh = { ...DEFAULT_SETTINGS, openaiReasoningEffort: 'xhigh' as const };

    expect(
      buildAskRequestSettings(low, { thinkingLevelOverride: 'HIGH' }).openaiReasoningEffort,
    ).toBe('high');
    expect(
      buildAskRequestSettings(empty, { thinkingLevelOverride: 'HIGH' }).openaiReasoningEffort,
    ).toBe('');
    expect(
      buildAskRequestSettings(xhigh, { thinkingLevelOverride: 'HIGH' }).openaiReasoningEffort,
    ).toBe('xhigh');
  });

  it('respects forceIncludeImages over per-provider disabled setting', () => {
    const s: ExtensionSettings = {
      ...DEFAULT_SETTINGS,
      provider: 'opencode',
      providerIncludeImages: { opencode: false },
    };
    expect(buildAskRequestSettings(s, {}).includeImages).toBe(false);
    expect(buildAskRequestSettings(s, { forceIncludeImages: true }).includeImages).toBe(
      true,
    );
  });
});

describe('per-request trace isolation', () => {
  beforeEach(() => {
    clearAllRequestTraces();
  });

  it('isolates traces across concurrent requestIds and cleans up on clearRequestTrace', () => {
    initRequestTrace('req-1', 'gemini');
    initRequestTrace('req-2', 'opencode');

    const log1 = createTraceLogger('req-1');
    const log2 = createTraceLogger('req-2');

    log1('gemini', 'HTTP 200');
    log2('opencode', 'waiting for answer');

    expect(getLastRequestTrace('req-1')).toContain('gemini HTTP 200');
    expect(getLastRequestTrace('req-2')).toContain('opencode waiting for answer');

    clearRequestTrace('req-1');
    expect(getLastRequestTrace('req-1')).toBe('');
    expect(getLastRequestTrace('req-2')).toContain('waiting for answer');
  });
});

describe('question history window', () => {
  beforeEach(async () => {
    await clearQuestionHistory();
  });

  it('accumulates turns up to windowSize and auto-resets when window cap is reached', async () => {
    expect(await getHistoryForRequest(2)).toEqual([]);
    await appendHistoryTurn({ user: 'q1', assistant: 'a1' }, 2);
    expect(await getHistoryForRequest(2)).toEqual([{ user: 'q1', assistant: 'a1' }]);

    await appendHistoryTurn({ user: 'q2', assistant: 'a2' }, 2);
    // Window cap reached (2 >= 2) -> auto-reset
    expect(await getHistoryForRequest(2)).toEqual([]);
  });

  it('clears history when windowSize is 0 and reports cleared count', async () => {
    await appendHistoryTurn({ user: 'q1', assistant: 'a1' }, 5);
    const cleared = await clearQuestionHistory();
    expect(cleared).toBe(1);
    expect(await getHistoryForRequest(5)).toEqual([]);
  });

  it('serializes concurrent appendHistoryTurn calls over async session storage without losing turns', async () => {
    const store = new Map<string, unknown>();
    const prevBrowser = (globalThis as { browser?: unknown }).browser;

    (globalThis as { browser?: unknown }).browser = {
      storage: {
        session: {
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
          async remove(key: string) {
            await new Promise((r) => setTimeout(r, 10));
            store.delete(key);
          },
        },
      },
    };

    try {
      await clearQuestionHistory();
      await Promise.all([
        appendHistoryTurn({ user: 'q1', assistant: 'a1' }, 5),
        appendHistoryTurn({ user: 'q2', assistant: 'a2' }, 5),
        appendHistoryTurn({ user: 'q3', assistant: 'a3' }, 5),
      ]);

      const turns = await getHistoryForRequest(5);
      expect(turns).toEqual([
        { user: 'q1', assistant: 'a1' },
        { user: 'q2', assistant: 'a2' },
        { user: 'q3', assistant: 'a3' },
      ]);
    } finally {
      (globalThis as { browser?: unknown }).browser = prevBrowser;
    }
  });
});
