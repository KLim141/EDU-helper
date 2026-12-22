export interface ModelRef {
  id: string;
  providerID: string;
}

export interface SessionMessagePart {
  type?: string;
  text?: string;
}

export interface SessionMessageItem {
  id?: string;
  type?: string;
  info?: { id?: string; role?: string };
  content?: SessionMessagePart[];
  parts?: SessionMessagePart[];
}

export interface LiveSessionRecord {
  id: string;
  fp: string;
  count: number;
}

export interface OpenCodeGenerateResponse {
  data?: {
    text?: string;
  };
}

export interface SessionBaseline {
  baseCount: number;
  seenIds: Set<string>;
}

/** Сервер OpenCode ожидает HTTP Basic с фиксированным именем пользователя. */
export const OPENCODE_BASIC_USER = 'opencode';
export const GENERATE_PATH = '/api/experimental/generate/text';

/**
 * Живая сессия OpenCode между запросами (галочка «Продолжать сессию» в
 * popup). Хранится в browser.storage.local, чтобы пережить перезапуск
 * background-воркера. Вместе с id хранятся отпечаток контекста и счётчик
 * вопросов для ротации.
 */
export const LIVE_SESSION_KEY = 'opencodeLiveSession';

export const WAIT_TIMEOUT_MS = 90_000;
export const POLL_INTERVAL_MS = 2_000;

/**
 * Ответ считается готовым, если текст ассистента не меняется столько
 * опросов подряд. 8 опросов × 2 с = 16 с запаса: reasoning-модель может
 * «думать» между блоками текста дольше прежних 6 с и не обрываться раньше.
 */
export const STABLE_POLLS = 8;
