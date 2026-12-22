import {
  getActiveModelName,
  isProviderCycleCandidate,
} from '../../shared/settings';
import { loadSettings, saveSettings } from '../../shared/storage';
import type { ExtensionSettings, ProviderId } from '../../shared/types';

export const PROVIDER_LABELS: Record<ProviderId, string> = {
  gemini: 'Gemini',
  'openai-compat': 'OpenAI-compat',
  claude: 'Claude',
  opencode: 'OpenCode',
};

export interface ModelPreset {
  provider: ProviderId;
  word: string;
}

// Пресеты для дропдауна у плашки модели: выбор слова-провайдера переключает
// только провайдера; модель каждого провайдера остаётся пользовательской.
export const MODEL_PRESETS: readonly ModelPreset[] = [
  { provider: 'gemini', word: 'gemini' },
  { provider: 'openai-compat', word: 'openai-compatible' },
  { provider: 'claude', word: 'claude' },
  { provider: 'opencode', word: 'opencode' },
];

export function getActiveToolbarMeta(settings: ExtensionSettings): {
  modelLabel: string;
  profileName: string | null;
} {
  const model = getActiveModelName(settings);
  const providerName = PROVIDER_LABELS[settings.provider] ?? settings.provider;
  const modelLabel = model ? `${providerName} · ${model}` : providerName;

  const activeProfile = settings.activeContextProfileId
    ? settings.contextProfiles.find(
        (p) => p.id === settings.activeContextProfileId,
      )
    : undefined;

  return {
    modelLabel,
    profileName: activeProfile?.name?.trim() || null,
  };
}

// Цикл провайдеров для Alt+A: перебирает пресеты по кругу.
let cycleBusy = false;

/** Alt+A: следующий провайдер из пресетов по кругу; reverse — обратно. */
export function cycleModelPreset(reverse = false): void {
  if (cycleBusy) return;
  cycleBusy = true;
  void (async () => {
    try {
      const current = await loadSettings();
      // Цикл только по настроенным провайдерам; если ни у кого нет ключа — по всем.
      const configured = MODEL_PRESETS.filter((p) =>
        isProviderCycleCandidate(current, p.provider),
      );
      const list = configured.length > 0 ? configured : MODEL_PRESETS;
      const idx = list.findIndex((p) => p.provider === current.provider);
      const next =
        idx < 0
          ? reverse
            ? list[list.length - 1]
            : list[0]
          : list[(idx + (reverse ? -1 : 1) + list.length) % list.length];
      if (!next || next.provider === current.provider) return;
      // Меняем только провайдера — модель провайдера остаётся пользовательской.
      await saveSettings({ provider: next.provider });
    } catch (err) {
      console.warn('EDU-helper: не удалось переключить провайдера.', err);
    } finally {
      cycleBusy = false;
    }
  })();
}
