import { createFetchSignal, RequestCancelledError } from './abort';
import { buildEffectiveSystemPrompt } from '../shared/prompt';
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
  type?: string;
  info?: { role?: string };
  content?: SessionMessagePart[];
  parts?: SessionMessagePart[];
}

// Сессионный путь: generate/text не принимает картинки (схема строгая:
// только prompt+model), поэтому скриншоты уходят через временную сессию
// с файловым вложением data-URL, затем ждём завершения и читаем ответ.
async function askOpenCodeWithImages(
  baseUrl: string,
  prompt: string,
  images: { mimeType: string; base64: string }[],
  modelRef: { id: string; providerID: string } | null,
  headers: Record<string, string>,
  signal?: AbortSignal,
): Promise<string> {
  const jsonFetch = async (
    url: string,
    init: RequestInit,
    timeoutMs: number,
  ): Promise<Response> => {
    const handle = createFetchSignal(timeoutMs, signal);
    try {
      return await fetch(url, { ...init, signal: handle.signal });
    } finally {
      handle.cleanup();
    }
  };

  const readJson = async (res: Response): Promise<unknown> => {
    const text = await res.text();
    if (!res.ok) {
      throw new Error(
        `Ошибка OpenCode API (HTTP ${res.status})${
          extractErrorDetail(text) ? `: ${extractErrorDetail(text)}` : ''
        }`,
      );
    }
    // 204 и пустое тело — успех без содержимого (например, switch модели).
    if (!text.trim()) {
      return {};
    }
    try {
      return JSON.parse(text);
    } catch {
      throw new Error('OpenCode API вернул некорректный JSON-ответ.');
    }
  };

  // 1. Временная сессия.
  const created = (await readJson(
    await jsonFetch(
      `${baseUrl}/api/session`,
      { method: 'POST', headers, body: '{}' },
      30_000,
    ),
  )) as { data?: { id?: string } };
  const sessionId = created.data?.id;
  if (!sessionId) {
    throw new Error('OpenCode не вернул идентификатор сессии.');
  }

  try {
    // 2. Фиксируем модель из настроек расширения.
    if (modelRef) {
      await readJson(
        await jsonFetch(
          `${baseUrl}/api/session/${sessionId}/model`,
          {
            method: 'POST',
            headers,
            body: JSON.stringify({ model: modelRef }),
          },
          30_000,
        ),
      );
    }

    // 3. Промпт с картинками (data-URL как uri вложения).
    await readJson(
      await jsonFetch(
        `${baseUrl}/api/session/${sessionId}/prompt`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            text: prompt,
            files: images.map((img) => ({
              uri: `data:${img.mimeType};base64,${img.base64}`,
              name: 'screenshot.png',
            })),
          }),
        },
        60_000,
      ),
    );

    // 4. Ждём завершения генерации.
    const waited = await jsonFetch(
      `${baseUrl}/api/experimental/session/${sessionId}/wait`,
      { method: 'POST', headers },
      240_000,
    );
    if (!waited.ok && waited.status !== 204) {
      const text = await waited.text();
      throw new Error(
        `Ошибка ожидания сессии OpenCode (HTTP ${waited.status})${
          extractErrorDetail(text) ? `: ${extractErrorDetail(text)}` : ''
        }`,
      );
    }

    // 5. Читаем последнее сообщение ассистента.
    const messages = (await readJson(
      await jsonFetch(
        `${baseUrl}/api/session/${sessionId}/message`,
        { method: 'GET', headers },
        30_000,
      ),
    )) as { data?: SessionMessageItem[] };
    const items = Array.isArray(messages.data) ? messages.data : [];
    let answer = '';
    for (const item of items) {
      if (item.type !== 'assistant' && item.info?.role !== 'assistant') {
        continue;
      }
      const texts = (item.content ?? item.parts ?? [])
        .filter((p) => p.type === 'text' && typeof p.text === 'string')
        .map((p) => p.text as string);
      if (texts.length) {
        answer = texts.join('\n');
      }
    }
    if (!answer.trim()) {
      throw new Error('OpenCode вернул пустой ответ по сессии со скриншотом.');
    }
    return answer.trim();
  } finally {
    // 6. Убираем временную сессию, чтобы не копилась.
    try {
      await jsonFetch(
        `${baseUrl}/api/session/${sessionId}`,
        { method: 'DELETE', headers },
        15_000,
      );
    } catch {
      // очистка не должна ломать ответ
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
  const prompt = buildPrompt(promptText, settings, history);
  const images = settings.includeImages
    ? question.images.filter((img) => Boolean(img.base64))
    : [];

  let answer: string;
  if (images.length > 0) {
    answer = await askOpenCodeWithImages(
      base,
      prompt,
      images,
      modelRef,
      headers,
      signal,
    );
  } else {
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
