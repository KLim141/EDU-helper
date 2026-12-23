import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createAutoSaveController,
  createToastController,
  diffSettings,
  stableStringify,
} from '../entrypoints/popup/autosave';
import { getPopupElements } from '../entrypoints/popup/dom';
import {
  persistCurrentTextareaToState,
  renderProfileSelect,
  syncTextareaFromActiveProfile,
} from '../entrypoints/popup/profiles';
import {
  applySettingsToForm,
  collectSettingsFromForm,
  createInitialPopupState,
  syncProviderVisibility,
  syncScreenshotAskState,
} from '../entrypoints/popup/state';
import { sanitizeSettings } from '../src/shared/settings';
import { DEFAULT_SETTINGS, type ExtensionSettings } from '../src/shared/types';

function makeSettings(
  overrides: Partial<ExtensionSettings> = {},
): ExtensionSettings {
  return {
    ...DEFAULT_SETTINGS,
    providerIncludeImages: { ...DEFAULT_SETTINGS.providerIncludeImages },
    contextProfiles: [...DEFAULT_SETTINGS.contextProfiles],
    ...overrides,
  };
}

describe('stableStringify', () => {
  it('is invariant to object key insertion order', () => {
    const a = { z: 1, a: 'hello', m: true };
    const b = { a: 'hello', m: true, z: 1 };
    expect(stableStringify(a)).toBe(stableStringify(b));
    expect(stableStringify(a)).toBe('{"a":"hello","m":true,"z":1}');
  });

  it('sorts nested objects and preserves array order', () => {
    const left = {
      list: [
        { b: 2, a: 1 },
        { d: 4, c: 3 },
      ],
      nested: { y: null, x: [3, 2, 1] },
    };
    const right = {
      nested: { x: [3, 2, 1], y: null },
      list: [
        { a: 1, b: 2 },
        { c: 3, d: 4 },
      ],
    };
    expect(stableStringify(left)).toBe(stableStringify(right));
    expect(stableStringify([1, 2])).not.toBe(stableStringify([2, 1]));
  });

  it('strips undefined object entries and converts undefined array items to null', () => {
    const withUndefined = {
      a: 1,
      b: undefined,
      nested: { keep: 'yes', drop: undefined },
    };
    const withoutUndefined = {
      nested: { keep: 'yes' },
      a: 1,
    };
    expect(stableStringify(withUndefined)).toBe(stableStringify(withoutUndefined));
    expect(stableStringify(withUndefined)).toBe('{"a":1,"nested":{"keep":"yes"}}');
    expect(stableStringify([1, undefined, 2])).toBe('[1,null,2]');
  });
});

describe('createToastController', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows toast and hides it after 2200ms, resetting timer on repeat calls', () => {
    const el = document.createElement('span');
    const toast = createToastController(el);

    toast.show('Сохранено!', 'success');
    expect(el.textContent).toBe('Сохранено!');
    expect(el.className).toBe('toast visible success');

    vi.advanceTimersByTime(1500);
    expect(el.classList.contains('visible')).toBe(true);

    toast.show('Ошибка', 'error');
    expect(el.textContent).toBe('Ошибка');
    expect(el.className).toBe('toast visible error');

    vi.advanceTimersByTime(1500);
    expect(el.classList.contains('visible')).toBe(true);

    vi.advanceTimersByTime(700);
    expect(el.classList.contains('visible')).toBe(false);
  });
});

