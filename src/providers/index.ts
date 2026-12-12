import type {
  AskAiSuccessResponse,
  ChatTurn,
  ExtensionSettings,
  ParsedQuestion,
} from '../shared/types';
import { askClaude } from './claude';
import { askGemini } from './gemini';
import { askOpenAiCompat } from './openai-compat';
import { askOpenCode } from './opencode';

export { RequestCancelledError } from './abort';
export { askClaude, askGemini, askOpenAiCompat, askOpenCode };

export async function askConfiguredProvider(
  question: ParsedQuestion,
  promptText: string,
  settings: ExtensionSettings,
  history: ChatTurn[] = [],
  signal?: AbortSignal,
): Promise<AskAiSuccessResponse> {
  switch (settings.provider) {
    case 'gemini':
      return askGemini(question, promptText, settings, history, signal);
    case 'openai-compat':
      return askOpenAiCompat(question, promptText, settings, history, signal);
    case 'claude':
      return askClaude(question, promptText, settings, history, signal);
    case 'opencode':
      return askOpenCode(question, promptText, settings, history, signal);
    default: {
      const exhaustiveCheck: never = settings.provider;
      throw new Error(
        `Неподдерживаемый ИИ-провайдер: ${String(exhaustiveCheck)}`,
      );
    }
  }
}
