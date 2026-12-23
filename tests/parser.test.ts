import { afterEach, describe, expect, it } from 'vitest';
import {
  findEssaySubparts,
  findQuestionElements,
  parseQuestionElement,
} from '../src/moodle/parser';

afterEach(() => {
  document.body.innerHTML = '';
});

describe('findQuestionElements', () => {
  it('finds top-level .que elements and skips nested .que blocks', () => {
    document.body.innerHTML = `
      <div class="que multichoice" id="q-outer-1">
        <div class="formulation">
          <div class="que nested" id="q-nested">Nested</div>
        </div>
      </div>
      <div class="que shortanswer" id="q-outer-2"></div>
    `;

    const found = findQuestionElements(document);
    expect(found.map((el) => el.id)).toEqual(['q-outer-1', 'q-outer-2']);
  });
});

describe('parseQuestionElement', () => {
  it('extracts MathJax v2, MathJax v3, KaTeX, and img.texrender formulas while stripping .accesshide', async () => {
    const que = document.createElement('div');
    que.id = 'question-42-1';
    que.className = 'que multichoice';
    que.innerHTML = `
      <div class="info"><h3 class="no">Вопрос <span class="qno">1</span></h3></div>
      <div class="content">
        <div class="formulation">
          <h4 class="accesshide">Текст вопроса</h4>
          <div class="qtext">
            <p>
              <span class="sr-only">screen reader text</span>
              <span class="visually-hidden">hidden text</span>
              Инлайн v2:
              <span class="MathJax_Preview">x^2</span>
              <span class="MathJax">x2</span>
              <script type="math/tex">x^2</script>,
              блок v2:
              <span class="MathJax_Display">y^2</span>
              <script type="math/tex; mode=display">y^2</script>.
            </p>
            <p>
              v3:
              <mjx-container display="true">
                <mjx-assistive-mml>
                  <math><semantics><annotation encoding="application/x-tex">\\int_0^1 x\\,dx</annotation></semantics></math>
                </mjx-assistive-mml>
              </mjx-container>
              и фолбэк v3:
              <mjx-container><mjx-assistive-mml>a + b</mjx-assistive-mml></mjx-container>.
            </p>
            <p>
              KaTeX:
              <span class="katex">
                <span class="katex-mathml">
                  <math><semantics><annotation encoding="application/x-tex">\\alpha</annotation></semantics></math>
                </span>
                <span class="katex-html">alpha-dup</span>
              </span>
              и display KaTeX:
              <span class="katex-display">
                <span class="katex">
                  <span class="katex-mathml">
                    <math><semantics><annotation encoding="application/x-tex">E=mc^2</annotation></semantics></math>
                  </span>
                  <span class="katex-html">Emc2-dup</span>
                </span>
              </span>
              и TeX filter:
              <img class="texrender" src="/pix.php" alt="x^2" />
              <img class="texrender" src="/pix.php" alt="\\beta" />
            </p>
          </div>
        </div>
      </div>
    `;

    const parsed = await parseQuestionElement(que, false);

    expect(parsed.id).toBe('question-42-1');
    expect(parsed.numberLabel).toBe('Вопрос 1');
    expect(parsed.questionType).toBe('multichoice');
    expect(parsed.text).not.toContain('screen reader text');
    expect(parsed.text).not.toContain('hidden text');
    expect(parsed.text).not.toContain('alpha-dup');
    expect(parsed.text).not.toContain('Emc2-dup');
    expect(parsed.text).toContain('$x^2$');
    expect(parsed.text).toContain('$$y^2$$');
    expect(parsed.text).toContain('$$\\int_0^1 x\\,dx$$');
    expect(parsed.text).toContain('a + b');
    expect(parsed.text).toContain('$\\alpha$');
    expect(parsed.text).toContain('$$E=mc^2$$');
    expect(parsed.text).toContain('$\\beta$');
    // x^2 appeared twice (MathJax v2 + texrender) and must be deduplicated preserving order
    expect(parsed.formulas).toEqual([
      'x^2',
      'y^2',
      '\\int_0^1 x\\,dx',
      '\\alpha',
      'E=mc^2',
      '\\beta',
    ]);
  });

  it('parses radio/checkbox .r0/.r1 options including data-region="answer-label"', async () => {
    const que = document.createElement('div');
    que.className = 'que multichoiceset';
    que.innerHTML = `
      <div class="formulation">
        <div class="qtext">Выберите языки со статической типизацией:</div>
        <div class="answer">
          <div class="r0">
            <input type="checkbox" />
            <div data-region="answer-label"><span class="answernumber">a. </span>TypeScript</div>
          </div>
          <div class="r1">
            <input type="checkbox" />
            <label><span class="answernumber">b. </span>Python</label>
          </div>
          <div class="r0">
            <input type="checkbox" />
            <div data-region="answer-label"><span class="answernumber">c. </span>Rust</div>
          </div>
        </div>
      </div>
    `;

    const parsed = await parseQuestionElement(que, false);
    expect(parsed.questionType).toBe('multichoiceset');
    expect(parsed.options).toEqual(['a. TypeScript', 'b. Python', 'c. Rust']);
    expect(parsed.id).toMatch(/^edu-helper-q-\d+$/);
  });

  it('parses matching <select> dropdowns and skips default placeholder options', async () => {
    const que = document.createElement('div');
    que.id = 'q-match';
    que.className = 'que match';
    que.innerHTML = `
      <div class="formulation">
        <div class="qtext">Сопоставьте термины и определения:</div>
        <div class="answer">
          <table>
            <tr class="r0">
              <td class="text">HTTP</td>
              <td>
                <select>
                  <option value="0">Выберите...</option>
                  <option value="1">Протокол передачи гипертекста</option>
                  <option value="2">Язык запросов</option>
                </select>
              </td>
            </tr>
            <tr class="r1">
              <td class="text">SQL</td>
              <td>
                <select>
                  <option value="">Choose...</option>
                  <option value="1">Протокол передачи гипертекста</option>
                  <option value="2">Язык запросов</option>
                </select>
              </td>
            </tr>
          </table>
        </div>
      </div>
    `;

    const parsed = await parseQuestionElement(que, false);
    expect(parsed.questionType).toBe('match');
    expect(parsed.options).toEqual([
      'HTTP',
      'SQL',
      'Доступные варианты для сопоставления: Протокол передачи гипертекста | Язык запросов',
    ]);
  });

  it('produces input hints for text inputs and textareas', async () => {
    const shortQue = document.createElement('div');
    shortQue.className = 'que shortanswer';
    shortQue.innerHTML = `
      <div class="formulation">
        <div class="qtext">Введите число:</div>
        <div class="answer">
          <input type="text" placeholder="только цифры" />
        </div>
      </div>
    `;

    const essayQue = document.createElement('div');
    essayQue.className = 'que essay';
    essayQue.innerHTML = `
      <div class="formulation">
        <div class="qtext">Опишите алгоритм Дейкстры:</div>
        <div class="answer">
          <textarea></textarea>
        </div>
      </div>
    `;

    const parsedShort = await parseQuestionElement(shortQue, false);
    expect(parsedShort.options).toEqual(['[Поле для ввода ответа] (только цифры)']);

    const parsedEssay = await parseQuestionElement(essayQue, false);
    expect(parsedEssay.options).toEqual(['[Поле для развёрнутого ответа]']);
  });

  it('extracts otmultiessay subparts and narrows prompt when scopeBlock is provided', async () => {
    const que = document.createElement('div');
    que.id = 'q-multiessay';
    que.className = 'que essay';
    que.innerHTML = `
      <div class="formulation">
        <div class="qtext">Выполните расчёт для двух этапов:</div>
        <div class="answerblock" id="sub-1">
          <div class="question">Найти передаточную функцию</div>
          <textarea></textarea>
        </div>
        <div class="answerblock" id="sub-2">
          <div class="question">Определить устойчивость системы</div>
          <div class="qtype_otmultiessay_editor"></div>
        </div>
      </div>
    `;

    const subparts = findEssaySubparts(que);
    expect(subparts).toHaveLength(2);
    expect(subparts.map((s) => s.label)).toEqual([
      'Найти передаточную функцию',
      'Определить устойчивость системы',
    ]);

    const parsedAll = await parseQuestionElement(que, false);
    expect(parsedAll.text).toContain('Формулировки подвопросов');
    expect(parsedAll.text).toContain('1. Найти передаточную функцию');
    expect(parsedAll.text).toContain('2. Определить устойчивость системы');
    expect(parsedAll.text).not.toContain('Ответ требуется на подвопрос');

    const parsedScoped = await parseQuestionElement(
      que,
      false,
      subparts[1].block,
    );
    expect(parsedScoped.text).toContain(
      'Ответ требуется на подвопрос №2: «Определить устойчивость системы»',
    );
  });
});
