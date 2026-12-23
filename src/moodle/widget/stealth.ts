import { extractMathInClone } from '../domMath';
import { splitAnswerAndExplanation } from './markdown';

export interface OptionParts {
  full: string;
  body: string;
  prefix: string;
}

interface MatchSpan {
  start: number;
  end: number;
  tier: number;
  prefixMatched: boolean;
}

const MAX_PROBE_LENGTH = 120;

const TIER_CODE_OR_PREFIX = 1;
const TIER_BODY = 2;
const TIER_PREFIX_AND_BODY = 3;
const TIER_EXACT = 4;

/**
 * Unambiguous bidirectional Latin <-> Cyrillic lookalikes for single-letter
 * option prefixes (e.g. Russian LLMs writing Cyrillic "с)" for Moodle's "c.",
 * or Latin "a)" for Cyrillic "а."). Deliberately excludes "b"/"в" because
 * Russian alphabetical options use а, б, в, г.
 */
const PREFIX_LOOKALIKE_PAIRS: ReadonlyArray<readonly [string, string]> = [
  ['a', 'а'],
  ['c', 'с'],
  ['e', 'е'],
  ['o', 'о'],
  ['p', 'р'],
  ['x', 'х'],
];

const PREFIX_LOOKALIKE_MAP: Record<string, string> = {};
for (const [latin, cyrillic] of PREFIX_LOOKALIKE_PAIRS) {
  PREFIX_LOOKALIKE_MAP[latin] = cyrillic;
  PREFIX_LOOKALIKE_MAP[cyrillic] = latin;
}

// Таймеры автоубирания точек (настройка stealthDotDuration): вопрос -> timerId.
const dotRemovalTimers = new Map<HTMLElement, number>();

