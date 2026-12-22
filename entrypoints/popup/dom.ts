export interface PopupElements {
  form: HTMLFormElement;
  providerSelect: HTMLSelectElement;

  geminiApiKeyInput: HTMLInputElement;
  geminiModelInput: HTMLInputElement;
  geminiThinkingSelect: HTMLSelectElement;

  openaiBaseUrlInput: HTMLInputElement;
  openaiApiKeyInput: HTMLInputElement;
  openaiModelInput: HTMLInputElement;
  openaiReasoningEffortSelect: HTMLSelectElement;

  claudeApiKeyInput: HTMLInputElement;
  claudeModelInput: HTMLInputElement;

  opencodeBaseUrlInput: HTMLInputElement;
  opencodeTokenInput: HTMLInputElement;
  opencodeModelInput: HTMLInputElement;
  opencodeLocationInput: HTMLInputElement;
  keepSessionCheckbox: HTMLInputElement;
  keepSessionRow: HTMLElement;
  rotationSelect: HTMLSelectElement;
  rotationField: HTMLElement;

  includeImagesCheckbox: HTMLInputElement;

  contextProfileSelect: HTMLSelectElement;
  uploadMdBtn: HTMLButtonElement;
  uploadMdInput: HTMLInputElement;
  deleteProfileBtn: HTMLButtonElement;
  contextNotesTextarea: HTMLTextAreaElement;
  contextSizeLabel: HTMLSpanElement;
  contextSizeWarning: HTMLSpanElement;
  clearContextBtn: HTMLButtonElement;

  historyWindowSelect: HTMLSelectElement;
  historyDisabledHint: HTMLElement;
  clearHistoryBtn: HTMLButtonElement;

  systemPromptTextarea: HTMLTextAreaElement;
  resetPromptBtn: HTMLButtonElement;

  autoAskCheckbox: HTMLInputElement;
  screenshotAskCheckbox: HTMLInputElement;
  screenshotAskRow: HTMLElement;
  screenshotAskHint: HTMLElement;
  stealthCheckbox: HTMLInputElement;
  stealthDotDurationSelect: HTMLSelectElement;
  stealthDotDurationField: HTMLElement;

  saveBtn: HTMLButtonElement;
  testBtn: HTMLButtonElement;
  saveToast: HTMLSpanElement;

  tabButtons: HTMLButtonElement[];
  tabPanels: HTMLElement[];
  providerSections: HTMLElement[];
  presetButtons: HTMLButtonElement[];
  toggleButtons: HTMLButtonElement[];
}

function getElement<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) {
    throw new Error(`[EDU-helper] Missing element #${id}`);
  }
  return el as T;
}

export function getPopupElements(): PopupElements {
  const rotationSelect = getElement<HTMLSelectElement>('opencode-session-rotation');
  const rotationField = rotationSelect.closest<HTMLElement>('.field');
  if (!rotationField) {
    throw new Error(
      '[EDU-helper] Missing .field container for #opencode-session-rotation',
    );
  }

  return {
    form: getElement<HTMLFormElement>('settings-form'),
    providerSelect: getElement<HTMLSelectElement>('provider'),

    geminiApiKeyInput: getElement<HTMLInputElement>('gemini-api-key'),
    geminiModelInput: getElement<HTMLInputElement>('gemini-model'),
    geminiThinkingSelect: getElement<HTMLSelectElement>('gemini-thinking-level'),

    openaiBaseUrlInput: getElement<HTMLInputElement>('openai-base-url'),
    openaiApiKeyInput: getElement<HTMLInputElement>('openai-api-key'),
    openaiModelInput: getElement<HTMLInputElement>('openai-model'),
    openaiReasoningEffortSelect: getElement<HTMLSelectElement>(
      'openai-reasoning-effort',
    ),

    claudeApiKeyInput: getElement<HTMLInputElement>('claude-api-key'),
    claudeModelInput: getElement<HTMLInputElement>('claude-model'),

    opencodeBaseUrlInput: getElement<HTMLInputElement>('opencode-base-url'),
    opencodeTokenInput: getElement<HTMLInputElement>('opencode-token'),
    opencodeModelInput: getElement<HTMLInputElement>('opencode-model'),
    opencodeLocationInput: getElement<HTMLInputElement>('opencode-location'),
    keepSessionCheckbox: getElement<HTMLInputElement>('opencode-keep-session'),
    keepSessionRow: getElement<HTMLElement>('opencode-keep-session-row'),
    rotationSelect,
    rotationField,

    includeImagesCheckbox: getElement<HTMLInputElement>('include-images'),

    contextProfileSelect: getElement<HTMLSelectElement>('context-profile-select'),
    uploadMdBtn: getElement<HTMLButtonElement>('upload-md-btn'),
    uploadMdInput: getElement<HTMLInputElement>('upload-md-input'),
    deleteProfileBtn: getElement<HTMLButtonElement>('delete-profile-btn'),
    contextNotesTextarea: getElement<HTMLTextAreaElement>('context-notes'),
    contextSizeLabel: getElement<HTMLSpanElement>('context-size-label'),
    contextSizeWarning: getElement<HTMLSpanElement>('context-size-warning'),
    clearContextBtn: getElement<HTMLButtonElement>('clear-context-btn'),

    historyWindowSelect: getElement<HTMLSelectElement>('history-window-size'),
    historyDisabledHint: getElement<HTMLElement>('history-disabled-hint'),
    clearHistoryBtn: getElement<HTMLButtonElement>('clear-history-btn'),

    systemPromptTextarea: getElement<HTMLTextAreaElement>('system-prompt'),
    resetPromptBtn: getElement<HTMLButtonElement>('reset-prompt-btn'),

    autoAskCheckbox: getElement<HTMLInputElement>('auto-ask'),
    screenshotAskCheckbox: getElement<HTMLInputElement>('screenshot-ask'),
    screenshotAskRow: getElement<HTMLElement>('screenshot-ask-row'),
    screenshotAskHint: getElement<HTMLElement>('screenshot-ask-hint'),
    stealthCheckbox: getElement<HTMLInputElement>('stealth-mode'),
    stealthDotDurationSelect: getElement<HTMLSelectElement>('stealth-dot-duration'),
    stealthDotDurationField: getElement<HTMLElement>('stealth-dot-duration-field'),

    saveBtn: getElement<HTMLButtonElement>('save-btn'),
    testBtn: getElement<HTMLButtonElement>('test-btn'),
    saveToast: getElement<HTMLSpanElement>('save-toast'),

    tabButtons: Array.from(
      document.querySelectorAll<HTMLButtonElement>('.tab-btn[data-tab]'),
    ),
    tabPanels: Array.from(
      document.querySelectorAll<HTMLElement>('.tab-panel[data-tab-panel]'),
    ),
    providerSections: Array.from(
      document.querySelectorAll<HTMLElement>('.provider-section[data-provider]'),
    ),
    presetButtons: Array.from(
      document.querySelectorAll<HTMLButtonElement>('#openai-presets .preset-btn'),
    ),
    toggleButtons: Array.from(
      document.querySelectorAll<HTMLButtonElement>('.toggle-visibility'),
    ),
  };
}
