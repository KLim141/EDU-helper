export interface VisualToken {
  left: number;
  right: number;
  top: number;
  bottom: number;
  text: string;
}

export interface VisualRow {
  rowId: number;
  top: number;
  bottom: number;
  midY: number;
  height: number;
  tokens: VisualToken[];
}

export interface PseudoTableExtraction {
  /** Full reconstructed text (prose + Markdown tables in visual reading order). */
  fullText: string;
  /** Extracted Markdown tables only (used when formulas/HTML tables are also present). */
  tables: string[];
}

const SKIP_ANCESTOR_SELECTOR =
  'table, script, style, noscript, .MathJax, .MathJax_Display, .MathJax_Preview, .MJX_Assistive_MathML, mjx-container, .katex, .accesshide, .sr-only, .visually-hidden';

const TOKEN_SEPARATOR_RE = /[\r\n\t]+|[\u00a0 ]{2,}/g;

function escapeMarkdownCell(text: string): string {
  return text.replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();
}

export function formatMarkdownTable(rows: string[][]): string {
  if (rows.length === 0) return '';
  const colCount = Math.max(...rows.map((r) => r.length));
  if (colCount < 2) return '';

  const normalized = rows.map((row) => {
    const padded = new Array<string>(colCount).fill('');
    for (let i = 0; i < Math.min(row.length, colCount); i += 1) {
      padded[i] = escapeMarkdownCell(row[i] ?? '');
    }
    return padded;
  });

  const formatRow = (cells: string[]): string => `| ${cells.join(' | ')} |`;
  const separator = `| ${new Array<string>(colCount).fill('---').join(' | ')} |`;

  const lines = [formatRow(normalized[0]), separator];
  for (let i = 1; i < normalized.length; i += 1) {
    lines.push(formatRow(normalized[i]));
  }
  return lines.join('\n');
}

/**
 * Converts real HTML `<table>` elements inside a cloned DOM subtree into
 * Markdown tables (preserving empty cells and colspan). Skips form/matching
 * tables that contain interactive inputs or `<select>` controls.
 */
export function convertHtmlTablesToMarkdown(clone: Element): void {
  const tables = Array.from(clone.querySelectorAll('table'));
  for (const table of tables) {
    if (!table.isConnected && !clone.contains(table)) continue;
    if (table.querySelector('select, input, textarea')) continue;
    // Skip outer layout tables that wrap another table
    if (table.querySelector('table')) continue;

    const trs = Array.from(table.querySelectorAll('tr'));
    const grid: string[][] = [];

    for (const tr of trs) {
      const cells = Array.from(tr.children).filter(
        (el) => el.tagName === 'TD' || el.tagName === 'TH',
      );
      if (cells.length === 0) continue;

      const row: string[] = [];
      for (const cell of cells) {
        const cellClone = cell.cloneNode(true) as Element;
        cellClone.querySelectorAll('br').forEach((br) => {
          br.replaceWith(document.createTextNode(' '));
        });
        const text = (cellClone.textContent ?? '')
          .replace(/\u00a0/g, ' ')
          .replace(/\s+/g, ' ')
          .trim();
        row.push(text);

        const rawColspan = Number.parseInt(cell.getAttribute('colspan') ?? '1', 10);
        const colspan = Number.isFinite(rawColspan) && rawColspan > 1 ? Math.min(rawColspan, 12) : 1;
        for (let c = 1; c < colspan; c += 1) {
          row.push('');
        }
      }
      grid.push(row);
    }

    const maxCols = grid.reduce((acc, r) => Math.max(acc, r.length), 0);
    if (grid.length === 0 || maxCols < 2) continue;

    const md = formatMarkdownTable(grid);
    if (md) {
      table.replaceWith(document.createTextNode(`\n${md}\n`));
    }
  }
}

/**
 * Splits a raw string into non-empty token slices with exact UTF-16 indices
 * (preserving original offsets even when `\r\n` is present).
 */
