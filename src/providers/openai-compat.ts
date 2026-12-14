import { createFetchSignal, RequestCancelledError } from './abort';
import { buildEffectiveSystemPrompt } from '../shared/prompt';
import { traceProvider } from '../shared/trace';
import type {
  AskAiSuccessResponse,
  ChatTurn,
  ExtensionSettings,
  ParsedQuestion,
} from '../shared/types';

interface OpenAiContentBlock {
  type?: string;
  text?: string;
}

interface OpenAiChatResponse {
  choices?: Array<{
    message?: {
      content?: string | OpenAiContentBlock[] | null;
    };
    finish_reason?: string;
  }>;
  error?: {
    message?: string;
  } | string;
}

function normalizeChatCompletionsUrl(rawBaseUrl: string): string {
  const trimmed = rawBaseUrl.trim().replace(/\/+$/, '');
  if (!trimmed) {
    throw new Error(
      'Не указан Base URL для OpenAI-совместимого провайдера. Укажите адрес в настройках расширения.',
    );
  }
  if (trimmed.endsWith('/chat/completions')) {
    return trimmed;
  }
  return `${trimmed}/chat/completions`;
}

function extractErrorDetail(rawText: string): string {
  const trimmed = rawText.trim();
  if (!trimmed) return '';
  try {
    const parsed = JSON.parse(trimmed) as {
      error?: { message?: string } | string;
      message?: string;
      detail?: string;
    };
    const msg =
      typeof parsed.error === 'string'
        ? parsed.error
        : parsed.error?.message ?? parsed.message ?? parsed.detail;
    if (typeof msg === 'string' && msg.trim()) {
      return msg.trim().slice(0, 260);
    }
  } catch {
    // Non-JSON response body
  }
  return trimmed.slice(0, 260);
}

function extractAnswerText(
  content: string | OpenAiContentBlock[] | null | undefined,
): string {
  if (typeof content === 'string') {
    return content.trim();
  }
  if (Array.isArray(content)) {
    return content
      .map((block) => (typeof block?.text === 'string' ? block.text : ''))
      .filter(Boolean)
      .join('\n')
      .trim();
  }
  return '';
}

export async function askOpenAiCompat(
  question: ParsedQuestion,
  promptText: string,
  settings: ExtensionSettings,
  history: ChatTurn[] = [],
  signal?: AbortSignal,
): Promise<AskAiSuccessResponse> {
  const endpoint = normalizeChatCompletionsUrl(settings.openaiBaseUrl);
  const model = settings.openaiModel.trim();
  if (!model) {
    throw new Error(
      'Не указано название модели для OpenAI-совместимого провайдера. Проверьте настройки расширения.',
    );
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };

  const apiKey = settings.openaiApiKey.trim();
  if (apiKey) {
    headers['Authorization'] = `Bearer ${apiKey}`;
  }

  const isOpenRouter = endpoint.toLowerCase().includes('openrouter.ai');
  if (isOpenRouter) {
    headers['HTTP-Referer'] = 'https://edu.stankin.ru';
    headers['X-Title'] = 'EDU-helper';
  }

  const validImages = settings.includeImages
    ? question.images.filter((img) => Boolean(img.base64))
    : [];

  const userContent =
    validImages.length > 0
      ? [
          { type: 'text', text: promptText },
          ...validImages.map((img) => ({
            type: 'image_url',
            image_url: {
              url: `data:${img.mimeType || 'image/png'};base64,${img.base64}`,
            },
          })),
        ]
      : promptText;

  const messages: Array<{ role: 'system' | 'user' | 'assistant'; content: unknown }> = [];
  const systemPrompt = buildEffectiveSystemPrompt(settings);
  if (systemPrompt) {
    // Для Claude через OpenRouter включаем явное кэширование системного промпта
    // и .md-контекста (остальные OpenAI-compat модели кэшируют префикс сами).
    const useAnthropicCacheControl = isOpenRouter && /^anthropic\//i.test(model);
    messages.push({
      role: 'system',
      content: useAnthropicCacheControl
        ? [
            {
              type: 'text',
              text: systemPrompt,
              cache_control: { type: 'ephemeral' },
            },
          ]
        : systemPrompt,
    });
  }
  for (const turn of history) {
    messages.push({ role: 'user', content: turn.user });
    messages.push({ role: 'assistant', content: turn.assistant });
  }
  messages.push({ role: 'user', content: userContent });

  const reasoningEffort = settings.openaiReasoningEffort || '';
  const requestBody: Record<string, unknown> = {
    model,
    messages,
  };
  if (reasoningEffort) {
    requestBody.reasoning_effort = reasoningEffort;
  }

  let response: Response;
  const fetchHandle = createFetchSignal(120_000, signal);
  const startedAt = Date.now();
  void traceProvider(
    'openai',
    `POST ${endpoint} model=${model} effort=${reasoningEffort || 'default'} images=${validImages.length}`,
  );
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(requestBody),
      signal: fetchHandle.signal,
    });
    void traceProvider(
      'openai',
      `HTTP ${response.status} in ${Date.now() - startedAt}ms`,
    );
  } catch (err) {
    void traceProvider(
      'openai',
      `fetch failed in ${Date.now() - startedAt}ms: ${
        err instanceof Error ? err.message : String(err)
      }`,
    );
    if (fetchHandle.isCancelled()) {
      throw new RequestCancelledError();
    }
    if (fetchHandle.isTimedOut() || (err instanceof Error && err.name === 'TimeoutError')) {
      throw new Error(`Превышено время ожидания ответа от ${endpoint} (120 сек).`);
    }
    const reason = err instanceof Error && err.message ? ` (${err.message})` : '';
    const isLocal =
      endpoint.includes('://localhost') || endpoint.includes('://127.0.0.1');
    const hint = isLocal
      ? 'Убедитесь, что локальный сервер (Ollama / LM Studio / SSH-туннель) запущен.'
      : 'Проверьте адрес сервера, интернет-соединение или настройки VPN/прокси.';
    throw new Error(`Не удалось подключиться к ${endpoint}. ${hint}${reason}`);
  } finally {
    fetchHandle.cleanup();
  }

  const rawText = await response.text();
  if (!response.ok) {
    const detail = extractErrorDetail(rawText);
    throw new Error(
      `Ошибка OpenAI-совместимого API (HTTP ${response.status})${detail ? `: ${detail}` : ''}`,
    );
  }

  let data: OpenAiChatResponse;
  try {
    data = JSON.parse(rawText) as OpenAiChatResponse;
  } catch {
    throw new Error('OpenAI-совместимый API вернул некорректный JSON-ответ.');
  }

  const answer = extractAnswerText(data.choices?.[0]?.message?.content);
  void traceProvider('openai', `answer ${answer.length} chars`);
  if (!answer) {
    throw new Error('OpenAI-совместимый API вернул пустой ответ.');
  }

  return {
    ok: true,
    answer,
    provider: 'openai-compat',
    model,
  };
}
