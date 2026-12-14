import {
  createFetchSignal,
  RequestCancelledError,
  waitWithSignal,
} from './abort';
import { buildEffectiveSystemPrompt } from '../shared/prompt';
import { traceProvider } from '../shared/trace';
import type {
  AskAiSuccessResponse,
  ChatTurn,
  ExtensionSettings,
  ParsedQuestion,
} from '../shared/types';

interface OpenCodeGenerateResponse {
  data?: {
    text?: string;
  };
}

// Сервер OpenCode ожидает HTTP Basic с фиксированным именем пользователя.
const OPENCODE_BASIC_USER = 'opencode';
const GENERATE_PATH = '/api/experimental/generate/text';

// Ошибка HTTP с кодом статуса: нужна, чтобы отличать «сервер не принял тело»
// (400/422 → пробуем следующий вариант) от сетевой ошибки / таймаута.
class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
  }
}

function toBasicAuth(user: string, pass: string): string {
  const bytes = new TextEncoder().encode(`${user}:${pass}`);
  let binary = '';
  for (const b of bytes) {
    binary += String.fromCharCode(b);
  }
  return btoa(binary);
}

// Корень API без хвоста эндпоинта: и generate/text, и сессионные роуты
// строятся от одного базового адреса.
function normalizeBaseUrl(rawBaseUrl: string): string {
  const trimmed = rawBaseUrl.trim().replace(/\/+$/, '');
  if (!trimmed) {
    throw new Error(
      'Не указан Base URL для провайдера OpenCode. Укажите адрес сервера в настройках расширения.',
    );
  }
  if (trimmed.endsWith(GENERATE_PATH)) {
    return trimmed.slice(0, -GENERATE_PATH.length);
  }
  return trimmed;
}

// Провайдер llamacpp объявлен в проектной локации, а не в дефолтной, поэтому
// локация передаётся=query-параметром location[directory].
function withLocation(endpoint: string, rawDirectory: string): string {
  const dir = rawDirectory.trim();
  if (!dir) {
    return endpoint;
  }
  const sep = endpoint.includes('?') ? '&' : '?';
  return `${endpoint}${sep}location%5Bdirectory%5D=${encodeURIComponent(dir)}`;
}

// Модель задаётся строкой "providerID/modelID" (например opencode/deepseek-v4.1-flash-free).
function parseModelRef(
  rawModel: string,
): { id: string; providerID: string } | null {
  const model = rawModel.trim();
  if (!model) {
    return null;
  }
  const slash = model.lastIndexOf('/');
  if (slash > 0 && slash < model.length - 1) {
    return {
      providerID: model.slice(0, slash),
      id: model.slice(slash + 1),
    };
  }
  return { providerID: OPENCODE_BASIC_USER, id: model };
}

function extractErrorDetail(rawText: string): string {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return '';
  }
  try {
    const parsed = JSON.parse(trimmed) as {
      message?: string;
      error?: string;
    };
    const msg = parsed.message ?? parsed.error;
    if (typeof msg === 'string' && msg.trim()) {
      return msg.trim().slice(0, 260);
    }
  } catch {
    // Non-JSON response body
  }
  return trimmed.slice(0, 260);
}

// Эндпоинт generate/text стейтлес и принимает одну строку prompt,
// поэтому системный промпт, история и вопрос склеиваются в один текст.
function buildPrompt(
  promptText: string,
  settings: ExtensionSettings,
  history: ChatTurn[],
): string {
  const parts: string[] = [];
  const systemPrompt = buildEffectiveSystemPrompt(settings);
  if (systemPrompt) {
    parts.push(systemPrompt);
  }
  for (const turn of history) {
    parts.push(`Вопрос: ${turn.user}\nОтвет: ${turn.assistant}`);
  }
  parts.push(promptText);
  return parts.join('\n\n');
}

interface SessionMessagePart {
  type?: string;
  text?: string;
}

interface SessionMessageItem {
  id?: string;
  type?: string;
  info?: { role?: string };
  content?: SessionMessagePart[];
  parts?: SessionMessagePart[];
}

const WAIT_TIMEOUT_MS = 90_000;
const POLL_INTERVAL_MS = 2_000;
// Ответ считается готовым, если текст ассистента не меняется столько
// опросов подряд. 8 опросов × 2 с = 16 с запаса: reasoning-модель может
// «думать» между блоками текста дольше прежних 6 с и не обрываться раньше.
const STABLE_POLLS = 8;

