import type { ChatTurn } from '../shared/types';

const HISTORY_SESSION_KEY = 'edu_helper_question_history';

interface SessionStorageArea {
  get(keys: string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(keys: string): Promise<void>;
}

let inMemoryHistory: ChatTurn[] = [];
let historyQueue: Promise<unknown> = Promise.resolve();

function withHistoryLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = historyQueue.then(fn, fn);
  historyQueue = run.catch(() => undefined);
  return run;
}

function getSessionStorage(): SessionStorageArea | null {
  try {
    const storage = (
      globalThis as { browser?: { storage?: { session?: SessionStorageArea } } }
    ).browser?.storage?.session;
    if (
      storage &&
      typeof storage.get === 'function' &&
      typeof storage.set === 'function' &&
      typeof storage.remove === 'function'
    ) {
      return storage;
    }
  } catch {
    // Fallback to in-memory history
  }
  return null;
}

function sanitizeHistory(raw: unknown): ChatTurn[] {
  if (!Array.isArray(raw)) return [];
  const valid: ChatTurn[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const candidate = item as Partial<ChatTurn>;
    if (
      typeof candidate.user === 'string' &&
      typeof candidate.assistant === 'string'
    ) {
      valid.push({ user: candidate.user, assistant: candidate.assistant });
    }
  }
  return valid;
}

async function readHistory(): Promise<ChatTurn[]> {
  const session = getSessionStorage();
  if (!session) {
    return [...inMemoryHistory];
  }
  try {
    const stored = await session.get(HISTORY_SESSION_KEY);
    const parsed = sanitizeHistory(stored[HISTORY_SESSION_KEY]);
    inMemoryHistory = parsed;
    return [...parsed];
  } catch {
    return [...inMemoryHistory];
  }
}

async function writeHistory(turns: ChatTurn[]): Promise<void> {
  inMemoryHistory = [...turns];
  const session = getSessionStorage();
  if (!session) return;
  try {
    if (turns.length === 0) {
      await session.remove(HISTORY_SESSION_KEY);
    } else {
      await session.set({ [HISTORY_SESSION_KEY]: turns });
    }
  } catch {
    // Keep in-memory copy as fallback
  }
}

/**
 * Returns the active question history for the next request, resetting it if
 * history is disabled (windowSize <= 0) or has reached the configured window cap.
 */
export function getHistoryForRequest(
  windowSize: number,
): Promise<ChatTurn[]> {
  return withHistoryLock(async () => {
    if (windowSize <= 0) {
      await writeHistory([]);
      return [];
    }
    const current = await readHistory();
    if (current.length >= windowSize) {
      await writeHistory([]);
      return [];
    }
    return current;
  });
}

export function appendHistoryTurn(
  turn: ChatTurn,
  windowSize: number,
): Promise<void> {
  if (windowSize <= 0) return Promise.resolve();
  return withHistoryLock(async () => {
    const current = await readHistory();
    const next = current.length >= windowSize ? [turn] : [...current, turn];
    await writeHistory(next);
  });
}

export function clearQuestionHistory(): Promise<number> {
  return withHistoryLock(async () => {
    const current = await readHistory();
    const count = current.length;
    await writeHistory([]);
    return count;
  });
}
