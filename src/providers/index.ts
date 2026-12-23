import type {
  AskAiSuccessResponse,
  AskProviderOptions,
  ExtensionSettings,
  ParsedQuestion,
} from '../shared/types';
import { askClaude } from './claude';
import { askGemini } from './gemini';
import { askOpenAiCompat } from './openai-compat';
import { askOpenCode, dropLiveSession } from './opencode';

export { RequestCancelledError } from './abort';
export { HttpError } from './http';
export { askClaude, askGemini, askOpenAiCompat, askOpenCode, dropLiveSession };

export async function askConfiguredProvider(
  question: ParsedQuestion,
  promptText: string,
  settings: ExtensionSettings,
  options: AskProviderOptions = {},
): Promise<AskAiSuccessResponse> {
  switch (settings.provider) {
    case 'gemini':
      return askGemini(question, promptText, settings, options);
    case 'openai-compat':
      return askOpenAiCompat(question, promptText, settings, options);
    case 'claude':
      return askClaude(question, promptText, settings, options);
    case 'opencode':
      return askOpenCode(question, promptText, settings, options);
    default: {
      const exhaustiveCheck: never = settings.provider;
      throw new Error(
        `Неподдерживаемый ИИ-провайдер: ${String(exhaustiveCheck)}`,
      );
    }
  }
}
