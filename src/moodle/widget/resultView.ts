import type {
  AskAiMessage,
  AskAiResponse,
  ChatTurn,
  GetTraceMessage,
  GetTraceResponse,
  ParsedQuestion,
} from '../../shared/types';
import {
  appendInlineFormatted,
  renderSafeMarkdown,
  splitAnswerAndExplanation,
} from './markdown';
import { copyTextToClipboard, sendWithTimeout } from './messaging';

const TRACE_POLL_INTERVAL_MS = 1500;

interface TracePoller {
  start: (requestId: string) => void;
  stop: () => void;
}

export interface ResultView {
  renderLoading: (
    requestId: string,
    statusText: string,
    onCancel?: () => void,
  ) => void;
  renderError: (errorMessage: string) => void;
  renderSuccess: (answer: string, modeTag?: string) => void;
  clear: () => void;
  dispose: () => void;
}

export interface ResultViewOptions {
  resultContainer: HTMLElement;
  onAskDeep: () => void;
  getTurns: () => ChatTurn[];
  getOrParseQuestion: () => Promise<ParsedQuestion>;
  onFollowUpTurn: (turn: ChatTurn) => void;
}

function createTracePoller(resultContainer: HTMLElement): TracePoller {
  let traceTimer: number | undefined;
  let traceEl: HTMLElement | null = null;
  let activePollRequestId: string | null = null;

  const stop = (): void => {
    if (traceTimer !== undefined) {
      window.clearInterval(traceTimer);
      traceTimer = undefined;
    }
    activePollRequestId = null;
    traceEl = null;
  };

  const start = (requestId: string): void => {
    stop();
    activePollRequestId = requestId;

    const el = document.createElement('div');
    el.className = 'eh-trace';
    traceEl = el;
    resultContainer.appendChild(el);

    const tick = (): void => {
      if (activePollRequestId !== requestId || !traceEl) return;
      const msg: GetTraceMessage = {
        type: 'GET_TRACE',
        payload: { requestId },
      };
      void (
        browser.runtime.sendMessage(msg) as Promise<
          GetTraceResponse | undefined
        >
      )
        .then((res) => {
          if (activePollRequestId !== requestId || !traceEl) return;
          if (res && res.ok && typeof res.line === 'string') {
            traceEl.textContent = res.line;
          }
        })
        .catch(() => {
          // Ignore polling failures (background worker idle or unloading)
        });
    };

    tick();
    traceTimer = window.setInterval(tick, TRACE_POLL_INTERVAL_MS);
  };

  return { start, stop };
}

