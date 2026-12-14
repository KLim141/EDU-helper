import { createFetchSignal, RequestCancelledError } from './abort';
import { buildEffectiveSystemPrompt } from '../shared/prompt';
import type {
  AskAiSuccessResponse,
  ChatTurn,
  ExtensionSettings,
  ParsedQuestion,
} from '../shared/types';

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

function extractErrorDetail(rawText: string): string {
  const trimmed = rawText.trim();
  if (!trimmed) return '';
  try {
    const parsed = JSON.parse(trimmed) as {
      error?: { message?: string };
      message?: string;
    };
    const msg = parsed.error?.message ?? parsed.message;
    if (typeof msg === 'string' && msg.trim()) {
      return msg.trim().slice(0, 260);
    }
  } catch {
    // Non-JSON response body
  }
  return trimmed.slice(0, 260);
}

export async function askClaude(
  question: ParsedQuestion,
  promptText: string,
  settings: ExtensionSettings,
  history: ChatTurn[] = [],
  signal?: AbortSignal,
): Promise<AskAiSuccessResponse> {
  const apiKey = settings.claudeApiKey.trim();
  if (!apiKey) {
    throw new Error(
      'Не указан API-ключ Claude. Откройте настройки расширения и введите ключ Anthropic.',
    );
  }

  const model = settings.claudeModel.trim() || 'claude-3-5-sonnet-latest';
  const validImages = settings.includeImages
    ? question.images.filter((img) => Boolean(img.base64))
    : [];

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

  let response: Response;
  const fetchHandle = createFetchSignal(120_000, signal);
  try {
    response = await fetch(CLAUDE_API_URL, {
      method: 'POST',
      headers: {
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: fetchHandle.signal,
    });
  } catch (err) {
    if (fetchHandle.isCancelled()) {
      throw new RequestCancelledError();
    }
    if (fetchHandle.isTimedOut() || (err instanceof Error && err.name === 'TimeoutError')) {
      throw new Error('Превышено время ожидания ответа от Anthropic Claude API (120 сек).');
    }
    const reason = err instanceof Error && err.message ? ` (${err.message})` : '';
    throw new Error(
      `Не удалось подключиться к Anthropic Claude API. Проверьте интернет-соединение или настройки VPN/прокси${reason}.`,
    );
  } finally {
    fetchHandle.cleanup();
  }

  const rawText = await response.text();
  if (!response.ok) {
    const detail = extractErrorDetail(rawText);
    throw new Error(
      `Ошибка Claude API (HTTP ${response.status})${detail ? `: ${detail}` : ''}`,
    );
  }

  let data: ClaudeResponse;
  try {
    data = JSON.parse(rawText) as ClaudeResponse;
  } catch {
    throw new Error('Claude API вернул некорректный JSON-ответ.');
  }

  const answer = (data.content ?? [])
    .filter((block) => block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text ?? '')
    .join('\n')
    .trim();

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
