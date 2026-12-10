import type { ExtensionSettings, ParsedQuestion } from './types';

export function getActiveContextText(settings: ExtensionSettings): string {
  const activeId = settings.activeContextProfileId;
  if (activeId) {
    const profile = (settings.contextProfiles ?? []).find((p) => p.id === activeId);
    if (profile) {
      return profile.content.trim();
    }
  }
  return (settings.contextNotes ?? '').trim();
}

export function buildEffectiveSystemPrompt(settings: ExtensionSettings): string {
  const base = settings.systemPrompt.trim();
  const context = getActiveContextText(settings);
  if (!context) return base;
  return base
    ? `${base}\n\nДополнительный контекст / конспект по теме:\n${context}`
    : `Дополнительный контекст / конспект по теме:\n${context}`;
}

export function buildQuestionPrompt(question: ParsedQuestion): string {
  const parts: string[] = [];

  if (question.numberLabel) {
    parts.push(`Вопрос (${question.numberLabel}):`);
  } else {
    parts.push('Вопрос:');
  }

  parts.push(question.text.trim());

  if (question.formulas.length > 0) {
    parts.push('\nФормулы (LaTeX):');
    question.formulas.forEach((f, idx) => {
      parts.push(`${idx + 1}. $${f}$`);
    });
  }

  if (question.options.length > 0) {
    parts.push('\nВарианты ответа:');
    question.options.forEach((opt, idx) => {
      parts.push(`${idx + 1}) ${opt}`);
    });
  }

  if (question.images.length > 0) {
    parts.push(`\n[К вопросу прикреплено изображений: ${question.images.length}]`);
  }

  return parts.join('\n').trim();
}

export function buildChatGptUrl(promptText: string): string {
  const maxLen = 4000;
  const trimmed =
    promptText.length > maxLen
      ? `${promptText.slice(0, maxLen)}\n...(обрезано из-за длины URL)`
      : promptText;
  return `https://chatgpt.com/?q=${encodeURIComponent(trimmed)}`;
}
