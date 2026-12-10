import { askConfiguredProvider } from '../src/providers';
import { loadSettings } from '../src/shared/storage';
import type {
  AskAiMessage,
  AskAiResponse,
  ChatTurn,
  ClearHistoryMessage,
  ClearHistoryResponse,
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

async function handleAskAi(message: AskAiMessage): Promise<AskAiResponse> {
  try {
    const settings = await loadSettings();
    const windowSize = settings.historyWindowSize ?? 0;

    if (windowSize <= 0) {
      questionHistory = [];
    } else if (questionHistory.length >= windowSize) {
      // Auto-reset history after N questions so context never bloats
      questionHistory = [];
    }

    const activeHistory = windowSize > 0 ? questionHistory : [];

    const result = await askConfiguredProvider(
      message.payload.question,
      message.payload.promptText,
      settings,
      activeHistory,
    );

    if (windowSize > 0) {
      questionHistory.push({
        user: message.payload.promptText,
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
  browser.runtime.onMessage.addListener((message: unknown) => {
    if (isClearHistoryMessage(message)) {
      const clearedCount = questionHistory.length;
      questionHistory = [];
      const res: ClearHistoryResponse = { ok: true, clearedCount };
      return Promise.resolve(res);
    }

    if (isAskAiMessage(message)) {
      return handleAskAi(message);
    }

    return undefined;
  });
});
