import { buildQuestionPrompt } from '../../shared/prompt';
import { getEffectiveIncludeImages } from '../../shared/settings';
import { loadSettings, saveSettings } from '../../shared/storage';
import type { ExtensionSettings } from '../../shared/types';
import { findEssaySubparts, parseQuestionElement } from '../parser';
import { createAskController } from './askController';
import { buildQuestionCacheKey } from './cache';
import { copyTextToClipboard } from './messaging';
import {
  getActiveToolbarMeta,
  MODEL_PRESETS,
  type ModelPreset,
} from './presets';
import {
  ensureSettingsLoaded,
  getCachedSettings,
  getStealthMode,
  getWidgetsHidden,
  isQuestionMounted,
  markQuestionMounted,
  registerHostEntry,
  registerWidgetTrigger,
  setCachedSettings,
} from './registry';
import { createResultView, type ResultView } from './resultView';
import { WIDGET_STYLES } from './styles';

export interface WidgetAnchor {
  parent: Node;
  next: Node | null;
  scope: HTMLElement | null;
}

interface ModelDropdownController {
  wrap: HTMLSpanElement;
  setModelChip: (modelLabel: string) => void;
  close: () => void;
}

/**
 * Where to place widget hosts. For "detailed" questions with several answer
 * fields (otmultiessay) — one host under each answer block; otherwise a single
 * host below the whole formulation.
 */
export function resolveAnchors(queEl: HTMLElement): WidgetAnchor[] {
  const subparts = findEssaySubparts(queEl);
  if (subparts.length > 0) {
    const anchors: WidgetAnchor[] = [];
    for (const part of subparts) {
      const parent = part.block.parentElement;
      if (!parent) continue;
      anchors.push({
        parent,
        next: part.block.nextSibling,
        scope: part.block,
      });
    }
    if (anchors.length > 0) return anchors;
  }

  const formulation = queEl.querySelector('.formulation');
  const content = queEl.querySelector('.content');
  if (formulation && formulation.parentElement) {
    return [
      {
        parent: formulation.parentElement,
        next: formulation.nextSibling,
        scope: null,
      },
    ];
  }
  if (content) {
    return [{ parent: content, next: null, scope: null }];
  }
  return [{ parent: queEl, next: null, scope: null }];
}

function createModelDropdown(
  onSettingsUpdated: (settings: ExtensionSettings) => void,
): ModelDropdownController {
  const wrap = document.createElement('span');
  wrap.className = 'eh-meta-model-wrap';

  const menuBtn = document.createElement('button');
  menuBtn.type = 'button';
  menuBtn.className = 'eh-model-toggle';
  menuBtn.textContent = '▾';
  menuBtn.title = 'Переключить провайдера/модель без входа в расширение';
  menuBtn.setAttribute('aria-label', 'Пресеты модели');

  const menu = document.createElement('span');
  menu.className = 'eh-model-menu';
  menu.hidden = true;

  for (const preset of MODEL_PRESETS) {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'eh-model-menu-item';
    item.textContent = preset.word;
    item.dataset.provider = preset.provider;
    menu.appendChild(item);
  }
  wrap.append(menuBtn, menu);

  let presetSwitchBusy = false;

  const applyModelPreset = async (preset: ModelPreset): Promise<void> => {
    if (presetSwitchBusy) return;
    presetSwitchBusy = true;
    try {
      const next = await saveSettings({ provider: preset.provider });
      setCachedSettings(next);
      onSettingsUpdated(next);
    } catch {
      const fresh = await loadSettings().catch((err) => {
        console.warn('EDU-helper: не удалось перечитать настройки.', err);
        return null;
      });
      if (fresh) {
        setCachedSettings(fresh);
        onSettingsUpdated(fresh);
      }
    } finally {
      presetSwitchBusy = false;
    }
  };

  const close = (): void => {
    if (menu.hidden) return;
    menu.hidden = true;
    document.removeEventListener('click', onDocClick, true);
    document.removeEventListener('keydown', onEscKey, true);
    window.removeEventListener('scroll', onScrollClose, true);
  };

  const onScrollClose = (): void => {
    close();
  };

  const onDocClick = (event: MouseEvent): void => {
    if (!wrap.isConnected) {
      close();
      return;
    }
    // В Shadow DOM event.target ретаргетится на хост — проверяем composedPath.
    if (!event.composedPath().includes(wrap)) {
      close();
    }
  };

  const onEscKey = (event: KeyboardEvent): void => {
    if (!wrap.isConnected) {
      close();
      return;
    }
    if (event.key === 'Escape') {
      close();
    }
  };

  menuBtn.addEventListener('click', (event) => {
    event.stopPropagation();
    if (menu.hidden) {
      // fixed + координаты: меню не режется overflow:hidden у карточки.
      const rect = wrap.getBoundingClientRect();
      menu.style.top = `${rect.bottom + 2}px`;
      menu.style.left = `${Math.min(rect.left, window.innerWidth - 148)}px`;
      menu.hidden = false;
      document.addEventListener('click', onDocClick, true);
      document.addEventListener('keydown', onEscKey, true);
      window.addEventListener('scroll', onScrollClose, true);
    } else {
      close();
    }
  });

  menu.addEventListener('click', (event) => {
    const item = (event.target as HTMLElement).closest<HTMLButtonElement>(
      '.eh-model-menu-item',
    );
    if (!item) return;
    const preset = MODEL_PRESETS.find(
      (p) => p.provider === item.dataset.provider,
    );
    if (!preset) return;
    close();
    void applyModelPreset(preset);
  });

  const setModelChip = (modelLabel: string): void => {
    const modelChip = document.createElement('span');
    modelChip.className = 'eh-meta-chip';
    modelChip.textContent = modelLabel;
    modelChip.title = `Текущая модель: ${modelLabel}`;
    wrap.querySelector('.eh-meta-chip')?.remove();
    wrap.insertBefore(modelChip, menuBtn);
  };

  return { wrap, setModelChip, close };
}