export function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function stripMarkdownInline(s: string): string {
  return s
    .replace(/[*`~$]/g, '')
    .replace(/(^|[\s(«"'])_+|_+([\s)»"',.:;!?]|$)/g, '$1$2')
    .replace(/^["'«»„“]+|["'«»„“]+$/g, '')
    .trim();
}

export function extractOptionParts(el: Element): OptionParts {
  const clone = el.cloneNode(true) as Element;

  clone.querySelectorAll('[data-eh-dot]').forEach((node) => node.remove());
  extractMathInClone(clone, { wrapDelimiters: false });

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

function buildPrefixPattern(prefix: string): string {
  if (prefix.length === 1 && prefix in PREFIX_LOOKALIKE_MAP) {
    return `[${escapeRegExp(prefix)}${escapeRegExp(PREFIX_LOOKALIKE_MAP[prefix])}]`;
  }
  return escapeRegExp(prefix);
}

function findProbeSpans(
  needle: string,
  normalizedAnswer: string,
  tier: number,
  prefixMatched: boolean,
): MatchSpan[] {
  const spans: MatchSpan[] = [];
  const isLong = needle.length > MAX_PROBE_LENGTH;
  const probe = isLong ? needle.slice(0, MAX_PROBE_LENGTH) : needle;
  const pattern = isLong
    ? `(?<![a-zа-яё0-9])${escapeRegExp(probe)}`
    : `(?<![a-zа-яё0-9])${escapeRegExp(probe)}(?![a-zа-яё0-9])`;
  const regex = new RegExp(pattern, 'g');

  let match: RegExpExecArray | null;
  while ((match = regex.exec(normalizedAnswer)) !== null) {
    let end = match.index + match[0].length;
    if (isLong) {
      const rest = normalizedAnswer.slice(match.index);
      if (
        rest.startsWith(needle) &&
        !/^[a-zа-яё0-9]/.test(rest.slice(needle.length))
      ) {
        end = match.index + needle.length;
      }
    }
    spans.push({
      start: match.index,
      end,
      tier,
      prefixMatched,
    });
  }
  return spans;
}

function collectOptionSpans(
  parts: OptionParts,
  normalizedAnswer: string,
  isCodeOnlyAnswer: boolean,
): MatchSpan[] {
  const { full, body, prefix } = parts;
  const candidate = body || full;
  if (!candidate && !prefix) return [];

  const spans: MatchSpan[] = [];
  const trimmedAns = normalizedAnswer.replace(/[.,;!\s]+$/, '');

  // 1. Exact body or full match
  if (candidate && (candidate === normalizedAnswer || candidate === trimmedAns)) {
    spans.push({
      start: 0,
      end: normalizedAnswer.length,
      tier: TIER_EXACT,
      prefixMatched: false,
    });
  }
  if (full && (full === normalizedAnswer || full === trimmedAns)) {
    spans.push({
      start: 0,
      end: normalizedAnswer.length,
      tier: TIER_EXACT,
      prefixMatched: Boolean(prefix),
    });
  }

  // 2. Prefix + body matches (e.g. "c) да, может при блокировании" or "с. да...")
  if (prefix && candidate) {
    const prefixPat = buildPrefixPattern(prefix);
    const isLong = candidate.length > MAX_PROBE_LENGTH;
    const probe = isLong ? candidate.slice(0, MAX_PROBE_LENGTH) : candidate;
    const pattern = isLong
      ? `(?<![a-zа-яё0-9])(${prefixPat}[.)\\]]?\\s+)${escapeRegExp(probe)}`
      : `(?<![a-zа-яё0-9])(${prefixPat}[.)\\]]?\\s+)${escapeRegExp(probe)}(?![a-zа-яё0-9])`;
    const regex = new RegExp(pattern, 'g');

    let match: RegExpExecArray | null;
    while ((match = regex.exec(normalizedAnswer)) !== null) {
      const bodyStart = match.index + match[1].length;
      let end = match.index + match[0].length;
      let matchedFullCandidate = !isLong;

      if (isLong) {
        const rest = normalizedAnswer.slice(bodyStart);
        if (
          rest.startsWith(candidate) &&
          !/^[a-zа-яё0-9]/.test(rest.slice(candidate.length))
        ) {
          end = bodyStart + candidate.length;
          matchedFullCandidate = true;
        }
      }

      const tail = normalizedAnswer.slice(end).replace(/[.,;!\s]+/g, '');
      const isFullExact =
        match.index === 0 && matchedFullCandidate && tail === '';
      spans.push({
        start: match.index,
        end: isFullExact ? normalizedAnswer.length : end,
        tier: isFullExact ? TIER_EXACT : TIER_PREFIX_AND_BODY,
        prefixMatched: true,
      });
    }
  }

  // 3. Body matches anywhere in the short answer
  if (candidate) {
    spans.push(...findProbeSpans(candidate, normalizedAnswer, TIER_BODY, false));
  }

  // 4. Full ("prefix + body") matches when distinct from body
  if (full && full !== candidate) {
    spans.push(
      ...findProbeSpans(full, normalizedAnswer, TIER_BODY, Boolean(prefix)),
    );
  }

  // 5. Partial prefix match when the answer is a truncated beginning of a longer option
  if (candidate && normalizedAnswer.length >= 3 && candidate.startsWith(normalizedAnswer)) {
    spans.push({
      start: 0,
      end: normalizedAnswer.length,
      tier: TIER_CODE_OR_PREFIX,
      prefixMatched: false,
    });
  }

  // 6. Code-only answer (e.g. "a)", "2.", "a, c")
  if (isCodeOnlyAnswer && prefix) {
    const prefixPat = buildPrefixPattern(prefix);
    const codeRegex = new RegExp(
      `(?<=^|[,;\\s])${prefixPat}[.)\\]]?(?=$|[,;\\s])`,
      'g',
    );
    let match: RegExpExecArray | null;
    while ((match = codeRegex.exec(normalizedAnswer)) !== null) {
      spans.push({
        start: match.index,
        end: match.index + match[0].length,
        tier: TIER_CODE_OR_PREFIX,
        prefixMatched: true,
      });
    }
  }

  return spans;
}

function isSpanSubsumedBy(inner: MatchSpan, outer: MatchSpan): boolean {
  if (outer.start > inner.start || outer.end < inner.end) {
    return false;
  }
  const innerLen = inner.end - inner.start;
  const outerLen = outer.end - outer.start;
  if (outerLen > innerLen) return true;
  if (outerLen === innerLen && outer.tier > inner.tier) return true;
  if (
    outerLen === innerLen &&
    outer.tier === inner.tier &&
    outer.prefixMatched &&
    !inner.prefixMatched
  ) {
    return true;
  }
  return false;
}

function compareSpansBestFirst(a: MatchSpan, b: MatchSpan): number {
  if (a.tier !== b.tier) return b.tier - a.tier;
  if (a.prefixMatched !== b.prefixMatched) return a.prefixMatched ? -1 : 1;
  const lenDiff = b.end - b.start - (a.end - a.start);
  if (lenDiff !== 0) return lenDiff;
  return a.start - b.start;
}

/**
 * Determines whether a single Moodle option matches the normalized short answer.
 */
export function isOptionMatched(
  parts: OptionParts,
  normalizedAnswer: string,
  isCodeOnlyAnswer: boolean,
): boolean {
  return collectOptionSpans(parts, normalizedAnswer, isCodeOnlyAnswer).length > 0;
}

/**
 * Selects which option indices should be marked for a given short answer.
 *
 * 1. Eliminates substring false positives (e.g. "Да, может" contained inside
 *    "c) Да, может при блокировании") via span subsumption across all options.
 * 2. For single-choice (`radio`) questions, guarantees at most one winning option
 *    ranked by match tier, prefix alignment, matched span length, and position.
 */
export function selectMatchedOptionIndices(
  options: OptionParts[],
  normalizedAnswer: string,
  isCodeOnlyAnswer: boolean,
  isSingleChoice: boolean,
): number[] {
  const allSpans = options.map((opt) =>
    collectOptionSpans(opt, normalizedAnswer, isCodeOnlyAnswer),
  );

  const survivors: Array<{
    index: number;
    bestSpan: MatchSpan;
    bodyLen: number;
  }> = [];

  for (let i = 0; i < options.length; i += 1) {
    const survivingSpans = allSpans[i].filter((span) => {
      for (let j = 0; j < options.length; j += 1) {
        if (j === i) continue;
        if (allSpans[j].some((other) => isSpanSubsumedBy(span, other))) {
          return false;
        }
      }
      return true;
    });

    if (survivingSpans.length === 0) continue;
    survivingSpans.sort(compareSpansBestFirst);
    survivors.push({
      index: i,
      bestSpan: survivingSpans[0],
      bodyLen: (options[i].body || options[i].full).length,
    });
  }

  if (survivors.length <= 1 || !isSingleChoice) {
    return survivors.map((s) => s.index);
  }

  survivors.sort((a, b) => {
    const spanCmp = compareSpansBestFirst(a.bestSpan, b.bestSpan);
    if (spanCmp !== 0) return spanCmp;
    return a.bodyLen - b.bodyLen;
  });

  return [survivors[0].index];
}

export function clearStealthDotsIn(queEl: HTMLElement): void {
  queEl.querySelectorAll('[data-eh-dot]').forEach((el) => el.remove());
  const timer = dotRemovalTimers.get(queEl);
  if (timer !== undefined) {
    window.clearTimeout(timer);
    dotRemovalTimers.delete(queEl);
  }
}

export function clearAllStealthDots(): void {
  document.querySelectorAll('[data-eh-dot]').forEach((el) => el.remove());
  for (const timer of dotRemovalTimers.values()) {
    window.clearTimeout(timer);
  }
  dotRemovalTimers.clear();
}

/**
 * Стелс-режим: отметить верный вариант точкой прямо в DOM вопроса.
 * Матчит только по краткому ответу (без пояснения), чтобы упоминания
 * неверных вариантов в пояснении не ставили лишних точек.
 */
export function applyStealthDot(
  queEl: HTMLElement,
  rawAnswer: string,
  durationMs = 0,
): void {
  clearStealthDotsIn(queEl);
  const answerEl = queEl.querySelector('.answer');
  if (!answerEl) return;

  const norm = (s: string): string => s.replace(/\s+/g, ' ').trim().toLowerCase();
  const { shortAnswer } = splitAnswerAndExplanation(rawAnswer);
  const ans = norm(stripMarkdownInline(shortAnswer || rawAnswer));
  if (!ans) return;

  const isCodeOnlyAnswer =
    ans.length <= 16 && /^[a-zа-яё0-9.,;)\]\s]+$/i.test(ans);
  const isSingleChoice =
    answerEl.querySelector('input[type="radio"]') !== null &&
    answerEl.querySelector('input[type="checkbox"]') === null;

  const doc = queEl.ownerDocument ?? document;
  const rows = Array.from(new Set(answerEl.querySelectorAll('.r0, .r1')));
  const labels = rows.map(
    (row) =>
      row.querySelector('[data-region="answer-label"]') ??
      row.querySelector('label') ??
      row,
  );
  const optionParts = labels.map((label) => extractOptionParts(label));
  const matchedIndices = selectMatchedOptionIndices(
    optionParts,
    ans,
    isCodeOnlyAnswer,
    isSingleChoice,
  );

  for (const idx of matchedIndices) {
    const label = labels[idx];
    // Точка как обычная точка конца предложения: без жирного и без отступа.
    const dot = doc.createElement('span');
    dot.setAttribute('data-eh-dot', '1');
    dot.textContent = '.';
    label.appendChild(dot);
  }

  // Автоубирание точки через заданное время (0 — не убирать). Предыдущий
  // таймер уже снят clearStealthDotsIn в начале функции.
  if (matchedIndices.length > 0 && durationMs > 0) {
    dotRemovalTimers.set(
      queEl,
      window.setTimeout(() => {
        dotRemovalTimers.delete(queEl);
        clearStealthDotsIn(queEl);
      }, durationMs),
    );
  }
}
