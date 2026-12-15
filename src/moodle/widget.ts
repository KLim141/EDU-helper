import { buildQuestionPrompt } from '../shared/prompt';
import { STANKIN_LOGO_DATA_URL } from '../shared/stankinLogo';
import { loadSettings, saveSettings } from '../shared/storage';
import { lastTraceLine } from '../shared/trace';
import {
  getEffectiveIncludeImages,
  type AskAiMessage,
  type AskAiResponse,
  CancelAiMessage,
  CaptureTabMessage,
  CaptureTabResponse,
  ChatTurn,
  ExtensionSettings,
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

// Пресеты для дропдауна у плашки модели: выбор слова-провайдера переключает
// только провайдера; модель каждого провайдера остаётся пользовательской.
const MODEL_PRESETS: ReadonlyArray<{
  provider: ProviderId;
  word: string;
}> = [
  { provider: 'gemini', word: 'gemini' },
  { provider: 'openai-compat', word: 'openai-compatible' },
  { provider: 'claude', word: 'claude' },
  { provider: 'opencode', word: 'opencode' },
];

// Цикл провайдеров для Alt+A: перебирает пресеты по кругу.
let cycleBusy = false;

/** Есть ли у провайдера API-ключ (токен) — фильтр цикла Alt+A. */
function hasProviderApiKey(
  settings: ExtensionSettings,
  provider: ProviderId,
): boolean {
  switch (provider) {
    case 'gemini':
      return settings.geminiApiKey.trim().length > 0;
    case 'claude':
      return settings.claudeApiKey.trim().length > 0;
    case 'openai-compat':
      return settings.openaiApiKey.trim().length > 0;
    case 'opencode':
      return settings.opencodeToken.trim().length > 0;
  }
}

/** Alt+A: следующий провайдер из пресетов по кругу; reverse — обратно. */
export function cycleModelPreset(reverse = false): void {
  if (cycleBusy) return;
  cycleBusy = true;
  void (async () => {
    try {
      const current = await loadSettings();
      // Цикл только по провайдерам с API-ключом; если ни у кого нет — по всем.
      const configured = MODEL_PRESETS.filter((p) =>
        hasProviderApiKey(current, p.provider),
      );
      const list = configured.length > 0 ? configured : MODEL_PRESETS;
      const idx = list.findIndex((p) => p.provider === current.provider);
      const next =
        idx < 0
          ? reverse
            ? list[list.length - 1]
            : list[0]
          : list[(idx + (reverse ? -1 : 1) + list.length) % list.length];
      if (!next || next.provider === current.provider) return;
      // Меняем только провайдера — модель провайдера остаётся пользовательской.
      const updated = { ...current, provider: next.provider };
      await saveSettings(updated);
    } catch (err) {
      console.warn('EDU-helper: не удалось переключить провайдера.', err);
    } finally {
      cycleBusy = false;
    }
  })();
}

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
  flex: 0 1 auto;
}

.eh-toolbar-meta {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px;
  margin-left: auto;
  max-width: 100%;
  user-select: none;
}

.eh-meta-chip {
  display: inline-flex;
  align-items: center;
  max-width: 220px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  padding: 2px 7px;
  border-radius: 0;
  border: 1px solid #d1d5db;
  background: #ffffff;
  color: #64748b;
  font-size: 11px;
  font-weight: 500;
  line-height: 1.3;
}

.eh-meta-chip-profile {
  border-color: #b7d5b0;
  background: #f3f8f1;
  color: #3b6b31;
}

