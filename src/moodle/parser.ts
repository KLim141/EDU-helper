import type { ExtractedImage, ParsedQuestion } from '../shared/types';
import {
  convertHtmlTablesToMarkdown,
  extractVisualPseudoTables,
} from './tables';

const KNOWN_QUESTION_TYPES = [
  'multichoiceset',
  'multichoice',
  'truefalse',
  'shortanswer',
  'ddmatch',
  'match',
  'numerical',
  'calculatedmulti',
  'calculatedsimple',
  'calculated',
  'essay',
  'ddwtos',
  'ddimageortext',
  'ddmarker',
  'gapselect',
  'multianswer',
  'randomsamatch',
  'ordering',
  'description',
  'stack',
  'coderunner',
] as const;

const MAX_IMAGES = 4;
const MIN_IMAGE_DIMENSION = 32;
let fallbackIdCounter = 0;
const questionIdMap = new WeakMap<HTMLElement, string>();

/**
 * Finds top-level Moodle question containers (`.que`) within `root`,
 * avoiding duplicates and skipping nested `.que` elements.
 */
export function findQuestionElements(root: ParentNode = document): HTMLElement[] {
  const seen = new Set<HTMLElement>();
  const results: HTMLElement[] = [];

  const candidates = root.querySelectorAll('.que');
  for (const node of candidates) {
    if (!(node instanceof HTMLElement)) continue;
    if (seen.has(node)) continue;
    // Skip nested .que elements inside another .que
    if (node.parentElement?.closest('.que')) continue;

    seen.add(node);
    results.push(node);
  }

  return results;
}

function getOrCreateQuestionId(queEl: HTMLElement): string {
  if (queEl.id && queEl.id.trim().length > 0) {
    return queEl.id.trim();
  }
  let id = questionIdMap.get(queEl);
  if (!id) {
    fallbackIdCounter += 1;
    id = `edu-helper-q-${fallbackIdCounter}`;
    questionIdMap.set(queEl, id);
  }
  return id;
}

function inferQuestionType(queEl: HTMLElement): string {
  for (const typeName of KNOWN_QUESTION_TYPES) {
    if (queEl.classList.contains(typeName)) {
      return typeName;
    }
  }
  return 'unknown';
}

function normalizeWhitespace(raw: string): string {
  const hasPseudoTableSpacing = /(?:\u00a0 ?){3,}/.test(raw);
  const normalizedLines = raw
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => {
      if (hasPseudoTableSpacing) {
        // Preserve column alignment built with repeated &nbsp; (e.g. relational algebra tables)
        const withSpaces = line.replace(/\u00a0/g, ' ').replace(/\t/g, '  ');
        return withSpaces.replace(/[ ]+$/, '');
      }
      return line.replace(/\u00a0/g, ' ').replace(/[ \t]+/g, ' ').trim();
    });

  return normalizedLines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function recordFormula(latex: string, formulasAcc: string[]): string {
  const cleaned = latex.trim();
  if (cleaned.length > 0) {
    formulasAcc.push(cleaned);
  }
  return cleaned;
}

/**
 * Clones `container` and extracts clean readable text while preserving inline LaTeX
 * formulas and collecting them into `formulasAcc`. Never mutates the live DOM.
 */
