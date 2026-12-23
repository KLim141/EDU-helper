import { afterEach, describe, expect, it, vi } from 'vitest';
import { RequestCancelledError } from '../src/providers/abort';
import {
  extractErrorDetail,
  fetchWithTimeout,
  filterValidImages,
  HttpError,
  parseJsonResponse,
} from '../src/providers/http';
import {
  DEFAULT_SETTINGS,
  type ExtensionSettings,
  type ParsedQuestion,
} from '../src/shared/types';

function makeQuestion(images: ParsedQuestion['images']): ParsedQuestion {
  return {
    id: 'q1',
    numberLabel: 'Вопрос 1',
    questionType: 'multichoice',
    text: 'Текст вопроса',
    options: [],
    formulas: [],
    images,
  };
}

describe('HttpError', () => {
  it('sets name, status, and message cleanly', () => {
    const err = new HttpError(422, 'Unprocessable Entity');
    expect(err).toBeInstanceOf(Error);
    expect(err).toBeInstanceOf(HttpError);
    expect(err.name).toBe('HttpError');
    expect(err.status).toBe(422);
    expect(err.message).toBe('Unprocessable Entity');
  });
});

describe('extractErrorDetail', () => {
  it('returns empty string for empty or whitespace input', () => {
    expect(extractErrorDetail('')).toBe('');
    expect(extractErrorDetail('   \n\t  ')).toBe('');
  });

  it('extracts string error field from JSON', () => {
    expect(extractErrorDetail(JSON.stringify({ error: '  Unauthorized  ' }))).toBe(
      'Unauthorized',
    );
  });

  it('extracts nested error.message from JSON', () => {
    expect(
      extractErrorDetail(
        JSON.stringify({ error: { message: 'API key not valid', code: 400 } }),
      ),
    ).toBe('API key not valid');
  });

  it('extracts top-level message and detail fields from JSON', () => {
    expect(
      extractErrorDetail(JSON.stringify({ message: 'Rate limit exceeded' })),
    ).toBe('Rate limit exceeded');
    expect(
      extractErrorDetail(JSON.stringify({ detail: 'Invalid credentials' })),
    ).toBe('Invalid credentials');
  });

  it('falls back to message/detail when error field is empty', () => {
    expect(
      extractErrorDetail(
        JSON.stringify({ error: { message: '   ' }, detail: 'Fallback detail' }),
      ),
    ).toBe('Fallback detail');
  });

  it('falls back to trimmed raw text for non-JSON or unrecognized JSON shapes', () => {
    expect(extractErrorDetail('  <html>502 Bad Gateway</html>  ')).toBe(
      '<html>502 Bad Gateway</html>',
    );
    expect(extractErrorDetail('null')).toBe('null');
    expect(extractErrorDetail(JSON.stringify({ unknown: 123 }))).toBe(
      '{"unknown":123}',
    );
  });

  it('truncates both JSON messages and plain-text fallbacks to 260 characters', () => {
    const longMsg = 'x'.repeat(350);
    expect(
      extractErrorDetail(JSON.stringify({ error: { message: longMsg } })),
    ).toHaveLength(260);
    expect(extractErrorDetail(`  ${longMsg}  `)).toHaveLength(260);
  });
});

describe('parseJsonResponse', () => {
  it('parses valid JSON responses', () => {
    const parsed = parseJsonResponse<{ ok: boolean; value: number }>(
      '{"ok":true,"value":42}',
      'Gemini API',
    );
    expect(parsed).toEqual({ ok: true, value: 42 });
  });

  it('throws a localized provider error on invalid JSON', () => {
    expect(() => parseJsonResponse('<html>oops</html>', 'Claude API')).toThrow(
      'Claude API вернул некорректный JSON-ответ.',
    );
  });
});

describe('filterValidImages', () => {
  const question = makeQuestion([
    { url: 'https://edu.stankin.ru/1.png', alt: 'a', mimeType: 'image/png', base64: 'AAA=' },
    { url: 'https://edu.stankin.ru/2.png', alt: 'b', mimeType: 'image/png', base64: '' },
    { url: 'https://edu.stankin.ru/3.jpg', alt: 'c', mimeType: 'image/jpeg', base64: 'BBB=' },
  ]);

  it('returns only images with non-empty base64 when includeImages is true', () => {
    const settings: ExtensionSettings = { ...DEFAULT_SETTINGS, includeImages: true };
    const result = filterValidImages(settings, question);
    expect(result).toHaveLength(2);
    expect(result.map((img) => img.base64)).toEqual(['AAA=', 'BBB=']);
  });

  it('returns an empty array when includeImages is false', () => {
    const settings: ExtensionSettings = { ...DEFAULT_SETTINGS, includeImages: false };
    expect(filterValidImages(settings, question)).toEqual([]);
  });
});