export function splitTextIntoTokenSpans(
  raw: string,
): Array<{ start: number; end: number; text: string }> {
  const spans: Array<{ start: number; end: number; text: string }> = [];
  TOKEN_SEPARATOR_RE.lastIndex = 0;

  let cursor = 0;
  let match: RegExpExecArray | null;

  const pushSlice = (rawStart: number, rawEnd: number): void => {
    let start = rawStart;
    let end = rawEnd;
    while (start < end && (raw[start] === ' ' || raw[start] === '\u00a0')) {
      start += 1;
    }
    while (end > start && (raw[end - 1] === ' ' || raw[end - 1] === '\u00a0')) {
      end -= 1;
    }
    if (end > start) {
      const text = raw.slice(start, end).replace(/\u00a0/g, ' ').trim();
      if (text.length > 0) {
        spans.push({ start, end, text });
      }
    }
  };

  while ((match = TOKEN_SEPARATOR_RE.exec(raw)) !== null) {
    if (match.index > cursor) {
      pushSlice(cursor, match.index);
    }
    cursor = match.index + match[0].length;
  }

  if (cursor < raw.length) {
    pushSlice(cursor, raw.length);
  }

  return spans;
}

function groupTokensIntoRows(tokens: VisualToken[]): VisualRow[] {
  const sorted = [...tokens].sort((a, b) => a.top - b.top || a.left - b.left);
  const rows: VisualRow[] = [];

  for (const token of sorted) {
    const tokenHeight = Math.max(1, token.bottom - token.top);
    const tokenMidY = (token.top + token.bottom) / 2;

    let targetRow: VisualRow | null = null;
    for (let i = rows.length - 1; i >= 0; i -= 1) {
      const row = rows[i];
      const threshold = Math.max(tokenHeight, row.height) * 0.6;
      if (Math.abs(tokenMidY - row.midY) <= threshold) {
        targetRow = row;
        break;
      }
      if (token.top - row.bottom > threshold * 2) {
        break;
      }
    }

    if (targetRow) {
      targetRow.tokens.push(token);
      targetRow.top = Math.min(targetRow.top, token.top);
      targetRow.bottom = Math.max(targetRow.bottom, token.bottom);
      targetRow.height = Math.max(1, targetRow.bottom - targetRow.top);
      targetRow.midY = (targetRow.top + targetRow.bottom) / 2;
    } else {
      rows.push({
        rowId: rows.length,
        top: token.top,
        bottom: token.bottom,
        midY: tokenMidY,
        height: tokenHeight,
        tokens: [token],
      });
    }
  }

  rows.sort((a, b) => a.top - b.top);
  rows.forEach((row, idx) => {
    row.rowId = idx;
    row.tokens.sort((a, b) => a.left - b.left);
  });

  return rows;
}

interface ColumnBand {
  minLeft: number;
  maxRight: number;
  center: number;
  rowIds: Set<number>;
}

function horizontalOverlap(aLeft: number, aRight: number, bLeft: number, bRight: number): number {
  return Math.min(aRight, bRight) - Math.max(aLeft, bLeft);
}

function horizontalDistance(aLeft: number, aRight: number, bLeft: number, bRight: number): number {
  if (aRight < bLeft) return bLeft - aRight;
  if (bRight < aLeft) return aLeft - bRight;
  return 0;
}

function isLikelySparseTableRow(row: VisualRow): boolean {
  if (row.tokens.length !== 1) return false;
  const text = row.tokens[0].text;
  // Prose sentences are typically long and multi-word; sparse table cells are compact
  if (text.length > 48) return false;
  const wordCount = text.split(/\s+/).length;
  if (wordCount > 6 && /[.!?:]$/.test(text)) return false;
  return true;
}

function buildColumnBands(tableRows: VisualRow[]): ColumnBand[] | null {
  const multiRows = tableRows.filter((r) => r.tokens.length >= 2);
  if (multiRows.length < 2) return null;

  const allMultiTokens: Array<{ token: VisualToken; rowId: number }> = [];
  let heightSum = 0;
  for (const row of multiRows) {
    for (const token of row.tokens) {
      allMultiTokens.push({ token, rowId: row.rowId });
      heightSum += Math.max(1, token.bottom - token.top);
    }
  }
  const avgHeight = allMultiTokens.length > 0 ? heightSum / allMultiTokens.length : 14;
  const tolerance = Math.max(4, Math.min(14, avgHeight * 0.6));

  // Sort by left edge so bands form cleanly left-to-right
  allMultiTokens.sort((a, b) => a.token.left - b.token.left);

  const bands: ColumnBand[] = [];
  for (const { token, rowId } of allMultiTokens) {
    let bestBand: ColumnBand | null = null;
    let bestScore = Number.NEGATIVE_INFINITY;

    for (const band of bands) {
      // Invariant: two tokens from the same row can NEVER belong to the same column
      if (band.rowIds.has(rowId)) continue;

      const overlap = horizontalOverlap(
        token.left,
        token.right,
        band.minLeft - tolerance,
        band.maxRight + tolerance,
      );
      if (overlap >= 0) {
        const tokenCenter = (token.left + token.right) / 2;
        const score = overlap - Math.abs(tokenCenter - band.center) * 0.05;
        if (score > bestScore) {
          bestScore = score;
          bestBand = band;
        }
      }
    }

    if (bestBand) {
      bestBand.minLeft = Math.min(bestBand.minLeft, token.left);
      bestBand.maxRight = Math.max(bestBand.maxRight, token.right);
      bestBand.center = (bestBand.minLeft + bestBand.maxRight) / 2;
      bestBand.rowIds.add(rowId);
    } else {
      bands.push({
        minLeft: token.left,
        maxRight: token.right,
        center: (token.left + token.right) / 2,
        rowIds: new Set([rowId]),
      });
    }
  }

  if (bands.length < 2) return null;
  bands.sort((a, b) => a.minLeft - b.minLeft);
  return bands;
}

