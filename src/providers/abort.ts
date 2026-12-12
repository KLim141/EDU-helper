export class RequestCancelledError extends Error {
  constructor(message = 'Запрос отменён.') {
    super(message);
    this.name = 'RequestCancelledError';
  }
}

export interface FetchSignalHandle {
  signal: AbortSignal;
  isTimedOut: () => boolean;
  isCancelled: () => boolean;
  cleanup: () => void;
}

/**
 * Combines a timeout with an optional external AbortSignal so fetch calls
 * cleanly distinguish user cancellation from request timeout across all browsers.
 */
export function createFetchSignal(
  timeoutMs: number,
  externalSignal?: AbortSignal,
): FetchSignalHandle {
  const controller = new AbortController();
  let timedOut = false;
  let cancelled = false;

  const onExternalAbort = (): void => {
    cancelled = true;
    controller.abort();
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      cancelled = true;
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  return {
    signal: controller.signal,
    isTimedOut: () => timedOut,
    isCancelled: () => cancelled || Boolean(externalSignal?.aborted),
    cleanup: () => {
      clearTimeout(timer);
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
    },
  };
}

export function waitWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(new RequestCancelledError());
  }
  return new Promise((resolve, reject) => {
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(new RequestCancelledError());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}
