import type {
  AskAiSuccessResponse,
  AskProviderOptions,
  ExtensionSettings,
  ParsedQuestion,
} from '../../shared/types';
import { RequestCancelledError } from '../abort';
import {
  extractErrorDetail,
  fetchWithTimeout,
  filterValidImages,
  parseJsonResponse,
} from '../http';
import {
  buildStatelessPrompt,
  normalizeBaseUrl,
  parseModelRef,
  sessionFingerprint,
  toBasicAuth,
  withLocation,
} from './helpers';
import {
  askViaSession,
  deleteRemoteSession,
  dropLiveSession,
  getLiveSession,
  setLiveSession,
  withSessionQueue,
} from './session';
import {
  GENERATE_PATH,
  OPENCODE_BASIC_USER,
  type ModelRef,
  type OpenCodeGenerateResponse,
} from './types';

export { dropLiveSession, sessionFingerprint };

export async function askOpenCode(
  question: ParsedQuestion,
  promptText: string,
  settings: ExtensionSettings,
  options: AskProviderOptions = {},
): Promise<AskAiSuccessResponse> {
  const { history = [], signal, trace, isTest = false } = options;

  const base = normalizeBaseUrl(settings.opencodeBaseUrl);
  const token = settings.opencodeToken.trim();
  if (!token) {
    throw new Error(
      'Не указан токен (пароль) для провайдера OpenCode. Вставьте его в настройках расширения.',
    );
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Basic ${toBasicAuth(OPENCODE_BASIC_USER, token)}`,
  };

  const modelRef = parseModelRef(settings.opencodeModel);
  const images = filterValidImages(settings, question);
  const keep = settings.opencodeKeepSession;
  const fp = sessionFingerprint(settings, base, settings.opencodeModel);

  // Очередь: два вопроса подряд не пишут в сессию параллельно. Чтение
  // живой сессии и подчистка — внутри очереди, иначе второй быстрый
  // запрос работал бы со старой записью (пропустил бы ротацию, завёл бы
  // вторую сессию или недосчитал счётчик).
  const run = async (): Promise<string> => {
    // Подчищаем сессию, оставшуюся от прошлого запуска с галочкой, — на
    // любом запросе, не только сессионном. Тест («Проверить») её не трогает.
    if (!keep && !isTest) {
      const stale = await getLiveSession();
      if (stale) {
        await setLiveSession(undefined);
        await deleteRemoteSession(base, stale.id, headers);
      }
    }
    // Отменённый запрос, ещё стоящий в очереди, не трогает общую сессию.
    if (signal?.aborted) {
      throw new RequestCancelledError();
    }

    if (images.length > 0 || keep) {
      const live = await getLiveSession();
      return askViaSession({
        baseUrl: base,
        promptText,
        settings,
        history,
        images,
        modelRef,
        location: settings.opencodeLocation,
        headers,
        keepSession: keep,
        live,
        fp,
        signal,
        trace,
      });
    }

    const prompt = buildStatelessPrompt(promptText, settings, history);
    const endpoint = withLocation(
      `${base}${GENERATE_PATH}`,
      settings.opencodeLocation,
    );
    const body: { prompt: string; model?: ModelRef } = { prompt };
    if (modelRef) {
      body.model = modelRef;
    }

    const response = await fetchWithTimeout(
      endpoint,
      {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      },
      {
        timeoutMs: 120_000,
        signal,
        timeoutMessage: `Превышено время ожидания ответа от ${endpoint} (120 сек).`,
        connectionError: (reason) =>
          `Не удалось подключиться к OpenCode по адресу ${endpoint}.${reason}`,
        trace,
        traceLabel: 'opencode',
        startTraceDetail: `POST ${endpoint} model=${
          modelRef ? `${modelRef.providerID}/${modelRef.id}` : 'default'
        }`,
      },
    );

    const rawText = await response.text();
    if (!response.ok) {
      const detail = extractErrorDetail(rawText);
      throw new Error(
        `Ошибка OpenCode API (HTTP ${response.status})${detail ? `: ${detail}` : ''}`,
      );
    }

    const data = parseJsonResponse<OpenCodeGenerateResponse>(
      rawText,
      'OpenCode API',
    );
    const text = (data.data?.text ?? '').trim();
    trace?.('opencode', `answer ${text.length} chars`);
    if (!text) {
      throw new Error('OpenCode API вернул пустой ответ.');
    }
    return text;
  };

  // Очередь нужна только сессионным запросам: generate/text снова идёт
  // параллельно, и «Проверить» не ждёт за долгим запросом.
  const answer =
    images.length > 0 || keep ? await withSessionQueue(run) : await run();

  return {
    ok: true,
    answer,
    provider: 'opencode',
    model: settings.opencodeModel.trim() || 'default',
  };
}
