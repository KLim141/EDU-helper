import {
  getEffectiveIncludeImages,
  isOpenAiReasoningEffort,
  isProviderId,
  isThinkingLevel,
  parseHistoryWindowSize,
  parseSessionRotation,
  parseStealthDotDuration,
} from '../../src/shared/settings';
import {
  DEFAULT_SETTINGS,
  DEFAULT_SYSTEM_PROMPT,
  type ContextProfile,
  type ExtensionSettings,
  type OpenAiReasoningEffort,
  type ProviderId,
  type ThinkingLevel,
} from '../../src/shared/types';
import type { PopupElements } from './dom';

export interface PopupState {
  contextProfiles: ContextProfile[];
  activeContextProfileId: string;
  manualContextNotes: string;
  providerIncludeImages: Partial<Record<ProviderId, boolean>>;
  fallbackIncludeImages: boolean;
}

export function createInitialPopupState(): PopupState {
  return {
    contextProfiles: [],
    activeContextProfileId: '',
    manualContextNotes: '',
    providerIncludeImages: {},
    fallbackIncludeImages: DEFAULT_SETTINGS.includeImages,
  };
}

/**
 * При продолжении сессии OpenCode окно истории не нужно (история уже в сессии),
 * а поле ротации сессии, наоборот, показывается.
 */
export function syncHistoryAndRotation(els: PopupElements): void {
  const isOpenCodeSessionActive =
    els.providerSelect.value === 'opencode' && els.keepSessionCheckbox.checked;
  els.historyWindowSelect.disabled = isOpenCodeSessionActive;
  els.historyDisabledHint.hidden = !isOpenCodeSessionActive;
  els.rotationField.hidden = !isOpenCodeSessionActive;
}

/** Время жизни стелс-точки видно только при включённом стелс-режиме. */
export function syncStealthDotDurationVisibility(els: PopupElements): void {
  els.stealthDotDurationField.hidden = !els.stealthCheckbox.checked;
}

/**
 * «Автозапрос скриншотом» видим только при включённом автозапросе и активен
 * только при разрешённой отправке изображений. При скрытии или отключении
 * галочка сбрасывается, чтобы в хранилище не оставалось «призрачного» true.
 */
export function syncScreenshotAskState(els: PopupElements): void {
  const show = els.autoAskCheckbox.checked;
  const disabled = !els.includeImagesCheckbox.checked;

  els.screenshotAskRow.hidden = !show;
  els.screenshotAskHint.hidden = !show;
  els.screenshotAskCheckbox.disabled = disabled;

  if (!show || disabled) {
    els.screenshotAskCheckbox.checked = false;
  }
}

export function syncProviderVisibility(
  els: PopupElements,
  state: PopupState,
  provider: ProviderId,
): void {
  for (const section of els.providerSections) {
    section.hidden = section.dataset.provider !== provider;
  }
  els.keepSessionRow.hidden = provider !== 'opencode';
  els.includeImagesCheckbox.checked =
    state.providerIncludeImages[provider] ?? state.fallbackIncludeImages;
  syncHistoryAndRotation(els);
  syncScreenshotAskState(els);
}

export function syncActivePreset(els: PopupElements): void {
  const currentUrl = els.openaiBaseUrlInput.value.trim().replace(/\/+$/, '');
  for (const btn of els.presetButtons) {
    const presetUrl = (btn.dataset.baseUrl ?? '').replace(/\/+$/, '');
    btn.classList.toggle(
      'active',
      presetUrl.length > 0 && currentUrl === presetUrl,
    );
  }
}

