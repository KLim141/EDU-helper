const LATEX_SYMBOLS: Record<string, string> = {
  '\\cup': '∪',
  '\\cap': '∩',
  '\\times': '×',
  '\\cdot': '·',
  '\\div': '÷',
  '\\pm': '±',
  '\\mp': '∓',
  '\\neq': '≠',
  '\\ne': '≠',
  '\\le': '≤',
  '\\leq': '≤',
  '\\ge': '≥',
  '\\geq': '≥',
  '\\approx': '≈',
  '\\equiv': '≡',
  '\\in': '∈',
  '\\notin': '∉',
  '\\subset': '⊂',
  '\\subseteq': '⊆',
  '\\supset': '⊃',
  '\\supseteq': '⊇',
  '\\emptyset': '∅',
  '\\varnothing': '∅',
  '\\bowtie': '⋈',
  '\\Join': '⋈',
  '\\land': '∧',
  '\\wedge': '∧',
  '\\lor': '∨',
  '\\vee': '∨',
  '\\neg': '¬',
  '\\lnot': '¬',
  '\\forall': '∀',
  '\\exists': '∃',
  '\\infty': '∞',
  '\\to': '→',
  '\\rightarrow': '→',
  '\\leftarrow': '←',
  '\\leftrightarrow': '↔',
  '\\Rightarrow': '⇒',
  '\\Leftarrow': '⇐',
  '\\Leftrightarrow': '⇔',
  '\\alpha': 'α',
  '\\beta': 'β',
  '\\gamma': 'γ',
  '\\delta': 'δ',
  '\\Delta': 'Δ',
  '\\epsilon': 'ε',
  '\\theta': 'θ',
  '\\lambda': 'λ',
  '\\mu': 'μ',
  '\\pi': 'π',
  '\\Pi': 'Π',
  '\\rho': 'ρ',
  '\\sigma': 'σ',
  '\\Sigma': 'Σ',
  '\\tau': 'τ',
  '\\phi': 'φ',
  '\\omega': 'ω',
  '\\Omega': 'Ω',
  '\\sum': '∑',
  '\\prod': '∏',
  '\\int': '∫',
  '\\sqrt': '√',
  '\\ldots': '…',
  '\\dots': '…',
  '\\setminus': '\\',
};

const SUPERSCRIPTS: Record<string, string> = {
  '0': '⁰',
  '1': '¹',
  '2': '²',
  '3': '³',
  '4': '⁴',
  '5': '⁵',
  '6': '⁶',
  '7': '⁷',
  '8': '⁸',
  '9': '⁹',
  '+': '⁺',
  '-': '⁻',
  '=': '⁼',
  '(': '⁽',
  ')': '⁾',
  n: 'ⁿ',
  i: 'ⁱ',
};

const SUBSCRIPTS: Record<string, string> = {
  '0': '₀',
  '1': '₁',
  '2': '₂',
  '3': '₃',
  '4': '₄',
  '5': '₅',
  '6': '₆',
  '7': '₇',
  '8': '₈',
  '9': '₉',
  '+': '₊',
  '-': '₋',
  '=': '₌',
  '(': '₍',
  ')': '₎',
};

function toMappedChars(text: string, map: Record<string, string>): string | null {
  let out = '';
  for (const ch of text) {
    if (!(ch in map)) return null;
    out += map[ch];
  }
  return out;
}

function convertLatexExpression(expr: string): string {
  let result = expr.trim();

  // Unwrap \text{...}, \mathrm{...}, \mathbf{...}, \operatorname{...}
  result = result.replace(
    /\\(?:text|mathrm|mathbf|mathit|mathsf|operatorname)\{([^{}]+)\}/g,
    '$1',
  );

  // Convert \frac{a}{b} -> (a)/(b)
  result = result.replace(/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, '($1)/($2)');

  // Remove \left and \right sizing directives
  result = result.replace(/\\(?:left|right)\b/g, '');

  // Replace known LaTeX command tokens
  result = result.replace(/\\[a-zA-Z]+/g, (cmd) => LATEX_SYMBOLS[cmd] ?? cmd);

  // Superscripts: ^{...} or ^x
  result = result.replace(/\^\{([^{}]+)\}|\^([0-9ni+\-])/g, (full, grp, single) => {
    const raw = (grp ?? single ?? '') as string;
    const mapped = toMappedChars(raw, SUPERSCRIPTS);
    return mapped ?? full;
  });

  // Subscripts: _{...} or _x
  result = result.replace(/_\{([^{}]+)\}|_([0-9+\-])/g, (full, grp, single) => {
    const raw = (grp ?? single ?? '') as string;
    const mapped = toMappedChars(raw, SUBSCRIPTS);
    return mapped ?? (grp ? `_${grp}` : full);
  });

  // Clean remaining redundant braces around simple tokens
  result = result.replace(/\{([^{}]+)\}/g, '$1');
  result = result.replace(/\s{2,}/g, ' ');

  return result.trim();
}

/**
 * Lightweight, zero-dependency formatter that turns inline/display LaTeX
 * ($...$, $$...$$, \(...\), \[...\]) into clean readable Unicode math.
 */
export function formatLatexInText(text: string): string {
  if (!text.includes('$') && !text.includes('\\(') && !text.includes('\\[')) {
    return text;
  }

  let out = text;

  // Display math: $$...$$ and \[...\]
  out = out.replace(/\$\$([\s\S]+?)\$\$/g, (_, expr: string) => convertLatexExpression(expr));
  out = out.replace(/\\\[([\s\S]+?)\\\]/g, (_, expr: string) => convertLatexExpression(expr));

  // Inline math: \(...\) and $...$ (avoiding currency like $100)
  out = out.replace(/\\\((.+?)\\\)/g, (_, expr: string) => convertLatexExpression(expr));
  out = out.replace(
    /(?<!\\)\$(?!\s)([^$\n]+?)(?<!\s)\$/g,
    (match, expr: string) => {
      // Skip likely currency values like "$100"
      if (/^\d+(?:[.,]\d+)?$/.test(expr.trim())) {
        return match;
      }
      return convertLatexExpression(expr);
    },
  );

  return out;
}