/* Квадратик-кнопка справа от плашки модели и её дропдаун провайдеров. */
.eh-meta-model-wrap {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.eh-model-toggle {
  width: 20px;
  height: 20px;
  padding: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid #d1d5db;
  border-radius: 0;
  background: #ffffff;
  color: #64748b;
  font-size: 10px;
  line-height: 1;
  cursor: pointer;
}

.eh-model-toggle:hover {
  border-color: #94a3b8;
  color: #334155;
}

.eh-model-menu {
  position: fixed;
  z-index: 999999;
  display: flex;
  flex-direction: column;
  min-width: 140px;
  background: #ffffff;
  border: 1px solid #d1d5db;
  box-shadow: 0 2px 6px rgba(15, 23, 42, 0.12);
}

/* display:flex перебивает UA-правило [hidden] — явное правило скрытия. */
.eh-model-menu[hidden] {
  display: none;
}

.eh-model-menu-item {
  padding: 4px 10px;
  border: 0;
  background: #ffffff;
  color: #334155;
  font-family: inherit;
  font-size: 11px;
  text-align: left;
  cursor: pointer;
}

.eh-model-menu-item:hover {
  background: #f1f5f9;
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

.eh-btn[hidden] {
  display: none;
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

.eh-btn-cancel {
  margin-left: auto;
  border-color: #fca5a5;
  color: #b91c1c;
  background: #ffffff;
}

.eh-btn-cancel:hover:not(:disabled) {
  background: #fef2f2;
  border-color: #f87171;
  color: #991b1b;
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

.eh-trace {
  padding: 4px 12px 8px;
  color: #64748b;
  font-family: ui-monospace, 'Cascadia Mono', Consolas, monospace;
  font-size: 11px;
  background: #f8fafc;
  word-break: break-all;
}

.eh-trace:empty {
  display: none;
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

.eh-logo-wrap {
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
  margin-right: 2px;
  user-select: none;
}

.eh-logo-wrap[hidden] {
  display: none;
}

.eh-logo {
  display: block;
  height: 28px;
  width: auto;
  max-width: 160px;
  object-fit: contain;
}

.eh-brand[hidden] {
  display: none;
}

/* --- Режим «В тон странице» (blend): прозрачные поверхности, цвета и шрифт
   берутся у окружающего блока вопроса через CSS-переменные на хосте
   (--eh-page-bg / --eh-page-color / --eh-page-font), которые выставляет
   updateToolbarMeta() по данным samplePageStyles(). Виджет выглядит
   частью страницы ЭОС. --- */

.eh-card.eh-blend {
  background: transparent;
  border: none;
  box-shadow: none;
  color: var(--eh-page-color, inherit);
  font-family: var(--eh-page-font, inherit);
}

.eh-blend .eh-toolbar {
  background: transparent;
  padding-left: 0;
  padding-right: 0;
}

.eh-blend .eh-logo {
  height: 34px;
}

.eh-blend .eh-brand {
  color: var(--eh-page-color, inherit);
  opacity: 0.75;
}

.eh-blend .eh-btn {
  background: transparent;
  border-color: color-mix(in srgb, var(--eh-page-color, #333333) 28%, transparent);
  color: var(--eh-page-color, inherit);
}

.eh-blend .eh-btn:hover:not(:disabled) {
  background: transparent;
  border-color: color-mix(in srgb, var(--eh-page-color, #333333) 55%, transparent);
  text-decoration: underline;
}

/* Основная кнопка в blend-режиме — как нативные зелёные кнопки ЭОС
   («Назад», «Следующая страница»): тот же #639d56, квадратные углы. */
.eh-blend .eh-btn-primary {
  background: #639d56;
  border-color: #558b49;
  color: #ffffff;
}

.eh-blend .eh-btn-primary:hover:not(:disabled) {
  background: #558b49;
  border-color: #49783e;
  color: #ffffff;
  text-decoration: none;
}

.eh-blend .eh-btn-mini {
  background: transparent;
  border-color: color-mix(in srgb, var(--eh-page-color, #333333) 28%, transparent);
  color: var(--eh-page-color, inherit);
}

.eh-blend .eh-btn-explain {
  background: transparent;
  border-color: color-mix(in srgb, var(--eh-page-color, #333333) 28%, transparent);
  color: var(--eh-page-color, inherit);
}

.eh-blend .eh-btn-explain:hover:not(:disabled) {
  background: transparent;
  border-color: color-mix(in srgb, var(--eh-page-color, #333333) 55%, transparent);
  color: var(--eh-page-color, inherit);
}

.eh-blend .eh-meta-chip {
  background: transparent;
  border-color: color-mix(in srgb, var(--eh-page-color, #333333) 22%, transparent);
  color: var(--eh-page-color, inherit);
  opacity: 0.8;
}

.eh-blend .eh-meta-chip-profile {
  border-color: color-mix(in srgb, var(--eh-page-color, #333333) 22%, transparent);
  background: transparent;
  color: var(--eh-page-color, inherit);
}

.eh-blend .eh-model-toggle {
  background: transparent;
  border-color: color-mix(in srgb, var(--eh-page-color, #333333) 22%, transparent);
  color: var(--eh-page-color, inherit);
  opacity: 0.8;
}

.eh-blend .eh-result {
  border-top: 1px solid color-mix(in srgb, var(--eh-page-color, #333333) 18%, transparent);
  background: transparent;
}

.eh-blend .eh-loading {
  background: transparent;
  color: var(--eh-page-color, inherit);
  padding-left: 0;
  padding-right: 0;
}

.eh-blend .eh-trace {
  background: transparent;
  padding-left: 0;
  padding-right: 0;
}

.eh-blend .eh-error {
  background: transparent;
}

.eh-blend .eh-summary-row {
  background: transparent;
  padding-left: 0;
  padding-right: 0;
}

.eh-blend .eh-answer-pill {
  background: transparent;
  border: none;
  padding-left: 0;
  color: #639d56;
}

.eh-blend .eh-short-answer {
  color: var(--eh-page-color, inherit);
}

.eh-blend .eh-short-answer code {
  background: transparent;
  border-color: color-mix(in srgb, var(--eh-page-color, #333333) 25%, transparent);
  color: inherit;
}

.eh-blend .eh-badge {
  background: transparent;
  border-color: color-mix(in srgb, var(--eh-page-color, #333333) 25%, transparent);
  color: var(--eh-page-color, inherit);
}

.eh-blend .eh-explanation {
  border-top: 1px solid color-mix(in srgb, var(--eh-page-color, #333333) 18%, transparent);
  background: transparent;
  color: var(--eh-page-color, inherit);
  padding-left: 0;
  padding-right: 0;
}

.eh-blend .eh-explanation strong {
  color: inherit;
}

.eh-blend .eh-explanation code {
  background: transparent;
  border-color: color-mix(in srgb, var(--eh-page-color, #333333) 25%, transparent);
  color: inherit;
}

.eh-blend .eh-explanation pre {
  background: transparent;
  border-color: color-mix(in srgb, var(--eh-page-color, #333333) 25%, transparent);
}

.eh-blend .eh-followup-msg {
  border-color: color-mix(in srgb, var(--eh-page-color, #333333) 20%, transparent);
  background: transparent;
  color: var(--eh-page-color, inherit);
}

.eh-blend .eh-followup-msg-user {
  background: transparent;
  border-left-color: color-mix(in srgb, var(--eh-page-color, #333333) 40%, transparent);
  color: var(--eh-page-color, inherit);
}

.eh-blend .eh-followup-msg-ai {
  background: transparent;
  color: var(--eh-page-color, inherit);
}

.eh-blend .eh-followup-form {
  border-top-color: color-mix(in srgb, var(--eh-page-color, #333333) 18%, transparent);
}

.eh-blend .eh-followup-input {
  background: transparent;
  border-color: color-mix(in srgb, var(--eh-page-color, #333333) 35%, transparent);
  color: var(--eh-page-color, inherit);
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
  scroll = true,
): Promise<ExtractedImage> {
  const captureTarget =
    (queEl.querySelector('.formulation') as HTMLElement | null) ?? queEl;

  // captureVisibleTab снимает только видимую область вкладки, поэтому блок
  // должен быть в кадре. В ручном режиме скроллим всегда; в автозапросе
  // (keepScroll) — только если блок не целиком во вьюпорте, а позицию
  // пользователя восстанавливаем после захвата.
  const savedScrollX = window.scrollX;
  const savedScrollY = window.scrollY;
  let scrolled = false;
  if (scroll) {
    captureTarget.scrollIntoView({ behavior: 'instant', block: 'nearest' });
    scrolled = true;
  } else {
    const r = captureTarget.getBoundingClientRect();
    const inView =
      r.top >= 0 &&
      r.bottom <= window.innerHeight &&
      r.left >= 0 &&
      r.right <= window.innerWidth;
    if (!inView) {
      captureTarget.scrollIntoView({ behavior: 'instant', block: 'nearest' });
      scrolled = true;
    }
  }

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

  // Внешний finally возвращает скролл на любом пути выхода (успех или
  // исключение: таймаут фонового сервиса, ошибка декодирования, нет canvas).
  try {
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
      throw new Error(
        response?.error ?? 'Не удалось захватить скриншот вкладки.',
      );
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
  } finally {
    // Возвращаем пользователю его позицию, если скролдили ради захвата.
    if (scrolled) {
      window.scrollTo({
        left: savedScrollX,
        top: savedScrollY,
        behavior: 'instant',
      });
    }
  }
}

interface HostEntry {
  host: HTMLElement;
  parent: Node;
  next: Node | null;
  applySettings: (settings: ExtensionSettings) => void;
  syncStealthDot: () => void;
  scheduleAutoAsk: () => void;
}

interface CachedAnswer {
  answer: string;
  provider: ProviderId;
  model: string;
  modeTag?: string;
  localTurns: ChatTurn[];
  savedAt: number;
}

const SESSION_CACHE_PREFIX = 'edu_helper_ans_v1:';
const SESSION_CACHE_MAX_ENTRIES = 60;

const mountedQuestions = new WeakSet<HTMLElement>();
let hostEntries: HostEntry[] = [];
let cachedSettings: ExtensionSettings | null = null;
let settingsLoadPromise: Promise<ExtensionSettings> | null = null;

// Стелс-режим: виджеты не вставляются в DOM, но триггеры Alt+1/Alt+2/Alt+3/Alt+S живут.
let stealthMode = false;
// Таймеры автоубирания точек (настройка stealthDotDuration): вопрос → timer.
const dotRemovalTimers = new Map<HTMLElement, number>();
// Автозапрос ИИ при заходе на страницу с вопросами (очередь по одному вопросу).
let autoAskEnabled = false;
// Автозапрос в режиме скриншота: каждый вопрос очереди отправляется
// скриншотом блока задания (как кнопка «Спросить скриншотом»).
let autoAskScreenshot = false;
let autoAskQueueRunning = false;
let autoAskDrainTimer: number | undefined;
const autoAskQueue: Array<{
  host: HTMLElement;
  queEl: HTMLElement;
  run: () => Promise<void>;
}> = [];
// Не ждём DOMContentLoaded (на Moodle он тормозит на 4–5 с из-за скриптов в
// подвале): короткой паузы + проверки закрытия блока `.que` достаточно.
const AUTO_ASK_SETTLE_MS = 60;
const AUTO_ASK_POLL_MS = 50;
const AUTO_ASK_MAX_WAIT_MS = 3000;

function isProviderConfigured(
  settings: ExtensionSettings,
  provider: ProviderId = settings.provider,
): boolean {
  switch (provider) {
    case 'gemini':
      return settings.geminiApiKey.trim().length > 0;
    case 'claude':
      return settings.claudeApiKey.trim().length > 0;
    case 'opencode':
      return settings.opencodeBaseUrl.trim().length > 0;
    case 'openai-compat':
      return settings.openaiBaseUrl.trim().length > 0;
  }
}

function isQuestionDomComplete(queEl: HTMLElement): boolean {
  if (document.readyState !== 'loading') return true;
  if (queEl.nextElementSibling !== null) return true;
  if (queEl.parentElement?.nextElementSibling !== null) return true;
  if (document.querySelector('.submitbtns, #page-footer') !== null) return true;
  return false;
}

function waitForQuestionComplete(queEl: HTMLElement): Promise<void> {
  if (isQuestionDomComplete(queEl)) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const startedAt = Date.now();
    let timerId: number | undefined;

    const finish = (): void => {
      if (timerId !== undefined) {
        window.clearInterval(timerId);
        timerId = undefined;
      }
      document.removeEventListener('DOMContentLoaded', finish);
      resolve();
    };

    document.addEventListener('DOMContentLoaded', finish, { once: true });
    timerId = window.setInterval(() => {
      if (
        !autoAskEnabled ||
        !queEl.isConnected ||
        isQuestionDomComplete(queEl) ||
        Date.now() - startedAt >= AUTO_ASK_MAX_WAIT_MS
      ) {
        finish();
      }
    }, AUTO_ASK_POLL_MS);
  });
}

function clearAutoAskTimer(): void {
  if (autoAskDrainTimer !== undefined) {
    window.clearTimeout(autoAskDrainTimer);
    autoAskDrainTimer = undefined;
  }
}

function scheduleAutoAskDrain(): void {
  if (!autoAskEnabled || autoAskQueueRunning || autoAskQueue.length === 0) {
    return;
  }
  if (autoAskDrainTimer !== undefined) {
    return;
  }
  autoAskDrainTimer = window.setTimeout(() => {
    autoAskDrainTimer = undefined;
    void drainAutoAskQueue();
  }, AUTO_ASK_SETTLE_MS);
}

async function drainAutoAskQueue(): Promise<void> {
  if (autoAskQueueRunning) return;
  autoAskQueueRunning = true;
  try {
    while (autoAskEnabled && autoAskQueue.length > 0) {
      const nextItem = autoAskQueue.shift();
      if (!nextItem) break;
      await waitForQuestionComplete(nextItem.queEl);
      if (!autoAskEnabled) break;
      await nextItem.run();
    }
  } finally {
    autoAskQueueRunning = false;
    if (autoAskEnabled && autoAskQueue.length > 0) {
      scheduleAutoAskDrain();
    }
  }
}
// Флаг Alt+E живёт здесь, чтобы setStealthMode не «раскрывал» скрытые виджеты.
let widgetsHidden = false;
// Последняя позиция мыши — чтобы Alt+1/2 били по тому вопросу, который
// сейчас перед глазами, а не по первому в документе.
let lastPointer: { x: number; y: number } | null = null;
const onPointerMove = (event: MouseEvent): void => {
  lastPointer = { x: event.clientX, y: event.clientY };
};
// При прокрутке клиентские координаты устаревают — сбрасываем, чтобы
// Alt+1/2 не били по старому месту.
const onScroll = (): void => {
  lastPointer = null;
};
document.addEventListener('mousemove', onPointerMove, { passive: true });
window.addEventListener('scroll', onScroll, { passive: true });

/** Снять слушатели и стелс-точки при инвалидации контент-скрипта. */
export function detachGlobalListeners(): void {
  document.removeEventListener('mousemove', onPointerMove);
  window.removeEventListener('scroll', onScroll);
  autoAskEnabled = false;
  clearAutoAskTimer();
  autoAskQueue.length = 0;
  clearStealthDots();
}

export function setWidgetsHidden(value: boolean): void {
  widgetsHidden = value;
  applyWidgetsVisibility();
}

export function setStealthMode(value: boolean): void {
  stealthMode = value;
  if (value) {
    for (const entry of hostEntries) {
      entry.syncStealthDot();
    }
  } else {
    clearStealthDots();
  }
  applyWidgetsVisibility();
}

/** Текущее состояние стелс-режима — для переключения по Alt+S. */
export function getStealthMode(): boolean {
  return stealthMode;
}

export function setAutoAsk(value: boolean): void {
  const wasEnabled = autoAskEnabled;
  autoAskEnabled = value;
  if (!value) {
    clearAutoAskTimer();
    autoAskQueue.length = 0;
    return;
  }
  if (!wasEnabled) {
    for (const entry of hostEntries) {
      entry.scheduleAutoAsk();
    }
  }
}

/** Режим автозапроса скриншотом — читается при выполнении каждого вопроса очереди. */
export function setAutoAskScreenshot(value: boolean): void {
  autoAskScreenshot = value;
}

interface WidgetTrigger {
  queEl: HTMLElement;
  ask: () => void;
  screenshot: () => void;
  deep: () => void;
}
let widgetTriggers: WidgetTrigger[] = [];

/** Alt+1 / Alt+2 / Alt+3: запуск «Спросить ИИ» / «Спросить скриншотом» / «Глубже (HIGH)» для активного вопроса. */
export function triggerWidgetAsk(mode: 'ask' | 'screenshot' | 'deep'): void {
  // Чистим отсоединённые вопросы, чтобы не бить по detached-элементам.
  widgetTriggers = widgetTriggers.filter((t) => t.queEl.isConnected);
  if (widgetTriggers.length === 0) return;

  let target: WidgetTrigger | undefined;
  if (lastPointer) {
    target = widgetTriggers.find((t) => {
      const r = t.queEl.getBoundingClientRect();
      return (
        lastPointer!.x >= r.left &&
        lastPointer!.x <= r.right &&
        lastPointer!.y >= r.top &&
        lastPointer!.y <= r.bottom
      );
    });
  }
  if (!target) {
    // Фолбэк: вопрос, ближайший к центру вьюпорта.
    const cx = window.innerWidth / 2;
    const cy = window.innerHeight / 2;
    let best = Number.POSITIVE_INFINITY;
    for (const t of widgetTriggers) {
      const r = t.queEl.getBoundingClientRect();
      const dx = (r.left + r.right) / 2 - cx;
      const dy = (r.top + r.bottom) / 2 - cy;
      const dist = dx * dx + dy * dy;
      if (dist < best) {
        best = dist;
        target = t;
      }
    }
  }
  if (!target) return;

  if (mode === 'screenshot') target.screenshot();
  else if (mode === 'deep') target.deep();
  else target.ask();
}

function clearStealthDots(): void {
  document.querySelectorAll('[data-eh-dot]').forEach((el) => el.remove());
  for (const timer of dotRemovalTimers.values()) {
    window.clearTimeout(timer);
  }
  dotRemovalTimers.clear();
}

function stripMarkdownInline(s: string): string {
  return s
    .replace(/[*`~$]/g, '')
    .replace(/(^|[\s(«"'])_+|_+([\s)»"',.:;!?]|$)/g, '$1$2')
    .replace(/^["'«»„“]+|["'«»„“]+$/g, '')
    .trim();
}

function extractOptionParts(el: Element): {
  full: string;
  body: string;
  prefix: string;
} {
  const clone = el.cloneNode(true) as Element;

  // Сохраняем LaTeX-формулы MathJax v2/v3 и KaTeX до очистки служебных узлов.
  clone.querySelectorAll('script[type^="math/tex"]').forEach((scriptEl) => {
    const latex = (scriptEl.textContent ?? '').trim();
    scriptEl.replaceWith(document.createTextNode(latex ? ` ${latex} ` : ''));
  });
  clone.querySelectorAll('mjx-container, .katex').forEach((mathEl) => {
    const ann = mathEl.querySelector('annotation[encoding="application/x-tex"]');
    const latex = (ann?.textContent ?? '').trim();
    if (latex) {
      mathEl.replaceWith(document.createTextNode(` ${latex} `));
    }
  });

  clone
    .querySelectorAll(
      '[data-eh-dot], .accesshide, .sr-only, .visually-hidden, .MathJax, .MathJax_Display, .MathJax_Preview, .MJX_Assistive_MathML, script, style',
    )
    .forEach((node) => node.remove());

  const numEl = clone.querySelector('.answernumber');
  const rawPrefix = (numEl?.textContent ?? '').trim();
  if (numEl) numEl.remove();

  const norm = (s: string): string =>
    s.replace(/\$/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
  const body = norm(clone.textContent ?? '');
  const prefix = norm(rawPrefix).replace(/[.)\]]+$/, '');
  const full = norm(`${rawPrefix} ${clone.textContent ?? ''}`);
  return { full, body, prefix };
}

/**
 * Стелс-режим: отметить верный вариант точкой прямо в DOM вопроса.
 * Матчит только по краткому ответу (без пояснения), чтобы упоминания
 * неверных вариантов в пояснении не ставили лишних точек.
 */
function applyStealthDot(queEl: HTMLElement, rawAnswer: string): void {
  clearStealthDotsIn(queEl);
  const answerEl = queEl.querySelector('.answer');
  if (!answerEl) return;

  let dotPlaced = false;

  const norm = (s: string): string => s.replace(/\s+/g, ' ').trim().toLowerCase();
  const { shortAnswer } = splitAnswerAndExplanation(rawAnswer);
  const ans = norm(stripMarkdownInline(shortAnswer || rawAnswer));
  if (!ans) return;

  const isCodeOnlyAnswer =
    ans.length <= 16 && /^[a-zа-яё0-9.,;)\]\s]+$/i.test(ans);

  const rows = Array.from(new Set(answerEl.querySelectorAll('.r0, .r1')));
  for (const row of rows) {
    const label =
      row.querySelector('[data-region="answer-label"]') ??
      row.querySelector('label') ??
      row;
    const { full, body, prefix } = extractOptionParts(label);
    const candidate = body || full;
    if (!candidate && !prefix) continue;

    let matched = false;

    if (isCodeOnlyAnswer && prefix) {
      const codeBoundary = new RegExp(
        `(^|[,;\\s])${escapeRegExp(prefix)}[.)\\]]?($|[,;\\s])`,
      );
      matched = codeBoundary.test(ans);
    }

    if (!matched && candidate) {
      const probe = candidate.length > 120 ? candidate.slice(0, 120) : candidate;
      // Границы слова, чтобы «верно» не матчило «неверно».
      const boundary = new RegExp(
        `(^|[^a-zа-яё0-9])${escapeRegExp(probe)}($|[^a-zа-яё0-9])`,
      );
      matched =
        boundary.test(ans) || (ans.length >= 3 && candidate.startsWith(ans));
    }

    if (!matched && full && full !== candidate) {
      const fullProbe = full.length > 120 ? full.slice(0, 120) : full;
      const fullBoundary = new RegExp(
        `(^|[^a-zа-яё0-9])${escapeRegExp(fullProbe)}($|[^a-zа-яё0-9])`,
      );
      matched = fullBoundary.test(ans);
    }

    if (matched) {
      // Точка как обычная точка конца предложения: без жирного и без отступа.
      const dot = document.createElement('span');
      dot.setAttribute('data-eh-dot', '1');
      dot.textContent = '.';
      label.appendChild(dot);
      dotPlaced = true;
    }
  }

  // Автоубирание точки через заданное время (0 — не убирать). Предыдущий
  // таймер уже снят clearStealthDotsIn в начале функции.
  const duration = cachedSettings?.stealthDotDuration ?? 0;
  if (dotPlaced && duration > 0) {
    dotRemovalTimers.set(
      queEl,
      window.setTimeout(() => {
        dotRemovalTimers.delete(queEl);
        clearStealthDotsIn(queEl);
      }, duration),
    );
  }
}

function clearStealthDotsIn(queEl: HTMLElement): void {
  queEl.querySelectorAll('[data-eh-dot]').forEach((el) => el.remove());
  const timer = dotRemovalTimers.get(queEl);
  if (timer !== undefined) {
    window.clearTimeout(timer);
    dotRemovalTimers.delete(queEl);
  }
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function createRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `req_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function hashText(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

function buildQuestionCacheKey(
  queEl: HTMLElement,
  scope: HTMLElement | null,
  anchorIndex: number,
): string {
  const params = new URLSearchParams(window.location.search);
  const attempt = params.get('attempt') ?? '';
  const cmid = params.get('cmid') ?? params.get('id') ?? '';
  const pageScope = `${window.location.pathname}|a=${attempt}|c=${cmid}`;

  const rawId = queEl.id?.trim();
  if (rawId) {
    return `${SESSION_CACHE_PREFIX}${pageScope}|id=${rawId}|i=${anchorIndex}`;
  }

  const textSample = (scope ?? queEl).textContent
    ?.replace(/\s+/g, ' ')
    .trim()
    .slice(0, 400) ?? '';
  return `${SESSION_CACHE_PREFIX}${pageScope}|h=${hashText(textSample)}|i=${anchorIndex}`;
}

function loadCachedAnswer(cacheKey: string): CachedAnswer | null {
  try {
    const raw = window.sessionStorage.getItem(cacheKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedAnswer>;
    if (
      typeof parsed.answer !== 'string' ||
      !parsed.answer.trim() ||
      typeof parsed.provider !== 'string' ||
      typeof parsed.model !== 'string'
    ) {
      return null;
    }
    return {
      answer: parsed.answer,
      provider: parsed.provider as ProviderId,
      model: parsed.model,
      modeTag: typeof parsed.modeTag === 'string' ? parsed.modeTag : undefined,
      localTurns: Array.isArray(parsed.localTurns) ? parsed.localTurns : [],
      savedAt: typeof parsed.savedAt === 'number' ? parsed.savedAt : Date.now(),
    };
  } catch {
    return null;
  }
}

function saveCachedAnswer(cacheKey: string, entry: CachedAnswer): void {
  try {
    const existingKeys: Array<{ key: string; savedAt: number }> = [];
    for (let i = 0; i < window.sessionStorage.length; i += 1) {
      const k = window.sessionStorage.key(i);
      if (!k || !k.startsWith(SESSION_CACHE_PREFIX) || k === cacheKey) continue;
      let savedAt = 0;
      try {
        const parsed = JSON.parse(window.sessionStorage.getItem(k) ?? '') as {
          savedAt?: number;
        };
        if (typeof parsed.savedAt === 'number') savedAt = parsed.savedAt;
      } catch {
        // Ignore corrupt entry
      }
      existingKeys.push({ key: k, savedAt });
    }

    if (existingKeys.length >= SESSION_CACHE_MAX_ENTRIES) {
      existingKeys.sort((a, b) => a.savedAt - b.savedAt);
      const toEvict = existingKeys.length - SESSION_CACHE_MAX_ENTRIES + 1;
      for (let i = 0; i < toEvict; i += 1) {
        window.sessionStorage.removeItem(existingKeys[i].key);
      }
    }

    window.sessionStorage.setItem(cacheKey, JSON.stringify(entry));
  } catch {
    // sessionStorage unavailable or quota exceeded
  }
}

function getActiveToolbarMeta(settings: ExtensionSettings): {
  modelLabel: string;
  profileName: string | null;
} {
  let model = '';
  switch (settings.provider) {
    case 'gemini':
      model = settings.geminiModel.trim() || 'gemini-3.5-flash-lite';
      break;
    case 'openai-compat':
      model = settings.openaiModel.trim() || 'model';
      break;
    case 'claude':
      model = settings.claudeModel.trim() || 'claude-3-5-sonnet-latest';
      break;
    case 'opencode':
      model = settings.opencodeModel.trim() || 'default';
      break;
  }

  const providerName = PROVIDER_LABELS[settings.provider] ?? settings.provider;
  const modelLabel = model ? `${providerName} · ${model}` : providerName;

  const activeProfile = settings.activeContextProfileId
    ? settings.contextProfiles.find((p) => p.id === settings.activeContextProfileId)
    : undefined;

  return {
    modelLabel,
    profileName: activeProfile?.name?.trim() || null,
  };
}

/**
 * Снимает фон, цвет текста и шрифт окружающего блока вопроса — для
 * blend-темы («В тон странице»). Фон фактически прозрачный (видна сама
 * страница), переменная --eh-page-bg держится для будущих подкрасок.
 */
function samplePageStyles(el: HTMLElement): {
  bg: string;
  color: string;
  fontFamily: string;
} {
  let node: HTMLElement | null = el;
  let bg = '';
  while (node) {
    const candidate = window.getComputedStyle(node).backgroundColor;
    if (candidate && candidate !== 'rgba(0, 0, 0, 0)' && candidate !== 'transparent') {
      bg = candidate;
      break;
    }
    node = node.parentElement;
  }
  const computed = window.getComputedStyle(el);
  return {
    bg: bg || '#ffffff',
    color: computed.color || '#333333',
    fontFamily: computed.fontFamily || 'inherit',
  };
}

function ensureSettingsLoaded(): Promise<ExtensionSettings> {
  if (cachedSettings) {
    return Promise.resolve(cachedSettings);
  }
  if (!settingsLoadPromise) {
    settingsLoadPromise = loadSettings()
      .then((settings) => {
        cachedSettings = settings;
        for (const entry of hostEntries) {
          entry.applySettings(settings);
          // Настройки могли загрузиться уже после включения стелса —
          // переприменить точки, чтобы подхватить stealthDotDuration.
          entry.syncStealthDot();
        }
        return settings;
      })
      .finally(() => {
        settingsLoadPromise = null;
      });
  }
  return settingsLoadPromise;
}

export function refreshWidgetsToolbarMeta(settings?: ExtensionSettings): void {
  if (settings) {
    cachedSettings = settings;
    for (const entry of hostEntries) {
      entry.applySettings(settings);
    }
    return;
  }
  cachedSettings = null;
  void ensureSettingsLoaded();
}

export function isQuestionMounted(queEl: HTMLElement): boolean {
  return mountedQuestions.has(queEl);
}

/**
 * Shows/hides every mounted widget. When hidden the host is detached from the
 * DOM entirely (no trace left); when shown it is re-inserted at its old spot.
 */
function applyWidgetsVisibility(): void {
  const hide = widgetsHidden || stealthMode;
  // Чистим записи вопросов, которые уже удалены из страницы, иначе массив
  // только растёт на SPA-навигации.
  hostEntries = hostEntries.filter(
    (e) => e.parent.isConnected || e.host.parentNode,
  );
  for (const entry of hostEntries) {
    if (hide) {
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

  const anchors = resolveAnchors(queEl);
  for (let i = 0; i < anchors.length; i += 1) {
    mountWidgetHost(queEl, anchors[i], i, hidden);
  }
}

function mountWidgetHost(
  queEl: HTMLElement,
  anchor: WidgetAnchor,
  anchorIndex: number,
  hidden: boolean,
): void {
  const host = document.createElement('div');
  const parent = anchor.parent;
  const next = anchor.next;
  const scope = anchor.scope;
  const cacheKey = buildQuestionCacheKey(queEl, scope, anchorIndex);

  if (!hidden && !stealthMode && !widgetsHidden) {
    parent.insertBefore(host, next);
  }

  const shadow = host.attachShadow({ mode: 'closed' });

  const styleEl = document.createElement('style');
  styleEl.textContent = WIDGET_STYLES;
  shadow.appendChild(styleEl);

  const card = document.createElement('div');
  card.className = 'eh-card';

  const toolbar = document.createElement('div');
  toolbar.className = 'eh-toolbar';

  const logoWrap = document.createElement('span');
  logoWrap.className = 'eh-logo-wrap';
  logoWrap.hidden = true;

  const logoImg = document.createElement('img');
  logoImg.className = 'eh-logo';
  logoImg.alt = 'МГТУ «СТАНКИН»';
  logoWrap.appendChild(logoImg);
  toolbar.appendChild(logoWrap);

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

  const toolbarMeta = document.createElement('div');
  toolbarMeta.className = 'eh-toolbar-meta';
  toolbar.appendChild(toolbarMeta);

  // Квадратик справа от плашки модели: по клику — дропдаун из четырёх
  // слов-провайдеров под плашкой; выбор переключает провайдера+модель.
  const metaModelWrap = document.createElement('span');
  metaModelWrap.className = 'eh-meta-model-wrap';

  const modelMenuBtn = document.createElement('button');
  modelMenuBtn.type = 'button';
  modelMenuBtn.className = 'eh-model-toggle';
  modelMenuBtn.textContent = '▾';
  modelMenuBtn.title = 'Переключить провайдера/модель без входа в расширение';
  modelMenuBtn.setAttribute('aria-label', 'Пресеты модели');

  const modelMenu = document.createElement('span');
  modelMenu.className = 'eh-model-menu';
  modelMenu.hidden = true;
  for (const preset of MODEL_PRESETS) {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'eh-model-menu-item';
    item.textContent = preset.word;
    item.dataset.provider = preset.provider;
    modelMenu.appendChild(item);
  }
  metaModelWrap.append(modelMenuBtn, modelMenu);

  let presetSwitchBusy = false;

  const applyModelPreset = async (preset: (typeof MODEL_PRESETS)[number]): Promise<void> => {
    if (presetSwitchBusy) return;
    presetSwitchBusy = true;
    try {
      const current = await loadSettings();
      // Меняем только провайдера — модель провайдера остаётся пользовательской.
      const next = { ...current, provider: preset.provider };
      cachedSettings = next;
      await saveSettings(next);
      updateToolbarMeta(next);
    } catch {
      // Сохранение не удалось — пересинхронизируем кэш и плашку с реальными
      // настройками, чтобы не показывать неприменённый пресет.
      const fresh = await loadSettings().catch((err) => {
        console.warn('EDU-helper: не удалось перечитать настройки.', err);
        return null;
      });
      if (fresh) {
        cachedSettings = fresh;
        updateToolbarMeta(fresh);
      }
    } finally {
      presetSwitchBusy = false;
    }
  };

  const closeModelMenu = (): void => {
    if (modelMenu.hidden) return;
    modelMenu.hidden = true;
    document.removeEventListener('click', onDocClick, true);
    document.removeEventListener('keydown', onEscKey, true);
    window.removeEventListener('scroll', onScrollClose, true);
  };
  // При скролле меню остаётся на месте и «уезжает» от кнопки — закрываем.
  const onScrollClose = (): void => {
    closeModelMenu();
  };
  const onDocClick = (event: MouseEvent): void => {
    // Виджет мог размонтироваться при открытом меню — самоснятие слушателей.
    if (!metaModelWrap.isConnected) {
      closeModelMenu();
      return;
    }
    // В Shadow DOM event.target ретаргетится на хост, поэтому contains()
    // не годится — берём composedPath.
    if (!event.composedPath().includes(metaModelWrap)) closeModelMenu();
  };
  const onEscKey = (event: KeyboardEvent): void => {
    if (!metaModelWrap.isConnected) {
      closeModelMenu();
      return;
    }
    if (event.key === 'Escape') closeModelMenu();
  };

  modelMenuBtn.addEventListener('click', (event) => {
    event.stopPropagation();
    if (modelMenu.hidden) {
      // fixed + координаты: меню не режется overflow:hidden у карточки.
      const rect = metaModelWrap.getBoundingClientRect();
      modelMenu.style.top = `${rect.bottom + 2}px`;
      // Не даём меню вылезти за правый край окна.
      modelMenu.style.left = `${Math.min(rect.left, window.innerWidth - 148)}px`;
      modelMenu.hidden = false;
      document.addEventListener('click', onDocClick, true);
      document.addEventListener('keydown', onEscKey, true);
      window.addEventListener('scroll', onScrollClose, true);
    } else {
      closeModelMenu();
    }
  });

  modelMenu.addEventListener('click', (event) => {
    const item = (event.target as HTMLElement).closest<HTMLButtonElement>(
      '.eh-model-menu-item',
    );
    if (!item) return;
    const preset = MODEL_PRESETS.find((p) => p.provider === item.dataset.provider);
    if (!preset) return;
    closeModelMenu();
    void applyModelPreset(preset);
  });

  const updateToolbarMeta = (settings: ExtensionSettings): void => {
    // Внешний вид: тема «В тон странице» + логотип (встроенный СТАНКИН или свой).
    const isBlend = settings.widgetTheme === 'blend';
    card.classList.toggle('eh-blend', isBlend);
    if (isBlend) {
      const page = samplePageStyles(queEl);
      host.style.setProperty('--eh-page-bg', page.bg);
      host.style.setProperty('--eh-page-color', page.color);
      host.style.setProperty('--eh-page-font', page.fontFamily);
    }
    const showLogo = Boolean(settings.showWidgetLogo);
    logoWrap.hidden = !showLogo;
    brand.hidden = showLogo;
    if (showLogo) {
      logoImg.src =
        settings.customLogoDataUrl?.trim() || STANKIN_LOGO_DATA_URL;
    }

    const imagesEnabled = getEffectiveIncludeImages(settings);
    screenshotAskBtn.hidden = !imagesEnabled;

    const { modelLabel, profileName } = getActiveToolbarMeta(settings);
    toolbarMeta.replaceChildren();

    if (profileName) {
      const profileChip = document.createElement('span');
      profileChip.className = 'eh-meta-chip eh-meta-chip-profile';
      profileChip.textContent = profileName;
      profileChip.title = `Активный профиль предмета: ${profileName}`;
      toolbarMeta.appendChild(profileChip);
    }

    const modelChip = document.createElement('span');
    modelChip.className = 'eh-meta-chip';
    modelChip.textContent = modelLabel;
    modelChip.title = `Текущая модель: ${modelLabel}`;
    // replaceChildren() убирает обёртку из тулбара, но её дети остаются
    // внутри неё — без удаления старого чипа они накапливались бы.
    metaModelWrap.querySelector('.eh-meta-chip')?.remove();
    metaModelWrap.insertBefore(modelChip, modelMenuBtn);
    toolbarMeta.appendChild(metaModelWrap);
  };

  hostEntries.push({
    host,
    parent,
    next,
    applySettings: updateToolbarMeta,
    syncStealthDot: () => {
      if (stealthMode && !isLoading && lastSuccess && queEl.isConnected) {
        applyStealthDot(queEl, lastSuccess.answer);
      }
    },
    scheduleAutoAsk: () => {
      scheduleAutoAsk();
    },
  });

  if (cachedSettings) {
    updateToolbarMeta(cachedSettings);
  } else {
    void ensureSettingsLoaded();
  }

  const resultContainer = document.createElement('div');
  resultContainer.className = 'eh-result';
  resultContainer.hidden = true;

  card.append(toolbar, resultContainer);
  shadow.appendChild(card);

  let isLoading = false;
  let activeRequestId: string | null = null;
  let copyResetTimer: number | undefined;
  let copyAnswerResetTimer: number | undefined;
  let lastParsedQuestion: ParsedQuestion | null = null;
  let localTurns: ChatTurn[] = [];
  let lastSuccess: CachedAnswer | null = null;

  // Строка трассировки под спиннером: показывает последний лог провайдера,
  // чтобы висющий запрос было видно, а не только спиннер.
  let traceTimer: number | undefined;
  let traceEl: HTMLElement | null = null;

  const stopTracePoll = (): void => {
    if (traceTimer !== undefined) {
      window.clearInterval(traceTimer);
      traceTimer = undefined;
    }
    traceEl = null;
  };

  const startTracePoll = (): void => {
    stopTracePoll();
    const el = document.createElement('div');
    el.className = 'eh-trace';
    traceEl = el;
    resultContainer.appendChild(el);
    const tick = (): void => {
      void lastTraceLine().then((line) => {
        if (traceEl) {
          traceEl.textContent = line;
        }
      });
    };
    tick();
    traceTimer = window.setInterval(tick, 2000);
  };

  const setAskButtonLoading = (
    loading: boolean,
    activeButton: 'ask' | 'screenshot' = 'ask',
  ): void => {
    isLoading = loading;
    askBtn.disabled = loading;
    screenshotAskBtn.disabled = loading;
    askBtn.textContent =
      loading && activeButton === 'ask' ? 'Думаю…' : 'Спросить ИИ';
    screenshotAskBtn.textContent =
      loading && activeButton === 'screenshot'
        ? 'Думаю…'
        : 'Спросить скриншотом';
  };

  const renderLoadingState = (
    statusText = 'Запрашиваем ответ у ИИ…',
    onCancel?: () => void,
  ): void => {
    resultContainer.replaceChildren();
    resultContainer.hidden = false;

    const loadingRow = document.createElement('div');
    loadingRow.className = 'eh-loading';

    const spinner = document.createElement('span');
    spinner.className = 'eh-spinner eh-spinner-green';

    const label = document.createElement('span');
    label.textContent = statusText;

    loadingRow.append(spinner, label);

    if (onCancel) {
      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'eh-btn eh-btn-mini eh-btn-cancel';
      cancelBtn.textContent = 'Отмена';
      cancelBtn.title = 'Отменить текущий запрос к ИИ';
      cancelBtn.addEventListener('click', () => {
        cancelBtn.disabled = true;
        onCancel();
      });
      loadingRow.appendChild(cancelBtn);
    }

    resultContainer.appendChild(loadingRow);
    startTracePoll();
  };

  const renderErrorState = (errorMessage: string): void => {
    stopTracePoll();
    resultContainer.replaceChildren();
    resultContainer.hidden = false;

    const errBox = document.createElement('div');
    errBox.className = 'eh-error';
    errBox.textContent = `Ошибка: ${errorMessage}`;
    resultContainer.appendChild(errBox);
  };

  const cancelActiveRequest = (): void => {
    const reqId = activeRequestId;
    if (!reqId) return;
    activeRequestId = null;
    stopTracePoll();
    setAskButtonLoading(false);

    const cancelMsg: CancelAiMessage = {
      type: 'CANCEL_AI',
      payload: { requestId: reqId },
    };
    void browser.runtime.sendMessage(cancelMsg).catch(() => {
      // Background may already have finished
    });

    if (lastSuccess) {
      renderSuccessState(
        lastSuccess.answer,
        lastSuccess.provider,
        lastSuccess.model,
        lastSuccess.modeTag,
      );
      if (stealthMode && queEl.isConnected) {
        applyStealthDot(queEl, lastSuccess.answer);
      }
    } else {
      resultContainer.replaceChildren();
      resultContainer.hidden = true;
    }
  };

  const runAsk = async (options?: {
    thinkingLevelOverride?: ThinkingLevel;
    withScreenshot?: boolean;
    /** Игнорировать выключенные изображения в настройках (режим скриншота). */
    forceImages?: boolean;
    /** Не скроллить к вопросу (автозапрос не должен уводить скролл). */
    keepScroll?: boolean;
  }): Promise<void> => {
    if (isLoading) return;

    const requestId = createRequestId();
    activeRequestId = requestId;

    const isDeep = options?.thinkingLevelOverride === 'HIGH';
    const isScreenshot = Boolean(options?.withScreenshot);

    // Пока ИИ грузится, старой точки быть не должно — появится только с новым ответом.
    clearStealthDotsIn(queEl);

    setAskButtonLoading(true, isScreenshot ? 'screenshot' : 'ask');
    renderLoadingState(
      isScreenshot
        ? 'Делаем скриншот вопроса и отправляем в ИИ…'
        : isDeep
          ? 'Переспрашиваем глубже (HIGH)…'
          : 'Запрашиваем ответ у ИИ…',
      cancelActiveRequest,
    );

    try {
      const settings = await loadSettings();
      if (activeRequestId !== requestId) return;
      cachedSettings = settings;
      updateToolbarMeta(settings);

      if (
        isScreenshot &&
        !getEffectiveIncludeImages(settings) &&
        !options?.forceImages
      ) {
        stopTracePoll();
        if (lastSuccess) {
          renderSuccessState(
            lastSuccess.answer,
            lastSuccess.provider,
            lastSuccess.model,
            lastSuccess.modeTag,
          );
          if (stealthMode && queEl.isConnected) {
            applyStealthDot(queEl, lastSuccess.answer);
          }
        } else {
          resultContainer.replaceChildren();
          resultContainer.hidden = true;
        }
        return;
      }

      const question = await parseQuestionElement(
        queEl,
        isScreenshot ? false : getEffectiveIncludeImages(settings),
        scope,
      );
      if (activeRequestId !== requestId) return;

      let promptText = buildQuestionPrompt(question);

      if (isScreenshot) {
        const screenshotImg = await captureQuestionScreenshot(
          queEl,
          host,
          !options?.keepScroll,
        );
        if (activeRequestId !== requestId) return;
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
          requestId,
          question,
          promptText,
          thinkingLevelOverride: options?.thinkingLevelOverride,
          forceIncludeImages: isScreenshot,
        },
      };

      const response = await sendWithTimeout<AskAiResponse | undefined>(
        message,
      );
      if (activeRequestId !== requestId) return;

      if (!response) {
        renderErrorState(
          'Фоновый сервис расширения не ответил. Попробуйте перезагрузить страницу или проверить настройки.',
        );
        return;
      }

      if (!response.ok) {
        if (response.aborted) return;
        renderErrorState(response.error || 'Неизвестная ошибка провайдера ИИ.');
        return;
      }

      const modeTag = isDeep ? 'HIGH' : isScreenshot ? 'Скрин' : undefined;
      localTurns = [{ user: promptText, assistant: response.answer }];
      lastSuccess = {
        answer: response.answer,
        provider: response.provider,
        model: response.model,
        modeTag,
        localTurns,
        savedAt: Date.now(),
      };
      saveCachedAnswer(cacheKey, lastSuccess);

      renderSuccessState(
        response.answer,
        response.provider,
        response.model,
        modeTag,
      );

      // Стелс-режим: верный вариант отмечается точкой в DOM вопроса.
      if (stealthMode) {
        applyStealthDot(queEl, response.answer);
      }
    } catch (err) {
      if (activeRequestId !== requestId) return;
      const msg = err instanceof Error ? err.message : String(err);
      renderErrorState(msg || 'Не удалось выполнить запрос к ИИ.');
    } finally {
      if (activeRequestId === requestId) {
        activeRequestId = null;
        setAskButtonLoading(false);
      }
    }
  };

  const renderSuccessState = (
    answer: string,
    provider: ProviderId,
    model: string,
    modeTag?: string,
  ): void => {
    stopTracePoll();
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

    if (modeTag) {
      const badge = document.createElement('span');
      badge.className = 'eh-badge';
      badge.textContent = modeTag;
      meta.appendChild(badge);
    }

    // "Глубже" (HIGH effort re-ask) button — placed inside the expanded explanation panel
    const deeperBtn = document.createElement('button');
    deeperBtn.type = 'button';
    deeperBtn.className = 'eh-btn eh-btn-mini';
    deeperBtn.textContent = 'Переспросить глубже (HIGH)';
    deeperBtn.title = 'Переспросить с максимальной глубиной рассуждений (HIGH)';
    deeperBtn.addEventListener('click', () => {
      void runAsk({ thinkingLevelOverride: 'HIGH' });
    });

    const copyAnswerBtn = document.createElement('button');
    copyAnswerBtn.type = 'button';
    copyAnswerBtn.className = 'eh-btn eh-btn-mini';
    copyAnswerBtn.textContent = 'Копировать';
    copyAnswerBtn.title = 'Скопировать краткий ответ';
    copyAnswerBtn.addEventListener('click', async () => {
      try {
        await copyTextToClipboard(shortAnswer || answer);
        copyAnswerBtn.textContent = 'Скопировано!';
        if (copyAnswerResetTimer !== undefined) {
          window.clearTimeout(copyAnswerResetTimer);
        }
        copyAnswerResetTimer = window.setTimeout(() => {
          copyAnswerBtn.textContent = 'Копировать';
          copyAnswerResetTimer = undefined;
        }, 1500);
      } catch {
        copyAnswerBtn.textContent = 'Ошибка';
      }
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

    for (let i = 1; i < localTurns.length; i += 1) {
      const turn = localTurns[i];
      const uBubble = document.createElement('div');
      uBubble.className = 'eh-followup-msg eh-followup-msg-user';
      uBubble.textContent = `Вы: ${turn.user}`;
      const aBubble = document.createElement('div');
      aBubble.className = 'eh-followup-msg eh-followup-msg-ai';
      aBubble.appendChild(renderSafeMarkdown(turn.assistant));
      followUpThread.append(uBubble, aBubble);
    }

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
      if (!followUpText || followUpBusy) return;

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
        if (!lastParsedQuestion) {
          lastParsedQuestion = await parseQuestionElement(queEl, false, scope);
        }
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
          if (lastSuccess) {
            lastSuccess = {
              ...lastSuccess,
              localTurns,
              savedAt: Date.now(),
            };
            saveCachedAnswer(cacheKey, lastSuccess);
          }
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

    meta.append(copyAnswerBtn, explainBtn);
    summaryRow.append(pill, shortEl, meta);
    resultContainer.append(summaryRow, explanationBox);
  };

  const scheduleAutoAsk = (): void => {
    if (!autoAskEnabled || isLoading || lastSuccess || !queEl.isConnected) {
      return;
    }
    if (autoAskQueue.some((item) => item.host === host)) {
      return;
    }
    autoAskQueue.push({
      host,
      queEl,
      run: async () => {
        if (!autoAskEnabled || isLoading || lastSuccess || !queEl.isConnected) {
          return;
        }
        const settings = await ensureSettingsLoaded();
        if (!autoAskEnabled || !isProviderConfigured(settings)) {
          return;
        }
        // Скриншот-режим завязан на изображения: если у активного провайдера
        // они выключены, падаем в обычный текстовый автозапрос.
        const useScreenshot =
          autoAskScreenshot && getEffectiveIncludeImages(settings);
        await runAsk(
          useScreenshot
            ? { withScreenshot: true, forceImages: true, keepScroll: true }
            : undefined,
        );
      },
    });
    scheduleAutoAskDrain();
  };

  const restored = loadCachedAnswer(cacheKey);
  if (restored) {
    lastSuccess = restored;
    localTurns = restored.localTurns;
    renderSuccessState(
      restored.answer,
      restored.provider,
      restored.model,
      restored.modeTag,
    );
    if (stealthMode) {
      applyStealthDot(queEl, restored.answer);
    }
  } else {
    scheduleAutoAsk();
  }

  askBtn.addEventListener('click', () => {
    void runAsk();
  });

  screenshotAskBtn.addEventListener('click', () => {
    void runAsk({ withScreenshot: true });
  });

  // Триггеры для Alt+1/Alt+2/Alt+3: работают и когда виджет отсоединён (стелс).
  // На вопрос с несколькими якорями триггер один, иначе было бы N запросов.
  if (!widgetTriggers.some((t) => t.queEl === queEl)) {
    widgetTriggers.push({
      queEl,
      ask: () => {
        void runAsk();
      },
      screenshot: () => {
        if (screenshotAskBtn.hidden) return;
        void runAsk({ withScreenshot: true });
      },
      deep: () => {
        void runAsk({ thinkingLevelOverride: 'HIGH' });
      },
    });
  }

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
