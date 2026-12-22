import { describe, expect, it } from 'vitest';
import {
  buildQuestionCacheKey,
  loadCachedAnswer,
  saveCachedAnswer,
  type CachedAnswer,
} from '../src/moodle/widget/cache';

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
  };
}

describe('widget session cache', () => {
  it('saves and loads a valid cached answer and sanitizes localTurns', () => {
    const store = createMemoryStorage();
    const key = 'edu_helper_ans_v1:q1';
    const entry: CachedAnswer = {
      answer: 'Ответ: 42',
      provider: 'gemini',
      model: 'gemini-3.5-flash-lite',
      modeTag: 'HIGH',
      localTurns: [{ user: 'q', assistant: 'a' }],
      savedAt: 1000,
    };

    saveCachedAnswer(key, entry, store);
    expect(loadCachedAnswer(key, store)).toEqual(entry);
  });

  it('rejects corrupt JSON or invalid provider ids safely', () => {
    const store = createMemoryStorage();
    store.setItem('edu_helper_ans_v1:bad-json', '{broken');
    store.setItem(
      'edu_helper_ans_v1:bad-provider',
      JSON.stringify({ answer: 'ok', provider: 'unknown', model: 'm' }),
    );
    store.setItem(
      'edu_helper_ans_v1:empty-ans',
      JSON.stringify({ answer: '   ', provider: 'gemini', model: 'm' }),
    );

    expect(loadCachedAnswer('edu_helper_ans_v1:bad-json', store)).toBeNull();
    expect(loadCachedAnswer('edu_helper_ans_v1:bad-provider', store)).toBeNull();
    expect(loadCachedAnswer('edu_helper_ans_v1:empty-ans', store)).toBeNull();
  });

  it('evicts oldest entries once cache exceeds 60 items without touching unrelated keys', () => {
    const store = createMemoryStorage();
    store.setItem('unrelated_app_key', 'keep-me');

    for (let i = 0; i < 65; i += 1) {
      saveCachedAnswer(
        `edu_helper_ans_v1:k${i}`,
        {
          answer: `ans-${i}`,
          provider: 'gemini',
          model: 'm',
          localTurns: [],
          savedAt: i + 1,
        },
        store,
      );
    }

    expect(store.getItem('unrelated_app_key')).toBe('keep-me');
    // Oldest 5 entries (k0..k4) should be evicted, newest 60 (k5..k64) kept
    expect(loadCachedAnswer('edu_helper_ans_v1:k0', store)).toBeNull();
    expect(loadCachedAnswer('edu_helper_ans_v1:k4', store)).toBeNull();
    expect(loadCachedAnswer('edu_helper_ans_v1:k5', store)?.answer).toBe('ans-5');
    expect(loadCachedAnswer('edu_helper_ans_v1:k64', store)?.answer).toBe('ans-64');
  });

  it('builds stable cache keys using element id or FNV-1a text hash fallback', () => {
    const withId = document.createElement('div');
    withId.id = 'question-42-1';
    const keyWithId = buildQuestionCacheKey(withId, null, 0);
    expect(keyWithId).toContain('|id=question-42-1|i=0');

    const noId = document.createElement('div');
    noId.textContent = '  Найдите   предел  ';
    const key1 = buildQuestionCacheKey(noId, null, 1);
    const key2 = buildQuestionCacheKey(noId, null, 1);
    expect(key1).toBe(key2);
    expect(key1).toContain('|h=');
    expect(key1).toContain('|i=1');
  });
});
