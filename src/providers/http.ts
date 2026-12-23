import { createFetchSignal, RequestCancelledError } from './abort';
import type {
  ExtensionSettings,
  ExtractedImage,
  ParsedQuestion,
  TraceLogger,
} from '../shared/types';

/**
 * HTTP error carrying status code so callers (e.g. OpenCode session negotiation
 * and 404/410 recovery) can distinguish HTTP rejections from network/timeout failures.
 */
export class HttpError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
  }
}

interface ParsedErrorBody {
  error?: string | { message?: unknown };
  message?: unknown;
  detail?: unknown;
}

/**
 * Extracts a short, human-readable error detail (up to 260 chars) from an API
 * error response body, supporting common JSON shapes and plain-text fallbacks.
 */
export function extractErrorDetail(rawText: string): string {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return '';
  }

  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const body = parsed as ParsedErrorBody;
      const errorField =
        typeof body.error === 'string'
          ? body.error.trim()
          : body.error &&
              typeof body.error === 'object' &&
              typeof body.error.message === 'string'
            ? body.error.message.trim()
            : '';
      const messageField =
        typeof body.message === 'string' ? body.message.trim() : '';
      const detailField =
        typeof body.detail === 'string' ? body.detail.trim() : '';

      const detail = errorField || messageField || detailField;
      if (detail) {
        return detail.slice(0, 260);
      }
    }
  } catch {
    // Non-JSON response body
  }

  return trimmed.slice(0, 260);
}

/**
 * Returns question images that carry non-empty base64 payloads when image
 * forwarding is enabled in the effective request settings.
 */
export function filterValidImages(
  settings: ExtensionSettings,
  question: ParsedQuestion,
): ExtractedImage[] {
  return settings.includeImages
    ? question.images.filter((img) => Boolean(img.base64))
    : [];
}

/**
 * Parses a JSON response body or throws a localized provider error.
 */
export function parseJsonResponse<T>(
  rawText: string,
  providerDisplayName: string,
): T {
  try {
    return JSON.parse(rawText) as T;
  } catch {
    throw new Error(`${providerDisplayName} вернул некорректный JSON-ответ.`);
  }
}

export interface FetchWithTimeoutOptions {
  timeoutMs: number;
  signal?: AbortSignal;
  timeoutMessage: string;
  /**
   * Formats a localized connection error. `reason` is `" (<err.message>)"`
   * when an Error message is present, or `""` otherwise.
   */
  connectionError: (reason: string) => string;
  trace?: TraceLogger;
  traceLabel?: string;
  startTraceDetail?: string;
}

/**
 * Executes `fetch` with combined timeout + external abort handling, emitting
 * optional per-request traces and mapping abort/timeout/network failures cleanly.
 */
export async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  options: FetchWithTimeoutOptions,
): Promise<Response> {
  const label = options.traceLabel ?? 'http';
  const startedAt = Date.now();
  if (options.startTraceDetail) {
    options.trace?.(label, options.startTraceDetail);
  }

  const handle = createFetchSignal(options.timeoutMs, options.signal);
  try {
    const response = await fetch(url, {
      ...init,
      signal: handle.signal,
    });
    options.trace?.(
      label,
      `HTTP ${response.status} in ${Date.now() - startedAt}ms`,
    );
    return response;
  } catch (err) {
    const errText = err instanceof Error ? err.message : String(err);
    options.trace?.(
      label,
      `fetch failed in ${Date.now() - startedAt}ms: ${errText}`,
    );
    if (handle.isCancelled()) {
      throw new RequestCancelledError();
    }
    if (
      handle.isTimedOut() ||
      (err instanceof Error && err.name === 'TimeoutError')
    ) {
      throw new Error(options.timeoutMessage);
    }
    const reason =
      err instanceof Error && err.message ? ` (${err.message})` : '';
    throw new Error(options.connectionError(reason));
  } finally {
    handle.cleanup();
  }
}