function extractAssistantAnswer(items: SessionMessageItem[]): {
  answer: string;
  summary: string;
} {
  let answer = '';
  const summary: string[] = [];
  for (const item of items) {
    const role = item.type ?? item.info?.role ?? '?';
    const parts = item.content ?? item.parts ?? [];
    summary.push(`${role}[${parts.map((p) => p.type ?? '?').join(',')}]`);
    if (item.type !== 'assistant' && item.info?.role !== 'assistant') {
      continue;
    }
    const texts = parts
      .filter((p) => p.type === 'text' && typeof p.text === 'string')
      .map((p) => p.text as string);
    if (texts.join('').trim()) {
      answer = texts.join('\n');
    }
  }
  return { answer: answer.trim(), summary: summary.join(' ') };
}

// Живая сессия OpenCode между запросами (галочка «Продолжать сессию» в
// popup). Хранится в browser.storage.local, чтобы пережить перезапуск
// background-воркера.
const LIVE_SESSION_KEY = 'opencodeLiveSessionId';

async function getLiveSessionId(): Promise<string | undefined> {
  try {
    const stored = await browser.storage.local.get(LIVE_SESSION_KEY);
    const id = stored[LIVE_SESSION_KEY];
    return typeof id === 'string' && id.trim() ? id : undefined;
  } catch {
    return undefined;
  }
}

async function setLiveSessionId(id: string | undefined): Promise<void> {
  try {
    if (id) {
      await browser.storage.local.set({ [LIVE_SESSION_KEY]: id });
    } else {
      await browser.storage.local.remove(LIVE_SESSION_KEY);
    }
  } catch {
    // сохранение сессии не должно ломать запрос
  }
}