function countOverlappingBands(token: VisualToken, bands: ColumnBand[]): number {
  let count = 0;
  for (const band of bands) {
    if (horizontalOverlap(token.left, token.right, band.minLeft, band.maxRight) > 0) {
      count += 1;
    }
  }
  return count;
}

function findColumnIndexForToken(
  token: VisualToken,
  bands: ColumnBand[],
  maxAttachDistance: number,
  usedCols?: Set<number>,
): number {
  let bestIdx = -1;
  let bestDist = Number.POSITIVE_INFINITY;

  for (let i = 0; i < bands.length; i += 1) {
    if (usedCols?.has(i)) continue;
    const band = bands[i];
    const dist = horizontalDistance(token.left, token.right, band.minLeft, band.maxRight);
    const centerDist = Math.abs((token.left + token.right) / 2 - band.center);
    const metric = dist > 0 ? dist + centerDist * 0.01 : centerDist * 0.01;

    if (dist <= maxAttachDistance && metric < bestDist) {
      bestDist = metric;
      bestIdx = i;
    }
  }

  return bestIdx;
}

/**
 * Pure layout-agnostic engine: detects multi-column pseudo-table blocks from
 * measured visual tokens and converts them into Markdown tables with explicit
 * empty cells while preserving surrounding prose lines.
 */
