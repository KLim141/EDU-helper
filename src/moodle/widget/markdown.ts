import { formatLatexInText } from '../latex';

/**
 * Splits a structured AI answer into a compact 1-line short answer and an expandable explanation.
 */
export function splitAnswerAndExplanation(rawText: string): {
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
      .replace(
        /^\s*(?:\*{1,2})?(?:ответ|answer)(?:\*{1,2})?\s*[:—-]\s*(?:\*{1,2})?\s*/i,
        '',
      )
      .replace(/^\*+|\*+$/g, '')
      .replace(/\s{2,}/g, ' ')
      .trim();

  const explainMatch =
    /(?:^|\n)\s*(?:\*{1,2})?(?:пояснение|объяснение|обоснование|explanation)(?:\*{1,2})?\s*[:—-]\s*(?:\*{1,2})?\s*/i.exec(
      normalized,
    );

  if (explainMatch && explainMatch.index !== undefined) {
    const before = normalized.slice(0, explainMatch.index).trim();
    const after = normalized
      .slice(explainMatch.index + explainMatch[0].length)
      .trim();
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

/**
 * Safely appends inline-formatted text (`code`, `**bold**`, and LaTeX math)
 * to `parent` using DOM text nodes only (never `innerHTML`).
 */
export function appendInlineFormatted(parent: HTMLElement, text: string): void {
  const doc = parent.ownerDocument ?? document;
  const formatted = formatLatexInText(text);
  const tokenRegex = /(`[^`\n]+`|\*\*[^*\n]+\*\*)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(formatted)) !== null) {
    if (match.index > lastIndex) {
      parent.appendChild(
        doc.createTextNode(formatted.slice(lastIndex, match.index)),
      );
    }

    const token = match[0];
    if (token.startsWith('`') && token.endsWith('`')) {
      const codeEl = doc.createElement('code');
      codeEl.textContent = token.slice(1, -1);
      parent.appendChild(codeEl);
    } else if (token.startsWith('**') && token.endsWith('**')) {
      const strongEl = doc.createElement('strong');
      strongEl.textContent = token.slice(2, -2);
      parent.appendChild(strongEl);
    }

    lastIndex = match.index + token.length;
  }

  if (lastIndex < formatted.length) {
    parent.appendChild(doc.createTextNode(formatted.slice(lastIndex)));
  }
}

/**
 * Renders a safe subset of Markdown (paragraphs, line breaks, fenced code blocks,
 * inline code, bold, and LaTeX symbols) into a DocumentFragment with zero HTML injection.
 */
export function renderSafeMarkdown(rawText: string): DocumentFragment {
  const fragment = document.createDocumentFragment();
  const normalized = rawText.replace(/\r\n?/g, '\n').trim();
  if (!normalized) return fragment;

  const fenceRegex = /```(?:[a-zA-Z0-9_+-]+)?[ \t]*\n([\s\S]*?)```/g;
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