export function createResultView(options: ResultViewOptions): ResultView {
  const {
    resultContainer,
    onAskDeep,
    getTurns,
    getOrParseQuestion,
    onFollowUpTurn,
  } = options;
  const tracePoller = createTracePoller(resultContainer);
  let copyAnswerResetTimer: number | undefined;
  let disposed = false;

  const clearCopyAnswerTimer = (): void => {
    if (copyAnswerResetTimer !== undefined) {
      window.clearTimeout(copyAnswerResetTimer);
      copyAnswerResetTimer = undefined;
    }
  };

  const renderLoading = (
    requestId: string,
    statusText: string,
    onCancel?: () => void,
  ): void => {
    clearCopyAnswerTimer();
    resultContainer.replaceChildren();
    resultContainer.hidden = false;

    const loadingRow = document.createElement('div');
    loadingRow.className = 'eh-loading';

    const spinner = document.createElement('span');
    spinner.className = 'eh-spinner eh-spinner-green';

    const label = document.createElement('span');
    label.textContent = statusText;

    loadingRow.append(spinner, label);

    if (onCancel) {
      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'eh-btn eh-btn-mini eh-btn-cancel';
      cancelBtn.textContent = 'Отмена';
      cancelBtn.title = 'Отменить текущий запрос к ИИ';
      cancelBtn.addEventListener('click', () => {
        cancelBtn.disabled = true;
        onCancel();
      });
      loadingRow.appendChild(cancelBtn);
    }

    resultContainer.appendChild(loadingRow);
    tracePoller.start(requestId);
  };

  const renderError = (errorMessage: string): void => {
    tracePoller.stop();
    clearCopyAnswerTimer();
    resultContainer.replaceChildren();
    resultContainer.hidden = false;

    const errBox = document.createElement('div');
    errBox.className = 'eh-error';
    errBox.textContent = `Ошибка: ${errorMessage}`;
    resultContainer.appendChild(errBox);
  };

  const renderSuccess = (answer: string, modeTag?: string): void => {
    tracePoller.stop();
    clearCopyAnswerTimer();
    resultContainer.replaceChildren();
    resultContainer.hidden = false;

    const { shortAnswer, explanation } = splitAnswerAndExplanation(answer);

    // Compact 1-line summary bar shown immediately
    const summaryRow = document.createElement('div');
    summaryRow.className = 'eh-summary-row';

    const pill = document.createElement('span');
    pill.className = 'eh-answer-pill';
    pill.textContent = 'Ответ';

    const shortEl = document.createElement('div');
    shortEl.className = 'eh-short-answer';
    appendInlineFormatted(shortEl, shortAnswer || answer);

    const meta = document.createElement('div');
    meta.className = 'eh-summary-meta';

    if (modeTag) {
      const badge = document.createElement('span');
      badge.className = 'eh-badge';
      badge.textContent = modeTag;
      meta.appendChild(badge);
    }

    const deeperBtn = document.createElement('button');
    deeperBtn.type = 'button';
    deeperBtn.className = 'eh-btn eh-btn-mini';
    deeperBtn.textContent = 'Переспросить глубже (HIGH)';
    deeperBtn.title = 'Переспросить с максимальной глубиной рассуждений (HIGH)';
    deeperBtn.addEventListener('click', onAskDeep);

    const copyAnswerBtn = document.createElement('button');
    copyAnswerBtn.type = 'button';
    copyAnswerBtn.className = 'eh-btn eh-btn-mini';
    copyAnswerBtn.textContent = 'Копировать';
    copyAnswerBtn.title = 'Скопировать краткий ответ';
    copyAnswerBtn.addEventListener('click', async () => {
      try {
        await copyTextToClipboard(shortAnswer || answer);
        if (disposed) return;
        copyAnswerBtn.textContent = 'Скопировано!';
        clearCopyAnswerTimer();
        copyAnswerResetTimer = window.setTimeout(() => {
          copyAnswerResetTimer = undefined;
          if (!disposed) {
            copyAnswerBtn.textContent = 'Копировать';
          }
        }, 1500);
      } catch {
        if (!disposed) {
          copyAnswerBtn.textContent = 'Ошибка';
        }
      }
    });

    // Expandable explanation + follow-up mini-chat
    let isExplanationOpen = false;

    const explainBtn = document.createElement('button');
    explainBtn.type = 'button';
    explainBtn.className = 'eh-btn eh-btn-explain';
    explainBtn.textContent = 'Пояснение ▾';
    explainBtn.setAttribute('aria-expanded', 'false');

    const explanationBox = document.createElement('div');
    explanationBox.className = 'eh-explanation';
    explanationBox.hidden = true;

    if (explanation) {
      explanationBox.appendChild(renderSafeMarkdown(explanation));
    }

    const followUpThread = document.createElement('div');
    followUpThread.className = 'eh-followup-thread';

    const existingTurns = getTurns();
    for (let i = 1; i < existingTurns.length; i += 1) {
      const turn = existingTurns[i];
      const uBubble = document.createElement('div');
      uBubble.className = 'eh-followup-msg eh-followup-msg-user';
      uBubble.textContent = `Вы: ${turn.user}`;
      const aBubble = document.createElement('div');
      aBubble.className = 'eh-followup-msg eh-followup-msg-ai';
      aBubble.appendChild(renderSafeMarkdown(turn.assistant));
      followUpThread.append(uBubble, aBubble);
    }

    const followUpForm = document.createElement('form');
    followUpForm.className = 'eh-followup-form';

    const followUpInput = document.createElement('input');
    followUpInput.type = 'text';
    followUpInput.className = 'eh-followup-input';
    followUpInput.placeholder = 'Уточнить по этому вопросу…';
    followUpInput.autocomplete = 'off';

    const followUpSubmit = document.createElement('button');
    followUpSubmit.type = 'submit';
    followUpSubmit.className = 'eh-btn eh-btn-primary';
    followUpSubmit.textContent = 'Спросить';

    followUpForm.append(followUpInput, followUpSubmit);

    let followUpBusy = false;
    followUpForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      const followUpText = followUpInput.value.trim();
      if (!followUpText || followUpBusy || disposed) return;

      followUpBusy = true;
      followUpInput.disabled = true;
      followUpSubmit.disabled = true;
      followUpSubmit.textContent = 'Думаю…';

      const userBubble = document.createElement('div');
      userBubble.className = 'eh-followup-msg eh-followup-msg-user';
      userBubble.textContent = `Вы: ${followUpText}`;
      followUpThread.appendChild(userBubble);
      followUpInput.value = '';

      try {
        const parsedQuestion = await getOrParseQuestion();
        if (disposed) return;

        const msg: AskAiMessage = {
          type: 'ASK_AI',
          payload: {
            question: { ...parsedQuestion, images: [] },
            promptText: followUpText,
            followUpHistory: getTurns(),
          },
        };
        const res = await sendWithTimeout<AskAiResponse | undefined>(msg);
        if (disposed) return;

        const aiBubble = document.createElement('div');
        aiBubble.className = 'eh-followup-msg eh-followup-msg-ai';

        if (!res || !res.ok) {
          aiBubble.textContent = `Ошибка: ${res?.error ?? 'Нет ответа от ИИ.'}`;
        } else {
          onFollowUpTurn({ user: followUpText, assistant: res.answer });
          aiBubble.appendChild(renderSafeMarkdown(res.answer));
        }
        followUpThread.appendChild(aiBubble);
      } catch (err) {
        if (disposed) return;
        const aiBubble = document.createElement('div');
        aiBubble.className = 'eh-followup-msg eh-followup-msg-ai';
        aiBubble.textContent = `Ошибка: ${err instanceof Error ? err.message : String(err)}`;
        followUpThread.appendChild(aiBubble);
      } finally {
        followUpBusy = false;
        if (!disposed) {
          followUpInput.disabled = false;
          followUpSubmit.disabled = false;
          followUpSubmit.textContent = 'Спросить';
          followUpInput.focus();
        }
      }
    });

    const explainActions = document.createElement('div');
    explainActions.className = 'eh-explain-actions';
    explainActions.appendChild(deeperBtn);

    explanationBox.append(explainActions, followUpThread, followUpForm);

    explainBtn.addEventListener('click', () => {
      isExplanationOpen = !isExplanationOpen;
      explanationBox.hidden = !isExplanationOpen;
      explainBtn.textContent = isExplanationOpen ? 'Скрыть ▴' : 'Пояснение ▾';
      explainBtn.setAttribute('aria-expanded', String(isExplanationOpen));
    });

    meta.append(copyAnswerBtn, explainBtn);
    summaryRow.append(pill, shortEl, meta);
    resultContainer.append(summaryRow, explanationBox);
  };

  const clear = (): void => {
    tracePoller.stop();
    clearCopyAnswerTimer();
    resultContainer.replaceChildren();
    resultContainer.hidden = true;
  };

  const dispose = (): void => {
    disposed = true;
    tracePoller.stop();
    clearCopyAnswerTimer();
  };

  return { renderLoading, renderError, renderSuccess, clear, dispose };
}
