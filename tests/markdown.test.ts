import { describe, expect, it } from 'vitest';
import {
  appendInlineFormatted,
  renderSafeMarkdown,
  splitAnswerAndExplanation,
} from '../src/moodle/widget/markdown';

describe('splitAnswerAndExplanation', () => {
  it('returns empty fields for empty or whitespace-only input', () => {
    expect(splitAnswerAndExplanation('')).toEqual({
      shortAnswer: '',
      explanation: '',
    });
    expect(splitAnswerAndExplanation('   \r\n  \n ')).toEqual({
      shortAnswer: '',
      explanation: '',
    });
  });

  it('splits standard Russian Ответ / Пояснение format', () => {
    const raw =
      'Ответ: 42\r\nПояснение: Произведение шести и семи равно сорока двум.';
    expect(splitAnswerAndExplanation(raw)).toEqual({
      shortAnswer: '42',
      explanation: 'Произведение шести и семи равно сорока двум.',
    });
  });

  it('handles Markdown-bolded Russian labels (**Ответ:** and **Ответ**:)', () => {
    const insideBold =
      '**Ответ:** Вариант B\n**Пояснение:** Так следует из теоремы.';
    expect(splitAnswerAndExplanation(insideBold)).toEqual({
      shortAnswer: 'Вариант B',
      explanation: 'Так следует из теоремы.',
    });

    const outsideBold =
      '**Ответ**: **Истина**\n**Объяснение**: Обе части эквивалентны.';
    expect(splitAnswerAndExplanation(outsideBold)).toEqual({
      shortAnswer: 'Истина',
      explanation: 'Обе части эквивалентны.',
    });
  });

  it('splits English Answer / Explanation format', () => {
    const raw =
      'Answer: O(n log n)\nExplanation: Merge sort divides the array recursively.';
    expect(splitAnswerAndExplanation(raw)).toEqual({
      shortAnswer: 'O(n log n)',
      explanation: 'Merge sort divides the array recursively.',
    });
  });

  it('falls back to paragraph split when first paragraph is <= 160 chars', () => {
    const raw =
      'Ответ: Первая нормальная форма\n\nВсе атрибуты отношения атомарны и не содержат повторяющихся групп.';
    expect(splitAnswerAndExplanation(raw)).toEqual({
      shortAnswer: 'Первая нормальная форма',
      explanation:
        'Все атрибуты отношения атомарны и не содержат повторяющихся групп.',
    });
  });

  it('falls back to first line when input has no explanation label or double newline', () => {
    expect(splitAnswerAndExplanation('Только одна строка ответа')).toEqual({
      shortAnswer: 'Только одна строка ответа',
      explanation: '',
    });

    const multiLine = 'Первая строка\nВторая строка\nТретья строка';
    expect(splitAnswerAndExplanation(multiLine)).toEqual({
      shortAnswer: 'Первая строка',
      explanation: 'Вторая строка\nТретья строка',
    });
  });

  it('handles multiline short answer before Пояснение and cleans stray punctuation breaks', () => {
    const raw = 'Ответ: Значение\n(при x > 0)\nПояснение: Детали расчёта.';
    expect(splitAnswerAndExplanation(raw)).toEqual({
      shortAnswer: 'Значение (при x > 0)',
      explanation: 'Детали расчёта.',
    });
  });
});

describe('renderSafeMarkdown', () => {
  it('returns an empty fragment for empty input', () => {
    const frag = renderSafeMarkdown('   \n  ');
    expect(frag.childNodes.length).toBe(0);
  });

  it('neutralizes XSS payloads in prose, inline code, and fenced code blocks', () => {
    const payload = [
      'Проверь <script>alert(1)</script> и <img src=x onerror="alert(2)">.',
      '',
      'Инлайн: `<img onerror=alert(3)>` и **<script>evil()</script>**.',
      '',
      '```html',
      '<script>alert(4)</script>',
      '```',
    ].join('\n');

    const container = document.createElement('div');
    container.appendChild(renderSafeMarkdown(payload));

    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('img')).toBeNull();
    expect(container.textContent).toContain('<script>alert(1)</script>');
    expect(container.textContent).toContain('<img src=x onerror="alert(2)">');
    expect(container.querySelector('pre > code')?.textContent).toBe(
      '<script>alert(4)</script>',
    );
  });

  it('renders paragraphs, line breaks, fenced code blocks, inline code, and bold', () => {
    const md = [
      'Первая строка\nВторая строка с `code()` и **жирным**.',
      '',
      '```ts',
      'const sum = (a: number, b: number) => a + b;',
      '```',
      '',
      'Финальный абзац.',
    ].join('\n');

    const container = document.createElement('div');
    container.appendChild(renderSafeMarkdown(md));

    const paragraphs = container.querySelectorAll('p');
    expect(paragraphs).toHaveLength(2);
    expect(paragraphs[0].querySelector('br')).not.toBeNull();
    expect(paragraphs[0].querySelector('code')?.textContent).toBe('code()');
    expect(paragraphs[0].querySelector('strong')?.textContent).toBe('жирным');
    expect(paragraphs[1].textContent).toBe('Финальный абзац.');

    const preCode = container.querySelector('pre > code');
    expect(preCode?.textContent).toBe(
      'const sum = (a: number, b: number) => a + b;',
    );
  });

  it('formats inline and display LaTeX expressions into readable Unicode math', () => {
    const container = document.createElement('div');
    container.appendChild(
      renderSafeMarkdown(
        'Формула: $x^2 + \\alpha \\le \\beta$, дробь $$\\frac{a}{b}$$ и цена $100.',
      ),
    );

    const text = container.textContent ?? '';
    expect(text).toContain('x² + α ≤ β');
    expect(text).toContain('(a)/(b)');
    expect(text).toContain('$100');
  });
});

describe('appendInlineFormatted', () => {
  it('appends mixed text, code, bold, and LaTeX without innerHTML', () => {
    const el = document.createElement('div');
    appendInlineFormatted(el, 'Пусть **A** = `x` при $\\pi \\approx 3.14$');

    expect(el.querySelector('strong')?.textContent).toBe('A');
    expect(el.querySelector('code')?.textContent).toBe('x');
    expect(el.textContent).toBe('Пусть A = x при π ≈ 3.14');
  });
});
