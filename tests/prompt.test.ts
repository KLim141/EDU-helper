import { describe, expect, it } from 'vitest';
import {
  buildEffectiveSystemPrompt,
  buildQuestionPrompt,
  getActiveContextText,
} from '../src/shared/prompt';
import { DEFAULT_SETTINGS, type ExtensionSettings, type ParsedQuestion } from '../src/shared/types';

describe('prompt helpers', () => {
  it('prefers active context profile over manual contextNotes', () => {
    const settings: ExtensionSettings = {
      ...DEFAULT_SETTINGS,
      contextNotes: 'Ручные заметки',
      contextProfiles: [
        { id: 'p1', name: 'Графика', content: '  Конспект по графике  ', updatedAt: 1 },
      ],
      activeContextProfileId: 'p1',
    };
    expect(getActiveContextText(settings)).toBe('Конспект по графике');
    expect(buildEffectiveSystemPrompt(settings)).toContain('Конспект по графике');
    expect(buildEffectiveSystemPrompt(settings)).not.toContain('Ручные заметки');
  });

  it('falls back to contextNotes when active profile id is missing or deleted', () => {
    const settings: ExtensionSettings = {
      ...DEFAULT_SETTINGS,
      contextNotes: 'Ручные заметки',
      activeContextProfileId: 'missing',
    };
    expect(getActiveContextText(settings)).toBe('Ручные заметки');
  });

  it('builds structured question prompt with number, formulas, options, and image count', () => {
    const question: ParsedQuestion = {
      id: 'q1',
      numberLabel: 'Вопрос 3',
      questionType: 'multichoice',
      text: 'Найдите значение выражения.',
      formulas: ['x^2 + 1 = 5'],
      options: ['1', '2', '3'],
      images: [
        { url: 'https://example/img.png', alt: '', mimeType: 'image/png', base64: 'AAA' },
      ],
    };

    const prompt = buildQuestionPrompt(question);
    expect(prompt).toContain('Вопрос (Вопрос 3):');
    expect(prompt).toContain('Найдите значение выражения.');
    expect(prompt).toContain('1. $x^2 + 1 = 5$');
    expect(prompt).toContain('2) 2');
    expect(prompt).toContain('[К вопросу прикреплено изображений: 1]');
  });
});
