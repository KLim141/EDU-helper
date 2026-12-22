import { describe, expect, it } from 'vitest';
import {
  buildStatelessPrompt,
  extractAssistantAnswer,
  filterFreshItems,
  normalizeBaseUrl,
  parseModelRef,
  sessionFingerprint,
  toBasicAuth,
  withLocation,
} from '../src/providers/opencode/helpers';
import type { SessionMessageItem } from '../src/providers/opencode/types';
import { DEFAULT_SETTINGS, type ExtensionSettings } from '../src/shared/types';

function decodeBasicAuth(encoded: string): string {
  const binary = atob(encoded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

describe('normalizeBaseUrl', () => {
  it('trims whitespace and strips trailing slashes', () => {
    expect(normalizeBaseUrl('  https://oc.example.com///  ')).toBe(
      'https://oc.example.com',
    );
  });

  it('strips /api/experimental/generate/text suffix with or without trailing slash', () => {
    expect(
      normalizeBaseUrl('https://oc.example.com/api/experimental/generate/text'),
    ).toBe('https://oc.example.com');
    expect(
      normalizeBaseUrl('https://oc.example.com/api/experimental/generate/text///'),
    ).toBe('https://oc.example.com');
  });

  it('throws on empty or whitespace-only base URL', () => {
    expect(() => normalizeBaseUrl('')).toThrow('Не указан Base URL');
    expect(() => normalizeBaseUrl('   ///  ')).toThrow('Не указан Base URL');
  });
});

describe('withLocation', () => {
  it('returns endpoint unchanged when directory is empty or whitespace', () => {
    expect(withLocation('https://oc.example.com/api/session', '')).toBe(
      'https://oc.example.com/api/session',
    );
    expect(withLocation('https://oc.example.com/api/session', '   ')).toBe(
      'https://oc.example.com/api/session',
    );
  });

  it('appends location[directory] using ? or & depending on existing query', () => {
    expect(
      withLocation('https://oc.example.com/api/session', '/srv/project'),
    ).toBe(
      'https://oc.example.com/api/session?location%5Bdirectory%5D=%2Fsrv%2Fproject',
    );
    expect(
      withLocation('https://oc.example.com/api/session?foo=1', ' /srv/проект 1 '),
    ).toBe(
      `https://oc.example.com/api/session?foo=1&location%5Bdirectory%5D=${encodeURIComponent(
        '/srv/проект 1',
      )}`,
    );
  });
});

describe('parseModelRef', () => {
  it('returns null for empty or whitespace model strings', () => {
    expect(parseModelRef('')).toBeNull();
    expect(parseModelRef('   ')).toBeNull();
  });

  it('splits providerID and id at the last slash', () => {
    expect(parseModelRef('llamacpp/qwen4-local')).toEqual({
      providerID: 'llamacpp',
      id: 'qwen4-local',
    });
    expect(parseModelRef('  org/sub/model-v2  ')).toEqual({
      providerID: 'org/sub',
      id: 'model-v2',
    });
  });

  it('defaults providerID to opencode when slash is missing or at boundary', () => {
    expect(parseModelRef('deepseek-v4')).toEqual({
      providerID: 'opencode',
      id: 'deepseek-v4',
    });
    expect(parseModelRef('/leading')).toEqual({
      providerID: 'opencode',
      id: '/leading',
    });
    expect(parseModelRef('trailing/')).toEqual({
      providerID: 'opencode',
      id: 'trailing/',
    });
  });
});

describe('toBasicAuth', () => {
  it('encodes ASCII credentials', () => {
    const encoded = toBasicAuth('opencode', 'token-123');
    expect(encoded).toBe(btoa('opencode:token-123'));
    expect(decodeBasicAuth(encoded)).toBe('opencode:token-123');
  });

  it('encodes UTF-8 characters (Cyrillic and emoji) losslessly', () => {
    const encoded = toBasicAuth('opencode', 'пароль-🔑-тест');
    expect(decodeBasicAuth(encoded)).toBe('opencode:пароль-🔑-тест');
  });
});

describe('buildStatelessPrompt', () => {
  it('combines system prompt, history turns, and current question prompt', () => {
    const settings: ExtensionSettings = {
      ...DEFAULT_SETTINGS,
      systemPrompt: 'Системный промпт',
      contextNotes: '',
    };
    const result = buildStatelessPrompt('Текущий вопрос', settings, [
      { user: 'Q1', assistant: 'A1' },
    ]);
    expect(result).toBe(
      'Системный промпт\n\nВопрос: Q1\nОтвет: A1\n\nТекущий вопрос',
    );
  });
});

describe('extractAssistantAnswer', () => {
  it('extracts text from both type/content and info.role/parts message formats', () => {
    const items: SessionMessageItem[] = [
      { type: 'user', content: [{ type: 'text', text: 'Вопрос 1' }] },
      {
        type: 'assistant',
        content: [
          { type: 'reasoning', text: 'hidden' },
          { type: 'text', text: 'Первый ответ' },
        ],
      },
      {
        info: { id: 'm3', role: 'assistant' },
        parts: [
          { type: 'text', text: 'Строка 1' },
          { type: 'text', text: 'Строка 2' },
        ],
      },
    ];

    const res = extractAssistantAnswer(items);
    expect(res.answer).toBe('Строка 1\nСтрока 2');
    expect(res.summary).toBe(
      'user[text] assistant[reasoning,text] assistant[text,text]',
    );
  });

  it('returns empty answer when no assistant text parts exist', () => {
    const res = extractAssistantAnswer([
      { type: 'user', content: [{ type: 'text', text: 'Привет' }] },
      { info: { role: 'assistant' }, parts: [{ type: 'tool_use' }] },
    ]);
    expect(res.answer).toBe('');
    expect(res.summary).toBe('user[text] assistant[tool_use]');
  });
});

describe('filterFreshItems', () => {
  it('filters by message id (top-level id or info.id) when seenIds is non-empty', () => {
    const items: SessionMessageItem[] = [
      { id: 'old-1', type: 'user' },
      { info: { id: 'old-2', role: 'assistant' } },
      { id: 'new-1', type: 'user' },
      { info: { id: 'new-2', role: 'assistant' } },
    ];
    const seen = new Set(['old-1', 'old-2']);
    const fresh = filterFreshItems(items, seen, 99);
    expect(fresh.map((item) => item.id ?? item.info?.id)).toEqual([
      'new-1',
      'new-2',
    ]);
  });

  it('falls back to baseCount index filtering when seenIds is empty or item has no id', () => {
    const items: SessionMessageItem[] = [
      { type: 'user', content: [{ type: 'text', text: 'q0' }] },
      { type: 'assistant', content: [{ type: 'text', text: 'a0' }] },
      { type: 'user', content: [{ type: 'text', text: 'q1' }] },
      { type: 'assistant', content: [{ type: 'text', text: 'a1' }] },
    ];
    const fresh = filterFreshItems(items, new Set(), 2);
    expect(fresh).toHaveLength(2);
    expect(fresh[0].content?.[0].text).toBe('q1');
    expect(fresh[1].content?.[0].text).toBe('a1');
  });
});

describe('sessionFingerprint', () => {
  const baseSettings: ExtensionSettings = {
    ...DEFAULT_SETTINGS,
    systemPrompt: 'Base prompt',
    contextNotes: '',
    contextProfiles: [
      { id: 'p1', name: 'Конспект 1', content: 'Теория А', updatedAt: 1 },
      { id: 'p2', name: 'Конспект 2', content: 'Теория Б', updatedAt: 2 },
    ],
    activeContextProfileId: 'p1',
    opencodeLocation: '/srv/work',
  };

  it('is deterministic and produces a hex hash', () => {
    const fp1 = sessionFingerprint(
      baseSettings,
      'https://oc.example.com',
      'llamacpp/qwen4-local',
    );
    const fp2 = sessionFingerprint(
      { ...baseSettings, opencodeLocation: '  /srv/work  ' },
      'https://oc.example.com',
      'llamacpp/qwen4-local',
    );
    expect(fp1).toMatch(/^[0-9a-f]+$/);
    expect(fp1).toBe(fp2);
  });

  it('changes when systemPrompt, active context profile, model, location, or baseUrl changes', () => {
    const baseline = sessionFingerprint(
      baseSettings,
      'https://oc.example.com',
      'llamacpp/qwen4-local',
    );

    expect(
      sessionFingerprint(
        { ...baseSettings, systemPrompt: 'Other prompt' },
        'https://oc.example.com',
        'llamacpp/qwen4-local',
      ),
    ).not.toBe(baseline);

    expect(
      sessionFingerprint(
        { ...baseSettings, activeContextProfileId: 'p2' },
        'https://oc.example.com',
        'llamacpp/qwen4-local',
      ),
    ).not.toBe(baseline);

    expect(
      sessionFingerprint(
        baseSettings,
        'https://oc.example.com',
        'llamacpp/other-model',
      ),
    ).not.toBe(baseline);

    expect(
      sessionFingerprint(
        { ...baseSettings, opencodeLocation: '/srv/other' },
        'https://oc.example.com',
        'llamacpp/qwen4-local',
      ),
    ).not.toBe(baseline);

    expect(
      sessionFingerprint(
        baseSettings,
        'https://other.example.com',
        'llamacpp/qwen4-local',
      ),
    ).not.toBe(baseline);
  });
});
