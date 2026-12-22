import { loadSettings } from '../../shared/storage';
import type {
  ChatTurn,
  ExtensionSettings,
  ExtractedImage,
  TraceLogger,
} from '../../shared/types';
import {
  createFetchSignal,
  RequestCancelledError,
  waitWithSignal,
} from '../abort';
import { extractErrorDetail, HttpError, parseJsonResponse } from '../http';
import {
  buildStatelessPrompt,
  extractAssistantAnswer,
  filterFreshItems,
  normalizeBaseUrl,
  toBasicAuth,
  withLocation,
} from './helpers';
import {
  LIVE_SESSION_KEY,
  OPENCODE_BASIC_USER,
  POLL_INTERVAL_MS,
  STABLE_POLLS,
  WAIT_TIMEOUT_MS,
  type LiveSessionRecord,
  type ModelRef,
  type SessionBaseline,
  type SessionMessageItem,
} from './types';

export async function getLiveSession(): Promise<LiveSessionRecord | undefined> {
  try {
    const stored = await browser.storage.local.get(LIVE_SESSION_KEY);
    const rec = stored[LIVE_SESSION_KEY] as LiveSessionRecord | undefined;
    return rec && typeof rec.id === 'string' && rec.id ? rec : undefined;
  } catch {
    return undefined;
  }
}

export async function setLiveSession(
  rec: LiveSessionRecord | undefined,
): Promise<void> {
  try {
    if (rec) {
      await browser.storage.local.set({ [LIVE_SESSION_KEY]: rec });
    } else {
      await browser.storage.local.remove(LIVE_SESSION_KEY);
    }
  } catch {
    // сохранение сессии не должно ломать запрос
  }
}

export async function deleteRemoteSession(
  baseUrl: string,
  sessionId: string,
  headers: Record<string, string>,
): Promise<void> {
  try {
    await fetch(`${baseUrl}/api/session/${sessionId}`, {
      method: 'DELETE',
      headers,
      signal: AbortSignal.timeout(5_000),
    });
  } catch {
    // очистка не должна ломать вызывающий код
  }
}

/**
 * Удалить живую сессию с сервера и из хранилища («Сбросить историю», отмена).
 */
export async function dropLiveSession(): Promise<void> {
  const rec = await getLiveSession();
  if (!rec) {
    return;
  }
  await setLiveSession(undefined);
  try {
    const settings = await loadSettings();
    const base = normalizeBaseUrl(settings.opencodeBaseUrl);
    const token = settings.opencodeToken.trim();
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Authorization: `Basic ${toBasicAuth(OPENCODE_BASIC_USER, token)}`,
    };
    await deleteRemoteSession(base, rec.id, headers);
  } catch {
    // очистка не должна ломать вызывающий код
  }
}

// Очередь сессионных запросов: при переиспользовании два вопроса подряд не
// должны писать в одну сессию параллельно (ответы перепутались бы).
let sessionQueue: Promise<unknown> = Promise.resolve();

export function withSessionQueue<T>(fn: () => Promise<T>): Promise<T> {
  const run = sessionQueue.then(fn, fn);
  sessionQueue = run.catch(() => undefined);
  return run;
}