export function applySettingsToForm(
  els: PopupElements,
  state: PopupState,
  settings: ExtensionSettings,
  syncProfileUi: () => void,
): void {
  els.providerSelect.value = settings.provider;
  els.geminiApiKeyInput.value = settings.geminiApiKey;
  els.geminiModelInput.value = settings.geminiModel;
  els.geminiThinkingSelect.value = settings.geminiThinkingLevel;

  els.openaiBaseUrlInput.value = settings.openaiBaseUrl;
  els.openaiApiKeyInput.value = settings.openaiApiKey;
  els.openaiModelInput.value = settings.openaiModel;
  els.openaiReasoningEffortSelect.value = settings.openaiReasoningEffort ?? '';

  els.claudeApiKeyInput.value = settings.claudeApiKey;
  els.claudeModelInput.value = settings.claudeModel;

  els.opencodeBaseUrlInput.value = settings.opencodeBaseUrl;
  els.opencodeTokenInput.value = settings.opencodeToken;
  els.opencodeModelInput.value = settings.opencodeModel;
  els.opencodeLocationInput.value = settings.opencodeLocation;

  els.autoAskCheckbox.checked = settings.autoAsk ?? false;
  els.screenshotAskCheckbox.checked = settings.screenshotAsk ?? false;
  state.fallbackIncludeImages =
    settings.includeImages ?? DEFAULT_SETTINGS.includeImages;
  state.providerIncludeImages = { ...(settings.providerIncludeImages ?? {}) };
  els.includeImagesCheckbox.checked = getEffectiveIncludeImages(
    settings,
    settings.provider,
  );

  els.stealthCheckbox.checked = settings.stealthMode ?? false;
  els.stealthDotDurationSelect.value = String(
    settings.stealthDotDuration ?? DEFAULT_SETTINGS.stealthDotDuration,
  );
  syncStealthDotDurationVisibility(els);

  els.keepSessionCheckbox.checked = settings.opencodeKeepSession ?? false;
  els.rotationSelect.value = String(
    settings.opencodeSessionRotation ?? DEFAULT_SETTINGS.opencodeSessionRotation,
  );
  els.historyWindowSelect.value = String(settings.historyWindowSize ?? 0);

  state.manualContextNotes = settings.contextNotes ?? '';
  state.contextProfiles = (settings.contextProfiles ?? []).map((p) => ({ ...p }));
  state.activeContextProfileId = settings.activeContextProfileId ?? '';
  syncProfileUi();

  els.systemPromptTextarea.value = settings.systemPrompt;

  syncProviderVisibility(els, state, settings.provider);
  syncActivePreset(els);
}

export function collectSettingsFromForm(
  els: PopupElements,
  state: PopupState,
  persistTextarea: () => void,
): ExtensionSettings {
  persistTextarea();

  const provider: ProviderId = isProviderId(els.providerSelect.value)
    ? els.providerSelect.value
    : DEFAULT_SETTINGS.provider;

  const geminiThinkingLevel: ThinkingLevel = isThinkingLevel(
    els.geminiThinkingSelect.value,
  )
    ? els.geminiThinkingSelect.value
    : DEFAULT_SETTINGS.geminiThinkingLevel;

  const openaiReasoningEffort: OpenAiReasoningEffort = isOpenAiReasoningEffort(
    els.openaiReasoningEffortSelect.value,
  )
    ? els.openaiReasoningEffortSelect.value
    : DEFAULT_SETTINGS.openaiReasoningEffort;

  const nextProviderIncludeImages: Partial<Record<ProviderId, boolean>> = {
    ...state.providerIncludeImages,
    [provider]: els.includeImagesCheckbox.checked,
  };

  return {
    provider,
    geminiApiKey: els.geminiApiKeyInput.value.trim(),
    geminiModel:
      els.geminiModelInput.value.trim() || DEFAULT_SETTINGS.geminiModel,
    geminiThinkingLevel,
    openaiBaseUrl:
      els.openaiBaseUrlInput.value.trim() || DEFAULT_SETTINGS.openaiBaseUrl,
    openaiApiKey: els.openaiApiKeyInput.value.trim(),
    openaiModel:
      els.openaiModelInput.value.trim() || DEFAULT_SETTINGS.openaiModel,
    openaiReasoningEffort,
    claudeApiKey: els.claudeApiKeyInput.value.trim(),
    claudeModel:
      els.claudeModelInput.value.trim() || DEFAULT_SETTINGS.claudeModel,
    opencodeBaseUrl:
      els.opencodeBaseUrlInput.value.trim() || DEFAULT_SETTINGS.opencodeBaseUrl,
    opencodeToken: els.opencodeTokenInput.value.trim(),
    opencodeModel:
      els.opencodeModelInput.value.trim() || DEFAULT_SETTINGS.opencodeModel,
    opencodeLocation:
      els.opencodeLocationInput.value.trim() || DEFAULT_SETTINGS.opencodeLocation,
    includeImages: state.fallbackIncludeImages,
    providerIncludeImages: nextProviderIncludeImages,
    autoAsk: els.autoAskCheckbox.checked,
    screenshotAsk:
      els.autoAskCheckbox.checked && els.includeImagesCheckbox.checked
        ? els.screenshotAskCheckbox.checked
        : false,
    stealthMode: els.stealthCheckbox.checked,
    stealthDotDuration: parseStealthDotDuration(els.stealthDotDurationSelect.value),
    opencodeKeepSession: els.keepSessionCheckbox.checked,
    opencodeSessionRotation: parseSessionRotation(els.rotationSelect.value),
    historyWindowSize: parseHistoryWindowSize(els.historyWindowSelect.value),
    contextNotes: state.manualContextNotes.trim(),
    contextProfiles: state.contextProfiles.map((p) => ({ ...p })),
    activeContextProfileId: state.activeContextProfileId,
    systemPrompt: els.systemPromptTextarea.value.trim() || DEFAULT_SYSTEM_PROMPT,
  };
}