// Сессионный путь: generate/text не принимает картинки, поэтому скриншоты
// уходят через сессию с data-URL вложением. Сессия создаётся с запретом
// всех инструментов (иначе агент из agent-work с AGENTS.md/скиллами может
// уйти в tool-цикл или встать на запросе разрешения, который некому
// подтвердить). Ожидание — гонка между /wait и опросом сообщений.
// При галочке «Продолжать сессию» сессия не удаляется после запроса и
// переиспользуется: большой контекст не обрабатывается заново под каждый
// вопрос.
async function askOpenCodeWithImages(
  baseUrl: string,
  promptText: string,
  settings: ExtensionSettings,
  history: ChatTurn[],
  images: { mimeType: string; base64: string }[],
  modelRef: { id: string; providerID: string } | null,
  location: string,
  headers: Record<string, string>,
  keepSession: boolean,
  liveSessionId: string | undefined,
  signal?: AbortSignal,
): Promise<string> {
  const jsonFetch = async (
    url: string,
    init: RequestInit,
    timeoutMs: number,
    sig?: AbortSignal,
  ): Promise<Response> => {
    const handle = createFetchSignal(timeoutMs, sig ?? signal);
    try {
      return await fetch(url, { ...init, signal: handle.signal });
    } finally {
      handle.cleanup();
    }
  };

  const readJson = async (res: Response): Promise<unknown> => {
    const text = await res.text();
    if (!res.ok) {
      throw new HttpError(
        res.status,
        `Ошибка OpenCode API (HTTP ${res.status})${
          extractErrorDetail(text) ? `: ${extractErrorDetail(text)}` : ''
        }`,
      );
    }
    if (!text.trim()) {
      return {};
    }
    try {
      return JSON.parse(text);
    } catch {
      throw new Error('OpenCode API вернул некорректный JSON-ответ.');
    }
  };

  // 1. Сессия: живая (переиспользование) или новая временная. Схема сервера
  // строгая, поэтому пробуем от полной формы к простой: location + model +
  // deny-all → без permissions → пустое тело с location в query (как у
  // generate/text).
  const dir = location.trim();
  const createSession = async (): Promise<string> => {
    const full: Record<string, unknown> = { title: 'EDU-helper' };
    if (dir) {
      full.location = { directory: dir };
    }
    if (modelRef) {
      full.model = modelRef;
    }
    const attempts: { url: string; body: Record<string, unknown> }[] = [
      {
        url: `${baseUrl}/api/session`,
        body: { ...full, permissions: [{ action: '*', resource: '*', effect: 'deny' }] },
      },
      { url: `${baseUrl}/api/session`, body: full },
      { url: withLocation(`${baseUrl}/api/session`, dir), body: {} },
    ];
    let lastError: unknown;
    for (const attempt of attempts) {
      try {
        const created = (await readJson(
          await jsonFetch(
            attempt.url,
            { method: 'POST', headers, body: JSON.stringify(attempt.body) },
            30_000,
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
  };

  let reused = Boolean(liveSessionId);
  let sessionId = liveSessionId;
  if (!sessionId) {
    sessionId = await createSession();
    void traceProvider(
      'opencode',
      `session ${sessionId} model=${modelRef ? `${modelRef.providerID}/${modelRef.id}` : 'default'} images=${images.length}`,
    );
  } else {
    void traceProvider(
      'opencode',
      `reuse session ${sessionId} images=${images.length}`,
    );
  }
  // Новая сессия получает полный промпт (система + история + вопрос),
  // у переиспользованной контекст уже есть — шлём только вопрос.
  let prompt = reused ? promptText : buildPrompt(promptText, settings, history);

  const messagesUrl = `${baseUrl}/api/session/${sessionId}/message`;
  const readMessages = async (sig?: AbortSignal): Promise<SessionMessageItem[]> => {
    const res = (await readJson(
      await jsonFetch(messagesUrl, { method: 'GET', headers }, 30_000, sig),
    )) as { data?: SessionMessageItem[] };
    return Array.isArray(res.data) ? res.data : [];
  };

  try {
    // 2. Фиксируем модель из настроек расширения.
    if (modelRef) {
      await readJson(
        await jsonFetch(
          `${baseUrl}/api/session/${sessionId}/model`,
          { method: 'POST', headers, body: JSON.stringify({ model: modelRef }) },
          30_000,
        ),
      );
    }

    // 3. Промпт с картинками (data-URL как uri вложения). Если переиспользуемая
    // сессия к этому моменту пропала с сервера (404/410), создаём новую и
    // пересылаем полный промпт.
    const sendPrompt = async (id: string, text: string): Promise<void> => {
      await readJson(
        await jsonFetch(
          `${baseUrl}/api/session/${id}/prompt`,
          {
            method: 'POST',
            headers,
            body: JSON.stringify({
              text,
              files: images.map((img, i) => ({
                uri: `data:${img.mimeType};base64,${img.base64}`,
                name: `screenshot-${i + 1}.${img.mimeType.split('/')[1] || 'png'}`,
              })),
            }),
          },
          60_000,
        ),
      );
    };
    // Базовая точка до нового промпта: на переиспользованной сессии /wait
    // может вернуться сразу (сессия уже idle), и извлечение иначе возьмёт
    // старый последний ответ ассистента. Отбрасываем сообщения, которые были
    // в сессии до промпта (по id, с фолбэком на позицию).
    let baseCount = 0;
    const seenIds = new Set<string>();
    try {
      const pre = await readMessages(signal);
      baseCount = pre.length;
      for (const item of pre) {
        if (item.id) {
          seenIds.add(item.id);
        }
      }
    } catch {
      baseCount = 0;
    }
    const freshItems = (items: SessionMessageItem[]): SessionMessageItem[] =>
      seenIds.size > 0
        ? items.filter((item) => !item.id || !seenIds.has(item.id))
        : items.slice(baseCount);

    try {
      await sendPrompt(sessionId, prompt);
    } catch (err) {
      if (
        reused &&
        err instanceof HttpError &&
        (err.status === 404 || err.status === 410)
      ) {
        reused = false;
        void setLiveSessionId(undefined);
        sessionId = await createSession();
        prompt = buildPrompt(promptText, settings, history);
        baseCount = 0;
        await sendPrompt(sessionId, prompt);
      } else {
        throw err;
      }
    }
    void traceProvider('opencode', 'prompt sent, waiting for answer');

    // 4. Ждём ответ: /wait и опрос сообщений идут параллельно, побеждает
    // тот, кто первым даст результат. Так «модель ответила, а /wait не
    // вернулся» больше не вешает расширение.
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
            throw new Error(
              `Ошибка ожидания сессии OpenCode (HTTP ${waited.status})${
                extractErrorDetail(text) ? `: ${extractErrorDetail(text)}` : ''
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
        const { answer, summary } = extractAssistantAnswer(freshItems(await readMessages(stop.signal)));
        lastSummary = summary;
        return answer || null;
      })();

      const pollPromise = (async (): Promise<string | null> => {
        const deadline = Date.now() + WAIT_TIMEOUT_MS;
        let prev = '';
        let stable = 0;
        while (Date.now() < deadline && !stop.signal.aborted) {
          await waitWithSignal(POLL_INTERVAL_MS, stop.signal).catch(() => undefined);
          if (stop.signal.aborted) {
            return null;
          }
          try {
            const { answer, summary } = extractAssistantAnswer(freshItems(await readMessages(stop.signal)));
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
        void traceProvider('opencode', `answer ${first.trim().length} chars`);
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
  } finally {
    if (keepSession) {
      // 5a. Оставляем сессию жить для следующего запроса.
      void setLiveSessionId(sessionId);
    } else {
      // 5b. Убираем временную сессию (если она ещё работает — OpenCode
      // остановит). Короткий таймаут: если сервер подвис, очистка не
      // блокирует возврат ответа.
      try {
        await fetch(`${baseUrl}/api/session/${sessionId}`, {
          method: 'DELETE',
          headers,
          signal: AbortSignal.timeout(5_000),
        });
      } catch {
        // очистка не должна ломать ответ
      }
    }
  }
}

export async function askOpenCode(
  question: ParsedQuestion,
  promptText: string,
  settings: ExtensionSettings,
  history: ChatTurn[] = [],
  signal?: AbortSignal,
): Promise<AskAiSuccessResponse> {
  const base = normalizeBaseUrl(settings.opencodeBaseUrl);
  const token = settings.opencodeToken.trim();
  if (!token) {
    throw new Error(
      'Не указан токен (пароль) для провайдера OpenCode. Вставьте его в настройках расширения.',
    );
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Basic ${toBasicAuth(OPENCODE_BASIC_USER, token)}`,
  };

  const modelRef = parseModelRef(settings.opencodeModel);
  const images = settings.includeImages
    ? question.images.filter((img) => Boolean(img.base64))
    : [];

  const keep = settings.opencodeKeepSession;
  let liveSessionId: string | undefined;
  if (keep) {
    liveSessionId = await getLiveSessionId();
  } else {
    // Подчищаем сессию, оставшуюся от прошлого запуска с галочкой.
    const stale = await getLiveSessionId();
    if (stale) {
      void setLiveSessionId(undefined);
      try {
        await fetch(`${base}/api/session/${stale}`, {
          method: 'DELETE',
          headers,
          signal: AbortSignal.timeout(5_000),
        });
      } catch {
        // очистка не должна ломать запрос
      }
    }
  }

  let answer: string;
  if (images.length > 0 || keep) {
    answer = await askOpenCodeWithImages(
      base,
      promptText,
      settings,
      history,
      images,
      modelRef,
      settings.opencodeLocation,
      headers,
      keep,
      liveSessionId,
      signal,
    );
  } else {
    const prompt = buildPrompt(promptText, settings, history);
    const endpoint = withLocation(
      `${base}${GENERATE_PATH}`,
      settings.opencodeLocation,
    );
    const body: {
      prompt: string;
      model?: { id: string; providerID: string };
    } = {
      prompt,
    };
    if (modelRef) {
      body.model = modelRef;
    }

    void traceProvider(
      'opencode',
      `POST ${endpoint} model=${
        modelRef ? `${modelRef.providerID}/${modelRef.id}` : 'default'
      }`,
    );
    const handle = createFetchSignal(120_000, signal);
    let response: Response;
    try {
      response = await fetch(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: handle.signal,
      });
    } catch (err) {
      if (handle.isCancelled()) {
        throw new RequestCancelledError();
      }
      if (
        handle.isTimedOut() ||
        (err instanceof Error && err.name === 'TimeoutError')
      ) {
        throw new Error(`Превышено время ожидания ответа от ${endpoint} (120 сек).`);
      }
      const reason =
        err instanceof Error && err.message ? ` (${err.message})` : '';
      throw new Error(
        `Не удалось подключиться к OpenCode по адресу ${endpoint}.${reason}`,
      );
    } finally {
      handle.cleanup();
    }

    const rawText = await response.text();
    if (!response.ok) {
      const detail = extractErrorDetail(rawText);
      throw new Error(
        `Ошибка OpenCode API (HTTP ${response.status})${detail ? `: ${detail}` : ''}`,
      );
    }

    let data: OpenCodeGenerateResponse;
    try {
      data = JSON.parse(rawText) as OpenCodeGenerateResponse;
    } catch {
      throw new Error('OpenCode API вернул некорректный JSON-ответ.');
    }

    answer = (data.data?.text ?? '').trim();
    if (!answer) {
      throw new Error('OpenCode API вернул пустой ответ.');
    }
  }

  return {
    ok: true,
    answer,
    provider: 'opencode',
    model: settings.opencodeModel.trim() || 'default',
  };
}
