import { buildQuestionPrompt } from '../../shared/prompt';
import { getEffectiveIncludeImages } from '../../shared/settings';
import { loadSettings } from '../../shared/storage';
import type {
  AskAiMessage,
  AskAiResponse,
  CancelAiMessage,
  ChatTurn,
  ExtensionSettings,
  ParsedQuestion,
  ThinkingLevel,
} from '../../shared/types';
import { parseQuestionElement } from '../parser';
import { enqueueAutoAsk } from './autoAsk';
import {
  loadCachedAnswer,
  saveCachedAnswer,
  type CachedAnswer,
} from './cache';
import { createRequestId, sendWithTimeout } from './messaging';
import {
  ensureSettingsLoaded,
  getCachedSettings,
  getConnectedHostsIn,
  getStealthMode,
  setCachedSettings,
} from './registry';
import type { ResultView } from './resultView';
import { captureQuestionScreenshot } from './screenshot';
import { applyStealthDot, clearStealthDotsIn } from './stealth';

export interface AskOptions {
  thinkingLevelOverride?: ThinkingLevel;
  withScreenshot?: boolean;
  /** Игнорировать выключенные изображения в настройках (режим скриншота). */
  forceImages?: boolean;
  /** Не скроллить к вопросу (автозапрос не должен уводить скролл). */
  keepScroll?: boolean;
}

export interface AskController {
  runAsk: (options?: AskOptions) => Promise<void>;
  cancelActiveRequest: () => void;
  restoreCached: () => boolean;
  syncStealthDot: () => void;
  scheduleAutoAsk: () => void;
  getTurns: () => ChatTurn[];
  getOrParseQuestion: () => Promise<ParsedQuestion>;
  appendFollowUpTurn: (turn: ChatTurn) => void;
  dispose: () => void;
}

export interface AskControllerOptions {
  queEl: HTMLElement;
  host: HTMLElement;
  scope: HTMLElement | null;
  cacheKey: string;
  setButtonsLoading: (
    loading: boolean,
    activeButton?: 'ask' | 'screenshot',
  ) => void;
  onSettingsUpdated: (settings: ExtensionSettings) => void;
  getResultView: () => ResultView;
}