async function sessionJsonFetch(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<Response> {
  const handle = createFetchSignal(timeoutMs, signal);
  try {
    return await fetch(url, { ...init, signal: handle.signal });
  } catch (err) {
    if (handle.isCancelled()) {
      throw new RequestCancelledError();
    }
    if (
      handle.isTimedOut() ||
      (err instanceof Error && err.name === 'TimeoutError')
    ) {
      throw new Error(
        `Превышено время ожидания ответа от OpenCode (${Math.round(timeoutMs / 1000)} сек).`,
      );
    }
    throw err;
  } finally {
    handle.cleanup();
  }
}

async function readSessionJson(res: Response): Promise<unknown> {
  const text = await res.text();
  if (!res.ok) {
    const detail = extractErrorDetail(text);
    throw new HttpError(
      res.status,
      `Ошибка OpenCode API (HTTP ${res.status})${detail ? `: ${detail}` : ''}`,
    );
  }
  if (!text.trim()) {
    return {};
  }
  return parseJsonResponse<unknown>(text, 'OpenCode API');
}

/**
 * Создаёт сессию OpenCode. Схема сервера строгая, поэтому пробуем от полной
 * формы к простой: location + model + deny-all → без permissions → пустое тело
 * с location в query (как у generate/text).
 */
async function createSession(
  baseUrl: string,
  headers: Record<string, string>,
  dir: string,
  modelRef: ModelRef | null,
  signal?: AbortSignal,
): Promise<string> {
  const full: Record<string, unknown> = { title: 'EDU-helper' };
  if (dir) {
    full.location = { directory: dir };
  }
  if (modelRef) {
    full.model = modelRef;
  }

  const attempts: Array<{ url: string; body: Record<string, unknown> }> = [
    {
      url: `${baseUrl}/api/session`,
      body: {
        ...full,
        permissions: [{ action: '*', resource: '*', effect: 'deny' }],
      },
    },
    { url: `${baseUrl}/api/session`, body: full },
    { url: withLocation(`${baseUrl}/api/session`, dir), body: {} },
  ];

  let lastError: unknown;
  for (const attempt of attempts) {
    try {
      const created = (await readSessionJson(
        await sessionJsonFetch(
          attempt.url,
          { method: 'POST', headers, body: JSON.stringify(attempt.body) },
          30_000,
          signal,
        ),
      )) as { data?: { id?: string } };
      const id = created.data?.id;
      if (id) {
        return id;
      }
    } catch (err) {
      lastError = err;
      if (err instanceof RequestCancelledError || signal?.aborted) {
        throw err;
      }
      // Следующий вариант тела пробует только «сервер не принял форму»
      // (400/422). Сетевая ошибка или таймаут не заставляют крутить все три
      // попытки подряд — сразу поднимаем наружу.
      if (err instanceof HttpError && (err.status === 400 || err.status === 422)) {
        continue;
      }
      throw err;
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error('OpenCode не вернул идентификатор сессии.');
}

async function readSessionMessages(
  baseUrl: string,
  sessionId: string,
  headers: Record<string, string>,
  signal?: AbortSignal,
): Promise<SessionMessageItem[]> {
  const res = (await readSessionJson(
    await sessionJsonFetch(
      `${baseUrl}/api/session/${sessionId}/message`,
      { method: 'GET', headers },
      30_000,
      signal,
    ),
  )) as { data?: SessionMessageItem[] };
  return Array.isArray(res.data) ? res.data : [];
}

async function setSessionModel(
  baseUrl: string,
  sessionId: string,
  headers: Record<string, string>,
  modelRef: ModelRef | null,
  signal?: AbortSignal,
): Promise<void> {
  if (!modelRef) {
    return;
  }
  await readSessionJson(
    await sessionJsonFetch(
      `${baseUrl}/api/session/${sessionId}/model`,
      { method: 'POST', headers, body: JSON.stringify({ model: modelRef }) },
      30_000,
      signal,
    ),
  );
}

async function sendSessionPrompt(
  baseUrl: string,
  sessionId: string,
  headers: Record<string, string>,
  text: string,
  images: ExtractedImage[],
  signal?: AbortSignal,
): Promise<void> {
  await readSessionJson(
    await sessionJsonFetch(
      `${baseUrl}/api/session/${sessionId}/prompt`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          text,
          files: images.map((img, i) => {
            const mime = img.mimeType || 'image/png';
            return {
              uri: `data:${mime};base64,${img.base64}`,
              name: `screenshot-${i + 1}.${mime.split('/')[1] || 'png'}`,
            };
          }),
        }),
      },
      60_000,
      signal,
    ),
  );
}

/**
 * Базовая точка до нового промпта: на переиспользованной сессии /wait
 * может вернуться сразу (сессия уже idle), и извлечение иначе возьмёт
 * старый последний ответ ассистента.
 */
async function readSessionBaseline(
  baseUrl: string,
  sessionId: string,
  headers: Record<string, string>,
  signal?: AbortSignal,
): Promise<SessionBaseline> {
  const seenIds = new Set<string>();
  try {
    const pre = await readSessionMessages(baseUrl, sessionId, headers, signal);
    for (const item of pre) {
      const msgId = item.id ?? item.info?.id;
      if (msgId) {
        seenIds.add(msgId);
      }
    }
    return { baseCount: pre.length, seenIds };
  } catch (err) {
    if (err instanceof RequestCancelledError || signal?.aborted) {
      throw err;
    }
    return { baseCount: 0, seenIds };
  }
}

interface WaitForSessionAnswerParams {
  baseUrl: string;
  sessionId: string;
  headers: Record<string, string>;
  baseline: SessionBaseline;
  signal?: AbortSignal;
}

/**
 * Ждём ответ: /wait и опрос сообщений идут параллельно, побеждает тот, кто
 * первым даст результат. Так «модель ответила, а /wait не вернулся» больше не
 * вешает расширение.
 */
