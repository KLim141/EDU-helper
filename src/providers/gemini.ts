import { buildEffectiveSystemPrompt } from '../shared/prompt';
import { getActiveModelName } from '../shared/settings';
import type {
  AskAiSuccessResponse,
  AskProviderOptions,
  ExtensionSettings,
  ParsedQuestion,
  ThinkingLevel,
} from '../shared/types';
import { waitWithSignal } from './abort';
import {
  extractErrorDetail,
  fetchWithTimeout,
  filterValidImages,
  parseJsonResponse,
} from './http';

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

export async function askGemini(
  question: ParsedQuestion,
  promptText: string,
  settings: ExtensionSettings,
  options: AskProviderOptions = {},
): Promise<AskAiSuccessResponse> {
  const { history = [], signal, trace } = options;

  const apiKey = settings.geminiApiKey.trim();
  if (!apiKey) {
    throw new Error(
      'Не указан API-ключ Gemini. Откройте настройки расширения и введите ключ Google AI Studio.',
    );
  }

  const model = getActiveModelName(settings, 'gemini');
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model,
  )}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const validImages = filterValidImages(settings, question);
  const parts: Array<
    | { text: string }
    | { inline_data: { mime_type: string; data: string } }
  > = [{ text: promptText }];

  for (const img of validImages) {
    parts.push({
      inline_data: {
        mime_type: img.mimeType || 'image/png',
        data: img.base64,
      },
    });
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
    response = await fetchWithTimeout(
      endpoint,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: serializedBody,
      },
      {
        timeoutMs: 120_000,
        signal,
        timeoutMessage: 'Превышено время ожидания ответа от Gemini API (120 сек).',
        connectionError: (reason) =>
          `Не удалось подключиться к Gemini API. Проверьте интернет-соединение или настройки VPN/прокси${reason}.`,
        trace,
        traceLabel: 'gemini',
        startTraceDetail:
          attempt === 0
            ? `POST generateContent model=${model} level=${level} images=${validImages.length}`
            : `retry POST generateContent model=${model} (after HTTP 503)`,
      },
    );

    rawText = await response.text();
    if (response.status === 503 && attempt === 0) {
      trace?.('gemini', 'HTTP 503, retrying in 1200ms');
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

  const data = parseJsonResponse<GeminiResponse>(rawText, 'Gemini API');
  const candidate = data.candidates?.[0];
  const answer = (candidate?.content?.parts ?? [])
    .filter((part) => !part.thought && typeof part.text === 'string')
    .map((part) => part.text ?? '')
    .filter(Boolean)
    .join('\n')
    .trim();

  trace?.('gemini', `answer ${answer.length} chars`);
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