describe('createAutoSaveController', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('does nothing before markInitialized is called', () => {
    const current = makeSettings({ geminiApiKey: 'AIza-draft' });
    const save = vi.fn(async (p: Partial<ExtensionSettings>) =>
      sanitizeSettings({ ...DEFAULT_SETTINGS, ...p }),
    );
    const apply = vi.fn();
    const showToast = vi.fn();

    const ctrl = createAutoSaveController({
      collect: () => current,
      apply,
      showToast,
      save,
    });

    ctrl.schedule();
    vi.advanceTimersByTime(1000);
    ctrl.flush('Saved');

    expect(save).not.toHaveBeenCalled();
    expect(showToast).not.toHaveBeenCalled();
  });

  it('debounces rapid schedule() calls into a single save after 200ms', async () => {
    let current = makeSettings();
    const save = vi.fn(async (p: Partial<ExtensionSettings>) =>
      sanitizeSettings({ ...DEFAULT_SETTINGS, ...p }),
    );
    const apply = vi.fn();
    const showToast = vi.fn();

    const ctrl = createAutoSaveController({
      collect: () => current,
      apply,
      showToast,
      save,
    });
    ctrl.markInitialized(current);

    current = makeSettings({ geminiApiKey: 'A' });
    ctrl.schedule();
    vi.advanceTimersByTime(100);

    current = makeSettings({ geminiApiKey: 'AIza-final' });
    ctrl.schedule();
    vi.advanceTimersByTime(199);
    expect(save).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    await vi.runAllTimersAsync();

    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({ geminiApiKey: 'AIza-final' }),
    );
  });

  it('suppresses redundant save when serialized settings match lastSelfSavedJson', async () => {
    let current = makeSettings({ geminiModel: 'gemini-3.5-flash-lite' });
    const save = vi.fn(async (p: Partial<ExtensionSettings>) =>
      sanitizeSettings({ ...DEFAULT_SETTINGS, ...p }),
    );
    const apply = vi.fn();
    const showToast = vi.fn();

    const ctrl = createAutoSaveController({
      collect: () => current,
      apply,
      showToast,
      save,
    });
    ctrl.markInitialized(current);

    // Unchanged state — flush must not hit storage, but should still honor explicit toast
    ctrl.flush('Промпт сброшен');
    expect(save).not.toHaveBeenCalled();
    expect(showToast).toHaveBeenCalledWith('Промпт сброшен', 'success');

    // Change state, flush once, then flush again with identical settings
    current = makeSettings({ geminiModel: 'gemini-4-hydrogen' });
    ctrl.flush();
    await Promise.resolve();
    expect(save).toHaveBeenCalledTimes(1);

    ctrl.flush();
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('suppresses self-echo in handleExternalStorageChange and applies genuine external updates', async () => {
    let current = makeSettings({ provider: 'gemini', stealthMode: false });
    const save = vi.fn(async (p: Partial<ExtensionSettings>) =>
      sanitizeSettings({ ...DEFAULT_SETTINGS, ...p }),
    );
    const apply = vi.fn((next: ExtensionSettings) => {
      current = next;
    });
    const showToast = vi.fn();

    const ctrl = createAutoSaveController({
      collect: () => current,
      apply,
      showToast,
      save,
    });
    ctrl.markInitialized(current);

    // Trigger a self-save and simulate storage.onChanged firing back with the same data
    current = makeSettings({ provider: 'gemini', geminiApiKey: 'AIza-key' });
    ctrl.flush();
    // Reversed key order to prove key-order invariance suppresses self-echo
    const echoedPayload = Object.fromEntries(
      Object.entries(current).reverse(),
    );
    ctrl.handleExternalStorageChange(echoedPayload);
    expect(apply).not.toHaveBeenCalled();
    await Promise.resolve();

    // Genuine external update 1: Alt+S toggles stealthMode on the page
    const altSUpdate = {
      ...current,
      stealthMode: true,
      widgetTheme: 'blend', // legacy field must be stripped by sanitizeSettings
    };
    ctrl.handleExternalStorageChange(altSUpdate);

    expect(apply).toHaveBeenCalledTimes(1);
    const appliedStealth = apply.mock.calls[0][0] as ExtensionSettings;
    expect(appliedStealth.stealthMode).toBe(true);
    expect('widgetTheme' in appliedStealth).toBe(false);

    // Genuine external update 2: Alt+A cycles provider to claude
    const altAUpdate = { ...appliedStealth, provider: 'claude' };
    ctrl.handleExternalStorageChange(altAUpdate);

    expect(apply).toHaveBeenCalledTimes(2);
    expect((apply.mock.calls[1][0] as ExtensionSettings).provider).toBe('claude');

    // Duplicate delivery of the exact same external payload is ignored
    ctrl.handleExternalStorageChange(altAUpdate);
    expect(apply).toHaveBeenCalledTimes(2);
  });

  it('cancels a pending debounced save when an external storage update arrives', async () => {
    let current = makeSettings({ stealthMode: false });
    const save = vi.fn(async (p: Partial<ExtensionSettings>) =>
      sanitizeSettings({ ...DEFAULT_SETTINGS, ...p }),
    );
    const apply = vi.fn((next: ExtensionSettings) => {
      current = next;
    });
    const showToast = vi.fn();

    const ctrl = createAutoSaveController({
      collect: () => current,
      apply,
      showToast,
      save,
    });
    ctrl.markInitialized(current);

    current = makeSettings({ geminiApiKey: 'typing...' });
    ctrl.schedule();
    vi.advanceTimersByTime(100);

    ctrl.handleExternalStorageChange(makeSettings({ stealthMode: true }));
    vi.advanceTimersByTime(500);

    expect(apply).toHaveBeenCalledTimes(1);
    expect(save).not.toHaveBeenCalled();
  });

  it('handles explicit submit saves and error recovery cleanly', async () => {
    const current = makeSettings({ claudeApiKey: 'sk-ant-1' });
    const saveBtn = document.createElement('button');
    const apply = vi.fn();
    const showToast = vi.fn();
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const save = vi
      .fn<(p: Partial<ExtensionSettings>) => Promise<ExtensionSettings>>()
      .mockRejectedValueOnce(new Error('quota'))
      .mockImplementationOnce(async (p) =>
        sanitizeSettings({ ...DEFAULT_SETTINGS, ...p }),
      );

    const ctrl = createAutoSaveController({
      collect: () => current,
      apply,
      showToast,
      save,
    });
    ctrl.markInitialized(current);

    await ctrl.saveExplicit(saveBtn);
    expect(saveBtn.disabled).toBe(false);
    expect(showToast).toHaveBeenCalledWith('Ошибка сохранения', 'error');

    // Because lastSelfSavedJson was cleared on failure, a follow-up flush retries
    ctrl.flush('Сохранено повторно');
    await Promise.resolve();
    expect(save).toHaveBeenCalledTimes(2);
    expect(showToast).toHaveBeenCalledWith('Сохранено повторно', 'success');

    errorSpy.mockRestore();
  });

  it('sends only changed fields (diff patch) so concurrent external toggles are not overwritten', async () => {
    let storageState = makeSettings({
      provider: 'gemini',
      geminiModel: 'gemini-3.5-flash-lite',
      stealthMode: false,
    });
    let current = { ...storageState };

    let resolvePopupSave!: (value: ExtensionSettings) => void;
    const save = vi.fn((patch: Partial<ExtensionSettings>) => {
      return new Promise<ExtensionSettings>((resolve) => {
        resolvePopupSave = () => {
          // Simulate merging patch onto latest storage (after Alt+S already flipped stealthMode!)
          storageState = sanitizeSettings({ ...storageState, ...patch });
          resolve(storageState);
        };
      });
    });

    const apply = vi.fn((next: ExtensionSettings) => {
      current = next;
    });
    const showToast = vi.fn();

    const ctrl = createAutoSaveController({
      collect: () => current,
      apply,
      showToast,
      save,
    });
    ctrl.markInitialized(current);

    // User edits only geminiModel in popup
    current = { ...current, geminiModel: 'gemini-4-hydrogen' };
    ctrl.flush();

    // Verify only the changed key was sent — NOT stealthMode
    expect(save).toHaveBeenCalledWith({ geminiModel: 'gemini-4-hydrogen' });
    expect(diffSettings(storageState, current)).toEqual({
      geminiModel: 'gemini-4-hydrogen',
    });

    // External Alt+S arrives while popup save is still in flight
    storageState = { ...storageState, stealthMode: true };
    ctrl.handleExternalStorageChange(storageState);
    expect(current.stealthMode).toBe(true);

    // In-flight popup save commits onto latest storage: both changes survive!
    resolvePopupSave(storageState);
    await Promise.resolve();
    expect(storageState.stealthMode).toBe(true);
    expect(storageState.geminiModel).toBe('gemini-4-hydrogen');
  });
});