function mountWidgetHost(
  queEl: HTMLElement,
  anchor: WidgetAnchor,
  anchorIndex: number,
  hidden: boolean,
): void {
  const host = document.createElement('div');
  const { parent, next, scope } = anchor;
  const cacheKey = buildQuestionCacheKey(queEl, scope, anchorIndex);

  if (!hidden && !getStealthMode() && !getWidgetsHidden()) {
    parent.insertBefore(host, next);
  }

  const shadow = host.attachShadow({ mode: 'closed' });

  const styleEl = document.createElement('style');
  styleEl.textContent = WIDGET_STYLES;
  shadow.appendChild(styleEl);

  const card = document.createElement('div');
  card.className = 'eh-card';

  const toolbar = document.createElement('div');
  toolbar.className = 'eh-toolbar';

  const brand = document.createElement('span');
  brand.className = 'eh-brand';
  brand.textContent = 'EDU-helper';
  toolbar.appendChild(brand);

  const actions = document.createElement('div');
  actions.className = 'eh-actions';

  const askBtn = document.createElement('button');
  askBtn.type = 'button';
  askBtn.className = 'eh-btn eh-btn-primary';
  askBtn.textContent = 'Спросить ИИ';

  const screenshotAskBtn = document.createElement('button');
  screenshotAskBtn.type = 'button';
  screenshotAskBtn.className = 'eh-btn eh-btn-primary';
  screenshotAskBtn.textContent = 'Спросить скриншотом';
  screenshotAskBtn.title =
    'Сразу сделать скриншот блока вопроса и отправить его в ИИ';

  const copyBtn = document.createElement('button');
  copyBtn.type = 'button';
  copyBtn.className = 'eh-btn';
  copyBtn.textContent = 'Копировать промпт';

  actions.append(askBtn, screenshotAskBtn, copyBtn);
  toolbar.appendChild(actions);

  const toolbarMeta = document.createElement('div');
  toolbarMeta.className = 'eh-toolbar-meta';
  toolbar.appendChild(toolbarMeta);

  const resultContainer = document.createElement('div');
  resultContainer.className = 'eh-result';
  resultContainer.hidden = true;

  card.append(toolbar, resultContainer);
  shadow.appendChild(card);

  let disposed = false;
  let copyResetTimer: number | undefined;

  const updateToolbarMeta = (settings: ExtensionSettings): void => {
    screenshotAskBtn.hidden = !getEffectiveIncludeImages(settings);

    const { modelLabel, profileName } = getActiveToolbarMeta(settings);
    toolbarMeta.replaceChildren();

    if (profileName) {
      const profileChip = document.createElement('span');
      profileChip.className = 'eh-meta-chip eh-meta-chip-profile';
      profileChip.textContent = profileName;
      profileChip.title = `Активный профиль предмета: ${profileName}`;
      toolbarMeta.appendChild(profileChip);
    }

    modelDropdown.setModelChip(modelLabel);
    toolbarMeta.appendChild(modelDropdown.wrap);
  };

  const modelDropdown = createModelDropdown(updateToolbarMeta);

  const setButtonsLoading = (
    loading: boolean,
    activeButton: 'ask' | 'screenshot' = 'ask',
  ): void => {
    askBtn.disabled = loading;
    screenshotAskBtn.disabled = loading;
    askBtn.textContent =
      loading && activeButton === 'ask' ? 'Думаю…' : 'Спросить ИИ';
    screenshotAskBtn.textContent =
      loading && activeButton === 'screenshot'
        ? 'Думаю…'
        : 'Спросить скриншотом';
  };

  let resultView!: ResultView;

  const askController = createAskController({
    queEl,
    host,
    scope,
    cacheKey,
    setButtonsLoading,
    onSettingsUpdated: updateToolbarMeta,
    getResultView: () => resultView,
  });

  resultView = createResultView({
    resultContainer,
    onAskDeep: () => {
      void askController.runAsk({ thinkingLevelOverride: 'HIGH' });
    },
    getTurns: askController.getTurns,
    getOrParseQuestion: askController.getOrParseQuestion,
    onFollowUpTurn: askController.appendFollowUpTurn,
  });

  const dispose = (): void => {
    disposed = true;
    modelDropdown.close();
    if (copyResetTimer !== undefined) {
      window.clearTimeout(copyResetTimer);
      copyResetTimer = undefined;
    }
    askController.dispose();
  };

  registerHostEntry({
    host,
    parent,
    next,
    applySettings: updateToolbarMeta,
    syncStealthDot: askController.syncStealthDot,
    scheduleAutoAsk: askController.scheduleAutoAsk,
    dispose,
  });

  const existingSettings = getCachedSettings();
  if (existingSettings) {
    updateToolbarMeta(existingSettings);
  } else {
    void ensureSettingsLoaded();
  }

  if (!askController.restoreCached()) {
    askController.scheduleAutoAsk();
  }

  askBtn.addEventListener('click', () => {
    void askController.runAsk();
  });

  screenshotAskBtn.addEventListener('click', () => {
    void askController.runAsk({ withScreenshot: true });
  });

  // Триггеры для Alt+1/Alt+2/Alt+3: работают и когда виджет отсоединён (стелс).
  registerWidgetTrigger({
    queEl,
    ask: () => {
      void askController.runAsk();
    },
    screenshot: () => {
      if (screenshotAskBtn.hidden) return;
      void askController.runAsk({ withScreenshot: true });
    },
    deep: () => {
      void askController.runAsk({ thinkingLevelOverride: 'HIGH' });
    },
  });

  copyBtn.addEventListener('click', async () => {
    try {
      const question = await parseQuestionElement(queEl, false, scope);
      const promptText = buildQuestionPrompt(question);
      await copyTextToClipboard(promptText);
      if (disposed) return;

      copyBtn.textContent = 'Скопировано!';
      if (copyResetTimer !== undefined) {
        window.clearTimeout(copyResetTimer);
      }
      copyResetTimer = window.setTimeout(() => {
        copyResetTimer = undefined;
        if (!disposed) {
          copyBtn.textContent = 'Копировать промпт';
        }
      }, 1800);
    } catch (err) {
      if (disposed) return;
      const msg = err instanceof Error ? err.message : String(err);
      resultView.renderError(`Не удалось скопировать промпт: ${msg}`);
    }
  });
}

/**
 * Mounts an isolated Shadow DOM EDU-helper widget below a Moodle `.que` question block.
 * Safe to call repeatedly on the same element (idempotent).
 * When `hidden` is true, builds the widget detached from the DOM until shown via Alt+E.
 */
export function mountQuestionWidget(queEl: HTMLElement, hidden = false): void {
  if (isQuestionMounted(queEl)) {
    return;
  }
  markQuestionMounted(queEl);

  const anchors = resolveAnchors(queEl);
  for (let i = 0; i < anchors.length; i += 1) {
    mountWidgetHost(queEl, anchors[i], i, hidden);
  }
}
