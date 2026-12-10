import { askConfiguredProvider } from '../src/providers';
import { loadSettings } from '../src/shared/storage';
import type {
  AskAiMessage,
  AskAiResponse,
  CaptureTabMessage,
  CaptureTabResponse,
  ChatTurn,
  ClearHistoryMessage,
  ClearHistoryResponse,
  ParsedQuestion,
  TestConnectionMessage,
  TestConnectionResponse,
} from '../src/shared/types';

let questionHistory: ChatTurn[] = [];

function isAskAiMessage(message: unknown): message is AskAiMessage {
  if (!message || typeof message !== 'object') {
    return false;
  }
  const candidate = message as Partial<AskAiMessage>;
  return (
    candidate.type === 'ASK_AI' &&
    Boolean(candidate.payload) &&
    typeof candidate.payload?.promptText === 'string' &&
    Boolean(candidate.payload?.question)
  );
}

function isClearHistoryMessage(message: unknown): message is ClearHistoryMessage {
  return (
    Boolean(message) &&
    typeof message === 'object' &&
    (message as Partial<ClearHistoryMessage>).type === 'CLEAR_HISTORY'
  );
}

function isCaptureTabMessage(message: unknown): message is CaptureTabMessage {
  return (
    Boolean(message) &&
    typeof message === 'object' &&
    (message as Partial<CaptureTabMessage>).type === 'CAPTURE_TAB'
  );
}

async function handleCaptureTab(windowId?: number): Promise<CaptureTabResponse> {
  try {
    const dataUrl = await browser.tabs.captureVisibleTab(windowId, {
      format: 'png',
    });
    return { ok: true, dataUrl };
  } catch (err) {
    const error =
      err instanceof Error && err.message
        ? err.message
        : 'Не удалось сделать скриншот вкладки.';
    return { ok: false, error };
  }
}

function isTestConnectionMessage(message: unknown): message is TestConnectionMessage {
  return (
    Boolean(message) &&
    typeof message === 'object' &&
    (message as Partial<TestConnectionMessage>).type === 'TEST_CONNECTION' &&
    Boolean((message as Partial<TestConnectionMessage>).payload?.settings)
  );
}

async function handleTestConnection(
  message: TestConnectionMessage,
): Promise<TestConnectionResponse> {
  const startedAt = Date.now();
  try {
    const testSettings = {
      ...message.payload.settings,
      systemPrompt: 'Ответь одним словом: OK',
      contextNotes: '',
      includeImages: false,
    };
    const dummyQuestion: ParsedQuestion = {
      id: 'ping',
      numberLabel: '',
      questionType: 'ping',
      text: 'ping',
      options: [],
      formulas: [],
      images: [],
    };
    const result = await askConfiguredProvider(dummyQuestion, 'ping', testSettings, []);
    return {
      ok: true,
      latencyMs: Date.now() - startedAt,
      provider: result.provider,
      model: result.model,
    };
  } catch (err) {
    const error =
      err instanceof Error && err.message
        ? err.message
        : 'Не удалось подключиться к провайдеру.';
    return {
      ok: false,
      error,
      latencyMs: Date.now() - startedAt,
    };
  }
}

async function handleAskAi(message: AskAiMessage): Promise<AskAiResponse> {
  try {
    const baseSettings = await loadSettings();
    const {
      question,
      promptText,
      thinkingLevelOverride,
      forceIncludeImages,
      followUpHistory,
    } = message.payload;

    const settings = {
      ...baseSettings,
      geminiThinkingLevel: thinkingLevelOverride ?? baseSettings.geminiThinkingLevel,
      includeImages: forceIncludeImages ? true : baseSettings.includeImages,
    };

    const isFollowUp = Array.isArray(followUpHistory) && followUpHistory.length > 0;
    const windowSize = settings.historyWindowSize ?? 0;

    let activeHistory: ChatTurn[] = [];
    if (isFollowUp) {
      activeHistory = followUpHistory;
    } else if (windowSize <= 0) {
      questionHistory = [];
    } else {
      if (questionHistory.length >= windowSize) {
        // Auto-reset history after N questions so context never bloats
        questionHistory = [];
      }
      activeHistory = questionHistory;
    }

    const result = await askConfiguredProvider(
      question,
      promptText,
      settings,
      activeHistory,
    );

    if (!isFollowUp && windowSize > 0) {
      questionHistory.push({
        user: promptText,
        assistant: result.answer,
      });
    }

    return result;
  } catch (err) {
    const error =
      err instanceof Error && err.message
        ? err.message
        : 'Неизвестная ошибка при запросе к ИИ-провайдеру.';
    return {
      ok: false,
      error,
    };
  }
}

export default defineBackground(() => {
  browser.runtime.onMessage.addListener(
    (message: unknown, sender: { tab?: { windowId?: number } }) => {
    if (isClearHistoryMessage(message)) {
      const clearedCount = questionHistory.length;
      questionHistory = [];
      const res: ClearHistoryResponse = { ok: true, clearedCount };
      return Promise.resolve(res);
    }

    if (isCaptureTabMessage(message)) {
      return handleCaptureTab(sender.tab?.windowId);
    }

    if (isTestConnectionMessage(message)) {
      return handleTestConnection(message);
    }

    if (isAskAiMessage(message)) {
      return handleAskAi(message);
    }

    return undefined;
  });
});
