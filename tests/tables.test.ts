import { describe, expect, it } from 'vitest';
import {
  buildMarkdownFromVisualTokens,
  convertHtmlTablesToMarkdown,
  formatMarkdownTable,
  splitTextIntoTokenSpans,
  type VisualToken,
} from '../src/moodle/tables';

describe('formatMarkdownTable', () => {
  it('formats a rectangular grid into a Markdown table with escaped pipes', () => {
    const md = formatMarkdownTable([
      ['A', 'B | C'],
      ['1', '2'],
    ]);
    expect(md).toBe(['| A | B \\| C |', '| --- | --- |', '| 1 | 2 |'].join('\n'));
  });

  it('pads ragged rows and returns empty string for fewer than 2 columns', () => {
    expect(formatMarkdownTable([['only']])).toBe('');
    expect(formatMarkdownTable([['A', 'B', 'C'], ['1']])).toBe(
      ['| A | B | C |', '| --- | --- | --- |', '| 1 |  |  |'].join('\n'),
    );
  });
});

describe('splitTextIntoTokenSpans', () => {
  it('splits on repeated spaces / nbsp and preserves exact UTF-16 offsets', () => {
    const raw = '  ID\u00a0\u00a0\u00a0Name\r\n1\u00a0\u00a0Alice ';
    const spans = splitTextIntoTokenSpans(raw);
    expect(spans.map((s) => s.text)).toEqual(['ID', 'Name', '1', 'Alice']);
    for (const s of spans) {
      expect(raw.slice(s.start, s.end).replace(/\u00a0/g, ' ').trim()).toBe(s.text);
    }
  });
});

describe('buildMarkdownFromVisualTokens', () => {
  it('reconstructs multi-column tables with sparse single-cell rows and surrounding prose', () => {
    const tokens: VisualToken[] = [
      // Prose before
      { left: 10, right: 320, top: 0, bottom: 16, text: 'Дана таблица значений для анализа функции.' },
      // Table header
      { left: 10, right: 40, top: 30, bottom: 46, text: 'A' },
      { left: 90, right: 120, top: 30, bottom: 46, text: 'B' },
      { left: 170, right: 200, top: 30, bottom: 46, text: 'C' },
      // Row 1
      { left: 10, right: 35, top: 52, bottom: 68, text: '1' },
      { left: 90, right: 115, top: 52, bottom: 68, text: '2' },
      { left: 170, right: 195, top: 52, bottom: 68, text: '3' },
      // Sparse row with only middle column
      { left: 92, right: 112, top: 74, bottom: 90, text: '5' },
      // Row 3
      { left: 10, right: 35, top: 96, bottom: 112, text: '7' },
      { left: 170, right: 195, top: 96, bottom: 112, text: '9' },
    ];

    const res = buildMarkdownFromVisualTokens(tokens);
    expect(res).not.toBeNull();
    expect(res!.tables).toHaveLength(1);
    expect(res!.tables[0]).toBe(
      [
        '| A | B | C |',
        '| --- | --- | --- |',
        '| 1 | 2 | 3 |',
        '|  | 5 |  |',
        '| 7 |  | 9 |',
      ].join('\n'),
    );
    expect(res!.fullText).toContain('Дана таблица значений для анализа функции.');
    expect(res!.fullText).toContain('|  | 5 |  |');
  });

  it('returns null when fewer than 2 multi-column rows exist', () => {
    const tokens: VisualToken[] = [
      { left: 0, right: 100, top: 0, bottom: 16, text: 'Line 1' },
      { left: 0, right: 100, top: 20, bottom: 36, text: 'Line 2' },
    ];
    expect(buildMarkdownFromVisualTokens(tokens)).toBeNull();
  });
});

describe('convertHtmlTablesToMarkdown', () => {
  it('converts data tables including colspan and skips form/nested tables', () => {
    const div = document.createElement('div');
    div.innerHTML = `
      <table>
        <tr><th colspan="2">Заголовок</th></tr>
        <tr><td>x</td><td>y</td></tr>
      </table>
      <table>
        <tr><td>Вариант</td><td><select><option>1</option></select></td></tr>
      </table>
    `;

    convertHtmlTablesToMarkdown(div);

    const text = div.textContent ?? '';
    expect(text).toContain('| Заголовок |  |');
    expect(text).toContain('| x | y |');
    // Interactive form table must remain untouched as a <table>
    expect(div.querySelectorAll('table')).toHaveLength(1);
    expect(div.querySelector('select')).not.toBeNull();
  });
});
