export interface ExtractMathOptions {
  /**
   * When true, wraps display math in `$$...$$` and inline math in `$...$`.
   * When false, replaces formulas with plain space-padded LaTeX (` ${latex} `)
   * for text matching (e.g., stealth option matching).
   */
  wrapDelimiters: boolean;
  /** Optional callback invoked for each non-empty LaTeX formula extracted. */
  onFormula?: (latex: string) => void;
}

function formatFormulaText(
  latex: string,
  isDisplay: boolean,
  wrapDelimiters: boolean,
): string {
  if (!wrapDelimiters) {
    return ` ${latex} `;
  }
  return isDisplay ? `$$${latex}$$` : `$${latex}$`;
}

/**
 * Normalizes math formulas inside a cloned DOM subtree (never pass a live DOM
 * node). Strips Moodle visually-hidden helper nodes, extracts MathJax v2/v3,
 * KaTeX/MathML, and Moodle TeX filter (`img.texrender`) formulas, and removes
 * remaining `script`, `style`, and `noscript` elements.
 */
export function extractMathInClone(
  clone: Element,
  options: ExtractMathOptions,
): void {
  const doc = clone.ownerDocument ?? document;
  const { wrapDelimiters, onFormula } = options;

  // Remove visually-hidden Moodle helper labels
  clone
    .querySelectorAll('.accesshide, .sr-only, .visually-hidden')
    .forEach((el) => el.remove());

  // 1. MathJax v2: <script type="math/tex"> (or mode=display)
  clone.querySelectorAll('script[type^="math/tex"]').forEach((scriptEl) => {
    const latex = (scriptEl.textContent ?? '').trim();
    if (!latex) {
      scriptEl.remove();
      return;
    }
    onFormula?.(latex);
    const isDisplay = (scriptEl.getAttribute('type') ?? '').includes('mode=display');
    scriptEl.replaceWith(
      doc.createTextNode(formatFormulaText(latex, isDisplay, wrapDelimiters)),
    );
  });

  // Remove MathJax v2 visual/preview nodes so formulas are not duplicated
  clone
    .querySelectorAll(
      '.MathJax, .MathJax_Display, .MathJax_Preview, .MJX_Assistive_MathML',
    )
    .forEach((el) => el.remove());

  // 2. MathJax v3: <mjx-container>
  clone.querySelectorAll('mjx-container').forEach((mjxEl) => {
    const annotation = mjxEl.querySelector('annotation[encoding="application/x-tex"]');
    const latex = (annotation?.textContent ?? '').trim();
    if (latex) {
      onFormula?.(latex);
      const isDisplay = mjxEl.getAttribute('display') === 'true';
      mjxEl.replaceWith(
        doc.createTextNode(formatFormulaText(latex, isDisplay, wrapDelimiters)),
      );
      return;
    }

    // Fallback: keep assistive MathML text if present
    const assistive = mjxEl.querySelector('mjx-assistive-mml');
    const fallback = (assistive?.textContent ?? '').trim();
    if (fallback) {
      mjxEl.replaceWith(
        doc.createTextNode(wrapDelimiters ? fallback : ` ${fallback} `),
      );
    }
  });

  // 3. KaTeX or standalone MathML with TeX annotation
  // Prefer outermost KaTeX wrapper before inner <math> so .katex-html is also replaced.
  clone
    .querySelectorAll('annotation[encoding="application/x-tex"]')
    .forEach((annEl) => {
      const latex = (annEl.textContent ?? '').trim();
      if (!latex) return;
      const wrapper =
        annEl.closest('.katex-display') ??
        annEl.closest('.katex') ??
        annEl.closest('math') ??
        annEl;
      if (!clone.contains(wrapper)) return;

      onFormula?.(latex);
      const isDisplay =
        wrapper.classList.contains('katex-display') ||
        wrapper.getAttribute('display') === 'block';
      const replacement = formatFormulaText(latex, isDisplay, wrapDelimiters);
      if (wrapper === clone) {
        clone.textContent = replacement;
      } else {
        wrapper.replaceWith(doc.createTextNode(replacement));
      }
    });

  // 4. Moodle TeX filter images: <img class="texrender" alt="...">
  clone.querySelectorAll('img.texrender[alt]').forEach((imgEl) => {
    const latex = (imgEl.getAttribute('alt') ?? '').trim();
    if (latex) {
      onFormula?.(latex);
      imgEl.replaceWith(
        doc.createTextNode(formatFormulaText(latex, false, wrapDelimiters)),
      );
    } else {
      imgEl.remove();
    }
  });

  // Remove remaining non-content tags
  clone.querySelectorAll('script, style, noscript').forEach((el) => el.remove());
}
