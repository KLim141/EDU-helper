export type ProviderId = 'gemini' | 'openai-compat' | 'claude' | 'opencode';
export type ThinkingLevel = 'MINIMAL' | 'LOW' | 'MEDIUM' | 'HIGH';
export type OpenAiReasoningEffort =
  | ''
  | 'none'
  | 'minimal'
  | 'low'
  | 'medium'
  | 'high'
  | 'xhigh';
export type HistoryWindowSize = 0 | 5 | 10;
/** Через сколько мс убирать стелс-точку у верного варианта; 0 — не убирать. */
export type StealthDotDuration = 1000 | 3000 | 5000 | 0;
/** Внешний вид виджета под вопросом: обычная карточка ЭОС или прозрачный
 *  режим «в тон странице» (фон/шрифт/цвет текста снимаются с окружающего DOM). */
export type WidgetTheme = 'eos' | 'blend';

export interface ChatTurn {
  user: string;
  assistant: string;
}

export interface ContextProfile {
  id: string;
  name: string;
  content: string;
  updatedAt: number;
}

export interface ExtensionSettings {
  provider: ProviderId;
  // Gemini (Google AI Studio)
  geminiApiKey: string;
  geminiModel: string;
  geminiThinkingLevel: ThinkingLevel;
  // OpenAI-compatible (OpenAI, OpenRouter :free, Groq, Ollama, LM Studio, SSH tunnel)
  openaiBaseUrl: string;
  openaiApiKey: string;
  openaiModel: string;
  openaiReasoningEffort: OpenAiReasoningEffort;
  // Anthropic Claude
  claudeApiKey: string;
  claudeModel: string;
  // OpenCode (сервер OpenCode, эндпоинт /api/experimental/generate/text)
  opencodeBaseUrl: string;
  opencodeToken: string;
  opencodeModel: string;
  opencodeLocation: string;
  // Продолжать живую сессию OpenCode между запросами (не пересоздавать под
  // каждый вопрос — большой контекст не обрабатывается заново).
  opencodeKeepSession: boolean;
  // Ротация сессии: новая сессия после N вопросов; 0 — не сбрасывать.
  opencodeSessionRotation: number;
  // Shared prompt & context settings
  systemPrompt: string;
  contextNotes: string;
  contextProfiles: ContextProfile[];
  activeContextProfileId: string;
  historyWindowSize: HistoryWindowSize;
  includeImages: boolean;
  /** Отдельная настройка отправки изображений (vision) для каждого провайдера. */
  providerIncludeImages: Partial<Record<ProviderId, boolean>>;
  // Внешний вид виджета (popup → «Внешний вид виджета»)
  widgetTheme: WidgetTheme;
  showWidgetLogo: boolean;
  /** Собственный логотип (data URL загруженного файла); '' — встроенный СТАНКИН. */
  customLogoDataUrl: string;
  // Стелс-режим: виджет не показывается, управление Alt+1/Alt+2/Alt+3/Alt+S,
  // верный ответ отмечается точкой у правильного варианта.
  stealthMode: boolean;
  /** Сколько держать стелс-точку: 1000/3000/5000 мс или 0 — не убирать. */
  stealthDotDuration: StealthDotDuration;
  // Автоматический запрос ИИ при открытии страницы с вопросами (без нажатия «Спросить ИИ»).
  autoAsk: boolean;
  // Автозапрос в режиме скриншота: каждый вопрос отправляется скриншотом блока.
  screenshotAsk: boolean;
}

export const DEFAULT_SYSTEM_PROMPT =
  'Ты учебный ИИ-помощник для студента технического вуза. Отвечай на русском языке строго в формате:\n' +
  'Ответ: <максимально краткий и точный ответ или верный вариант в одну строку>\n' +
  'Пояснение: <короткое понятное пояснение в 2–4 предложения>';

export const DEFAULT_SETTINGS: ExtensionSettings = {
  provider: 'gemini',
  geminiApiKey: '',
  geminiModel: 'gemini-3.5-flash-lite',
  geminiThinkingLevel: 'LOW',
  openaiBaseUrl: 'http://localhost:11434/v1',
  openaiApiKey: '',
  openaiModel: 'llama3.2',
  openaiReasoningEffort: '',
  claudeApiKey: '',
  claudeModel: 'claude-3-5-sonnet-latest',
  opencodeBaseUrl: '',
  opencodeToken: '',
  opencodeModel: 'llamacpp/qwen4-local',
  opencodeLocation: '',
  opencodeKeepSession: false,
  opencodeSessionRotation: 10,
  systemPrompt: DEFAULT_SYSTEM_PROMPT,
  contextNotes: '',
  contextProfiles: [],
  activeContextProfileId: '',
  historyWindowSize: 0,
  includeImages: true,
  providerIncludeImages: {},
  widgetTheme: 'eos',
  showWidgetLogo: false,
  customLogoDataUrl: '',
  stealthMode: false,
  stealthDotDuration: 0,
  autoAsk: false,
  screenshotAsk: false,
};

export function getEffectiveIncludeImages(
  settings: ExtensionSettings,
  provider: ProviderId = settings.provider,
): boolean {
  const perProvider = settings.providerIncludeImages?.[provider];
  if (typeof perProvider === 'boolean') {
    return perProvider;
  }
  return settings.includeImages;
}

export interface ExtractedImage {
  url: string;
  alt: string;
  mimeType: string;
  base64: string;
}

export interface ParsedQuestion {
  id: string;
  numberLabel: string;
  questionType: string;
  text: string;
  options: string[];
  formulas: string[];
  images: ExtractedImage[];
}

export interface AskAiMessage {
  type: 'ASK_AI';
  payload: {
    requestId?: string;
    question: ParsedQuestion;
    promptText: string;
    thinkingLevelOverride?: ThinkingLevel;
    forceIncludeImages?: boolean;
    followUpHistory?: ChatTurn[];
  };
}

export interface CancelAiMessage {
  type: 'CANCEL_AI';
  payload: {
    requestId: string;
  };
}

export interface CancelAiResponse {
  ok: true;
  cancelled: boolean;
}

export interface CaptureTabMessage {
  type: 'CAPTURE_TAB';
}

export type CaptureTabResponse =
  | {
      ok: true;
      dataUrl: string;
    }
  | {
      ok: false;
      error: string;
    };

export interface ClearHistoryMessage {
  type: 'CLEAR_HISTORY';
}

export interface ClearHistoryResponse {
  ok: true;
  clearedCount: number;
}

export interface TestConnectionMessage {
  type: 'TEST_CONNECTION';
  payload: {
    settings: ExtensionSettings;
  };
}

export type TestConnectionResponse =
  | {
      ok: true;
      latencyMs: number;
      provider: ProviderId;
      model: string;
    }
  | {
      ok: false;
      error: string;
      latencyMs: number;
    };

export interface AskAiSuccessResponse {
  ok: true;
  answer: string;
  provider: ProviderId;
  model: string;
}

export interface AskAiErrorResponse {
  ok: false;
  error: string;
  aborted?: boolean;
}

export type AskAiResponse = AskAiSuccessResponse | AskAiErrorResponse;
