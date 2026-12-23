import { saveSettings } from '../../src/shared/storage';
import type { ContextProfile } from '../../src/shared/types';
import type { PopupElements } from './dom';
import type { PopupState } from './state';

const LARGE_CONTEXT_BYTES = 25 * 1024;

export interface ProfilesControllerOptions {
  isFirefox: boolean;
  uploadMode: boolean;
  onAutoSave: (toast?: string) => void;
}

export function updateContextSizeIndicator(els: PopupElements): void {
  const text = els.contextNotesTextarea.value;
  const chars = text.length;
  const bytes = new TextEncoder().encode(text).length;
  const kb = (bytes / 1024).toFixed(1);
  els.contextSizeLabel.textContent = `${chars.toLocaleString('ru-RU')} символов · ${kb} КБ`;
  els.contextSizeWarning.hidden = bytes <= LARGE_CONTEXT_BYTES;
}

export function persistCurrentTextareaToState(
  els: PopupElements,
  state: PopupState,
): void {
  if (state.activeContextProfileId) {
    const profile = state.contextProfiles.find(
      (p) => p.id === state.activeContextProfileId,
    );
    if (profile && profile.content !== els.contextNotesTextarea.value) {
      profile.content = els.contextNotesTextarea.value;
      profile.updatedAt = Date.now();
    }
  } else {
    state.manualContextNotes = els.contextNotesTextarea.value;
  }
}

export function renderProfileSelect(
  els: PopupElements,
  state: PopupState,
): void {
  els.contextProfileSelect.replaceChildren();

  const noneOption = document.createElement('option');
  noneOption.value = '';
  noneOption.textContent = 'Без профиля (вручную)';
  els.contextProfileSelect.appendChild(noneOption);

  for (const profile of state.contextProfiles) {
    const opt = document.createElement('option');
    opt.value = profile.id;
    opt.textContent = profile.name;
    els.contextProfileSelect.appendChild(opt);
  }

  const exists = state.contextProfiles.some(
    (p) => p.id === state.activeContextProfileId,
  );
  if (!exists) {
    state.activeContextProfileId = '';
  }
  els.contextProfileSelect.value = state.activeContextProfileId;
  els.deleteProfileBtn.hidden = !state.activeContextProfileId;
}

export function syncTextareaFromActiveProfile(
  els: PopupElements,
  state: PopupState,
): void {
  if (state.activeContextProfileId) {
    const profile = state.contextProfiles.find(
      (p) => p.id === state.activeContextProfileId,
    );
    els.contextNotesTextarea.value = profile ? profile.content : '';
  } else {
    els.contextNotesTextarea.value = state.manualContextNotes;
  }
  updateContextSizeIndicator(els);
}

export function setupProfilesController(
  els: PopupElements,
  state: PopupState,
  options: ProfilesControllerOptions,
): void {
  els.clearContextBtn.addEventListener('click', () => {
    els.contextNotesTextarea.value = '';
    persistCurrentTextareaToState(els, state);
    updateContextSizeIndicator(els);
    options.onAutoSave();
  });

  els.contextNotesTextarea.addEventListener('input', () => {
    persistCurrentTextareaToState(els, state);
    updateContextSizeIndicator(els);
  });

  els.contextProfileSelect.addEventListener('change', () => {
    persistCurrentTextareaToState(els, state);
    state.activeContextProfileId = els.contextProfileSelect.value;
    els.deleteProfileBtn.hidden = !state.activeContextProfileId;
    syncTextareaFromActiveProfile(els, state);
  });

  els.deleteProfileBtn.addEventListener('click', () => {
    if (!state.activeContextProfileId) return;
    state.contextProfiles = state.contextProfiles.filter(
      (p) => p.id !== state.activeContextProfileId,
    );
    state.activeContextProfileId = '';
    renderProfileSelect(els, state);
    syncTextareaFromActiveProfile(els, state);
    options.onAutoSave('Профиль удалён');
  });

  els.uploadMdBtn.addEventListener('click', () => {
    if (!options.isFirefox || options.uploadMode) {
      els.uploadMdInput.click();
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
      .catch(() => els.uploadMdInput.click());
  });

  els.uploadMdInput.addEventListener('change', async () => {
    const files = Array.from(els.uploadMdInput.files ?? []);
    els.uploadMdInput.value = '';
    if (files.length === 0) return;

    persistCurrentTextareaToState(els, state);

    let lastProfileId = state.activeContextProfileId;
    for (const file of files) {
      const content = await file.text();
      const cleanName =
        file.name.replace(/\.(md|markdown|txt)$/i, '').trim() || file.name;
      const existing = state.contextProfiles.find(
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
        state.contextProfiles.push(newProfile);
        lastProfileId = newProfile.id;
      }
    }

    state.activeContextProfileId = lastProfileId;
    renderProfileSelect(els, state);
    syncTextareaFromActiveProfile(els, state);

    if (options.uploadMode) {
      // В окне загрузки профиль сразу сохраняется в настройки, а окно
      // закрывается; основной popup обновится через storage.onChanged.
      try {
        await saveSettings({
          contextProfiles: state.contextProfiles.map((p) => ({ ...p })),
          activeContextProfileId: state.activeContextProfileId,
          contextNotes: state.manualContextNotes.trim(),
        });
      } catch (error) {
        console.error('[EDU-helper] Failed to save uploaded profile:', error);
      }
      window.close();
      return;
    }

    options.onAutoSave(
      files.length === 1
        ? 'Файл загружен и сохранён'
        : `Загружено файлов: ${files.length}`,
    );
  });
}