export function buildMarkdownFromVisualTokens(
  tokens: VisualToken[],
): PseudoTableExtraction | null {
  if (tokens.length < 4) return null;

  const rows = groupTokensIntoRows(tokens);
  const multiRowIndices = rows
    .map((r, idx) => (r.tokens.length >= 2 ? idx : -1))
    .filter((idx) => idx >= 0);

  if (multiRowIndices.length < 2) return null;

  // Partition rows into contiguous segments: table blocks vs prose rows.
  // A table block spans multi-column rows and any sparse single-token rows
  // sandwiched between them (or immediately trailing if column-aligned).
  const tableRanges: Array<{ start: number; end: number }> = [];
  let blockStart = multiRowIndices[0];
  let blockEnd = multiRowIndices[0];

  for (let i = 1; i < multiRowIndices.length; i += 1) {
    const nextIdx = multiRowIndices[i];
    const gap = nextIdx - blockEnd - 1;
    let canBridge = gap <= 2;
    if (canBridge && gap > 0) {
      for (let r = blockEnd + 1; r < nextIdx; r += 1) {
        const prevRow = rows[r - 1];
        const currRow = rows[r];
        const vGap = currRow.top - prevRow.bottom;
        if (
          !isLikelySparseTableRow(currRow) ||
          vGap > Math.max(prevRow.height, currRow.height) * 3
        ) {
          canBridge = false;
          break;
        }
      }
    }

    if (canBridge) {
      blockEnd = nextIdx;
    } else {
      tableRanges.push({ start: blockStart, end: blockEnd });
      blockStart = nextIdx;
      blockEnd = nextIdx;
    }
  }
  tableRanges.push({ start: blockStart, end: blockEnd });

  const outputParts: string[] = [];
  const extractedTables: string[] = [];
  let rowCursor = 0;

  for (const range of tableRanges) {
    const blockRows = rows.slice(range.start, range.end + 1);
    const bands = buildColumnBands(blockRows);
    if (!bands) continue;

    const avgHeight =
      blockRows.reduce((sum, r) => sum + r.height, 0) / Math.max(1, blockRows.length);
    const maxAttachDistance = Math.max(24, avgHeight * 2.5);

    // Check if 1-2 immediately preceding or trailing sparse rows belong to this table
    let start = range.start;
    while (start > rowCursor) {
      const cand = rows[start - 1];
      const nextRow = rows[start];
      if (
        isLikelySparseTableRow(cand) &&
        countOverlappingBands(cand.tokens[0], bands) <= 1 &&
        nextRow.top - cand.bottom <= Math.max(cand.height, nextRow.height) * 2.5 &&
        findColumnIndexForToken(cand.tokens[0], bands, maxAttachDistance) !== -1
      ) {
        start -= 1;
      } else {
        break;
      }
    }

    let end = range.end;
    const nextRangeStart =
      tableRanges.find((r) => r.start > range.end)?.start ?? rows.length;
    while (end + 1 < nextRangeStart) {
      const cand = rows[end + 1];
      const prevRow = rows[end];
      if (
        isLikelySparseTableRow(cand) &&
        countOverlappingBands(cand.tokens[0], bands) <= 1 &&
        cand.top - prevRow.bottom <= Math.max(cand.height, prevRow.height) * 2.5 &&
        findColumnIndexForToken(cand.tokens[0], bands, maxAttachDistance) !== -1
      ) {
        end += 1;
      } else {
        break;
      }
    }

    // Emit prose rows before this table
    for (let r = rowCursor; r < start; r += 1) {
      outputParts.push(rows[r].tokens.map((t) => t.text).join(' '));
    }

    // Build Markdown grid for [start..end]
    const grid: string[][] = [];
    for (let r = start; r <= end; r += 1) {
      const row = rows[r];
      const cells = new Array<string>(bands.length).fill('');
      const usedCols = new Set<number>();

      for (const token of row.tokens) {
        let colIdx = findColumnIndexForToken(
          token,
          bands,
          maxAttachDistance,
          row.tokens.length > 1 ? usedCols : undefined,
        );
        if (colIdx === -1) {
          // Fallback to nearest band by center
          colIdx = findColumnIndexForToken(
            token,
            bands,
            Number.POSITIVE_INFINITY,
            row.tokens.length > 1 ? usedCols : undefined,
          );
        }
        if (colIdx === -1) {
          colIdx = bands.length - 1;
        }
        usedCols.add(colIdx);
        cells[colIdx] = cells[colIdx] ? `${cells[colIdx]} ${token.text}` : token.text;
      }

      grid.push(cells);
    }

    const md = formatMarkdownTable(grid);
    if (md) {
      extractedTables.push(md);
      outputParts.push(md);
    }
    rowCursor = end + 1;
  }

  if (extractedTables.length === 0) return null;

  for (let r = rowCursor; r < rows.length; r += 1) {
    outputParts.push(rows[r].tokens.map((t) => t.text).join(' '));
  }

  return {
    fullText: outputParts.join('\n').replace(/\n{3,}/g, '\n\n').trim(),
    tables: extractedTables,
  };
}

/**
 * Measures live DOM positions of non-whitespace text tokens inside `container`
 * and extracts any `&nbsp;`-aligned pseudo-tables as Markdown tables.
 * Safe no-op (returns null) if no multi-column visual table is detected.
 */
export function extractVisualPseudoTables(
  container: Element,
): PseudoTableExtraction | null {
  const tokens: VisualToken[] = [];
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();

  while (node) {
    const parentEl = node.parentElement;
    if (parentEl && !parentEl.closest(SKIP_ANCESTOR_SELECTOR)) {
      const raw = node.textContent ?? '';
      if (raw.trim().length > 0) {
        const spans = splitTextIntoTokenSpans(raw);
        for (const span of spans) {
          try {
            const range = document.createRange();
            range.setStart(node, span.start);
            range.setEnd(node, span.end);
            const rect = range.getBoundingClientRect();
            if (rect.width > 0 && rect.height > 0) {
              tokens.push({
                left: rect.left,
                right: rect.right,
                top: rect.top,
                bottom: rect.bottom,
                text: span.text,
              });
            }
          } catch {
            // Skip malformed range offsets defensively
          }
        }
      }
    }
    node = walker.nextNode();
  }

  return buildMarkdownFromVisualTokens(tokens);
}
