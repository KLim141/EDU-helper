import { buildQuestionPrompt } from '../shared/prompt';
import { loadSettings } from '../shared/storage';
import type {
  AskAiMessage,
  AskAiResponse,
  CaptureTabMessage,
  CaptureTabResponse,
  ChatTurn,
  ExtractedImage,
  ParsedQuestion,
  ProviderId,
  ThinkingLevel,
} from '../shared/types';
import { formatLatexInText } from './latex';
import { findEssaySubparts, parseQuestionElement } from './parser';

const PROVIDER_LABELS: Record<ProviderId, string> = {
  gemini: 'Gemini',
  'openai-compat': 'OpenAI-compat',
  claude: 'Claude',
  opencode: 'OpenCode',
};

const WIDGET_STYLES = `
:host {
  all: initial;
  display: block;
  margin-top: 10px;
  margin-bottom: 8px;
  font-family: system-ui, -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
  font-size: 14px;
  line-height: 1.45;
  color: #1e293b;
  box-sizing: border-box;
}

*, *::before, *::after {
  box-sizing: border-box;
}

.eh-card {
  background: #ffffff;
  border: 1px solid #d1d5db;
  border-radius: 0;
  overflow: hidden;
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.05);
}

.eh-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  background: #f8fafc;
}

.eh-brand {
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: #64748b;
  margin-right: 4px;
  user-select: none;
}

.eh-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  flex: 1 1 auto;
}

.eh-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 5px 11px;
  border-radius: 0;
  border: 1px solid #cbd5e1;
  background: #ffffff;
  color: #334155;
  font-family: inherit;
  font-size: 12.5px;
  font-weight: 500;
  line-height: 1.2;
  cursor: pointer;
  transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease;
}

.eh-btn:hover:not(:disabled) {
  background: #f1f5f9;
  border-color: #94a3b8;
  color: #0f172a;
}

.eh-btn:active:not(:disabled) {
  transform: translateY(0.5px);
}

.eh-btn:disabled {
  opacity: 0.65;
  cursor: not-allowed;
}

.eh-btn-primary {
  background: #639d56;
  border-color: #558b49;
  color: #ffffff;
  font-weight: 500;
}

.eh-btn-primary:hover:not(:disabled) {
  background: #558b49;
  border-color: #49783e;
  color: #ffffff;
}

.eh-btn-mini {
  background: #ffffff;
  border-color: #cbd5e1;
  color: #334155;
  font-size: 12px;
  padding: 3px 8px;
  flex-shrink: 0;
}

.eh-btn-mini:hover:not(:disabled) {
  background: #f1f5f9;
  border-color: #94a3b8;
  color: #0f172a;
}

.eh-btn-explain {
  background: #ffffff;
  border-color: #b7d5b0;
  color: #3b6b31;
  font-size: 12px;
  padding: 3px 9px;
  flex-shrink: 0;
}

.eh-btn-explain:hover:not(:disabled) {
  background: #e9f3e6;
  border-color: #8fbb85;
  color: #2d5425;
}

.eh-spinner {
  width: 13px;
  height: 13px;
  border: 2px solid rgba(255, 255, 255, 0.35);
  border-top-color: #ffffff;
  border-radius: 50%;
  animation: eh-spin 0.7s linear infinite;
}

.eh-spinner-green {
  border-color: rgba(99, 157, 86, 0.25);
  border-top-color: #639d56;
}

@keyframes eh-spin {
  to {
    transform: rotate(360deg);
  }
}

.eh-result {
  border-top: 1px solid #e2e8f0;
  background: #ffffff;
}

.eh-result[hidden] {
  display: none;
}

.eh-loading {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 9px 12px;
  color: #475569;
  font-size: 13px;
  background: #f8fafc;
}

.eh-error {
  margin: 8px 12px;
  padding: 8px 10px;
  border-radius: 0;
  background: #fef2f2;
  border: 1px solid #fecaca;
  color: #b91c1c;
  font-size: 13px;
  white-space: pre-wrap;
  word-break: break-word;
}

.eh-summary-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  background: #f3f8f1;
}

.eh-answer-pill {
  display: inline-flex;
  align-items: center;
  padding: 2px 7px;
  border-radius: 0;
  background: #e5f1e2;
  border: 1px solid #b7d5b0;
  color: #3b6b31;
  font-size: 11px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.03em;
  flex-shrink: 0;
}

.eh-short-answer {
  flex: 1 1 180px;
  color: #333333;
  font-size: 14px;
  font-weight: 400;
  word-break: break-word;
}

.eh-short-answer strong {
  font-weight: 400;
  color: inherit;
}

.eh-short-answer code {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 12px;
  background: #e5f1e2;
  border: 1px solid #c6dfc0;
  border-radius: 0;
  padding: 1px 4px;
  color: #2d5425;
}

.eh-summary-meta {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px;
  margin-left: auto;
  flex-shrink: 0;
}

.eh-badge {
  display: inline-flex;
  align-items: center;
  padding: 2px 7px;
  border-radius: 0;
  background: #ffffff;
  border: 1px solid #cbd5e1;
  color: #64748b;
  font-size: 11px;
  font-weight: 500;
}

.eh-explanation {
  border-top: 1px solid #d9ead5;
  padding: 10px 12px;
  background: #ffffff;
  color: #333333;
  font-size: 13.5px;
  line-height: 1.55;
  word-break: break-word;
}

.eh-explanation[hidden] {
  display: none;
}

.eh-explanation p {
  margin: 0 0 8px 0;
}

.eh-explanation p:last-child {
  margin-bottom: 0;
}

.eh-explanation strong {
  color: #0f172a;
  font-weight: 600;
}

.eh-explanation code {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 12px;
  background: #f1f5f9;
  border: 1px solid #e2e8f0;
  border-radius: 0;
  padding: 1px 5px;
  color: #0f172a;
}

.eh-explanation pre {
  margin: 8px 0;
  padding: 9px 11px;
  border-radius: 0;
  background: #f8fafc;
  border: 1px solid #e2e8f0;
  overflow-x: auto;
}

.eh-explanation pre code {
  display: block;
  background: transparent;
  border: none;
  padding: 0;
  font-size: 12px;
  line-height: 1.45;
  white-space: pre;
}

.eh-followup-thread {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 10px;
}

.eh-followup-thread:empty {
  display: none;
}

.eh-followup-msg {
  padding: 7px 10px;
  border: 1px solid #e2e8f0;
  font-size: 13px;
  line-height: 1.45;
}

.eh-followup-msg-user {
  background: #f8fafc;
  border-left: 3px solid #94a3b8;
  color: #334155;
}

.eh-followup-msg-ai {
  background: #f3f8f1;
  border-left: 3px solid #639d56;
  color: #1f2937;
}

.eh-followup-form {
  display: flex;
  gap: 6px;
  margin-top: 10px;
  padding-top: 10px;
  border-top: 1px solid #e5e7eb;
}

.eh-explain-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 10px;
}

.eh-followup-input {
  flex: 1;
  min-width: 0;
  padding: 6px 9px;
  border: 1px solid #cbd5e1;
  border-radius: 0;
  background: #ffffff;
  color: #1f2937;
  font-family: inherit;
  font-size: 13px;
  outline: none;
}

.eh-followup-input:focus {
  border-color: #639d56;
}
`;

