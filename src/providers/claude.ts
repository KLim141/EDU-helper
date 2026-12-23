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

interface ClaudeContentBlock {
  type?: string;
  text?: string;
}

interface ClaudeResponse {
  content?: ClaudeContentBlock[];
  stop_reason?: string;
  error?: {
    type?: string;
    message?: string;
  };
}

const CLAUDE_API_URL = 'https://api.anthropic.com/v1/messages';

export async function askClaude(
  question: ParsedQuestion,
  promptText: string,
  settings: ExtensionSettings,
  options: AskProviderOptions = {},
): Promise<AskAiSuccessResponse> {
  const { history = [], signal, trace } = options;

  const apiKey = settings.claudeApiKey.trim();
  if (!apiKey) {
    throw new Error(
      'Не указан API-ключ Claude. Откройте настройки расширения и введите ключ Anthropic.',
    );
  }

  const model = getActiveModelName(settings, 'claude');
  const validImages = filterValidImages(settings, question);

  const userContent =
    validImages.length > 0
      ? [
          ...validImages.map((img) => ({
            type: 'image',
            source: {
              type: 'base64',
              media_type: img.mimeType || 'image/png',
              data: img.base64,
            },
          })),
          { type: 'text', text: promptText },
        ]
      : promptText;

  const messages: Array<{ role: 'user' | 'assistant'; content: unknown }> = [];
  for (const turn of history) {
    messages.push({ role: 'user', content: turn.user });
    messages.push({ role: 'assistant', content: turn.assistant });
  }
  messages.push({ role: 'user', content: userContent });

  const body: Record<string, unknown> = {
    model,
    max_tokens: 1500,
    messages,
  };

  const systemPrompt = buildEffectiveSystemPrompt(settings);
  if (systemPrompt) {
    // Кэшируем системный промпт + .md-контекст на стороне Anthropic (5 мин TTL),
    // чтобы не пересчитывать большой контекст на каждом вопросе.
    body.system = [
      {
        type: 'text',
        text: systemPrompt,
        cache_control: { type: 'ephemeral' },
      },
    ];
  }

  const response = await fetchWithTimeout(
    CLAUDE_API_URL,
    {
      method: 'POST',
      headers: {
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
    },
    {
      timeoutMs: 120_000,
      signal,
      timeoutMessage:
        'Превышено время ожидания ответа от Anthropic Claude API (120 сек).',
      connectionError: (reason) =>
        `Не удалось подключиться к Anthropic Claude API. Проверьте интернет-соединение или настройки VPN/прокси${reason}.`,
      trace,
      traceLabel: 'claude',
      startTraceDetail: `POST messages model=${model} images=${validImages.length}`,
    },
  );

  const rawText = await response.text();
  if (!response.ok) {
    const detail = extractErrorDetail(rawText);
    throw new Error(
      `Ошибка Claude API (HTTP ${response.status})${detail ? `: ${detail}` : ''}`,
    );
  }

  const data = parseJsonResponse<ClaudeResponse>(rawText, 'Claude API');
  const answer = (data.content ?? [])
    .filter((block) => block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text ?? '')
    .join('\n')
    .trim();

  trace?.('claude', `answer ${answer.length} chars`);
  if (!answer) {
    throw new Error('Claude API вернул пустой ответ.');
  }

  return {
    ok: true,
    answer,
    provider: 'claude',
    model,
  };
}
