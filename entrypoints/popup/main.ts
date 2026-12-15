import { STANKIN_LOGO_DATA_URL } from '../../src/shared/stankinLogo';
import {
  loadSettings,
  saveSettings,
  SETTINGS_STORAGE_KEY,
} from '../../src/shared/storage';
import {
  DEFAULT_SETTINGS,
  DEFAULT_SYSTEM_PROMPT,
  getEffectiveIncludeImages,
  type ClearHistoryMessage,
  type ContextProfile,
  type ExtensionSettings,
  type HistoryWindowSize,
  type OpenAiReasoningEffort,
  type ProviderId,
  type StealthDotDuration,
  type TestConnectionMessage,
  type TestConnectionResponse,
  type ThinkingLevel,
  type WidgetTheme,
} from '../../src/shared/types';

const LARGE_CONTEXT_BYTES = 25 * 1024;

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(',')}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries
    .map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`)
    .join(',')}}`;
}

function getElement<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) {
    throw new Error(`[EDU-helper] Missing element #${id}`);
  }
  return el as T;
}

function isProviderId(value: string): value is ProviderId {
  return (
    value === 'gemini' ||
    value === 'openai-compat' ||
    value === 'claude' ||
    value === 'opencode'
  );
}

function isThinkingLevel(value: string): value is ThinkingLevel {
  return (
    value === 'MINIMAL' ||
    value === 'LOW' ||
    value === 'MEDIUM' ||
    value === 'HIGH'
  );
}

function isOpenAiReasoningEffort(value: string): value is OpenAiReasoningEffort {
  return (
    value === '' ||
    value === 'none' ||
    value === 'minimal' ||
    value === 'low' ||
    value === 'medium' ||
    value === 'high' ||
    value === 'xhigh'
  );
}

function parseWidgetTheme(value: string): WidgetTheme {
  return value === 'blend' ? 'blend' : DEFAULT_SETTINGS.widgetTheme;
}

function parseStealthDotDuration(value: string): StealthDotDuration {
  const num = Number(value);
  if (num === 1000 || num === 3000 || num === 5000) return num;
  return DEFAULT_SETTINGS.stealthDotDuration;
}

const MAX_CUSTOM_LOGO_BYTES = 512 * 1024;

function parseHistoryWindowSize(value: string): HistoryWindowSize {
  const num = Number(value);
  if (num === 5 || num === 10) return num;
  return 0;
}

function parseSessionRotation(value: string): number {
  const num = Number(value);
  if (num === 0 || num === 10 || num === 15 || num === 25 || num === 30) {
    return num;
  }
  return DEFAULT_SETTINGS.opencodeSessionRotation;
}

document.addEventListener('DOMContentLoaded', () => {
  void initPopup();
});