async function waitForSessionAnswer({
  baseUrl,
  sessionId,
  headers,
  baseline,
  signal,
}: WaitForSessionAnswerParams): Promise<string> {
  const stop = new AbortController();
  const onOuterAbort = (): void => stop.abort();
  signal?.addEventListener('abort', onOuterAbort, { once: true });
  let lastSummary = '';

  try {
    const waitPromise = (async (): Promise<string | null> => {
      const handle = createFetchSignal(WAIT_TIMEOUT_MS, stop.signal);
      try {
        const waited = await fetch(
          `${baseUrl}/api/experimental/session/${sessionId}/wait`,
          { method: 'POST', headers, signal: handle.signal },
        );
        if (!waited.ok && waited.status !== 204) {
          const text = await waited.text();
          const detail = extractErrorDetail(text);
          throw new Error(
            `Ошибка ожидания сессии OpenCode (HTTP ${waited.status})${
              detail ? `: ${detail}` : ''
            }`,
          );
        }
      } catch (err) {
        if (handle.isTimedOut() || stop.signal.aborted) {
          return null; // дальше решает опрос / итоговое чтение
        }
        throw err;
      } finally {
        handle.cleanup();
      }

      if (stop.signal.aborted) {
        return null;
      }

      try {
        const items = await readSessionMessages(
          baseUrl,
          sessionId,
          headers,
          stop.signal,
        );
        const { answer, summary } = extractAssistantAnswer(
          filterFreshItems(items, baseline.seenIds, baseline.baseCount),
        );
        lastSummary = summary;
        // /wait возвращается, когда сессия idle, т.е. после завершения
        // генерации, поэтому ответ полный и лишнее ожидание не нужно.
        return answer || null;
      } catch (err) {
        if (stop.signal.aborted) {
          return null;
        }
        throw err;
      }
    })();

    const pollPromise = (async (): Promise<string | null> => {
      const deadline = Date.now() + WAIT_TIMEOUT_MS;
      let prev = '';
      let stable = 0;
      while (Date.now() < deadline && !stop.signal.aborted) {
        await waitWithSignal(POLL_INTERVAL_MS, stop.signal).catch(
          () => undefined,
        );
        if (stop.signal.aborted) {
          return null;
        }
        try {
          const items = await readSessionMessages(
            baseUrl,
            sessionId,
            headers,
            stop.signal,
          );
          const { answer, summary } = extractAssistantAnswer(
            filterFreshItems(items, baseline.seenIds, baseline.baseCount),
          );
          lastSummary = summary;
          if (answer && answer === prev) {
            stable += 1;
            if (stable >= STABLE_POLLS) {
              return answer;
            }
          } else {
            prev = answer;
            stable = 0;
          }
        } catch {
          // единичный сбой опроса не критичен
        }
      }
      return null;
    })();

    const first = await Promise.race([
      waitPromise.then((r) => (r ? r : pollPromise)),
      pollPromise.then((r) => (r ? r : waitPromise)),
    ]);
    stop.abort();

    if (signal?.aborted) {
      throw new RequestCancelledError();
    }
    if (first && first.trim()) {
      return first.trim();
    }
    throw new Error(
      `OpenCode не вернул ответ за ${WAIT_TIMEOUT_MS / 1000} сек. Сообщения сессии: ${
        lastSummary || 'нет'
      }. Проверьте в TUI, нет ли вызова инструмента или запроса разрешения.`,
    );
  } finally {
    stop.abort();
    signal?.removeEventListener('abort', onOuterAbort);
  }
}

export interface AskViaSessionParams {
  baseUrl: string;
  promptText: string;
  settings: ExtensionSettings;
  history: ChatTurn[];
  images: ExtractedImage[];
  modelRef: ModelRef | null;
  location: string;
  headers: Record<string, string>;
  keepSession: boolean;
  live: LiveSessionRecord | undefined;
  fp: string;
  signal?: AbortSignal;
  trace?: TraceLogger;
}

/**
 * Сессионный путь: generate/text не принимает картинки, поэтому скриншоты
 * уходят через сессию с data-URL вложением. Сессия создаётся с запретом
 * всех инструментов (иначе агент из agent-work с AGENTS.md/скиллами может
 * уйти в tool-цикл или встать на запросе разрешения, который некому
 * подтвердить). При галочке «Продолжать сессию» сессия не удаляется после
 * запроса и переиспользуется: большой контекст не обрабатывается заново под
 * каждый вопрос.
 */