export function createAskController(options: AskControllerOptions): AskController {
  const {
    queEl,
    host,
    scope,
    cacheKey,
    setButtonsLoading,
    onSettingsUpdated,
    getResultView,
  } = options;

  let isLoading = false;
  let activeRequestId: string | null = null;
  let lastParsedQuestion: ParsedQuestion | null = null;
  let localTurns: ChatTurn[] = [];
  let lastSuccess: CachedAnswer | null = null;
  let disposed = false;

  const getStealthDuration = (settings?: ExtensionSettings | null): number =>
    settings?.stealthDotDuration ?? getCachedSettings()?.stealthDotDuration ?? 0;

  const restorePreviousOrClear = (): void => {
    const view = getResultView();
    if (lastSuccess) {
      view.renderSuccess(lastSuccess.answer, lastSuccess.modeTag);
      if (getStealthMode() && queEl.isConnected) {
        applyStealthDot(queEl, lastSuccess.answer, getStealthDuration());
      }
    } else {
      view.clear();
    }
  };

  const cancelActiveRequest = (): void => {
    const reqId = activeRequestId;
    if (!reqId) return;
    activeRequestId = null;
    isLoading = false;
    setButtonsLoading(false);

    const cancelMsg: CancelAiMessage = {
      type: 'CANCEL_AI',
      payload: { requestId: reqId },
    };
    void browser.runtime.sendMessage(cancelMsg).catch(() => {
      // Background may already have finished
    });

    if (!disposed) {
      restorePreviousOrClear();
    }
  };

  const runAsk = async (askOptions?: AskOptions): Promise<void> => {
    if (isLoading || disposed) return;

    const requestId = createRequestId();
    activeRequestId = requestId;
    isLoading = true;

    const isDeep = askOptions?.thinkingLevelOverride === 'HIGH';
    const isScreenshot = Boolean(askOptions?.withScreenshot);

    // Пока ИИ грузится, старой точки быть не должно — появится только с новым ответом.
    clearStealthDotsIn(queEl);

    setButtonsLoading(true, isScreenshot ? 'screenshot' : 'ask');
    getResultView().renderLoading(
      requestId,
      isScreenshot
        ? 'Делаем скриншот вопроса и отправляем в ИИ…'
        : isDeep
          ? 'Переспрашиваем глубже (HIGH)…'
          : 'Запрашиваем ответ у ИИ…',
      cancelActiveRequest,
    );

    try {
      const settings = await loadSettings();
      if (activeRequestId !== requestId || disposed) return;
      setCachedSettings(settings);
      onSettingsUpdated(settings);

      if (
        isScreenshot &&
        !getEffectiveIncludeImages(settings) &&
        !askOptions?.forceImages
      ) {
        restorePreviousOrClear();
        return;
      }

      const question = await parseQuestionElement(
        queEl,
        isScreenshot ? false : getEffectiveIncludeImages(settings),
        scope,
      );
      if (activeRequestId !== requestId || disposed) return;

      let promptText = buildQuestionPrompt(question);

      if (isScreenshot) {
        const screenshotImg = await captureQuestionScreenshot(
          queEl,
          getConnectedHostsIn(queEl, host),
          !askOptions?.keepScroll,
        );
        if (activeRequestId !== requestId || disposed) return;
        question.images = [screenshotImg];
        promptText =
          `${promptText}\n\n[К вопросу приложен скриншот блока задания — ориентируйся прежде всего на изображение, если текст/формулы/таблицы распарсились неточно.]`;
      } else if (isDeep) {
        promptText =
          `${promptText}\n\n[Проверь решение максимально внимательно шаг за шагом перед итоговым ответом.]`;
      }

      lastParsedQuestion = question;

      const message: AskAiMessage = {
        type: 'ASK_AI',
        payload: {
          requestId,
          question,
          promptText,
          thinkingLevelOverride: askOptions?.thinkingLevelOverride,
          forceIncludeImages: isScreenshot,
        },
      };

      const response = await sendWithTimeout<AskAiResponse | undefined>(
        message,
      );
      if (activeRequestId !== requestId || disposed) return;

      if (!response) {
        getResultView().renderError(
          'Фоновый сервис расширения не ответил. Попробуйте перезагрузить страницу или проверить настройки.',
        );
        return;
      }

      if (!response.ok) {
        if (response.aborted) {
          restorePreviousOrClear();
          return;
        }
        getResultView().renderError(
          response.error || 'Неизвестная ошибка провайдера ИИ.',
        );
        return;
      }

      const modeTag = isDeep ? 'HIGH' : isScreenshot ? 'Скрин' : undefined;
      localTurns = [{ user: promptText, assistant: response.answer }];
      lastSuccess = {
        answer: response.answer,
        provider: response.provider,
        model: response.model,
        modeTag,
        localTurns,
        savedAt: Date.now(),
      };
      saveCachedAnswer(cacheKey, lastSuccess);

      getResultView().renderSuccess(response.answer, modeTag);

      // Стелс-режим: верный вариант отмечается точкой в DOM вопроса.
      if (getStealthMode()) {
        applyStealthDot(queEl, response.answer, getStealthDuration(settings));
      }
    } catch (err) {
      if (activeRequestId !== requestId || disposed) return;
      const msg = err instanceof Error ? err.message : String(err);
      getResultView().renderError(msg || 'Не удалось выполнить запрос к ИИ.');
    } finally {
      if (activeRequestId === requestId) {
        activeRequestId = null;
        isLoading = false;
        setButtonsLoading(false);
      }
    }
  };

  const restoreCached = (): boolean => {
    const restored = loadCachedAnswer(cacheKey);
    if (!restored) return false;

    lastSuccess = restored;
    localTurns = [...restored.localTurns];
    getResultView().renderSuccess(restored.answer, restored.modeTag);
    if (getStealthMode()) {
      applyStealthDot(queEl, restored.answer, getStealthDuration());
    }
    return true;
  };

  const syncStealthDot = (): void => {
    if (getStealthMode() && !isLoading && lastSuccess && queEl.isConnected) {
      applyStealthDot(queEl, lastSuccess.answer, getStealthDuration());
    }
  };

  const scheduleAutoAsk = (): void => {
    enqueueAutoAsk({
      host,
      queEl,
      canRun: () => !disposed && !isLoading && !lastSuccess,
      loadSettings: ensureSettingsLoaded,
      run: (useScreenshot) =>
        runAsk(
          useScreenshot
            ? { withScreenshot: true, forceImages: true, keepScroll: true }
            : undefined,
        ),
    });
  };

  const getTurns = (): ChatTurn[] => localTurns;

  const getOrParseQuestion = async (): Promise<ParsedQuestion> => {
    if (!lastParsedQuestion) {
      lastParsedQuestion = await parseQuestionElement(queEl, false, scope);
    }
    return lastParsedQuestion;
  };

  const appendFollowUpTurn = (turn: ChatTurn): void => {
    localTurns.push(turn);
    if (lastSuccess) {
      lastSuccess = {
        ...lastSuccess,
        localTurns,
        savedAt: Date.now(),
      };
      saveCachedAnswer(cacheKey, lastSuccess);
    }
  };

  const dispose = (): void => {
    disposed = true;
    cancelActiveRequest();
    getResultView().dispose();
  };

  return {
    runAsk,
    cancelActiveRequest,
    restoreCached,
    syncStealthDot,
    scheduleAutoAsk,
    getTurns,
    getOrParseQuestion,
    appendFollowUpTurn,
    dispose,
  };
}