/**
 * Splits a structured AI answer into a compact 1-line short answer and an expandable explanation.
 */
function splitAnswerAndExplanation(rawText: string): {
  shortAnswer: string;
  explanation: string;
} {
  const normalized = rawText.replace(/\r\n?/g, '\n').trim();
  if (!normalized) {
    return { shortAnswer: '', explanation: '' };
  }

  const cleanShortLine = (text: string): string =>
    text
      .replace(/\s*\n+\s*([).,;:])/g, '$1')
      .replace(/\n+/g, ' ')
      .replace(/^\s*(?:\*{1,2})?(?:ответ|answer)\s*[:—-]\s*(?:\*{1,2})?\s*/i, '')
      .replace(/^\*+|\*+$/g, '')
      .replace(/\s{2,}/g, ' ')
      .trim();

  const explainMatch = /(?:^|\n)\s*(?:\*{1,2})?(?:пояснение|объяснение|обоснование|explanation)\s*[:—-]\s*(?:\*{1,2})?\s*/i.exec(
    normalized,
  );

  if (explainMatch && explainMatch.index !== undefined) {
    const before = normalized.slice(0, explainMatch.index).trim();
    const after = normalized.slice(explainMatch.index + explainMatch[0].length).trim();
    const cleanedShort = cleanShortLine(before);
    if (cleanedShort) {
      return { shortAnswer: cleanedShort, explanation: after };
    }
  }

  const paragraphs = normalized.split(/\n{2,}/);
  if (paragraphs.length >= 2) {
    const firstParaCleaned = cleanShortLine(paragraphs[0]);
    if (firstParaCleaned && firstParaCleaned.length <= 160) {
      return {
        shortAnswer: firstParaCleaned,
        explanation: paragraphs.slice(1).join('\n\n').trim(),
      };
    }
  }

  const lines = normalized.split('\n');
  const firstIdx = lines.findIndex((line) => line.trim().length > 0);
  if (firstIdx === -1) {
    return { shortAnswer: cleanShortLine(normalized), explanation: '' };
  }

  const firstLine = cleanShortLine(lines[firstIdx]);
  const rest = lines
    .slice(firstIdx + 1)
    .join('\n')
    .trim();

  return {
    shortAnswer: firstLine || lines[firstIdx].trim(),
    explanation: rest,
  };
}

