import {
  askConfiguredProvider,
  dropLiveSession,
  RequestCancelledError,
} from '../src/providers';
import { loadSettings } from '../src/shared/storage';
import { resetTrace } from '../src/shared/trace';
import {
  getEffectiveIncludeImages,
  type AskAiMessage,
  type AskAiResponse,
  CancelAiMessage,
  CancelAiResponse,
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
const activeRequests = new Map<string, AbortController>();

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

function isCancelAiMessage(message: unknown): message is CancelAiMessage {
  if (!message || typeof message !== 'object') {
    return false;
  }
  const candidate = message as Partial<CancelAiMessage>;
  return (
    candidate.type === 'CANCEL_AI' &&
    typeof candidate.payload?.requestId === 'string' &&
    candidate.payload.requestId.length > 0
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
      // Тест не должен трогать живую сессию: иначе он создаёт сессию с
      // тестовым промптом или пишет ping в рабочую сессию.
      opencodeKeepSession: false,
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
    const result = await askConfiguredProvider(
      dummyQuestion,
      'ping',
      testSettings,
      [],
      undefined,
      true,
    );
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
  const {
    requestId,
    question,
    promptText,
    thinkingLevelOverride,
    forceIncludeImages,
    followUpHistory,
  } = message.payload;

  const controller = requestId ? new AbortController() : null;
  if (requestId && controller) {
    activeRequests.set(requestId, controller);
  }

  try {
    const baseSettings = await loadSettings();

    const settings = {
      ...baseSettings,
      geminiThinkingLevel: thinkingLevelOverride ?? baseSettings.geminiThinkingLevel,
      openaiReasoningEffort:
        thinkingLevelOverride === 'HIGH' &&
        baseSettings.openaiReasoningEffort &&
        baseSettings.openaiReasoningEffort !== 'xhigh'
          ? ('high' as const)
          : baseSettings.openaiReasoningEffort,
      includeImages: forceIncludeImages
        ? true
        : getEffectiveIncludeImages(baseSettings),
    };

    // Стартовая строка трассировки этого запроса: виджет не покажет логи
    // предыдущего запроса или другого провайдера.
    void resetTrace(settings.provider);

    const isFollowUp = Array.isArray(followUpHistory) && followUpHistory.length > 0;
    const usesServerSession =
      settings.provider === 'opencode' && settings.opencodeKeepSession;
    const windowSize = usesServerSession ? 0 : (settings.historyWindowSize ?? 0);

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
      controller?.signal,
    );

    if (!isFollowUp && windowSize > 0) {
      questionHistory.push({
        user: promptText,
        assistant: result.answer,
      });
    }

    return result;
  } catch (err) {
    if (
      err instanceof RequestCancelledError ||
      controller?.signal.aborted ||
      (err instanceof Error && err.name === 'AbortError')
    ) {
      return {
        ok: false,
        error: 'Запрос отменён.',
        aborted: true,
      };
    }
    const error =
      err instanceof Error && err.message
        ? err.message
        : 'Неизвестная ошибка при запросе к ИИ-провайдеру.';
    return {
      ok: false,
      error,
    };
  } finally {
    if (requestId) {
      activeRequests.delete(requestId);
    }
  }
}

export default defineBackground(() => {
  browser.runtime.onMessage.addListener(
    (message: unknown, sender: { tab?: { windowId?: number } }) => {
    if (isClearHistoryMessage(message)) {
      const clearedCount = questionHistory.length;
      questionHistory = [];
      // «Сбросить историю» также убивает живую сессию OpenCode.
      void loadSettings()
        .then((s) => (s.provider === 'opencode' ? dropLiveSession() : undefined))
        .catch(() => undefined);
      const res: ClearHistoryResponse = { ok: true, clearedCount };
      return Promise.resolve(res);
    }

    if (isCaptureTabMessage(message)) {
      return handleCaptureTab(sender.tab?.windowId);
    }

    if (isTestConnectionMessage(message)) {
      return handleTestConnection(message);
    }

    if (isCancelAiMessage(message)) {
      const controller = activeRequests.get(message.payload.requestId);
      if (controller) {
        controller.abort();
        activeRequests.delete(message.payload.requestId);
      }
      const res: CancelAiResponse = { ok: true, cancelled: Boolean(controller) };
      return Promise.resolve(res);
    }

    if (isAskAiMessage(message)) {
      return handleAskAi(message);
    }

    return undefined;
  });
});
