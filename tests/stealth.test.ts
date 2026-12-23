import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  applyStealthDot,
  clearAllStealthDots,
  clearStealthDotsIn,
  extractOptionParts,
  isOptionMatched,
  selectMatchedOptionIndices,
  stripMarkdownInline,
} from '../src/moodle/widget/stealth';

afterEach(() => {
  clearAllStealthDots();
  document.body.innerHTML = '';
  vi.useRealTimers();
});

describe('stripMarkdownInline', () => {
  it('removes inline markdown decorators and wrapping quotes', () => {
    expect(stripMarkdownInline('**`Ответ`**')).toBe('Ответ');
    expect(stripMarkdownInline('«Верный вариант»')).toBe('Верный вариант');
    expect(stripMarkdownInline('_подчеркнутый_ текст')).toBe('подчеркнутый текст');
  });
});

describe('extractOptionParts', () => {
  it('extracts MathJax v2 script formula and removes preview/assistive/hidden/dot nodes', () => {
    const label = document.createElement('label');
    label.innerHTML = `
      <span class="answernumber">a. </span>
      <span class="accesshide">Скрытая подпись</span>
      <span class="MathJax_Preview">x^2</span>
      <span class="MathJax">x2</span>
      <span class="MJX_Assistive_MathML">x squared</span>
      <script type="math/tex">x^2 + 1</script>
      <span data-eh-dot="1">.</span>
    `;

    expect(extractOptionParts(label)).toEqual({
      prefix: 'a',
      body: 'x^2 + 1',
      full: 'a. x^2 + 1',
    });
  });

  it('extracts MathJax v3 annotation and falls back to mjx-assistive-mml', () => {
    const withAnnotation = document.createElement('label');
    withAnnotation.innerHTML = `
      <span class="answernumber">b)</span>
      <mjx-container>
        <mjx-math>visual</mjx-math>
        <mjx-assistive-mml>
          <math><semantics><annotation encoding="application/x-tex">\\alpha + \\beta</annotation></semantics></math>
        </mjx-assistive-mml>
      </mjx-container>
    `;

    expect(extractOptionParts(withAnnotation)).toEqual({
      prefix: 'b',
      body: '\\alpha + \\beta',
      full: 'b) \\alpha + \\beta',
    });

    const assistiveOnly = document.createElement('label');
    assistiveOnly.innerHTML = `
      <span class="answernumber">c.</span>
      <mjx-container>
        <mjx-assistive-mml>a + b</mjx-assistive-mml>
      </mjx-container>
    `;

    expect(extractOptionParts(assistiveOnly)).toEqual({
      prefix: 'c',
      body: 'a + b',
      full: 'c. a + b',
    });
  });

  it('extracts KaTeX formula without duplicating .katex-html', () => {
    const label = document.createElement('label');
    label.innerHTML = `
      <span class="answernumber">1.</span>
      <span class="katex-display">
        <span class="katex">
          <span class="katex-mathml">
            <math><semantics><annotation encoding="application/x-tex">E = mc^2</annotation></semantics></math>
          </span>
          <span class="katex-html" aria-hidden="true">E=mc2</span>
        </span>
      </span>
    `;

    expect(extractOptionParts(label)).toEqual({
      prefix: '1',
      body: 'e = mc^2',
      full: '1. e = mc^2',
    });
  });

  it('extracts Moodle TeX filter img.texrender alt text', () => {
    const label = document.createElement('label');
    label.innerHTML = `
      <span class="answernumber">2.</span>
      <img class="texrender" src="/filter/tex/pix.php/abc" alt="\\sqrt{2}" />
      <span class="sr-only">formula</span>
    `;

    expect(extractOptionParts(label)).toEqual({
      prefix: '2',
      body: '\\sqrt{2}',
      full: '2. \\sqrt{2}',
    });
  });
});

