import {
  createFetchSignal,
  RequestCancelledError,
  waitWithSignal,
} from './abort';
import { buildEffectiveSystemPrompt } from '../shared/prompt';
import type {
  AskAiSuccessResponse,
  ChatTurn,
  ExtensionSettings,
  ParsedQuestion,
  ThinkingLevel,
} from '../shared/types';

const GEMINI_25_BUDGET_BY_LEVEL: Record<ThinkingLevel, number> = {
  MINIMAL: 0,
  LOW: 256,
  MEDIUM: 1024,
  HIGH: 4096,
};

const MAX_OUTPUT_TOKENS_BY_LEVEL: Record<ThinkingLevel, number> = {
  MINIMAL: 512,
  LOW: 1024,
  MEDIUM: 2048,
  HIGH: 8192,
};

interface GeminiPart {
  text?: string;
  thought?: boolean;
}

interface GeminiResponse {
  candidates?: Array<{
    content?: {
      parts?: GeminiPart[];
    };
    finishReason?: string;
  }>;
  promptFeedback?: {
    blockReason?: string;
  };
  error?: {
    message?: string;
    status?: string;
    code?: number;
  };
}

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

export async function askGemini(
  question: ParsedQuestion,
  promptText: string,
  settings: ExtensionSettings,
  history: ChatTurn[] = [],
  signal?: AbortSignal,
): Promise<AskAiSuccessResponse> {
  const apiKey = settings.geminiApiKey.trim();
  if (!apiKey) {
    throw new Error(
      'Не указан API-ключ Gemini. Откройте настройки расширения и введите ключ Google AI Studio.',
    );
  }

  const model = settings.geminiModel.trim() || 'gemini-3.5-flash-lite';
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model,
  )}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const parts: Array<
    | { text: string }
    | { inline_data: { mime_type: string; data: string } }
  > = [{ text: promptText }];

  if (settings.includeImages && question.images.length > 0) {
    for (const img of question.images) {
      if (!img.base64) continue;
      parts.push({
        inline_data: {
          mime_type: img.mimeType || 'image/png',
          data: img.base64,
        },
      });
    }
  }

  const rawLevel: ThinkingLevel = settings.geminiThinkingLevel || 'LOW';
  // Gemini 4 non-lite models (e.g. gemini-4-hydrogen) do not support MINIMAL thinkingLevel
  const level: ThinkingLevel =
    rawLevel === 'MINIMAL' && /^gemini-4-/i.test(model) && !/lite/i.test(model)
      ? 'LOW'
      : rawLevel;
  const generationConfig: Record<string, unknown> = {
    maxOutputTokens: MAX_OUTPUT_TOKENS_BY_LEVEL[level] ?? 1024,
  };

  if (/^gemini-[3-9]/i.test(model)) {
    generationConfig.thinkingConfig = {
      thinkingLevel: level,
      includeThoughts: false,
    };
  } else if (/^gemini-2\.5-/i.test(model)) {
    generationConfig.thinkingConfig = {
      thinkingBudget: GEMINI_25_BUDGET_BY_LEVEL[level] ?? 256,
      includeThoughts: false,
    };
  }

  const contents: Array<{ role: 'user' | 'model'; parts: unknown[] }> = [];
  for (const turn of history) {
    contents.push({ role: 'user', parts: [{ text: turn.user }] });
    contents.push({ role: 'model', parts: [{ text: turn.assistant }] });
  }
  contents.push({ role: 'user', parts });

  const body: Record<string, unknown> = {
    contents,
    generationConfig,
  };

  const systemPrompt = buildEffectiveSystemPrompt(settings);
  if (systemPrompt) {
    body.system_instruction = {
      parts: [{ text: systemPrompt }],
    };
  }

  const serializedBody = JSON.stringify(body);
  let response: Response | null = null;
  let rawText = '';

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const fetchHandle = createFetchSignal(120_000, signal);
    try {
      response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: serializedBody,
        signal: fetchHandle.signal,
      });
    } catch (err) {
      if (fetchHandle.isCancelled()) {
        throw new RequestCancelledError();
      }
      if (fetchHandle.isTimedOut() || (err instanceof Error && err.name === 'TimeoutError')) {
        throw new Error('Превышено время ожидания ответа от Gemini API (120 сек).');
      }
      const reason = err instanceof Error && err.message ? ` (${err.message})` : '';
      throw new Error(
        `Не удалось подключиться к Gemini API. Проверьте интернет-соединение или настройки VPN/прокси${reason}.`,
      );
    } finally {
      fetchHandle.cleanup();
    }

    rawText = await response.text();
    if (response.status === 503 && attempt === 0) {
      await waitWithSignal(1200, signal);
      continue;
    }
    break;
  }

  if (!response) {
    throw new Error('Не удалось получить ответ от Gemini API.');
  }

  if (!response.ok) {
    const detail = extractErrorDetail(rawText);
    throw new Error(
      `Ошибка Gemini API (HTTP ${response.status})${detail ? `: ${detail}` : ''}`,
    );
  }

  let data: GeminiResponse;
  try {
    data = JSON.parse(rawText) as GeminiResponse;
  } catch {
    throw new Error('Gemini API вернул некорректный JSON-ответ.');
  }

  const candidate = data.candidates?.[0];
  const answer = (candidate?.content?.parts ?? [])
    .filter((part) => !part.thought && typeof part.text === 'string')
    .map((part) => part.text ?? '')
    .filter(Boolean)
    .join('\n')
    .trim();

  if (!answer) {
    const reason = data.promptFeedback?.blockReason ?? candidate?.finishReason;
    throw new Error(
      reason
        ? `Gemini вернул пустой ответ (причина: ${reason}).`
        : 'Gemini вернул пустой ответ.',
    );
  }

  return {
    ok: true,
    answer,
    provider: 'gemini',
    model,
  };
}