describe('popup DOM & state integration with index.html', () => {
  beforeEach(() => {
    const html = readFileSync(
      resolve(__dirname, '../entrypoints/popup/index.html'),
      'utf8',
    );
    const bodyMatch = html.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
    // Load only <body> markup without <script> so happy-dom does not attempt external resource fetches
    document.body.innerHTML = (bodyMatch ? bodyMatch[1] : html).replace(
      /<script[^>]*>[\s\S]*?<\/script>/gi,
      '',
    );
  });

  it('resolves all expected elements from popup index.html without missing IDs', () => {
    const els = getPopupElements();
    expect(els.tabButtons).toHaveLength(2);
    expect(els.tabPanels).toHaveLength(2);
    expect(els.providerSections).toHaveLength(4);
    expect(els.presetButtons).toHaveLength(5);
    expect(els.toggleButtons).toHaveLength(4);
  });

  it('applies, syncs, and collects settings cleanly while clearing ghost screenshotAsk', () => {
    const els = getPopupElements();
    const state = createInitialPopupState();
    const syncProfiles = (): void => {
      renderProfileSelect(els, state);
      syncTextareaFromActiveProfile(els, state);
    };

    const initial = makeSettings({
      provider: 'gemini',
      autoAsk: true,
      screenshotAsk: true,
      includeImages: true,
      providerIncludeImages: { opencode: false },
      stealthMode: true,
      stealthDotDuration: 3000,
    });

    applySettingsToForm(els, state, initial, syncProfiles);
    expect(els.screenshotAskRow.hidden).toBe(false);
    expect(els.screenshotAskCheckbox.disabled).toBe(false);
    expect(els.screenshotAskCheckbox.checked).toBe(true);
    expect(els.stealthDotDurationField.hidden).toBe(false);

    // Switching to opencode (which has includeImages=false) disables and clears screenshotAsk
    els.providerSelect.value = 'opencode';
    syncProviderVisibility(els, state, 'opencode');
    expect(els.includeImagesCheckbox.checked).toBe(false);
    expect(els.screenshotAskCheckbox.disabled).toBe(true);
    expect(els.screenshotAskCheckbox.checked).toBe(false);
    expect(els.keepSessionRow.hidden).toBe(false);

    // Turning autoAsk off hides and clears screenshotAsk as well
    els.includeImagesCheckbox.checked = true;
    syncScreenshotAskState(els);
    els.screenshotAskCheckbox.checked = true;
    els.autoAskCheckbox.checked = false;
    syncScreenshotAskState(els);
    expect(els.screenshotAskRow.hidden).toBe(true);
    expect(els.screenshotAskHint.hidden).toBe(true);
    expect(els.screenshotAskCheckbox.checked).toBe(false);

    const collected = collectSettingsFromForm(els, state, () =>
      persistCurrentTextareaToState(els, state),
    );
    expect(collected.provider).toBe('opencode');
    expect(collected.autoAsk).toBe(false);
    expect(collected.screenshotAsk).toBe(false);
    expect(collected.stealthDotDuration).toBe(3000);
  });
});