async function initPopup(): Promise<void> {
  const form = getElement<HTMLFormElement>('settings-form');
  const providerSelect = getElement<HTMLSelectElement>('provider');

  const geminiApiKeyInput = getElement<HTMLInputElement>('gemini-api-key');
  const geminiModelInput = getElement<HTMLInputElement>('gemini-model');
  const geminiThinkingSelect = getElement<HTMLSelectElement>('gemini-thinking-level');

  const openaiBaseUrlInput = getElement<HTMLInputElement>('openai-base-url');
  const openaiApiKeyInput = getElement<HTMLInputElement>('openai-api-key');
  const openaiModelInput = getElement<HTMLInputElement>('openai-model');
  const openaiReasoningEffortSelect = getElement<HTMLSelectElement>(
    'openai-reasoning-effort',
  );

  const claudeApiKeyInput = getElement<HTMLInputElement>('claude-api-key');
  const claudeModelInput = getElement<HTMLInputElement>('claude-model');

  const opencodeBaseUrlInput = getElement<HTMLInputElement>('opencode-base-url');
  const opencodeTokenInput = getElement<HTMLInputElement>('opencode-token');
  const opencodeModelInput = getElement<HTMLInputElement>('opencode-model');
  const opencodeLocationInput = getElement<HTMLInputElement>('opencode-location');

  const widgetThemeSelect = getElement<HTMLSelectElement>('widget-theme');
  const showWidgetLogoCheckbox =
    getElement<HTMLInputElement>('show-widget-logo');
  const widgetLogoPreview = getElement<HTMLImageElement>('widget-logo-preview');
  const widgetLogoSourceLabel = getElement<HTMLSpanElement>(
    'widget-logo-source-label',
  );
  const uploadLogoBtn = getElement<HTMLButtonElement>('upload-logo-btn');
  const uploadLogoInput = getElement<HTMLInputElement>('upload-logo-input');
  const removeLogoBtn = getElement<HTMLButtonElement>('remove-logo-btn');
  const appearanceSection = getElement<HTMLElement>('appearance-section');

  const autoAskCheckbox = getElement<HTMLInputElement>('auto-ask');
  const screenshotAskCheckbox = getElement<HTMLInputElement>('screenshot-ask');
  const screenshotAskRow = getElement<HTMLElement>('screenshot-ask-row');
  const screenshotAskHint = getElement<HTMLElement>('screenshot-ask-hint');
  const includeImagesCheckbox = getElement<HTMLInputElement>('include-images');
  const stealthCheckbox = getElement<HTMLInputElement>('stealth-mode');
  const stealthDotDurationSelect =
    getElement<HTMLSelectElement>('stealth-dot-duration');
  const stealthDotDurationField =
    getElement<HTMLElement>('stealth-dot-duration-field');
  const keepSessionCheckbox = getElement<HTMLInputElement>('opencode-keep-session');
  const keepSessionRow = getElement<HTMLElement>('opencode-keep-session-row');
  const rotationSelect = getElement<HTMLSelectElement>('opencode-session-rotation');
  const rotationField = rotationSelect.closest<HTMLElement>('.field')!;
  const historyDisabledHint = getElement<HTMLElement>('history-disabled-hint');
  const historyWindowSelect = getElement<HTMLSelectElement>('history-window-size');
  const clearHistoryBtn = getElement<HTMLButtonElement>('clear-history-btn');
  const contextProfileSelect = getElement<HTMLSelectElement>('context-profile-select');
  const uploadMdBtn = getElement<HTMLButtonElement>('upload-md-btn');
  const uploadMdInput = getElement<HTMLInputElement>('upload-md-input');
  const deleteProfileBtn = getElement<HTMLButtonElement>('delete-profile-btn');
  const contextNotesTextarea = getElement<HTMLTextAreaElement>('context-notes');
  const contextSizeLabel = getElement<HTMLSpanElement>('context-size-label');
  const contextSizeWarning = getElement<HTMLSpanElement>('context-size-warning');
  const clearContextBtn = getElement<HTMLButtonElement>('clear-context-btn');
  const systemPromptTextarea = getElement<HTMLTextAreaElement>('system-prompt');
  const resetPromptBtn = getElement<HTMLButtonElement>('reset-prompt-btn');

  let contextProfiles: ContextProfile[] = [];
  let activeContextProfileId = '';
  let manualContextNotes = '';
  let customLogoDataUrl = '';
  let providerIncludeImages: Partial<Record<ProviderId, boolean>> = {};
  let fallbackIncludeImages = DEFAULT_SETTINGS.includeImages;

  const isFirefox = /\bFirefox\//i.test(navigator.userAgent);

  // Режим окна загрузки: popup.html?upload=1. Firefox закрывает popup при
  // потере фокуса, поэтому нативный диалог выбора файла открывается в
  // отдельном окне, которое не закрывается по blur.
  const uploadMode =
    new URLSearchParams(window.location.search).get('upload') === '1';
  const uploadTarget =
    new URLSearchParams(window.location.search).get('target') ?? '';

  const saveBtn = getElement<HTMLButtonElement>('save-btn');
  const testBtn = getElement<HTMLButtonElement>('test-btn');
  const saveToast = getElement<HTMLSpanElement>('save-toast');

  const tabButtons = Array.from(
    document.querySelectorAll<HTMLButtonElement>('.tab-btn[data-tab]'),
  );
  const tabPanels = Array.from(
    document.querySelectorAll<HTMLElement>('.tab-panel[data-tab-panel]'),
  );

  const setActiveTab = (tabId: 'ai' | 'extension'): void => {
    for (const btn of tabButtons) {
      const isActive = btn.dataset.tab === tabId;
      btn.classList.toggle('active', isActive);
      btn.setAttribute('aria-selected', String(isActive));
    }
    for (const panel of tabPanels) {
      panel.hidden = panel.dataset.tabPanel !== tabId;
    }
  };

  for (const btn of tabButtons) {
    btn.addEventListener('click', () => {
      const tabId = btn.dataset.tab === 'extension' ? 'extension' : 'ai';
      setActiveTab(tabId);
    });
  }

  const providerSections = Array.from(
    document.querySelectorAll<HTMLElement>('.provider-section[data-provider]'),
  );
  const presetButtons = Array.from(
    document.querySelectorAll<HTMLButtonElement>('#openai-presets .preset-btn'),
  );
  const toggleButtons = Array.from(
    document.querySelectorAll<HTMLButtonElement>('.toggle-visibility'),
  );

  let toastTimer: number | undefined;

  const showToast = (message: string, kind: 'success' | 'error'): void => {
    if (toastTimer !== undefined) {
      window.clearTimeout(toastTimer);
    }
    saveToast.textContent = message;
    saveToast.className = `toast visible ${kind}`;
    toastTimer = window.setTimeout(() => {
      saveToast.classList.remove('visible');
    }, 2200);
  };

  const syncProviderVisibility = (provider: ProviderId): void => {
    for (const section of providerSections) {
      section.hidden = section.dataset.provider !== provider;
    }
    keepSessionRow.hidden = provider !== 'opencode';
    includeImagesCheckbox.checked =
      providerIncludeImages[provider] ?? fallbackIncludeImages;
    syncHistoryEnabled();
    syncRotationVisibility();
    syncScreenshotAskEnabled();
  };

  // При продолжении сессии окно истории не нужно: история уже в сессии.
  // Гейт активен только для OpenCode — у других провайдеров сессий нет.
  const syncHistoryEnabled = (): void => {
    const disabled =
      keepSessionCheckbox.checked && providerSelect.value === 'opencode';
    historyWindowSelect.disabled = disabled;
    historyDisabledHint.hidden = !disabled;
  };

  // Ротация сессии видна только при включённой галочке и провайдере OpenCode.
  const syncRotationVisibility = (): void => {
    const show =
      providerSelect.value === 'opencode' && keepSessionCheckbox.checked;
    rotationField.hidden = !show;
  };

  // Время жизни стелс-точки видно только при включённом стелс-режиме.
  const syncStealthDotDurationVisibility = (): void => {
    stealthDotDurationField.hidden = !stealthCheckbox.checked;
  };

  // «Автозапрос скриншотом» доступен только при включённом автозапросе.
  // При скрытии галочка сбрасывается, чтобы старое значение не всплывало
  // при повторном включении автозапроса (в хранилище и так пишется false).
  const syncScreenshotAskVisibility = (): void => {
    const show = autoAskCheckbox.checked;
    screenshotAskRow.hidden = !show;
    screenshotAskHint.hidden = !show;
    if (!show) {
      screenshotAskCheckbox.checked = false;
    }
  };

  // Без изображений скриншот-режим бессмысленен — гасим галочку и сбрасываем
  // её значение, чтобы «призрак» из хранилища не всплывал позже.
  const syncScreenshotAskEnabled = (): void => {
    const off = !includeImagesCheckbox.checked;
    screenshotAskCheckbox.disabled = off;
    if (off) {
      screenshotAskCheckbox.checked = false;
    }
  };

  autoAskCheckbox.addEventListener('change', syncScreenshotAskVisibility);

  stealthCheckbox.addEventListener('change', syncStealthDotDurationVisibility);

  keepSessionCheckbox.addEventListener('change', () => {
    syncHistoryEnabled();
    syncRotationVisibility();
  });

  const syncActivePreset = (): void => {
    const currentUrl = openaiBaseUrlInput.value.trim().replace(/\/+$/, '');
    for (const btn of presetButtons) {
      const presetUrl = (btn.dataset.baseUrl ?? '').replace(/\/+$/, '');
      btn.classList.toggle('active', presetUrl.length > 0 && currentUrl === presetUrl);
    }
  };

  const syncLogoPreview = (): void => {
    widgetLogoPreview.src = customLogoDataUrl || STANKIN_LOGO_DATA_URL;
    widgetLogoSourceLabel.textContent = customLogoDataUrl
      ? 'Ваш загруженный логотип (заменит встроенный СТАНКИН).'
      : 'Встроенный логотип СТАНКИН с шапки ЭОС.';
    removeLogoBtn.hidden = !customLogoDataUrl;
  };

  const updateContextSizeIndicator = (): void => {
    const text = contextNotesTextarea.value;
    const chars = text.length;
    const bytes = new TextEncoder().encode(text).length;
    const kb = (bytes / 1024).toFixed(1);
    contextSizeLabel.textContent = `${chars.toLocaleString('ru-RU')} символов · ${kb} КБ`;
    contextSizeWarning.hidden = bytes <= LARGE_CONTEXT_BYTES;
  };

  const persistCurrentTextareaToState = (): void => {
    if (activeContextProfileId) {
      const profile = contextProfiles.find((p) => p.id === activeContextProfileId);
      if (profile) {
        profile.content = contextNotesTextarea.value;
        profile.updatedAt = Date.now();
      }
    } else {
      manualContextNotes = contextNotesTextarea.value;
    }
  };

  const renderProfileSelect = (): void => {
    contextProfileSelect.replaceChildren();

    const noneOption = document.createElement('option');
    noneOption.value = '';
    noneOption.textContent = 'Без профиля (вручную)';
    contextProfileSelect.appendChild(noneOption);

    for (const profile of contextProfiles) {
      const opt = document.createElement('option');
      opt.value = profile.id;
      opt.textContent = profile.name;
      contextProfileSelect.appendChild(opt);
    }

    const exists = contextProfiles.some((p) => p.id === activeContextProfileId);
    if (!exists) {
      activeContextProfileId = '';
    }
    contextProfileSelect.value = activeContextProfileId;
    deleteProfileBtn.hidden = !activeContextProfileId;
  };

  const syncTextareaFromActiveProfile = (): void => {
    if (activeContextProfileId) {
      const profile = contextProfiles.find((p) => p.id === activeContextProfileId);
      contextNotesTextarea.value = profile ? profile.content : '';
    } else {
      contextNotesTextarea.value = manualContextNotes;
    }
    updateContextSizeIndicator();
  };

  const applySettingsToForm = (settings: ExtensionSettings): void => {
    providerSelect.value = settings.provider;
    geminiApiKeyInput.value = settings.geminiApiKey;
    geminiModelInput.value = settings.geminiModel;
    geminiThinkingSelect.value = settings.geminiThinkingLevel;

    openaiBaseUrlInput.value = settings.openaiBaseUrl;
    openaiApiKeyInput.value = settings.openaiApiKey;
    openaiModelInput.value = settings.openaiModel;
    openaiReasoningEffortSelect.value = settings.openaiReasoningEffort ?? '';

    claudeApiKeyInput.value = settings.claudeApiKey;
    claudeModelInput.value = settings.claudeModel;

    opencodeBaseUrlInput.value = settings.opencodeBaseUrl;
    opencodeTokenInput.value = settings.opencodeToken;
    opencodeModelInput.value = settings.opencodeModel;
    opencodeLocationInput.value = settings.opencodeLocation;

    widgetThemeSelect.value = parseWidgetTheme(settings.widgetTheme ?? '');
    showWidgetLogoCheckbox.checked = settings.showWidgetLogo ?? false;
    customLogoDataUrl = settings.customLogoDataUrl ?? '';
    syncLogoPreview();

    autoAskCheckbox.checked = settings.autoAsk ?? false;
    screenshotAskCheckbox.checked = settings.screenshotAsk ?? false;
    syncScreenshotAskVisibility();
    fallbackIncludeImages = settings.includeImages ?? DEFAULT_SETTINGS.includeImages;
    providerIncludeImages = { ...(settings.providerIncludeImages ?? {}) };
    includeImagesCheckbox.checked = getEffectiveIncludeImages(
      settings,
      settings.provider,
    );
    stealthCheckbox.checked = settings.stealthMode ?? false;
    stealthDotDurationSelect.value = String(
      settings.stealthDotDuration ?? DEFAULT_SETTINGS.stealthDotDuration,
    );
    syncStealthDotDurationVisibility();
    keepSessionCheckbox.checked = settings.opencodeKeepSession ?? false;
    rotationSelect.value = String(
      settings.opencodeSessionRotation ?? DEFAULT_SETTINGS.opencodeSessionRotation,
    );
    syncHistoryEnabled();
    syncRotationVisibility();
    historyWindowSelect.value = String(settings.historyWindowSize ?? 0);
    manualContextNotes = settings.contextNotes ?? '';
    contextProfiles = (settings.contextProfiles ?? []).map((p) => ({ ...p }));
    activeContextProfileId = settings.activeContextProfileId ?? '';
    renderProfileSelect();
    syncTextareaFromActiveProfile();
    systemPromptTextarea.value = settings.systemPrompt;

    syncProviderVisibility(settings.provider);
    syncActivePreset();
  };

  providerSelect.addEventListener('change', () => {
    const value = providerSelect.value;
    if (isProviderId(value)) {
      syncProviderVisibility(value);
    }
  });

  includeImagesCheckbox.addEventListener('change', () => {
    const value = providerSelect.value;
    if (isProviderId(value)) {
      providerIncludeImages[value] = includeImagesCheckbox.checked;
    }
    // Без изображений скриншот-режим выключен — сбрасываем и гасим галочку,
    // чтобы в хранилище не оставалось «призрачного» true.
    syncScreenshotAskEnabled();
  });

  openaiBaseUrlInput.addEventListener('input', syncActivePreset);

  for (const btn of presetButtons) {
    btn.addEventListener('click', () => {
      const baseUrl = btn.dataset.baseUrl;
      const model = btn.dataset.model;
      if (baseUrl) {
        openaiBaseUrlInput.value = baseUrl;
      }
      if (model) {
        openaiModelInput.value = model;
      }
      syncActivePreset();
      persistAutoSave();
    });
  }

  for (const btn of toggleButtons) {
    btn.addEventListener('click', () => {
      const targetId = btn.dataset.target;
      if (!targetId) return;
      const input = document.getElementById(targetId) as HTMLInputElement | null;
      if (!input) return;

      const isPassword = input.type === 'password';
      input.type = isPassword ? 'text' : 'password';
      btn.textContent = isPassword ? 'Скрыть' : 'Показать';
    });
  }

  resetPromptBtn.addEventListener('click', () => {
    systemPromptTextarea.value = DEFAULT_SYSTEM_PROMPT;
    persistAutoSave('Промпт сброшен');
  });

  clearContextBtn.addEventListener('click', () => {
    contextNotesTextarea.value = '';
    persistCurrentTextareaToState();
    updateContextSizeIndicator();
    persistAutoSave();
  });

  contextNotesTextarea.addEventListener('input', () => {
    persistCurrentTextareaToState();
    updateContextSizeIndicator();
  });

  contextProfileSelect.addEventListener('change', () => {
    persistCurrentTextareaToState();
    activeContextProfileId = contextProfileSelect.value;
    deleteProfileBtn.hidden = !activeContextProfileId;
    syncTextareaFromActiveProfile();
  });

  uploadMdBtn.addEventListener('click', () => {
    if (!isFirefox || uploadMode) {
      uploadMdInput.click();
      return;
    }
    // В Firefox popup закрывается при потере фокуса на нативный диалог выбора
    // файла, поэтому открываем отдельное окно только в Firefox.
    void browser.windows
      .create({
        url: `${browser.runtime.getURL('/popup.html')}?upload=1`,
        type: 'popup',
        width: 460,
        height: 300,
      })
      .catch(() => uploadMdInput.click());
  });

  if (uploadMode) {
    if (uploadTarget === 'logo') {
      setActiveTab('extension');
      appearanceSection.scrollIntoView();
      uploadLogoBtn.focus();
    } else {
      setActiveTab('ai');
      uploadMdBtn.focus();
    }
  }

  uploadMdInput.addEventListener('change', async () => {
    const files = Array.from(uploadMdInput.files ?? []);
    uploadMdInput.value = '';
    if (files.length === 0) return;

    persistCurrentTextareaToState();

    let lastProfileId = activeContextProfileId;
    for (const file of files) {
      const content = await file.text();
      const cleanName = file.name.replace(/\.(md|markdown|txt)$/i, '').trim() || file.name;
      const existing = contextProfiles.find(
        (p) => p.name.toLowerCase() === cleanName.toLowerCase(),
      );
      if (existing) {
        existing.name = cleanName;
        existing.content = content;
        existing.updatedAt = Date.now();
        lastProfileId = existing.id;
      } else {
        const newProfile: ContextProfile = {
          id: `profile_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          name: cleanName,
          content,
          updatedAt: Date.now(),
        };
        contextProfiles.push(newProfile);
        lastProfileId = newProfile.id;
      }
    }

    activeContextProfileId = lastProfileId;
    renderProfileSelect();
    syncTextareaFromActiveProfile();

    if (uploadMode) {
      // В окне загрузки профиль сразу сохраняется в настройки, а окно
      // закрывается; основной popup обновится через storage.onChanged.
      try {
        await saveSettings({
          contextProfiles: contextProfiles.map((p) => ({ ...p })),
          activeContextProfileId,
          contextNotes: manualContextNotes.trim(),
        });
      } catch (error) {
        console.error('[EDU-helper] Failed to save uploaded profile:', error);
      }
      window.close();
      return;
    }

    persistAutoSave(
      files.length === 1
        ? 'Файл загружен и сохранён'
        : `Загружено файлов: ${files.length}`,
    );
  });

  uploadLogoBtn.addEventListener('click', () => {
    if (!isFirefox || uploadMode) {
      uploadLogoInput.click();
      return;
    }
    // Та же особенность Firefox: отдельное окно нужно только в Firefox.
    void browser.windows
      .create({
        url: `${browser.runtime.getURL('/popup.html')}?upload=1&target=logo`,
        type: 'popup',
        width: 460,
        height: 640,
      })
      .catch(() => uploadLogoInput.click());
  });

  uploadLogoInput.addEventListener('change', async () => {
    const file = uploadLogoInput.files?.[0];
    uploadLogoInput.value = '';
    if (!file) return;

    const isImage =
      file.type.startsWith('image/') ||
      /\.(png|jpe?g|webp|gif|svg)$/i.test(file.name);
    if (!isImage) {
      showToast('Нужен файл картинки (PNG, SVG, JPG…)', 'error');
      return;
    }
    if (file.size > MAX_CUSTOM_LOGO_BYTES) {
      showToast('Логотип больше 512 КБ — выберите файл поменьше', 'error');
      return;
    }

    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result ?? ''));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    }).catch(() => '');

    if (!dataUrl || !dataUrl.startsWith('data:image/')) {
      showToast('Не удалось прочитать файл картинки', 'error');
      return;
    }

    customLogoDataUrl = dataUrl;
    showWidgetLogoCheckbox.checked = true;
    syncLogoPreview();

    if (uploadMode) {
      try {
        await saveSettings({
          customLogoDataUrl,
          showWidgetLogo: true,
          widgetTheme: parseWidgetTheme(widgetThemeSelect.value),
          stealthDotDuration: parseStealthDotDuration(
            stealthDotDurationSelect.value,
          ),
        });
      } catch (error) {
        console.error('[EDU-helper] Failed to save uploaded logo:', error);
      }
      window.close();
      return;
    }

    persistAutoSave('Логотип загружен и сохранён');
  });

  removeLogoBtn.addEventListener('click', async () => {
    customLogoDataUrl = '';
    syncLogoPreview();
    if (uploadMode) {
      try {
        await saveSettings({ customLogoDataUrl: '' });
      } catch (error) {
        console.error('[EDU-helper] Failed to remove custom logo:', error);
      }
      window.close();
      return;
    }
    persistAutoSave('Свой логотип убран');
  });

  deleteProfileBtn.addEventListener('click', () => {
    if (!activeContextProfileId) return;
    contextProfiles = contextProfiles.filter((p) => p.id !== activeContextProfileId);
    activeContextProfileId = '';
    renderProfileSelect();
    syncTextareaFromActiveProfile();
    persistAutoSave('Профиль удалён');
  });

  clearHistoryBtn.addEventListener('click', async () => {
    try {
      const msg: ClearHistoryMessage = { type: 'CLEAR_HISTORY' };
      await browser.runtime.sendMessage(msg);
      showToast('История очищена', 'success');
    } catch (error) {
      console.error('[EDU-helper] Failed to clear history:', error);
      showToast('Не удалось очистить', 'error');
    }
  });

  const collectSettingsFromForm = (): ExtensionSettings => {
    persistCurrentTextareaToState();

    const provider: ProviderId = isProviderId(providerSelect.value)
      ? providerSelect.value
      : DEFAULT_SETTINGS.provider;

    const geminiThinkingLevel: ThinkingLevel = isThinkingLevel(
      geminiThinkingSelect.value,
    )
      ? geminiThinkingSelect.value
      : DEFAULT_SETTINGS.geminiThinkingLevel;

    const openaiReasoningEffort: OpenAiReasoningEffort = isOpenAiReasoningEffort(
      openaiReasoningEffortSelect.value,
    )
      ? openaiReasoningEffortSelect.value
      : DEFAULT_SETTINGS.openaiReasoningEffort;

    const nextProviderIncludeImages: Partial<Record<ProviderId, boolean>> = {
      ...providerIncludeImages,
      [provider]: includeImagesCheckbox.checked,
    };

    return {
      provider,
      geminiApiKey: geminiApiKeyInput.value.trim(),
      geminiModel: geminiModelInput.value.trim() || DEFAULT_SETTINGS.geminiModel,
      geminiThinkingLevel,
      openaiBaseUrl: openaiBaseUrlInput.value.trim() || DEFAULT_SETTINGS.openaiBaseUrl,
      openaiApiKey: openaiApiKeyInput.value.trim(),
      openaiModel: openaiModelInput.value.trim() || DEFAULT_SETTINGS.openaiModel,
      openaiReasoningEffort,
      claudeApiKey: claudeApiKeyInput.value.trim(),
      claudeModel: claudeModelInput.value.trim() || DEFAULT_SETTINGS.claudeModel,
      opencodeBaseUrl:
        opencodeBaseUrlInput.value.trim() || DEFAULT_SETTINGS.opencodeBaseUrl,
      opencodeToken: opencodeTokenInput.value.trim(),
      opencodeModel:
        opencodeModelInput.value.trim() || DEFAULT_SETTINGS.opencodeModel,
      opencodeLocation:
        opencodeLocationInput.value.trim() || DEFAULT_SETTINGS.opencodeLocation,
      includeImages: fallbackIncludeImages,
      providerIncludeImages: nextProviderIncludeImages,
      autoAsk: autoAskCheckbox.checked,
      screenshotAsk: autoAskCheckbox.checked
        ? screenshotAskCheckbox.checked
        : false,
      widgetTheme: parseWidgetTheme(widgetThemeSelect.value),
      showWidgetLogo: showWidgetLogoCheckbox.checked,
      customLogoDataUrl,
      stealthMode: stealthCheckbox.checked,
      stealthDotDuration: parseStealthDotDuration(
        stealthDotDurationSelect.value,
      ),
      opencodeKeepSession: keepSessionCheckbox.checked,
      opencodeSessionRotation: parseSessionRotation(rotationSelect.value),
      historyWindowSize: parseHistoryWindowSize(historyWindowSelect.value),
      contextNotes: manualContextNotes.trim(),
      contextProfiles: contextProfiles.map((p) => ({ ...p })),
      activeContextProfileId,
      systemPrompt: systemPromptTextarea.value.trim() || DEFAULT_SYSTEM_PROMPT,
    };
  };

  let isInitialized = false;
  let autoSaveTimer: number | undefined;
  let lastSelfSavedJson = '';

  const persistAutoSave = (toastMessage?: string): void => {
    if (!isInitialized) return;
    if (autoSaveTimer !== undefined) {
      window.clearTimeout(autoSaveTimer);
      autoSaveTimer = undefined;
    }

    const updated = collectSettingsFromForm();
    const serialized = stableStringify(updated);
    if (serialized === lastSelfSavedJson) {
      if (toastMessage) {
        showToast(toastMessage, 'success');
      }
      return;
    }

    lastSelfSavedJson = serialized;
    void saveSettings(updated)
      .then((saved) => {
        lastSelfSavedJson = stableStringify(saved);
        if (toastMessage) {
          showToast(toastMessage, 'success');
        }
      })
      .catch((error) => {
        console.error('[EDU-helper] Failed to auto-save settings:', error);
        lastSelfSavedJson = '';
        showToast('Ошибка автосохранения', 'error');
      });
  };

  const scheduleAutoSave = (): void => {
    if (!isInitialized) return;
    if (autoSaveTimer !== undefined) {
      window.clearTimeout(autoSaveTimer);
    }
    autoSaveTimer = window.setTimeout(() => {
      autoSaveTimer = undefined;
      persistAutoSave();
    }, 200);
  };

  form.addEventListener('input', (event) => {
    if (event.target instanceof HTMLInputElement && event.target.type === 'file') {
      return;
    }
    scheduleAutoSave();
  });

  form.addEventListener('change', (event) => {
    if (event.target instanceof HTMLInputElement && event.target.type === 'file') {
      return;
    }
    persistAutoSave();
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      persistAutoSave();
    }
  });
  window.addEventListener('pagehide', () => {
    persistAutoSave();
  });
  window.addEventListener('blur', () => {
    persistAutoSave();
  });

  testBtn.addEventListener('click', async () => {
    testBtn.disabled = true;
    testBtn.textContent = 'Проверка…';
    try {
      const msg: TestConnectionMessage = {
        type: 'TEST_CONNECTION',
        payload: { settings: collectSettingsFromForm() },
      };
      const res = (await browser.runtime.sendMessage(msg)) as
        | TestConnectionResponse
        | undefined;

      if (!res) {
        showToast('Нет ответа от background', 'error');
        return;
      }
      if (res.ok) {
        showToast(`OK · ${res.latencyMs} мс`, 'success');
      } else {
        showToast(res.error.slice(0, 60), 'error');
      }
    } catch (error) {
      console.error('[EDU-helper] Connection test failed:', error);
      showToast('Ошибка проверки', 'error');
    } finally {
      testBtn.disabled = false;
      testBtn.textContent = 'Проверить';
    }
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (autoSaveTimer !== undefined) {
      window.clearTimeout(autoSaveTimer);
      autoSaveTimer = undefined;
    }
    saveBtn.disabled = true;

    try {
      const updated = collectSettingsFromForm();
      lastSelfSavedJson = stableStringify(updated);
      const saved = await saveSettings(updated);
      lastSelfSavedJson = stableStringify(saved);
      applySettingsToForm(saved);
      showToast('Сохранено!', 'success');
    } catch (error) {
      console.error('[EDU-helper] Failed to save settings:', error);
      lastSelfSavedJson = '';
      showToast('Ошибка сохранения', 'error');
    } finally {
      saveBtn.disabled = false;
    }
  });

  // Профиль мог быть сохранён из окна загрузки или через Alt+S — обновляем форму.
  browser.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local' || !changes[SETTINGS_STORAGE_KEY]) {
      return;
    }
    const nextVal = changes[SETTINGS_STORAGE_KEY].newValue;
    if (nextVal && stableStringify(nextVal) === lastSelfSavedJson) {
      return;
    }
    void loadSettings()
      .then((settings) => {
        lastSelfSavedJson = stableStringify(settings);
        applySettingsToForm(settings);
      })
      .catch(() => undefined);
  });

  try {
    const settings = await loadSettings();
    applySettingsToForm(settings);
    lastSelfSavedJson = stableStringify(collectSettingsFromForm());
  } catch (error) {
    console.error('[EDU-helper] Failed to load settings:', error);
    applySettingsToForm(DEFAULT_SETTINGS);
    showToast('Не удалось загрузить настройки', 'error');
  } finally {
    isInitialized = true;
  }
}