function appendInlineFormatted(parent: HTMLElement, text: string): void {
  const formatted = formatLatexInText(text);
  const tokenRegex = /(`[^`\n]+`|\*\*[^*\n]+\*\*)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(formatted)) !== null) {
    if (match.index > lastIndex) {
      parent.appendChild(document.createTextNode(formatted.slice(lastIndex, match.index)));
    }

    const token = match[0];
    if (token.startsWith('`') && token.endsWith('`')) {
      const codeEl = document.createElement('code');
      codeEl.textContent = token.slice(1, -1);
      parent.appendChild(codeEl);
    } else if (token.startsWith('**') && token.endsWith('**')) {
      const strongEl = document.createElement('strong');
      strongEl.textContent = token.slice(2, -2);
      parent.appendChild(strongEl);
    }

    lastIndex = match.index + token.length;
  }

  if (lastIndex < formatted.length) {
    parent.appendChild(document.createTextNode(formatted.slice(lastIndex)));
  }
}

function renderSafeMarkdown(rawText: string): DocumentFragment {
  const fragment = document.createDocumentFragment();
  const normalized = rawText.replace(/\r\n?/g, '\n').trim();
  if (!normalized) return fragment;

  const fenceRegex = /```(?:[a-zA-Z0-9_+-]+)?\n([\s\S]*?)```/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  const appendTextSegment = (segment: string): void => {
    const paragraphs = segment.split(/\n{2,}/);
    for (const para of paragraphs) {
      const trimmed = para.trim();
      if (!trimmed) continue;

      const p = document.createElement('p');
      const lines = trimmed.split('\n');
      lines.forEach((line, idx) => {
        if (idx > 0) {
          p.appendChild(document.createElement('br'));
        }
        appendInlineFormatted(p, line);
      });
      fragment.appendChild(p);
    }
  };

  while ((match = fenceRegex.exec(normalized)) !== null) {
    if (match.index > lastIndex) {
      appendTextSegment(normalized.slice(lastIndex, match.index));
    }

    const pre = document.createElement('pre');
    const code = document.createElement('code');
    code.textContent = match[1].replace(/\n$/, '');
    pre.appendChild(code);
    fragment.appendChild(pre);

    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < normalized.length) {
    appendTextSegment(normalized.slice(lastIndex));
  }

  return fragment;
}

async function copyTextToClipboard(text: string): Promise<void> {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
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

function waitAnimationFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

const SEND_TIMEOUT_MS = 135_000;

/** sendMessage без таймаута висит вечно, если фон не ответил — ограничиваем ожидание. */
function sendWithTimeout<T>(message: unknown): Promise<T> {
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

function loadImageFromDataUrl(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Не удалось декодировать скриншот вкладки.'));
    img.src = dataUrl;
  });
}

async function captureQuestionScreenshot(
  queEl: HTMLElement,
  host: HTMLElement,
): Promise<ExtractedImage> {
  const captureTarget =
    (queEl.querySelector('.formulation') as HTMLElement | null) ?? queEl;

  captureTarget.scrollIntoView({ behavior: 'instant', block: 'nearest' });

  const hostsToHide = new Set<HTMLElement>([host]);
  for (const entry of hostEntries) {
    if (entry.host.isConnected && queEl.contains(entry.host)) {
      hostsToHide.add(entry.host);
    }
  }
  const prevVisibilities = Array.from(hostsToHide).map((el) => ({
    el,
    visibility: el.style.visibility,
  }));
  for (const { el } of prevVisibilities) {
    el.style.visibility = 'hidden';
  }

  let response: CaptureTabResponse | undefined;
  try {
    // Wait two frames so the browser repaints without our widgets visible
    await waitAnimationFrame();
    await waitAnimationFrame();

    const msg: CaptureTabMessage = { type: 'CAPTURE_TAB' };
    response = await sendWithTimeout<CaptureTabResponse | undefined>(msg);
  } finally {
    for (const { el, visibility } of prevVisibilities) {
      el.style.visibility = visibility;
    }
  }

  if (!response || !response.ok) {
    throw new Error(response?.error ?? 'Не удалось захватить скриншот вкладки.');
  }

  const rect = captureTarget.getBoundingClientRect();
  const fullImg = await loadImageFromDataUrl(response.dataUrl);
  const scaleX = fullImg.naturalWidth / Math.max(1, window.innerWidth);
  const scaleY = fullImg.naturalHeight / Math.max(1, window.innerHeight);

  const sx = Math.max(0, Math.floor(rect.left * scaleX));
  const sy = Math.max(0, Math.floor(rect.top * scaleY));
  const sw = Math.min(
    fullImg.naturalWidth - sx,
    Math.max(1, Math.ceil(rect.width * scaleX)),
  );
  const sh = Math.min(
    fullImg.naturalHeight - sy,
    Math.max(1, Math.ceil(rect.height * scaleY)),
  );

  const maxOutWidth = 1400;
  const outScale = sw > maxOutWidth ? maxOutWidth / sw : 1;
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(sw * outScale));
  canvas.height = Math.max(1, Math.round(sh * outScale));

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D контекст недоступен.');
  }
  ctx.drawImage(fullImg, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);

  const croppedDataUrl = canvas.toDataURL('image/png');
  const base64 = croppedDataUrl.replace(/^data:image\/png;base64,/, '');

  return {
    url: 'screenshot://question',
    alt: 'Скриншот блока вопроса',
    mimeType: 'image/png',
    base64,
  };
}

interface HostEntry {
  host: HTMLElement;
  parent: Node;
  next: Node | null;
}

const mountedQuestions = new WeakSet<HTMLElement>();
const hostEntries: HostEntry[] = [];

export function isQuestionMounted(queEl: HTMLElement): boolean {
  return mountedQuestions.has(queEl);
}

/**
 * Shows/hides every mounted widget. When hidden the host is detached from the
 * DOM entirely (no trace left); when shown it is re-inserted at its old spot.
 */
export function applyWidgetsVisibility(hidden: boolean): void {
  for (const entry of hostEntries) {
    if (hidden) {
      if (entry.host.parentNode) entry.host.remove();
    } else if (!entry.host.parentNode && entry.parent.isConnected) {
      const next =
        entry.next && entry.next.parentNode === entry.parent ? entry.next : null;
      entry.parent.insertBefore(entry.host, next);
    }
  }
}

interface WidgetAnchor {
  parent: Node;
  next: Node | null;
  scope: HTMLElement | null;
}

/**
 * Where to place widget hosts. For "detailed" questions with several answer
 * fields (otmultiessay) — one host under each answer block; otherwise a single
 * host below the whole formulation, as before.
 */
function resolveAnchors(queEl: HTMLElement): WidgetAnchor[] {
  const subparts = findEssaySubparts(queEl);
  if (subparts.length > 0) {
    const anchors: WidgetAnchor[] = [];
    for (const part of subparts) {
      const parent = part.block.parentElement;
      if (!parent) continue;
      anchors.push({ parent, next: part.block.nextSibling, scope: part.block });
    }
    if (anchors.length > 0) return anchors;
  }

  const formulation = queEl.querySelector('.formulation');
  const content = queEl.querySelector('.content');
  if (formulation && formulation.parentElement) {
    return [
      { parent: formulation.parentElement, next: formulation.nextSibling, scope: null },
    ];
  }
  if (content) {
    return [{ parent: content, next: null, scope: null }];
  }
  return [{ parent: queEl, next: null, scope: null }];
}

/**
 * Mounts an isolated Shadow DOM EDU-helper widget below a Moodle `.que` question block.
 * Safe to call repeatedly on the same element (idempotent).
 * When `hidden` is true, builds the widget detached from the DOM until shown via Alt+E.
 */
export function mountQuestionWidget(queEl: HTMLElement, hidden = false): void {
  if (mountedQuestions.has(queEl)) {
    return;
  }
  mountedQuestions.add(queEl);

  for (const anchor of resolveAnchors(queEl)) {
    mountWidgetHost(queEl, anchor, hidden);
  }
}

function mountWidgetHost(
  queEl: HTMLElement,
  anchor: WidgetAnchor,
  hidden: boolean,
): void {
  const host = document.createElement('div');
  const parent = anchor.parent;
  const next = anchor.next;
  const scope = anchor.scope;

  if (!hidden) {
    parent.insertBefore(host, next);
  }
  hostEntries.push({ host, parent, next });

  const shadow = host.attachShadow({ mode: 'closed' });

  const styleEl = document.createElement('style');
  styleEl.textContent = WIDGET_STYLES;
  shadow.appendChild(styleEl);

  const card = document.createElement('div');
  card.className = 'eh-card';

  const toolbar = document.createElement('div');
  toolbar.className = 'eh-toolbar';

  const brand = document.createElement('span');
  brand.className = 'eh-brand';
  brand.textContent = 'EDU-helper';
  toolbar.appendChild(brand);

  const actions = document.createElement('div');
  actions.className = 'eh-actions';

  const askBtn = document.createElement('button');
  askBtn.type = 'button';
  askBtn.className = 'eh-btn eh-btn-primary';
  askBtn.textContent = 'Спросить ИИ';

  const screenshotAskBtn = document.createElement('button');
  screenshotAskBtn.type = 'button';
  screenshotAskBtn.className = 'eh-btn eh-btn-primary';
  screenshotAskBtn.textContent = 'Спросить скриншотом';
  screenshotAskBtn.title =
    'Сразу сделать скриншот блока вопроса и отправить его в ИИ';

  const copyBtn = document.createElement('button');
  copyBtn.type = 'button';
  copyBtn.className = 'eh-btn';
  copyBtn.textContent = 'Копировать промпт';

  actions.append(askBtn, screenshotAskBtn, copyBtn);
  toolbar.appendChild(actions);

  const resultContainer = document.createElement('div');
  resultContainer.className = 'eh-result';
  resultContainer.hidden = true;

  card.append(toolbar, resultContainer);
  shadow.appendChild(card);

  let isLoading = false;
  let copyResetTimer: number | undefined;
  let lastParsedQuestion: ParsedQuestion | null = null;
  let localTurns: ChatTurn[] = [];

  const setAskButtonLoading = (loading: boolean): void => {
    isLoading = loading;
    askBtn.disabled = loading;
    askBtn.textContent = loading ? 'Думаю…' : 'Спросить ИИ';
    screenshotAskBtn.disabled = loading;
    screenshotAskBtn.textContent = loading ? 'Думаю…' : 'Спросить скриншотом';
  };

  const renderLoadingState = (statusText = 'Запрашиваем ответ у ИИ…'): void => {
    resultContainer.replaceChildren();
    resultContainer.hidden = false;

    const loadingRow = document.createElement('div');
    loadingRow.className = 'eh-loading';

    const spinner = document.createElement('span');
    spinner.className = 'eh-spinner eh-spinner-green';

    const label = document.createElement('span');
    label.textContent = statusText;

    loadingRow.append(spinner, label);
    resultContainer.appendChild(loadingRow);
  };

  const renderErrorState = (errorMessage: string): void => {
    resultContainer.replaceChildren();
    resultContainer.hidden = false;

    const errBox = document.createElement('div');
    errBox.className = 'eh-error';
    errBox.textContent = `Ошибка: ${errorMessage}`;
    resultContainer.appendChild(errBox);
  };

  const runAsk = async (options?: {
    thinkingLevelOverride?: ThinkingLevel;
    withScreenshot?: boolean;
  }): Promise<void> => {
    if (isLoading) return;

    const isDeep = options?.thinkingLevelOverride === 'HIGH';
    const isScreenshot = Boolean(options?.withScreenshot);

    setAskButtonLoading(true);
    renderLoadingState(
      isScreenshot
        ? 'Делаем скриншот вопроса и отправляем в ИИ…'
        : isDeep
          ? 'Переспрашиваем глубже (HIGH)…'
          : 'Запрашиваем ответ у ИИ…',
    );

    try {
      const settings = await loadSettings();
      const question = await parseQuestionElement(
        queEl,
        isScreenshot ? false : settings.includeImages,
        scope,
      );

      let promptText = buildQuestionPrompt(question);

      if (isScreenshot) {
        const screenshotImg = await captureQuestionScreenshot(queEl, host);
        question.images = [screenshotImg];
        promptText =
          `${promptText}\n\n[К вопросу приложен скриншот блока задания — ориентируйся прежде всего на изображение, если текст/формулы/таблицы распарсились неточно.]`;
      } else if (isDeep) {
        promptText =
          `${promptText}\n\n[Проверь решение максимально внимательно шаг за шагом перед итоговым ответом.]`;
      }

      lastParsedQuestion = question;

      const message: AskAiMessage = {
        type: 'ASK_AI',
        payload: {
          question,
          promptText,
          thinkingLevelOverride: options?.thinkingLevelOverride,
          forceIncludeImages: isScreenshot,
        },
      };

      const response = await sendWithTimeout<AskAiResponse | undefined>(
        message,
      );

      if (!response) {
        renderErrorState(
          'Фоновый сервис расширения не ответил. Попробуйте перезагрузить страницу или проверить настройки.',
        );
        return;
      }

      if (!response.ok) {
        renderErrorState(response.error || 'Неизвестная ошибка провайдера ИИ.');
        return;
      }

      localTurns = [{ user: promptText, assistant: response.answer }];
      renderSuccessState(
        response.answer,
        response.provider,
        response.model,
        isDeep ? 'HIGH' : isScreenshot ? 'Скрин' : undefined,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      renderErrorState(msg || 'Не удалось выполнить запрос к ИИ.');
    } finally {
      setAskButtonLoading(false);
    }
  };

  const renderSuccessState = (
    answer: string,
    provider: ProviderId,
    model: string,
    modeTag?: string,
  ): void => {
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

    const badge = document.createElement('span');
    badge.className = 'eh-badge';
    const providerName = PROVIDER_LABELS[provider] ?? provider;
    const baseLabel = model ? `${providerName} · ${model}` : providerName;
    badge.textContent = modeTag ? `${baseLabel} · ${modeTag}` : baseLabel;
    meta.appendChild(badge);

    // "Глубже" (HIGH effort re-ask) button — placed inside the expanded explanation panel
    const deeperBtn = document.createElement('button');
    deeperBtn.type = 'button';
    deeperBtn.className = 'eh-btn eh-btn-mini';
    deeperBtn.textContent = 'Переспросить глубже (HIGH)';
    deeperBtn.title = 'Переспросить с максимальной глубиной рассуждений (HIGH)';
    deeperBtn.addEventListener('click', () => {
      void runAsk({ thinkingLevelOverride: 'HIGH' });
    });

    // "Скрин" (capture .que screenshot & send to AI) button
    const screenshotBtn = document.createElement('button');
    screenshotBtn.type = 'button';
    screenshotBtn.className = 'eh-btn eh-btn-mini';
    screenshotBtn.textContent = 'Скрин';
    screenshotBtn.title = 'Отправить скриншот вопроса в ИИ (если текст/формулы спарсились криво)';
    screenshotBtn.addEventListener('click', () => {
      void runAsk({ withScreenshot: true });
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
      if (!followUpText || followUpBusy || !lastParsedQuestion) return;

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
        const msg: AskAiMessage = {
          type: 'ASK_AI',
          payload: {
            question: { ...lastParsedQuestion, images: [] },
            promptText: followUpText,
            followUpHistory: localTurns,
          },
        };
        const res = await sendWithTimeout<AskAiResponse | undefined>(msg);

        const aiBubble = document.createElement('div');
        aiBubble.className = 'eh-followup-msg eh-followup-msg-ai';

        if (!res || !res.ok) {
          aiBubble.textContent = `Ошибка: ${res?.error ?? 'Нет ответа от ИИ.'}`;
        } else {
          localTurns.push({ user: followUpText, assistant: res.answer });
          aiBubble.appendChild(renderSafeMarkdown(res.answer));
        }
        followUpThread.appendChild(aiBubble);
      } catch (err) {
        const aiBubble = document.createElement('div');
        aiBubble.className = 'eh-followup-msg eh-followup-msg-ai';
        aiBubble.textContent = `Ошибка: ${err instanceof Error ? err.message : String(err)}`;
        followUpThread.appendChild(aiBubble);
      } finally {
        followUpBusy = false;
        followUpInput.disabled = false;
        followUpSubmit.disabled = false;
        followUpSubmit.textContent = 'Спросить';
        followUpInput.focus();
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

    meta.append(screenshotBtn, explainBtn);
    summaryRow.append(pill, shortEl, meta);
    resultContainer.append(summaryRow, explanationBox);
  };

  askBtn.addEventListener('click', () => {
    void runAsk();
  });

  screenshotAskBtn.addEventListener('click', () => {
    void runAsk({ withScreenshot: true });
  });

  copyBtn.addEventListener('click', async () => {
    try {
      const question = await parseQuestionElement(queEl, false, scope);
      const promptText = buildQuestionPrompt(question);
      await copyTextToClipboard(promptText);

      copyBtn.textContent = 'Скопировано!';
      if (copyResetTimer !== undefined) {
        window.clearTimeout(copyResetTimer);
      }
      copyResetTimer = window.setTimeout(() => {
        copyBtn.textContent = 'Копировать промпт';
        copyResetTimer = undefined;
      }, 1800);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      renderErrorState(`Не удалось скопировать промпт: ${msg}`);
    }
  });
}
