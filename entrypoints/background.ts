import {
  appendHistoryTurn,
  clearQuestionHistory,
  getHistoryForRequest,
} from '../src/background/history';
import {
  buildAskRequestSettings,
  buildTestConnectionSettings,
} from '../src/background/requestSettings';
import {
  clearRequestTrace,
  createTraceLogger,
  getLastRequestTrace,
  initRequestTrace,
} from '../src/background/trace';
import {
  askConfiguredProvider,
  dropLiveSession,
  RequestCancelledError,
} from '../src/providers';
import { loadSettings, migrateLegacyStorage } from '../src/shared/storage';
import type {
  AskAiMessage,
  AskAiResponse,
  CancelAiMessage,
  CancelAiResponse,
  CaptureTabMessage,
  CaptureTabResponse,
  ChatTurn,
  ClearHistoryMessage,
  ClearHistoryResponse,
  GetTraceMessage,
  GetTraceResponse,
  ParsedQuestion,
  TestConnectionMessage,
  TestConnectionResponse,
} from '../src/shared/types';

const activeRequests = new Map<string, AbortController>();

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isAskAiMessage(message: unknown): message is AskAiMessage {
  if (!isRecord(message) || message.type !== 'ASK_AI' || !isRecord(message.payload)) {
    return false;
  }
  return (
    typeof message.payload.promptText === 'string' &&
    isRecord(message.payload.question)
  );
}

function isCancelAiMessage(message: unknown): message is CancelAiMessage {
  if (!isRecord(message) || message.type !== 'CANCEL_AI' || !isRecord(message.payload)) {
    return false;
  }
  return (
    typeof message.payload.requestId === 'string' &&
    message.payload.requestId.length > 0
  );
}

function isGetTraceMessage(message: unknown): message is GetTraceMessage {
  if (!isRecord(message) || message.type !== 'GET_TRACE' || !isRecord(message.payload)) {
    return false;
  }
  return typeof message.payload.requestId === 'string';
}

function isClearHistoryMessage(message: unknown): message is ClearHistoryMessage {
  return isRecord(message) && message.type === 'CLEAR_HISTORY';
}

function isCaptureTabMessage(message: unknown): message is CaptureTabMessage {
  return isRecord(message) && message.type === 'CAPTURE_TAB';
}

function isTestConnectionMessage(message: unknown): message is TestConnectionMessage {
  return (
    isRecord(message) &&
    message.type === 'TEST_CONNECTION' &&
    isRecord(message.payload) &&
    isRecord(message.payload.settings)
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

async function handleTestConnection(
  message: TestConnectionMessage,
): Promise<TestConnectionResponse> {
  const startedAt = Date.now();
  try {
    const testSettings = buildTestConnectionSettings(message.payload.settings);
    const dummyQuestion: ParsedQuestion = {
      id: 'ping',
      numberLabel: '',
      questionType: 'ping',
      text: 'ping',
      options: [],
      formulas: [],
      images: [],
    };
    const result = await askConfiguredProvider(dummyQuestion, 'ping', testSettings, {
      history: [],
      isTest: true,
    });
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
    const settings = buildAskRequestSettings(baseSettings, {
      thinkingLevelOverride,
      forceIncludeImages,
    });

    if (requestId) {
      initRequestTrace(requestId, settings.provider);
    }
    const trace = createTraceLogger(requestId);

    const isFollowUp =
      Array.isArray(followUpHistory) && followUpHistory.length > 0;
    const usesServerSession =
      settings.provider === 'opencode' && settings.opencodeKeepSession;
    const windowSize = usesServerSession ? 0 : (settings.historyWindowSize ?? 0);

    const activeHistory: ChatTurn[] = isFollowUp
      ? followUpHistory
      : await getHistoryForRequest(windowSize);

    const result = await askConfiguredProvider(question, promptText, settings, {
      history: activeHistory,
      signal: controller?.signal,
      trace,
    });

    if (!isFollowUp && windowSize > 0) {
      await appendHistoryTurn(
        { user: promptText, assistant: result.answer },
        windowSize,
      );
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
      clearRequestTrace(requestId);
    }
  }
}

async function handleClearHistory(): Promise<ClearHistoryResponse> {
  const clearedCount = await clearQuestionHistory();
  // «Сбросить историю» также убивает живую сессию OpenCode.
  void loadSettings()
    .then((s) => (s.provider === 'opencode' ? dropLiveSession() : undefined))
    .catch(() => undefined);
  return { ok: true, clearedCount };
}

export default defineBackground(() => {
  browser.runtime.onInstalled.addListener(() => {
    void migrateLegacyStorage();
  });

  browser.runtime.onMessage.addListener(
    (message: unknown, sender: { tab?: { windowId?: number } }) => {
      if (isClearHistoryMessage(message)) {
        return handleClearHistory();
      }

      if (isCaptureTabMessage(message)) {
        return handleCaptureTab(sender.tab?.windowId);
      }

      if (isTestConnectionMessage(message)) {
        return handleTestConnection(message);
      }

      if (isGetTraceMessage(message)) {
        const res: GetTraceResponse = {
          ok: true,
          line: getLastRequestTrace(message.payload.requestId),
        };
        return Promise.resolve(res);
      }

      if (isCancelAiMessage(message)) {
        const controller = activeRequests.get(message.payload.requestId);
        if (controller) {
          controller.abort();
          activeRequests.delete(message.payload.requestId);
        }
        const res: CancelAiResponse = {
          ok: true,
          cancelled: Boolean(controller),
        };
        return Promise.resolve(res);
      }

      if (isAskAiMessage(message)) {
        return handleAskAi(message);
      }

      return undefined;
    },
  );
});
