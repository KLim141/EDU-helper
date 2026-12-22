import { describe, expect, it } from 'vitest';
import { formatLatexInText } from '../src/moodle/latex';

describe('formatLatexInText', () => {
  it('returns plain text untouched when there are no LaTeX delimiters', () => {
    expect(formatLatexInText('Обычный текст без формул')).toBe('Обычный текст без формул');
  });

  it('converts inline $...$ symbols, fractions, superscripts, and subscripts', () => {
    expect(formatLatexInText('Площадь $S = \\pi r^2$')).toBe('Площадь S = π r²');
    expect(formatLatexInText('Индекс $x_{12} \\le y^{n+1}$')).toBe('Индекс x₁₂ ≤ yⁿ⁺¹');
    expect(formatLatexInText('Дробь $\\frac{a+b}{c}$')).toBe('Дробь (a+b)/(c)');
  });

  it('converts display $$...$$, \\[...\\], and \\(...\\) expressions', () => {
    expect(formatLatexInText('$$A \\cup B \\neq \\emptyset$$')).toBe('A ∪ B ≠ ∅');
    expect(formatLatexInText('\\[\\forall x \\in X \\Rightarrow x \\ge 0\\]')).toBe('∀ x ∈ X ⇒ x ≥ 0');
    expect(formatLatexInText('Формула \\(\\alpha + \\beta = \\gamma\\)')).toBe('Формула α + β = γ');
  });

  it('unwraps formatting commands like \\text and \\mathrm and strips \\left/\\right', () => {
    expect(formatLatexInText('$\\left(\\text{итого}\\right) = \\mathrm{const}$')).toBe(
      '(итого) = const',
    );
  });

  it('preserves plain currency values like $100 or $12.50', () => {
    expect(formatLatexInText('Цена $100 и скидка $12.50$')).toBe('Цена $100 и скидка $12.50$');
  });
});
