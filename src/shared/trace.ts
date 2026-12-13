// Трассировка запросов к ИИ-провайдерам: последние строки лежат в
// browser.storage.local, а виджет показывает последнюю прямо во время
// загрузки — по ней видно, где застрял запрос (отправлен / ждём ответа / ошибка).
const TRACE_KEY = 'providerTrace';
const TRACE_LIMIT = 40;

export async function traceProvider(label: string, detail = ''): Promise<void> {
  try {
    const stored = await browser.storage.local.get(TRACE_KEY);
    const prev = Array.isArray(stored[TRACE_KEY]) ? (stored[TRACE_KEY] as string[]) : [];
    const line = `${new Date().toISOString()} ${label}${detail ? ` ${detail}` : ''}`;
    await browser.storage.local.set({
      [TRACE_KEY]: [...prev.slice(-(TRACE_LIMIT - 1)), line],
    });
  } catch {
    // трассировка не должна ломать запрос
  }
}

// Сбрасывает трассировку и пишет стартовую строку текущего запроса, чтобы
// виджет под спиннером не показывал чужие/старые логи прошлого запроса.
export async function resetTrace(label: string): Promise<void> {
  try {
    const line = `${new Date().toISOString()} ${label} request started`;
    await browser.storage.local.set({ [TRACE_KEY]: [line] });
  } catch {
    // трассировка не должна ломать запрос
  }
}

export async function lastTraceLine(): Promise<string> {
  try {
    const stored = await browser.storage.local.get(TRACE_KEY);
    const prev = Array.isArray(stored[TRACE_KEY]) ? (stored[TRACE_KEY] as string[]) : [];
    return prev.length ? prev[prev.length - 1] : '';
  } catch {
    return '';
  }
}