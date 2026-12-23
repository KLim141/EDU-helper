export const SEND_TIMEOUT_MS = 135_000;

/**
 * Wraps `browser.runtime.sendMessage` with an upper-bound timeout so an
 * unresponsive background worker never leaves the widget permanently loading.
 */
export function sendWithTimeout<T>(message: unknown): Promise<T> {
  let timerId: number | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timerId = window.setTimeout(
      () =>
        reject(
          new Error('Фоновый сервис расширения не ответил за 135 секунд.'),
        ),
      SEND_TIMEOUT_MS,
    );
  });

  return Promise.race([
    browser.runtime.sendMessage(message) as Promise<T>,
    timeoutPromise,
  ]).finally(() => {
    if (timerId !== undefined) {
      window.clearTimeout(timerId);
    }
  });
}

export async function copyTextToClipboard(text: string): Promise<void> {
  if (
    navigator.clipboard &&
    typeof navigator.clipboard.writeText === 'function'
  ) {
    await navigator.clipboard.writeText(text);
    return;
  }

  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  textarea.style.pointerEvents = 'none';
  document.body.appendChild(textarea);
  textarea.select();
  try {
    document.execCommand('copy');
  } finally {
    textarea.remove();
  }
}

export function createRequestId(): string {
  if (
    typeof crypto !== 'undefined' &&
    typeof crypto.randomUUID === 'function'
  ) {
    return crypto.randomUUID();
  }
  return `req_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}