function extractCleanTextAndFormulas(container: Element, formulasAcc: string[]): string {
  const clone = container.cloneNode(true) as Element;

  // Remove visually-hidden Moodle helper labels
  clone
    .querySelectorAll('.accesshide, .sr-only, .visually-hidden')
    .forEach((el) => el.remove());

  // 1. MathJax v2: <script type="math/tex"> (or mode=display)
  clone.querySelectorAll('script[type^="math/tex"]').forEach((scriptEl) => {
    const rawLatex = scriptEl.textContent ?? '';
    const latex = recordFormula(rawLatex, formulasAcc);
    if (!latex) {
      scriptEl.remove();
      return;
    }
    const isDisplay = (scriptEl.getAttribute('type') ?? '').includes('mode=display');
    const replacement = document.createTextNode(isDisplay ? `$$${latex}$$` : `$${latex}$`);
    scriptEl.replaceWith(replacement);
  });

  // Remove MathJax v2 visual/preview nodes so formulas are not duplicated
  clone
    .querySelectorAll('.MathJax, .MathJax_Display, .MathJax_Preview, .MJX_Assistive_MathML')
    .forEach((el) => el.remove());

  // 2. MathJax v3: <mjx-container>
  clone.querySelectorAll('mjx-container').forEach((mjxEl) => {
    const annotation = mjxEl.querySelector('annotation[encoding="application/x-tex"]');
    if (annotation?.textContent) {
      const latex = recordFormula(annotation.textContent, formulasAcc);
      if (latex) {
        const isDisplay = mjxEl.getAttribute('display') === 'true';
        mjxEl.replaceWith(document.createTextNode(isDisplay ? `$$${latex}$$` : `$${latex}$`));
        return;
      }
    }
    // Fallback: keep assistive MathML text if present
    const assistive = mjxEl.querySelector('mjx-assistive-mml');
    if (assistive?.textContent) {
      mjxEl.replaceWith(document.createTextNode(assistive.textContent.trim()));
    }
  });

  // 3. KaTeX or standalone MathML with TeX annotation
  clone.querySelectorAll('annotation[encoding="application/x-tex"]').forEach((annEl) => {
    const latex = recordFormula(annEl.textContent ?? '', formulasAcc);
    if (!latex) return;
    const wrapper = annEl.closest('.katex-display, .katex, math') ?? annEl;
    const isDisplay = wrapper.classList.contains('katex-display');
    wrapper.replaceWith(document.createTextNode(isDisplay ? `$$${latex}$$` : `$${latex}$`));
  });

  // 4. Moodle TeX filter images: <img class="texrender" alt="...">
  clone.querySelectorAll('img.texrender[alt]').forEach((imgEl) => {
    const alt = imgEl.getAttribute('alt') ?? '';
    const latex = recordFormula(alt, formulasAcc);
    if (latex) {
      imgEl.replaceWith(document.createTextNode(`$${latex}$`));
    } else {
      imgEl.remove();
    }
  });

  // Remove remaining non-content tags
  clone.querySelectorAll('script, style, noscript').forEach((el) => el.remove());

  // Convert real HTML <table> elements to Markdown tables (preserving formulas & empty cells)
  convertHtmlTablesToMarkdown(clone);

  // Preserve line breaks for <br> and block elements
  clone.querySelectorAll('br').forEach((br) => {
    br.replaceWith(document.createTextNode('\n'));
  });
  clone.querySelectorAll('p, div, li, tr, pre, blockquote').forEach((block) => {
    block.appendChild(document.createTextNode('\n'));
  });

  return normalizeWhitespace(clone.textContent ?? '');
}

function extractOptions(queEl: HTMLElement, formulasAcc: string[]): string[] {
  const answerEl = queEl.querySelector('.answer');
  if (!answerEl) return [];

  const options: string[] = [];

  // Case 1: Matching questions with <select> dropdowns
  const selects = Array.from(answerEl.querySelectorAll('select'));
  if (selects.length > 0) {
    const rows = Array.from(answerEl.querySelectorAll('tr, .r0, .r1'));
    const sharedChoices = new Set<string>();

    for (const select of selects) {
      for (const opt of Array.from(select.options)) {
        const text = normalizeWhitespace(opt.textContent ?? '');
        if (!text) continue;
        // Skip Moodle default placeholder option ("Выберите..." / "Choose...")
        if ((opt.value === '' || opt.value === '0') && /выбер|choose|select|\.\.\./i.test(text)) {
          continue;
        }
        sharedChoices.add(text);
      }
    }

    for (const row of rows) {
      const textCell = row.querySelector('td.text, .text, label');
      if (textCell) {
        const labelText = extractCleanTextAndFormulas(textCell, formulasAcc);
        if (labelText) {
          options.push(labelText);
        }
      }
    }

    if (sharedChoices.size > 0) {
      options.push(`Доступные варианты для сопоставления: ${Array.from(sharedChoices).join(' | ')}`);
    }

    return options;
  }

  // Case 2: Radio / checkbox choice rows (.r0, .r1)
  const choiceRows = Array.from(answerEl.querySelectorAll(':scope > .r0, :scope > .r1, .r0, .r1'));
  const seenRows = new Set<Element>();

  for (const row of choiceRows) {
    if (seenRows.has(row)) continue;
    seenRows.add(row);

    const labelEl =
      row.querySelector('[data-region="answer-label"]') ??
      row.querySelector('label') ??
      row;

    const text = extractCleanTextAndFormulas(labelEl, formulasAcc);
    if (text) {
      options.push(text);
    }
  }

  if (options.length > 0) {
    return options;
  }

  // Case 3: Direct [data-region="answer-label"] or <label> elements inside .answer
  const labels = Array.from(
    answerEl.querySelectorAll('[data-region="answer-label"], label'),
  );
  for (const label of labels) {
    const text = extractCleanTextAndFormulas(label, formulasAcc);
    if (text && !options.includes(text)) {
      options.push(text);
    }
  }

  if (options.length > 0) {
    return options;
  }

  // Case 4: Text / numerical / essay inputs
  const textInputs = answerEl.querySelectorAll(
    'input[type="text"], input[type="number"], input:not([type]), textarea',
  );
  if (textInputs.length > 0) {
    const first = textInputs[0] as HTMLInputElement | HTMLTextAreaElement;
    const isTextarea = first.tagName.toLowerCase() === 'textarea';
    const placeholder = first.getAttribute('placeholder')?.trim();
    const baseHint = isTextarea ? '[Поле для развёрнутого ответа]' : '[Поле для ввода ответа]';
    options.push(placeholder ? `${baseHint} (${placeholder})` : baseHint);
  }

  return options;
}