describe('fetchWithTimeout', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('returns response and emits start and HTTP status trace entries on success', async () => {
    const mockResponse = new Response('{"ok":true}', { status: 200 });
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(mockResponse);
    const trace = vi.fn();

    const response = await fetchWithTimeout(
      'https://api.example.com/v1/chat',
      { method: 'POST', body: '{}' },
      {
        timeoutMs: 5_000,
        timeoutMessage: 'Timed out',
        connectionError: (reason) => `Connection failed${reason}`,
        trace,
        traceLabel: 'openai',
        startTraceDetail: 'POST https://api.example.com/v1/chat model=test',
      },
    );

    expect(response).toBe(mockResponse);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(trace).toHaveBeenCalledTimes(2);
    expect(trace).toHaveBeenNthCalledWith(
      1,
      'openai',
      'POST https://api.example.com/v1/chat model=test',
    );
    expect(trace.mock.calls[1][0]).toBe('openai');
    expect(trace.mock.calls[1][1]).toMatch(/^HTTP 200 in \d+ms$/);
  });

  it('throws RequestCancelledError when externally aborted', async () => {
    const controller = new AbortController();
    vi.spyOn(globalThis, 'fetch').mockImplementationOnce(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          const sig = init?.signal;
          const fail = (): void => {
            const abortErr = new Error('The operation was aborted.');
            abortErr.name = 'AbortError';
            reject(abortErr);
          };
          if (sig?.aborted) {
            fail();
          } else {
            sig?.addEventListener('abort', fail, { once: true });
          }
        }),
    );
    const trace = vi.fn();

    const promise = fetchWithTimeout(
      'https://api.example.com/v1/chat',
      { method: 'POST' },
      {
        timeoutMs: 10_000,
        signal: controller.signal,
        timeoutMessage: 'Timed out',
        connectionError: (reason) => `Connection failed${reason}`,
        trace,
        traceLabel: 'gemini',
      },
    );

    controller.abort();

    await expect(promise).rejects.toBeInstanceOf(RequestCancelledError);
    expect(trace).toHaveBeenCalledWith(
      'gemini',
      expect.stringMatching(/^fetch failed in \d+ms:/),
    );
  });

  it('throws timeoutMessage when request exceeds timeoutMs', async () => {
    vi.useFakeTimers();
    vi.spyOn(globalThis, 'fetch').mockImplementationOnce(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener(
            'abort',
            () => {
              const abortErr = new Error('Aborted by timeout');
              abortErr.name = 'AbortError';
              reject(abortErr);
            },
            { once: true },
          );
        }),
    );

    const promise = fetchWithTimeout(
      'https://api.example.com/v1/chat',
      { method: 'POST' },
      {
        timeoutMs: 1_500,
        timeoutMessage: 'Превышено время ожидания (1.5 сек).',
        connectionError: (reason) => `Connection failed${reason}`,
      },
    );

    const assertion = expect(promise).rejects.toThrow(
      'Превышено время ожидания (1.5 сек).',
    );
    await vi.advanceTimersByTimeAsync(1_500);
    await assertion;
  });

  it('throws timeoutMessage when fetch rejects with TimeoutError', async () => {
    const timeoutErr = new Error('Signal timed out');
    timeoutErr.name = 'TimeoutError';
    vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(timeoutErr);

    await expect(
      fetchWithTimeout(
        'https://api.example.com/v1/chat',
        { method: 'POST' },
        {
          timeoutMs: 5_000,
          timeoutMessage: 'Timeout reached',
          connectionError: (reason) => `Connection failed${reason}`,
        },
      ),
    ).rejects.toThrow('Timeout reached');
  });

  it('formats network errors via connectionError callback', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(
      new TypeError('Failed to fetch'),
    );

    await expect(
      fetchWithTimeout(
        'https://api.example.com/v1/chat',
        { method: 'POST' },
        {
          timeoutMs: 5_000,
          timeoutMessage: 'Timeout reached',
          connectionError: (reason) => `Нет соединения${reason}.`,
        },
      ),
    ).rejects.toThrow('Нет соединения (Failed to fetch).');
  });
});
