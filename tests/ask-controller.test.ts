import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAskController } from '../src/moodle/widget/askController';
import { createResultView } from '../src/moodle/widget/resultView';
import { DEFAULT_SETTINGS } from '../src/shared/types';

describe('askController aborted response cleanup', () => {
  const prevBrowser = (globalThis as { browser?: unknown }).browser;

  beforeEach(() => {
    vi.useFakeTimers();
    document.body.innerHTML = '';
    window.sessionStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
    (globalThis as { browser?: unknown }).browser = prevBrowser;
    document.body.innerHTML = '';
    window.sessionStorage.clear();
  });

  it('stops GET_TRACE polling and clears loading state when ASK_AI returns aborted: true', async () => {
    let traceCalls = 0;
    const sendMessage = vi.fn(async (msg: { type?: string }) => {
      if (msg.type === 'GET_TRACE') {
        traceCalls += 1;
        return { ok: true, line: 'gemini request started' };
      }
      if (msg.type === 'ASK_AI') {
        return { ok: false, error: 'Запрос отменён.', aborted: true };
      }
      return undefined;
    });

    (globalThis as { browser?: unknown }).browser = {
      storage: {
        local: {
          get: vi.fn(async () => ({ edu_helper_settings: DEFAULT_SETTINGS })),
          set: vi.fn(async () => undefined),
        },
      },
      runtime: {
        sendMessage,
      },
    };

    const queEl = document.createElement('div');
    queEl.className = 'que multichoice';
    queEl.innerHTML = '<div class="formulation"><div class="qtext">Вопрос?</div></div>';
    document.body.appendChild(queEl);

    const host = document.createElement('div');
    const resultContainer = document.createElement('div');
    resultContainer.hidden = true;

    let resultView!: ReturnType<typeof createResultView>;
    const setButtonsLoading = vi.fn();
    const askController = createAskController({
      queEl,
      host,
      scope: null,
      cacheKey: 'edu_helper_ans_v1:abort-test',
      setButtonsLoading,
      onSettingsUpdated: vi.fn(),
      getResultView: () => resultView,
    });
    resultView = createResultView({
      resultContainer,
      onAskDeep: vi.fn(),
      getTurns: askController.getTurns,
      getOrParseQuestion: askController.getOrParseQuestion,
      onFollowUpTurn: askController.appendFollowUpTurn,
    });

    await askController.runAsk();

    // Loading state must be cleared and hidden (not stuck on spinner)
    expect(resultContainer.hidden).toBe(true);
    expect(resultContainer.textContent).toBe('');
    expect(setButtonsLoading).toHaveBeenLastCalledWith(false);

    // Advance timers by 10s — GET_TRACE polling MUST have stopped
    const callsAfterAbort = traceCalls;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(traceCalls).toBe(callsAfterAbort);

    askController.dispose();
  });
});
