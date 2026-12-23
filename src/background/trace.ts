import type { ProviderId, TraceLogger } from '../shared/types';

const TRACE_LINE_LIMIT = 40;
const TRACE_REQUEST_LIMIT = 50;

const requestTraces = new Map<string, string[]>();

function evictOldestIfNeeded(): void {
  while (requestTraces.size >= TRACE_REQUEST_LIMIT) {
    const oldestKey = requestTraces.keys().next().value;
    if (oldestKey === undefined) break;
    requestTraces.delete(oldestKey);
  }
}

export function initRequestTrace(requestId: string, provider: ProviderId): void {
  if (!requestId) return;
  if (!requestTraces.has(requestId)) {
    evictOldestIfNeeded();
  }
  const line = `${new Date().toISOString()} ${provider} request started`;
  requestTraces.set(requestId, [line]);
}

export function appendRequestTrace(
  requestId: string,
  label: string,
  detail = '',
): void {
  if (!requestId) return;
  const line = `${new Date().toISOString()} ${label}${detail ? ` ${detail}` : ''}`;
  const prev = requestTraces.get(requestId);
  if (!prev) {
    evictOldestIfNeeded();
    requestTraces.set(requestId, [line]);
    return;
  }
  const next =
    prev.length >= TRACE_LINE_LIMIT
      ? [...prev.slice(-(TRACE_LINE_LIMIT - 1)), line]
      : [...prev, line];
  requestTraces.set(requestId, next);
}

export function createTraceLogger(requestId?: string): TraceLogger {
  if (!requestId) {
    return () => {};
  }
  return (label: string, detail = ''): void => {
    appendRequestTrace(requestId, label, detail);
  };
}

export function getLastRequestTrace(requestId: string): string {
  if (!requestId) return '';
  const lines = requestTraces.get(requestId);
  if (!lines || lines.length === 0) return '';
  return lines[lines.length - 1];
}

export function clearRequestTrace(requestId: string): void {
  if (!requestId) return;
  requestTraces.delete(requestId);
}

export function clearAllRequestTraces(): void {
  requestTraces.clear();
}
