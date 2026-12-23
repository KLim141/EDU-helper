import { fnv1aHash } from '../../shared/hash';
import { buildEffectiveSystemPrompt } from '../../shared/prompt';
import type { ChatTurn, ExtensionSettings } from '../../shared/types';
import {
  GENERATE_PATH,
  OPENCODE_BASIC_USER,
  type ModelRef,
  type SessionMessageItem,
} from './types';

export function toBasicAuth(user: string, pass: string): string {
  const bytes = new TextEncoder().encode(`${user}:${pass}`);
  let binary = '';
  for (const b of bytes) {
    binary += String.fromCharCode(b);
  }
  return btoa(binary);
}

/**
 * Корень API без хвоста эндпоинта: и generate/text, и сессионные роуты
 * строятся от одного базового адреса.
 */
export function normalizeBaseUrl(rawBaseUrl: string): string {
  const trimmed = rawBaseUrl.trim().replace(/\/+$/, '');
  if (!trimmed) {
    throw new Error(
      'Не указан Base URL для провайдера OpenCode. Укажите адрес сервера в настройках расширения.',
    );
  }
  if (trimmed.endsWith(GENERATE_PATH)) {
    return trimmed.slice(0, -GENERATE_PATH.length);
  }
  return trimmed;
}

/**
 * Провайдер llamacpp объявлен в проектной локации, а не в дефолтной, поэтому
 * локация передаётся query-параметром location[directory].
 */
export function withLocation(endpoint: string, rawDirectory: string): string {
  const dir = rawDirectory.trim();
  if (!dir) {
    return endpoint;
  }
  const sep = endpoint.includes('?') ? '&' : '?';
  return `${endpoint}${sep}location%5Bdirectory%5D=${encodeURIComponent(dir)}`;
}

/**
 * Модель задаётся строкой "providerID/modelID" (например opencode/deepseek-v4.1-flash-free).
 */
export function parseModelRef(rawModel: string): ModelRef | null {
  const model = rawModel.trim();
  if (!model) {
    return null;
  }
  const slash = model.lastIndexOf('/');
  if (slash > 0 && slash < model.length - 1) {
    return {
      providerID: model.slice(0, slash),
      id: model.slice(slash + 1),
    };
  }
  return { providerID: OPENCODE_BASIC_USER, id: model };
}

/**
 * Эндпоинт generate/text стейтлес и принимает одну строку prompt,
 * поэтому системный промпт, история и вопрос склеиваются в один текст.
 */
export function buildStatelessPrompt(
  promptText: string,
  settings: ExtensionSettings,
  history: ChatTurn[],
): string {
  const parts: string[] = [];
  const systemPrompt = buildEffectiveSystemPrompt(settings);
  if (systemPrompt) {
    parts.push(systemPrompt);
  }
  for (const turn of history) {
    parts.push(`Вопрос: ${turn.user}\nОтвет: ${turn.assistant}`);
  }
  parts.push(promptText);
  return parts.join('\n\n');
}

export function extractAssistantAnswer(items: SessionMessageItem[]): {
  answer: string;
  summary: string;
} {
  let answer = '';
  const summary: string[] = [];
  for (const item of items) {
    const role = item.type ?? item.info?.role ?? '?';
    const parts = item.content ?? item.parts ?? [];
    summary.push(`${role}[${parts.map((p) => p.type ?? '?').join(',')}]`);
    if (item.type !== 'assistant' && item.info?.role !== 'assistant') {
      continue;
    }
    const texts = parts
      .filter((p) => p.type === 'text' && typeof p.text === 'string')
      .map((p) => p.text as string);
    if (texts.join('').trim()) {
      answer = texts.join('\n');
    }
  }
  return { answer: answer.trim(), summary: summary.join(' ') };
}

/**
 * Отбрасывает сообщения, которые уже были в сессии до отправки нового промпта
 * (по id сообщения, либо по индексу, если id недоступны).
 */
export function filterFreshItems(
  items: SessionMessageItem[],
  seenIds: ReadonlySet<string>,
  baseCount: number,
): SessionMessageItem[] {
  return items.filter((item, idx) => {
    const msgId = item.id ?? item.info?.id;
    if (msgId && seenIds.size > 0) {
      return !seenIds.has(msgId);
    }
    return idx >= baseCount;
  });
}

/**
 * Отпечаток контекста сессии: при смене системного промпта/.md-профиля,
 * базового адреса, модели или локации старую сессию нельзя переиспользовать.
 */
export function sessionFingerprint(
  settings: ExtensionSettings,
  baseUrl: string,
  model: string,
): string {
  // В хранилище хранится хеш, а не весь промпт (вместе с .md).
  const src = [
    buildEffectiveSystemPrompt(settings),
    baseUrl,
    model,
    settings.opencodeLocation.trim(),
  ].join('\n');
  return fnv1aHash(src, 16);
}