export async function askViaSession({
  baseUrl,
  promptText,
  settings,
  history,
  images,
  modelRef,
  location,
  headers,
  keepSession,
  live,
  fp,
  signal,
  trace,
}: AskViaSessionParams): Promise<string> {
  const dir = location.trim();

  // Переиспользуем только если отпечаток контекста совпадает и есть запас по
  // ротации; иначе удаляем старую сессию и создаём новую.
  // Ротация: после N вопросов (настройка, 0 — не сбрасывать) создаём новую
  // сессию, чтобы контекст не рос бесконечно.
  const maxQuestions = settings.opencodeSessionRotation;
  let sessionId: string | undefined = live?.id;
  if (
    sessionId &&
    live &&
    (live.fp !== fp || (maxQuestions > 0 && live.count >= maxQuestions))
  ) {
    await deleteRemoteSession(baseUrl, sessionId, headers);
    sessionId = undefined;
  }

  let reused = Boolean(sessionId);
  // Новая сессия получает полный промпт (система + история + вопрос),
  // у переиспользованной контекст уже есть — шлём только вопрос.
  let prompt = reused
    ? promptText
    : buildStatelessPrompt(promptText, settings, history);
  // Счётчик вопросов: у новой сессии всегда 1, у переиспользованной — старый+1.
  // Иначе после ротации счётчик переносится и сессия ротируется каждый запрос.
  let count = reused ? (live?.count ?? 0) + 1 : 1;

  if (!sessionId) {
    sessionId = await createSession(baseUrl, headers, dir, modelRef, signal);
    trace?.(
      'opencode',
      `session ${sessionId} model=${modelRef ? `${modelRef.providerID}/${modelRef.id}` : 'default'} images=${images.length}`,
    );
  } else {
    trace?.('opencode', `reuse session ${sessionId} images=${images.length}`);
  }

  let promptSent = false;
  try {
    let baseline = await readSessionBaseline(
      baseUrl,
      sessionId,
      headers,
      signal,
    );

    // Модель и промпт. На пропавшей сессии любой шаг падает с 404/410 —
    // пересоздаём сессию и пересылаем полный промпт.
    try {
      await setSessionModel(baseUrl, sessionId, headers, modelRef, signal);
      promptSent = true;
      await sendSessionPrompt(
        baseUrl,
        sessionId,
        headers,
        prompt,
        images,
        signal,
      );
    } catch (err) {
      if (
        reused &&
        err instanceof HttpError &&
        (err.status === 404 || err.status === 410)
      ) {
        promptSent = false;
        sessionId = await createSession(baseUrl, headers, dir, modelRef, signal);
        reused = false;
        prompt = buildStatelessPrompt(promptText, settings, history);
        count = 1;
        baseline = await readSessionBaseline(
          baseUrl,
          sessionId,
          headers,
          signal,
        );
        await setSessionModel(baseUrl, sessionId, headers, modelRef, signal);
        promptSent = true;
        await sendSessionPrompt(
          baseUrl,
          sessionId,
          headers,
          prompt,
          images,
          signal,
        );
      } else {
        throw err;
      }
    }
    trace?.('opencode', 'prompt sent, waiting for answer');

    const answer = await waitForSessionAnswer({
      baseUrl,
      sessionId,
      headers,
      baseline,
      signal,
    });
    trace?.('opencode', `answer ${answer.length} chars`);

    // Успех: при галочке сохраняем сессию (отпечаток + счётчик),
    // иначе удаляем временную.
    if (keepSession) {
      await setLiveSession({ id: sessionId, fp, count });
    } else {
      await deleteRemoteSession(baseUrl, sessionId, headers);
    }
    return answer;
  } catch (err) {
    if (keepSession) {
      // Отмена или сбой/таймаут уже после отправки промпта: удаляем сессию
      // (OpenCode остановит генерацию) и сбрасываем id, иначе следующий вопрос
      // попадёт в подвисшую или догенерирующую сессию.
      if (err instanceof RequestCancelledError || signal?.aborted || promptSent) {
        await deleteRemoteSession(baseUrl, sessionId, headers);
        await setLiveSession(undefined);
      } else if (!reused) {
        // Ошибка до отправки промпта на новой сессии: удаляем сироту.
        await deleteRemoteSession(baseUrl, sessionId, headers);
      }
    } else {
      // Без галочки сессия временная: удаляем при любой ошибке, таймауте и отмене.
      await deleteRemoteSession(baseUrl, sessionId, headers);
    }
    throw err;
  }
}
