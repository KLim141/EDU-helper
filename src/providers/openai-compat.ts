import { buildEffectiveSystemPrompt } from '../shared/prompt';
import { getActiveModelName } from '../shared/settings';
import type {
  AskAiSuccessResponse,
  AskProviderOptions,
  ExtensionSettings,
  ParsedQuestion,
} from '../shared/types';
import {
  extractErrorDetail,
  fetchWithTimeout,
  filterValidImages,
  parseJsonResponse,
} from './http';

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
  error?:
    | {
        message?: string;
      }
    | string;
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
  options: AskProviderOptions = {},
): Promise<AskAiSuccessResponse> {
  const { history = [], signal, trace } = options;

  const endpoint = normalizeChatCompletionsUrl(settings.openaiBaseUrl);
  if (!settings.openaiModel.trim()) {
    throw new Error(
      'Не указано название модели для OpenAI-совместимого провайдера. Проверьте настройки расширения.',
    );
  }
  const model = getActiveModelName(settings, 'openai-compat');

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

  const validImages = filterValidImages(settings, question);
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

  const messages: Array<{
    role: 'system' | 'user' | 'assistant';
    content: unknown;
  }> = [];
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

  const isLocal =
    endpoint.includes('://localhost') || endpoint.includes('://127.0.0.1');
  const connectionHint = isLocal
    ? 'Убедитесь, что локальный сервер (Ollama / LM Studio / SSH-туннель) запущен.'
    : 'Проверьте адрес сервера, интернет-соединение или настройки VPN/прокси.';

  const response = await fetchWithTimeout(
    endpoint,
    {
      method: 'POST',
      headers,
      body: JSON.stringify(requestBody),
    },
    {
      timeoutMs: 120_000,
      signal,
      timeoutMessage: `Превышено время ожидания ответа от ${endpoint} (120 сек).`,
      connectionError: (reason) =>
        `Не удалось подключиться к ${endpoint}. ${connectionHint}${reason}`,
      trace,
      traceLabel: 'openai',
      startTraceDetail: `POST ${endpoint} model=${model} effort=${reasoningEffort || 'default'} images=${validImages.length}`,
    },
  );

  const rawText = await response.text();
  if (!response.ok) {
    const detail = extractErrorDetail(rawText);
    throw new Error(
      `Ошибка OpenAI-совместимого API (HTTP ${response.status})${detail ? `: ${detail}` : ''}`,
    );
  }

  const data = parseJsonResponse<OpenAiChatResponse>(
    rawText,
    'OpenAI-совместимый API',
  );
  const answer = extractAnswerText(data.choices?.[0]?.message?.content);
  trace?.('openai', `answer ${answer.length} chars`);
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
