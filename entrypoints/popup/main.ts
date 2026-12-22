import { isProviderId } from '../../src/shared/settings';
import { loadSettings, SETTINGS_STORAGE_KEY } from '../../src/shared/storage';
import {
  DEFAULT_SETTINGS,
  DEFAULT_SYSTEM_PROMPT,
  type ClearHistoryMessage,
  type ExtensionSettings,
  type TestConnectionMessage,
  type TestConnectionResponse,
} from '../../src/shared/types';
import { createAutoSaveController, createToastController } from './autosave';
import { getPopupElements } from './dom';
import {
  persistCurrentTextareaToState,
  renderProfileSelect,
  setupProfilesController,
  syncTextareaFromActiveProfile,
} from './profiles';
import {
  applySettingsToForm,
  collectSettingsFromForm,
  createInitialPopupState,
  syncActivePreset,
  syncHistoryAndRotation,
  syncProviderVisibility,
  syncScreenshotAskState,
  syncStealthDotDurationVisibility,
} from './state';

document.addEventListener('DOMContentLoaded', () => {
  void initPopup();
});

async function initPopup(): Promise<void> {
  const els = getPopupElements();
  const state = createInitialPopupState();
  const toast = createToastController(els.saveToast);
  const isFirefox = /\bFirefox\//i.test(navigator.userAgent);
  const uploadMode =
    new URLSearchParams(window.location.search).get('upload') === '1';

  const setActiveTab = (tabId: 'ai' | 'extension'): void => {
    for (const btn of els.tabButtons) {
      const isActive = btn.dataset.tab === tabId;
      btn.classList.toggle('active', isActive);
      btn.setAttribute('aria-selected', String(isActive));
    }
    for (const panel of els.tabPanels) {
      panel.hidden = panel.dataset.tabPanel !== tabId;
    }
  };

  for (const btn of els.tabButtons) {
    btn.addEventListener('click', () => {
      setActiveTab(btn.dataset.tab === 'extension' ? 'extension' : 'ai');
    });
  }

  if (uploadMode) {
    setActiveTab('ai');
    els.uploadMdBtn.focus();
  }

  const syncProfileUi = (): void => {
    renderProfileSelect(els, state);
    syncTextareaFromActiveProfile(els, state);
  };
  const applySettings = (settings: ExtensionSettings): void =>
    applySettingsToForm(els, state, settings, syncProfileUi);
  const collectSettings = (): ExtensionSettings =>
    collectSettingsFromForm(els, state, () =>
      persistCurrentTextareaToState(els, state),
    );

  const autoSave = createAutoSaveController({
    collect: collectSettings,
    apply: applySettings,
    showToast: toast.show,
  });

  setupProfilesController(els, state, {
    isFirefox,
    uploadMode,
    onAutoSave: autoSave.flush,
  });

  els.providerSelect.addEventListener('change', () => {
    if (isProviderId(els.providerSelect.value)) {
      syncProviderVisibility(els, state, els.providerSelect.value);
    }
  });
  els.includeImagesCheckbox.addEventListener('change', () => {
    if (isProviderId(els.providerSelect.value)) {
      state.providerIncludeImages[els.providerSelect.value] =
        els.includeImagesCheckbox.checked;
    }
    syncScreenshotAskState(els);
  });
  els.autoAskCheckbox.addEventListener('change', () => syncScreenshotAskState(els));
  els.stealthCheckbox.addEventListener('change', () =>
    syncStealthDotDurationVisibility(els),
  );
  els.keepSessionCheckbox.addEventListener('change', () =>
    syncHistoryAndRotation(els),
  );
  els.openaiBaseUrlInput.addEventListener('input', () => syncActivePreset(els));

  for (const btn of els.presetButtons) {
    btn.addEventListener('click', () => {
      if (btn.dataset.baseUrl) els.openaiBaseUrlInput.value = btn.dataset.baseUrl;
      if (btn.dataset.model) els.openaiModelInput.value = btn.dataset.model;
      syncActivePreset(els);
      autoSave.flush();
    });
  }

  for (const btn of els.toggleButtons) {
    btn.addEventListener('click', () => {
      const targetId = btn.dataset.target;
      const input = targetId ? document.getElementById(targetId) : null;
      if (!(input instanceof HTMLInputElement)) return;
      const isPassword = input.type === 'password';
      input.type = isPassword ? 'text' : 'password';
      btn.textContent = isPassword ? 'Скрыть' : 'Показать';
    });
  }

  els.resetPromptBtn.addEventListener('click', () => {
    els.systemPromptTextarea.value = DEFAULT_SYSTEM_PROMPT;
    autoSave.flush('Промпт сброшен');
  });

  els.clearHistoryBtn.addEventListener('click', async () => {
    try {
      const msg: ClearHistoryMessage = { type: 'CLEAR_HISTORY' };
      await browser.runtime.sendMessage(msg);
      toast.show('История очищена', 'success');
    } catch (error) {
      console.error('[EDU-helper] Failed to clear history:', error);
      toast.show('Не удалось очистить', 'error');
    }
  });

  els.testBtn.addEventListener('click', async () => {
    els.testBtn.disabled = true;
    els.testBtn.textContent = 'Проверка…';
    try {
      const msg: TestConnectionMessage = {
        type: 'TEST_CONNECTION',
        payload: { settings: collectSettings() },
      };
      const res = (await browser.runtime.sendMessage(msg)) as
        | TestConnectionResponse
        | undefined;
      if (!res) {
        toast.show('Нет ответа от background', 'error');
      } else if (res.ok) {
        toast.show(`OK · ${res.latencyMs} мс`, 'success');
      } else {
        toast.show(res.error.slice(0, 60), 'error');
      }
    } catch (error) {
      console.error('[EDU-helper] Connection test failed:', error);
      toast.show('Ошибка проверки', 'error');
    } finally {
      els.testBtn.disabled = false;
      els.testBtn.textContent = 'Проверить';
    }
  });

  const isFileInput = (target: EventTarget | null): boolean =>
    target instanceof HTMLInputElement && target.type === 'file';

  els.form.addEventListener('input', (e) => {
    if (!isFileInput(e.target)) autoSave.schedule();
  });
  els.form.addEventListener('change', (e) => {
    if (!isFileInput(e.target)) autoSave.flush();
  });
  els.form.addEventListener('submit', async (e) => {
    e.preventDefault();
    await autoSave.saveExplicit(els.saveBtn);
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') autoSave.flush();
  });
  window.addEventListener('pagehide', () => autoSave.flush());
  window.addEventListener('blur', () => autoSave.flush());

  // Профиль мог быть сохранён из окна загрузки или через Alt+S / Alt+A — обновляем форму.
  browser.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === 'local' && changes[SETTINGS_STORAGE_KEY]) {
      autoSave.handleExternalStorageChange(changes[SETTINGS_STORAGE_KEY].newValue);
    }
  });

  try {
    const settings = await loadSettings();
    applySettings(settings);
    autoSave.markInitialized(collectSettings());
  } catch (error) {
    console.error('[EDU-helper] Failed to load settings:', error);
    applySettings(DEFAULT_SETTINGS);
    toast.show('Не удалось загрузить настройки', 'error');
    autoSave.markInitialized();
  }
}