describe('isOptionMatched', () => {
  it('enforces word boundaries so «верно» does not match «неверно»', () => {
    const trueOpt = { prefix: 'a', body: 'верно', full: 'a. верно' };
    const falseOpt = { prefix: 'b', body: 'неверно', full: 'b. неверно' };

    expect(isOptionMatched(trueOpt, 'неверно', true)).toBe(false);
    expect(isOptionMatched(falseOpt, 'неверно', true)).toBe(true);
    expect(isOptionMatched(trueOpt, 'верно', true)).toBe(true);
    expect(isOptionMatched(falseOpt, 'верно', true)).toBe(false);
  });

  it('matches code-only answers like a) and 2. and multi-code lists', () => {
    const optA = { prefix: 'a', body: 'первый', full: 'a. первый' };
    const optB = { prefix: 'b', body: 'второй', full: 'b. второй' };
    const opt2 = { prefix: '2', body: 'числовой', full: '2. числовой' };

    expect(isOptionMatched(optA, 'a)', true)).toBe(true);
    expect(isOptionMatched(optB, 'a)', true)).toBe(false);
    expect(isOptionMatched(opt2, '2.', true)).toBe(true);
    expect(isOptionMatched(optA, 'a, 2', true)).toBe(true);
    expect(isOptionMatched(opt2, 'a, 2', true)).toBe(true);
    expect(isOptionMatched(optB, 'a, 2', true)).toBe(false);

    // Code prefix must NOT trigger when answer is not code-only
    expect(
      isOptionMatched(optA, 'a detailed explanation with other words', false),
    ).toBe(false);
  });

  it('supports prefix matching for answers of length >= 3 only', () => {
    const opt = {
      prefix: 'a',
      body: 'полиморфизм и инкапсуляция',
      full: 'a. полиморфизм и инкапсуляция',
    };

    expect(isOptionMatched(opt, 'полиморфизм', false)).toBe(true);
    expect(isOptionMatched(opt, 'по', true)).toBe(false);
  });

  it('matches long candidates (> 120 chars) cleanly via 120-char probe', () => {
    const longBody = Array.from({ length: 24 }, (_, i) => `элемент${i}`).join(
      ' ',
    );
    expect(longBody.length).toBeGreaterThan(120);
    const opt = { prefix: 'a', body: longBody, full: `a. ${longBody}` };

    expect(isOptionMatched(opt, longBody, false)).toBe(true);
    expect(isOptionMatched(opt, longBody.slice(0, 120), false)).toBe(true);
    expect(isOptionMatched(opt, `вариант: ${longBody}; другой`, false)).toBe(
      true,
    );
    expect(isOptionMatched(opt, `префикс${longBody}`, false)).toBe(false);
  });
});

