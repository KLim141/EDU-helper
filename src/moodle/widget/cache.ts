import { fnv1aHash } from '../../shared/hash';
import { isProviderId } from '../../shared/settings';
import type { ChatTurn, ProviderId } from '../../shared/types';

export interface CachedAnswer {
  answer: string;
  provider: ProviderId;
  model: string;
  modeTag?: string;
  localTurns: ChatTurn[];
  savedAt: number;
}

const SESSION_CACHE_PREFIX = 'edu_helper_ans_v1:';
const SESSION_CACHE_MAX_ENTRIES = 60;

function resolveStorage(storage?: Storage): Storage | null {
  if (storage) return storage;
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function sanitizeTurns(raw: unknown): ChatTurn[] {
  if (!Array.isArray(raw)) return [];
  const turns: ChatTurn[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const candidate = item as Partial<ChatTurn>;
    if (
      typeof candidate.user === 'string' &&
      typeof candidate.assistant === 'string'
    ) {
      turns.push({ user: candidate.user, assistant: candidate.assistant });
    }
  }
  return turns;
}

export function buildQuestionCacheKey(
  queEl: HTMLElement,
  scope: HTMLElement | null,
  anchorIndex: number,
): string {
  const params = new URLSearchParams(window.location.search);
  const attempt = params.get('attempt') ?? '';
  const cmid = params.get('cmid') ?? params.get('id') ?? '';
  const pageScope = `${window.location.pathname}|a=${attempt}|c=${cmid}`;

  const rawId = queEl.id?.trim();
  if (rawId) {
    return `${SESSION_CACHE_PREFIX}${pageScope}|id=${rawId}|i=${anchorIndex}`;
  }

  const textSample =
    (scope ?? queEl).textContent?.replace(/\s+/g, ' ').trim().slice(0, 400) ??
    '';
  return `${SESSION_CACHE_PREFIX}${pageScope}|h=${fnv1aHash(textSample, 36)}|i=${anchorIndex}`;
}

export function loadCachedAnswer(
  cacheKey: string,
  storage?: Storage,
): CachedAnswer | null {
  try {
    const store = resolveStorage(storage);
    if (!store) return null;

    const raw = store.getItem(cacheKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedAnswer>;
    if (
      typeof parsed.answer !== 'string' ||
      !parsed.answer.trim() ||
      !isProviderId(parsed.provider) ||
      typeof parsed.model !== 'string'
    ) {
      return null;
    }

    return {
      answer: parsed.answer,
      provider: parsed.provider,
      model: parsed.model,
      modeTag: typeof parsed.modeTag === 'string' ? parsed.modeTag : undefined,
      localTurns: sanitizeTurns(parsed.localTurns),
      savedAt: typeof parsed.savedAt === 'number' ? parsed.savedAt : Date.now(),
    };
  } catch {
    return null;
  }
}

export function saveCachedAnswer(
  cacheKey: string,
  entry: CachedAnswer,
  storage?: Storage,
): void {
  try {
    const store = resolveStorage(storage);
    if (!store) return;

    const existingKeys: Array<{ key: string; savedAt: number }> = [];
    for (let i = 0; i < store.length; i += 1) {
      const k = store.key(i);
      if (!k || !k.startsWith(SESSION_CACHE_PREFIX) || k === cacheKey) continue;
      let savedAt = 0;
      try {
        const parsed = JSON.parse(store.getItem(k) ?? '') as {
          savedAt?: number;
        };
        if (typeof parsed.savedAt === 'number') savedAt = parsed.savedAt;
      } catch {
        // Ignore corrupt entry
      }
      existingKeys.push({ key: k, savedAt });
    }

    if (existingKeys.length >= SESSION_CACHE_MAX_ENTRIES) {
      existingKeys.sort((a, b) => a.savedAt - b.savedAt);
      const toEvict = existingKeys.length - SESSION_CACHE_MAX_ENTRIES + 1;
      for (let i = 0; i < toEvict; i += 1) {
        store.removeItem(existingKeys[i].key);
      }
    }

    store.setItem(cacheKey, JSON.stringify(entry));
  } catch {
    // sessionStorage unavailable or quota exceeded
  }
}