export interface EssaySubpart {
  block: HTMLElement;
  label: string;
}

/**
 * Collects "detailed" answer blocks (otmultiessay и т.п.): каждый `.answerblock`
 * формулировки со своим полем ввода вместе с лейблом вопроса над этим полем.
 * Пустой список — обычный (закрытый/одиночный) вопрос.
 */
export function findEssaySubparts(
  queEl: HTMLElement,
  formulasAcc: string[] = [],
): EssaySubpart[] {
  const blocks = Array.from(
    queEl.querySelectorAll('.formulation .answerblock'),
  ).filter((block) =>
    block.querySelector(
      'textarea, .qtype_otmultiessay_editor, .tox-tinymce, iframe',
    ),
  );

  const parts: EssaySubpart[] = [];
  for (const block of blocks) {
    const labelEl =
      block.querySelector('.question') ?? block.querySelector('label') ?? block;
    const label = extractCleanTextAndFormulas(labelEl, formulasAcc);
    parts.push({ block: block as HTMLElement, label });
  }
  return parts;
}

function isDecorativeImage(img: HTMLImageElement): boolean {
  if (img.classList.contains('texrender')) return true;
  if (
    img.classList.contains('icon') ||
    img.classList.contains('smallicon') ||
    img.classList.contains('emoticon') ||
    img.classList.contains('req')
  ) {
    return true;
  }

  const src = img.getAttribute('src') ?? img.src ?? '';
  if (!src) return true;

  // Skip standard Moodle UI icon sprites/pix
  if (/\/theme\/image\.php\/|\/pix\/[ie]\//i.test(src)) {
    return true;
  }

  const w = img.naturalWidth || img.width || 0;
  const h = img.naturalHeight || img.height || 0;
  if (w > 0 && h > 0 && w < MIN_IMAGE_DIMENSION && h < MIN_IMAGE_DIMENSION) {
    return true;
  }

  return false;
}

async function fetchImageAsBase64(url: string): Promise<{ mimeType: string; base64: string }> {
  // Handle inline data URLs without network fetch
  if (url.startsWith('data:')) {
    const match = /^data:([^;,]+)?(?:;charset=[^;,]+)?;base64,(.+)$/i.exec(url);
    if (match) {
      return {
        mimeType: match[1] || 'image/png',
        base64: match[2],
      };
    }
    throw new Error('Unsupported data URL format');
  }

  const res = await fetch(url, { credentials: 'include' });
  if (!res.ok) {
    throw new Error(`Failed to fetch image: HTTP ${res.status}`);
  }

  const blob = await res.blob();
  const mimeType = blob.type || 'image/png';
  if (!mimeType.startsWith('image/')) {
    throw new Error(`Unexpected non-image MIME type: ${mimeType}`);
  }

  const buffer = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let i = 0; i < buffer.length; i += 0x8000) {
    binary += String.fromCharCode(...buffer.subarray(i, i + 0x8000));
  }

  return {
    mimeType,
    base64: btoa(binary),
  };
}

/**
 * Rasterizes an already-loaded <img> via canvas so no extra network request
 * is made (the page itself has loaded this image). Falls back to fetch below
 * if the canvas is tainted or the image never decoded.
 */
async function imgToBase64(img: HTMLImageElement): Promise<{ mimeType: string; base64: string }> {
  if (!img.complete) {
    await new Promise<void>((resolve) => {
      const done = () => resolve();
      img.addEventListener('load', done, { once: true });
      img.addEventListener('error', done, { once: true });
      window.setTimeout(done, 5000);
    });
  }
  if (img.naturalWidth === 0 || img.naturalHeight === 0) {
    throw new Error('Изображение без внутреннего размера (битое или пустое).');
  }
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth || img.width || 1;
  canvas.height = img.naturalHeight || img.height || 1;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D контекст недоступен.');
  ctx.drawImage(img, 0, 0);
  const dataUrl = canvas.toDataURL('image/png');
  return { mimeType: 'image/png', base64: dataUrl.replace(/^data:image\/png;base64,/, '') };
}

