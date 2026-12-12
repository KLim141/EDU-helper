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

function normalizeGenerateUrl(rawBaseUrl: string): string {
  const trimmed = rawBaseUrl.trim().replace(/\/+$/, '');
  if (!trimmed) {
    throw new Error(
      'Не указан Base URL для провайдера OpenCode. Укажите адрес сервера в настройках расширения.',
    );
  }
  if (trimmed.endsWith(GENERATE_PATH)) {
    return trimmed;
  }
  return `${trimmed}${GENERATE_PATH}`;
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

export async function askOpenCode(
  _question: ParsedQuestion,
  promptText: string,
  settings: ExtensionSettings,
  history: ChatTurn[] = [],
  signal?: AbortSignal,
): Promise<AskAiSuccessResponse> {
  const endpoint = withLocation(
    normalizeGenerateUrl(settings.opencodeBaseUrl),
    settings.opencodeLocation,
  );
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

  const body: {
    prompt: string;
    model?: { id: string; providerID: string };
  } = {
    prompt: buildPrompt(promptText, settings, history),
  };
  const modelRef = parseModelRef(settings.opencodeModel);
  if (modelRef) {
    body.model = modelRef;
  }

  let response: Response;
  const fetchHandle = createFetchSignal(120_000, signal);
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: fetchHandle.signal,
    });
  } catch (err) {
    if (fetchHandle.isCancelled()) {
      throw new RequestCancelledError();
    }
    if (fetchHandle.isTimedOut() || (err instanceof Error && err.name === 'TimeoutError')) {
      throw new Error(`Превышено время ожидания ответа от ${endpoint} (120 сек).`);
    }
    const reason = err instanceof Error && err.message ? ` (${err.message})` : '';
    throw new Error(
      `Не удалось подключиться к OpenCode по адресу ${endpoint}.${reason}`,
    );
  } finally {
    fetchHandle.cleanup();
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

  const answer = (data.data?.text ?? '').trim();
  if (!answer) {
    throw new Error('OpenCode API вернул пустой ответ.');
  }

  return {
    ok: true,
    answer,
    provider: 'opencode',
    model: settings.opencodeModel.trim() || 'default',
  };
}