describe('applyStealthDot and timers', () => {
  function createQuestionDom(): HTMLElement {
    const que = document.createElement('div');
    que.className = 'que multichoice';
    que.innerHTML = `
      <div class="formulation">
        <div class="qtext">Выберите правильное утверждение</div>
        <div class="answer">
          <div class="r0">
            <input type="radio" name="q1" id="q1a" />
            <label for="q1a"><span class="answernumber">a. </span>Верно</label>
          </div>
          <div class="r1">
            <input type="radio" name="q1" id="q1b" />
            <label for="q1b"><span class="answernumber">b. </span>Неверно</label>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(que);
    return que;
  }

  it('marks only the matched option based on shortAnswer, ignoring options mentioned in explanation', () => {
    const que = createQuestionDom();

    applyStealthDot(
      que,
      'Ответ: Неверно\nПояснение: Вариант Верно здесь не подходит.',
      0,
    );

    const labels = que.querySelectorAll('label');
    expect(labels[0].querySelector('[data-eh-dot]')).toBeNull();
    expect(labels[1].querySelector('[data-eh-dot]')?.textContent).toBe('.');
  });

  it('removes dots automatically after durationMs when fake timers advance', () => {
    vi.useFakeTimers();
    const que = createQuestionDom();

    applyStealthDot(que, 'Ответ: Верно', 3000);
    expect(que.querySelectorAll('[data-eh-dot]')).toHaveLength(1);

    vi.advanceTimersByTime(2999);
    expect(que.querySelectorAll('[data-eh-dot]')).toHaveLength(1);

    vi.advanceTimersByTime(1);
    expect(que.querySelectorAll('[data-eh-dot]')).toHaveLength(0);
  });

  it('keeps dots indefinitely when durationMs is 0 and clears them via clearStealthDotsIn', () => {
    vi.useFakeTimers();
    const que1 = createQuestionDom();
    const que2 = createQuestionDom();

    applyStealthDot(que1, 'Ответ: a)', 0);
    applyStealthDot(que2, 'Ответ: b)', 5000);

    vi.advanceTimersByTime(10_000);
    expect(que1.querySelectorAll('[data-eh-dot]')).toHaveLength(1);
    expect(que2.querySelectorAll('[data-eh-dot]')).toHaveLength(0);

    clearStealthDotsIn(que1);
    expect(que1.querySelectorAll('[data-eh-dot]')).toHaveLength(0);
  });

  it('resets previous auto-removal timer when applyStealthDot is called again', () => {
    vi.useFakeTimers();
    const que = createQuestionDom();

    applyStealthDot(que, 'Ответ: Верно', 1000);
    vi.advanceTimersByTime(600);

    applyStealthDot(que, 'Ответ: Неверно', 3000);
    vi.advanceTimersByTime(500);
    // Original 1000ms timer would have fired at t=1000ms; new dot must remain.
    const labels = que.querySelectorAll('label');
    expect(labels[0].querySelector('[data-eh-dot]')).toBeNull();
    expect(labels[1].querySelector('[data-eh-dot]')).not.toBeNull();

    vi.advanceTimersByTime(2500);
    expect(que.querySelectorAll('[data-eh-dot]')).toHaveLength(0);
  });

  it('marks only the longer specific option when another option text is a prefix/substring of it', () => {
    const que = document.createElement('div');
    que.className = 'que multichoice';
    que.innerHTML = `
      <div class="formulation">
        <div class="qtext">Может ли игрок в волейболе захватывать мяч рукой?</div>
        <div class="answer">
          <div class="r0">
            <input type="radio" name="q2" id="q2a" />
            <label for="q2a"><span class="answernumber">a. </span>Да, может</label>
          </div>
          <div class="r1">
            <input type="radio" name="q2" id="q2b" />
            <label for="q2b"><span class="answernumber">b. </span>Нет, не может</label>
          </div>
          <div class="r0">
            <input type="radio" name="q2" id="q2c" />
            <label for="q2c"><span class="answernumber">c. </span>Да, может при блокировании</label>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(que);

    // Exact regression case from user report (including Cyrillic "с)" lookalike)
    applyStealthDot(
      que,
      'Ответ: с) Да, может при блокировании\nПояснение: В волейболе мяч нельзя ловить...',
      0,
    );
    const labels = que.querySelectorAll('label');
    expect(labels[0].querySelector('[data-eh-dot]')).toBeNull();
    expect(labels[1].querySelector('[data-eh-dot]')).toBeNull();
    expect(labels[2].querySelector('[data-eh-dot]')?.textContent).toBe('.');

    // Also works without prefix at all
    applyStealthDot(que, 'Ответ: Да, может при блокировании', 0);
    expect(labels[0].querySelector('[data-eh-dot]')).toBeNull();
    expect(labels[2].querySelector('[data-eh-dot]')?.textContent).toBe('.');

    // Reverse case: when the shorter option IS the answer, only option a gets the dot
    applyStealthDot(que, 'Ответ: Да, может', 0);
    expect(labels[0].querySelector('[data-eh-dot]')?.textContent).toBe('.');
    expect(labels[2].querySelector('[data-eh-dot]')).toBeNull();
  });

  it('guarantees at most one dot for radio questions even if shortAnswer mentions a counterexample', () => {
    const que = document.createElement('div');
    que.className = 'que multichoice';
    que.innerHTML = `
      <div class="formulation">
        <div class="answer">
          <div class="r0">
            <input type="radio" name="q3" id="q3a" />
            <label for="q3a"><span class="answernumber">a. </span>Да, может</label>
          </div>
          <div class="r1">
            <input type="radio" name="q3" id="q3b" />
            <label for="q3b"><span class="answernumber">b. </span>Нет, не может</label>
          </div>
          <div class="r0">
            <input type="radio" name="q3" id="q3c" />
            <label for="q3c"><span class="answernumber">c. </span>Да, может при блокировании</label>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(que);

    applyStealthDot(
      que,
      'Ответ: c) Да, может при блокировании (а не «Нет, не может»)',
      0,
    );
    const labels = que.querySelectorAll('label');
    expect(que.querySelectorAll('[data-eh-dot]')).toHaveLength(1);
    expect(labels[2].querySelector('[data-eh-dot]')?.textContent).toBe('.');
  });

  it('handles checkbox multi-choice with overlapping option substrings cleanly', () => {
    const options = [
      { prefix: 'a', body: 'tcp', full: 'a. tcp' },
      { prefix: 'b', body: 'tcp и udp', full: 'b. tcp и udp' },
      { prefix: 'c', body: 'icmp', full: 'c. icmp' },
    ];

    // "tcp" inside "tcp и udp" must NOT trigger option a
    expect(selectMatchedOptionIndices(options, 'tcp и udp; icmp', false, false)).toEqual([
      1, 2,
    ]);

    // When BOTH are explicitly listed in the answer, both a and b match
    expect(selectMatchedOptionIndices(options, 'tcp; tcp и udp', false, false)).toEqual([
      0, 1,
    ]);
  });

  it('marks both options in multi-choice when the first matched option is longer than 120 chars', () => {
    const longBody = Array.from({ length: 24 }, (_, i) => `элемент${i}`).join(' ');
    expect(longBody.length).toBeGreaterThan(120);

    const options = [
      { prefix: 'a', body: longBody, full: `a. ${longBody}` },
      { prefix: 'b', body: 'второй верный вариант', full: 'b. второй верный вариант' },
      { prefix: 'c', body: 'неверный вариант', full: 'c. неверный вариант' },
    ];

    // Full >120-char option followed by second option must NOT subsume option b
    const multiFull = `a) ${longBody}; b) второй верный вариант`;
    expect(selectMatchedOptionIndices(options, multiFull, false, false)).toEqual([
      0, 1,
    ]);

    // Truncated >120-char option followed by second option must also keep both
    const multiTruncated = `a) ${longBody.slice(0, 125)}...; b) второй верный вариант`;
    expect(selectMatchedOptionIndices(options, multiTruncated, false, false)).toEqual([
      0, 1,
    ]);

    // Single long option alone still matches cleanly without false positives
    expect(
      selectMatchedOptionIndices(options, `a) ${longBody}.`, false, true),
    ).toEqual([0]);
  });

  it('matches Cyrillic DOM prefixes bidirectionally with Latin codes (excluding b/в)', () => {
    const cyrA = { prefix: 'а', body: 'первый', full: 'а. первый' };
    const cyrC = { prefix: 'с', body: 'третий', full: 'с. третий' };
    const cyrV = { prefix: 'в', body: 'второй', full: 'в. второй' };

    expect(isOptionMatched(cyrA, 'a)', true)).toBe(true);
    expect(isOptionMatched(cyrC, 'c)', true)).toBe(true);
    expect(isOptionMatched(cyrA, 'a, c', true)).toBe(true);
    expect(isOptionMatched(cyrC, 'a, c', true)).toBe(true);
    expect(isOptionMatched(cyrA, 'a) первый', false)).toBe(true);
    // "в" must NOT match Latin "b" because Russian alphabetical options use а, б, в, г
    expect(isOptionMatched(cyrV, 'b)', true)).toBe(false);
  });
});