async function extractImages(queEl: HTMLElement): Promise<ExtractedImage[]> {
  const containers = [
    queEl.querySelector('.qtext'),
    queEl.querySelector('.answer'),
  ].filter((el): el is Element => el !== null);

  if (containers.length === 0) {
    const formulation = queEl.querySelector('.formulation');
    if (formulation) containers.push(formulation);
  }

  const seenUrls = new Set<string>();
  const candidates: HTMLImageElement[] = [];

  for (const container of containers) {
    const imgs = container.querySelectorAll('img');
    for (const img of imgs) {
      if (!(img instanceof HTMLImageElement)) continue;
      if (isDecorativeImage(img)) continue;

      const resolvedUrl = img.currentSrc || img.src;
      if (!resolvedUrl || seenUrls.has(resolvedUrl)) continue;

      seenUrls.add(resolvedUrl);
      candidates.push(img);

      if (candidates.length >= MAX_IMAGES) break;
    }
    if (candidates.length >= MAX_IMAGES) break;
  }

  const extracted: ExtractedImage[] = [];
  for (const img of candidates) {
    const url = img.currentSrc || img.src;
    try {
      const { mimeType, base64 } = await imgToBase64(img);
      extracted.push({
        url,
        alt: (img.alt ?? '').trim(),
        mimeType,
        base64,
      });
    } catch (err) {
      // Canvas path failed (tainted canvas, undecoded image) — fall back to fetch.
      try {
        const { mimeType, base64 } = await fetchImageAsBase64(url);
        extracted.push({
          url,
          alt: (img.alt ?? '').trim(),
          mimeType,
          base64,
        });
      } catch (err2) {
        console.warn('[EDU-helper] Failed to extract image:', url, err2);
      }
    }
  }

  return extracted;
}

/**
 * Parses a Moodle `.que` question element into a structured `ParsedQuestion`.
 */
export async function parseQuestionElement(
  queEl: HTMLElement,
  includeImages: boolean,
  scopeBlock: HTMLElement | null = null,
): Promise<ParsedQuestion> {
  const id = getOrCreateQuestionId(queEl);

  const numberNode = queEl.querySelector('.info .no') ?? queEl.querySelector('.qno');
  const numberLabel = normalizeWhitespace(numberNode?.textContent ?? '');

  const questionType = inferQuestionType(queEl);
  const formulasAcc: string[] = [];

  const qtextEl = queEl.querySelector('.qtext') ?? queEl.querySelector('.formulation');
  let text = qtextEl ? extractCleanTextAndFormulas(qtextEl, formulasAcc) : '';

  if (qtextEl && /(?:\u00a0 ?){3,}/.test(qtextEl.textContent ?? '')) {
    const pseudo = extractVisualPseudoTables(qtextEl);
    if (pseudo && pseudo.tables.length > 0) {
      const hasFormulasOrHtmlTables =
        formulasAcc.length > 0 || Boolean(qtextEl.querySelector('table'));
      if (!hasFormulasOrHtmlTables) {
        text = pseudo.fullText;
      } else {
        text = `${text}\n\nТаблица (по расположению на странице):\n${pseudo.tables.join('\n\n')}`;
      }
    }
  }

  //Detailed-вопросы с несколькими полями ответа: лейблы подвопросов живут
  //вне .qtext, поэтому добавляем их в текст промпта (для закрытых вопросов
  //subparts пуст и текст не меняется).
  const subparts = findEssaySubparts(queEl, formulasAcc);
  if (subparts.length > 0) {
    const lines = subparts
      .map((part, index) => `${index + 1}. ${part.label}`)
      .filter((line) => line.replace(/^\d+\.\s*/, '').trim().length > 0);
    if (lines.length > 0) {
      text = text
        ? `${text}\n\nФормулировки подвопросов (порядок соответствует полям ответа):\n${lines.join('\n')}`
        : `Формулировки подвопросов:\n${lines.join('\n')}`;
    }
    if (scopeBlock) {
      const index = subparts.findIndex((part) => part.block === scopeBlock);
      if (index >= 0) {
        text += `\n\nОтвет требуется на подвопрос №${index + 1}: «${subparts[index].label}»`;
      }
    }
  }

  const options = extractOptions(queEl, formulasAcc);

  // Deduplicate formulas preserving order
  const formulas = Array.from(new Set(formulasAcc.filter((f) => f.length > 0)));

  const images = includeImages ? await extractImages(queEl) : [];

  return {
    id,
    numberLabel,
    questionType,
    text,
    options,
    formulas,
    images,
  };
}
