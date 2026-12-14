import { t } from '../i18n.js';

const DIGITS_BASE = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'];

// Varsayılan QWERTY sırası (32 tuşlu 8x4 dengeli matris ile tam uyumlu)
const LETTERS_QWERTY = [
  'q', 'w', 'e', 'r', 't', 'y', 'u', 'ı',
  'o', 'p', 'ğ', 'ü', 'a', 's', 'd', 'f',
  'g', 'h', 'j', 'k', 'l', 'ş', 'i', 'z',
  'x', 'c', 'v', 'b', 'n', 'm', 'ö', 'ç',
];

const SYMBOLS_BASE = [
  '!', '@', '#', '$', '%', '^', '&', '*',
  '(', ')', '-', '_', '+', '=', '[', ']',
  '{', '}', ';', ':', "'", '"', ',', '.',
  '<', '>', '/', '?', '\\', '|', '~', '`',
];

function getSecureRandomInt(maxExclusive) {
  if (maxExclusive <= 1) return 0;
  const maxUint32 = 0xffffffff;
  const limit = maxUint32 - ((maxUint32 + 1) % maxExclusive);
  const buf = new Uint32Array(1);
  while (true) {
    window.crypto.getRandomValues(buf);
    if (buf[0] <= limit) {
      return buf[0] % maxExclusive;
    }
  }
}

function cryptoFisherYatesShuffle(items) {
  const arr = items.slice();
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = getSecureRandomInt(i + 1);
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

/**
 * Windows CMD siyah-beyaz temalı, varsayılan QWERTY düzenine sahip ve isteğe bağlı
 * kriptografik karıştırma (shuffled / paranoid) sunan anti-keylogger sanal klavye.
 */
export class SecureVirtualKeyboard {
  /**
   * @param {{
   *   mountEl?: HTMLElement,
   *   antiKeylogger: import('../security/antiKeylogger.js').AntiKeyloggerGuard,
   *   layoutMode?: 'qwerty' | 'shuffled',
   *   onLockChange?: (locked: boolean) => void,
   *   onLayoutChange?: (layoutMode: 'qwerty' | 'shuffled') => void,
   *   onParanoidChange?: (enabled: boolean) => void,
   *   onVisibilityChange?: (visible: boolean, targetEl: HTMLElement | null) => void,
   * }} options
   */
  constructor({
    mountEl,
    antiKeylogger,
    layoutMode = 'qwerty',
    onLockChange,
    onLayoutChange,
    onParanoidChange,
    onVisibilityChange,
  } = {}) {
    this.mountEl = mountEl || document.body;
    this.antiKeylogger = antiKeylogger;
    this.onLockChange = onLockChange || (() => {});
    this.onLayoutChange = onLayoutChange || (() => {});
    this.onParanoidChange = onParanoidChange || (() => {});
    this.onVisibilityChange = onVisibilityChange || (() => {});

    this.visible = false;
    this.activeTargetEl = null;
    this.shiftEnabled = false;
    this.symbolMode = false;
    this.layoutMode = layoutMode === 'shuffled' ? 'shuffled' : 'qwerty';
    this.paranoidShuffle = false;

    this.currentDigits = DIGITS_BASE.slice();
    this.currentLetters = LETTERS_QWERTY.slice();
    this.currentSymbols = SYMBOLS_BASE.slice();

    if (this.layoutMode === 'shuffled') {
      this._randomizePools();
    }

    this.digitButtons = [];
    this.mainButtons = [];
    this.customPosition = null;
    this._isDragging = false;
    this._dragPointerId = null;
    this._dragOffsetX = 0;
    this._dragOffsetY = 0;

    this._onDocumentPointerDown = this._handleDocumentPointerDown.bind(this);
    this._onWindowKeyDown = this._handleWindowKeyDown.bind(this);
    this._onWindowResize = this._handleWindowResize.bind(this);
    this._onFullscreenChange = this._syncHostMount.bind(this);
    this._onDragMove = this._handleDragMove.bind(this);
    this._onDragEnd = this._handleDragEnd.bind(this);

    this._buildDom();
    this.refreshTranslations();
    this._renderKeyLabels();
  }

  _randomizePools() {
    this.currentDigits = cryptoFisherYatesShuffle(DIGITS_BASE);
    this.currentLetters = cryptoFisherYatesShuffle(LETTERS_QWERTY);
    this.currentSymbols = cryptoFisherYatesShuffle(SYMBOLS_BASE);
  }

  _resetQwertyPools() {
    this.currentDigits = DIGITS_BASE.slice();
    this.currentLetters = LETTERS_QWERTY.slice();
    this.currentSymbols = SYMBOLS_BASE.slice();
  }

  _buildDom() {
    const root = document.createElement('section');
    root.id = 'secureVirtualKeyboard';
    root.className = 'sk-dock hidden';
    root.setAttribute('role', 'region');
    root.setAttribute('aria-label', t('skTitle'));

    // Üst bilgi, sürükleme tutamacı ve RAM önizleme satırı
    const header = document.createElement('div');
    header.className = 'sk-header';

    const targetWrap = document.createElement('div');
    targetWrap.className = 'sk-target-wrap';

    this.dragGripEl = document.createElement('span');
    this.dragGripEl.className = 'sk-drag-grip';
    this.dragGripEl.setAttribute('aria-hidden', 'true');
    this.dragGripEl.textContent = '⋮⋮';

    this.targetLabelEl = document.createElement('span');
    this.targetLabelEl.className = 'sk-target-badge';

    this.ramPreviewEl = document.createElement('span');
    this.ramPreviewEl.className = 'sk-ram-preview';
    this.ramPreviewEl.textContent = 'BOŞ [0B]';

    targetWrap.appendChild(this.dragGripEl);
    targetWrap.appendChild(this.targetLabelEl);
    targetWrap.appendChild(this.ramPreviewEl);

    const headerBtns = document.createElement('div');
    headerBtns.className = 'sk-header-actions';

    this.pasteBtn = this._createHeaderButton('sk-ctrl-btn');
    this.layoutToggleBtn = this._createHeaderButton('sk-ctrl-btn');
    this.shuffleBtn = this._createHeaderButton('sk-ctrl-btn');
    this.closeBtn = this._createHeaderButton('sk-ctrl-btn sk-close-btn');

    headerBtns.appendChild(this.pasteBtn);
    headerBtns.appendChild(this.layoutToggleBtn);
    headerBtns.appendChild(this.shuffleBtn);
    headerBtns.appendChild(this.closeBtn);

    header.appendChild(targetWrap);
    header.appendChild(headerBtns);
    this.headerEl = header;

    // Güvenlik anahtarları satırı
    const togglesRow = document.createElement('div');
    togglesRow.className = 'sk-toggles-row';

    const lockLabel = document.createElement('label');
    lockLabel.className = 'sk-toggle-item';
    this.virtualOnlyCheckbox = document.createElement('input');
    this.virtualOnlyCheckbox.type = 'checkbox';
    this.virtualOnlyCheckbox.id = 'skVirtualOnlyCheckbox';
    this.lockLabelTextEl = document.createElement('span');
    lockLabel.appendChild(this.virtualOnlyCheckbox);
    lockLabel.appendChild(this.lockLabelTextEl);

    const paranoidLabel = document.createElement('label');
    paranoidLabel.className = 'sk-toggle-item';
    this.paranoidCheckbox = document.createElement('input');
    this.paranoidCheckbox.type = 'checkbox';
    this.paranoidCheckbox.id = 'skParanoidShuffleCheckbox';
    this.paranoidLabelTextEl = document.createElement('span');
    paranoidLabel.appendChild(this.paranoidCheckbox);
    paranoidLabel.appendChild(this.paranoidLabelTextEl);

    togglesRow.appendChild(lockLabel);
    togglesRow.appendChild(paranoidLabel);

    // Rakam sırası (10 sütun)
    const digitsGrid = document.createElement('div');
    digitsGrid.className = 'sk-digits-grid';
    for (let i = 0; i < DIGITS_BASE.length; i += 1) {
      const btn = this._createStealthKeyButton('sk-key sk-key-digit');
      btn.dataset.slotType = 'digit';
      btn.dataset.slotIndex = String(i);
      this.digitButtons.push(btn);
      digitsGrid.appendChild(btn);
    }

    // Harf / Sembol matrisi (8x4 = 32 tuş)
    const mainGrid = document.createElement('div');
    mainGrid.className = 'sk-main-grid';
    for (let i = 0; i < LETTERS_QWERTY.length; i += 1) {
      const btn = this._createStealthKeyButton('sk-key');
      btn.dataset.slotType = 'main';
      btn.dataset.slotIndex = String(i);
      this.mainButtons.push(btn);
      mainGrid.appendChild(btn);
    }

    // Alt kontrol sırası
    const actionRow = document.createElement('div');
    actionRow.className = 'sk-actions-grid';

    this.shiftBtn = this._createActionButton('', 'shift');
    this.symbolBtn = this._createActionButton('', 'symbol');
    this.spaceBtn = this._createActionButton('', 'space', 'sk-key sk-key-action sk-key-space');
    this.backspaceBtn = this._createActionButton('', 'backspace');
    this.clearBtn = this._createActionButton('', 'clear');
    this.submitBtn = this._createActionButton('', 'submit', 'sk-key sk-key-action sk-key-submit');

    actionRow.appendChild(this.shiftBtn);
    actionRow.appendChild(this.symbolBtn);
    actionRow.appendChild(this.spaceBtn);
    actionRow.appendChild(this.backspaceBtn);
    actionRow.appendChild(this.clearBtn);
    actionRow.appendChild(this.submitBtn);

    root.appendChild(header);
    root.appendChild(togglesRow);
    root.appendChild(digitsGrid);
    root.appendChild(mainGrid);
    root.appendChild(actionRow);

    this.mountEl.appendChild(root);
    this.rootEl = root;

    this._bindEvents();
  }

  _createHeaderButton(className) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.tabIndex = -1;
    btn.className = className;
    btn.addEventListener('mousedown', (event) => {
      if (event.cancelable) event.preventDefault();
    });
    return btn;
  }

  _createStealthKeyButton(className) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.tabIndex = -1;
    btn.className = className;
    btn.addEventListener('mousedown', (event) => {
      if (event.cancelable) event.preventDefault();
    });
    return btn;
  }

  _createActionButton(label, actionName, className = 'sk-key sk-key-action') {
    const btn = this._createStealthKeyButton(className);
    btn.textContent = label;
    btn.dataset.action = actionName;
    return btn;
  }

  _applyClampedPosition(rawLeft, rawTop) {
    if (!this.rootEl) return;
    const margin = 8;
    const vw = document.documentElement.clientWidth || window.innerWidth || 360;
    const vh = document.documentElement.clientHeight || window.innerHeight || 640;
    const rect = this.rootEl.getBoundingClientRect();
    const width = Math.min(rect.width || this.rootEl.offsetWidth || 320, Math.max(0, vw - margin * 2));
    const height = Math.min(rect.height || this.rootEl.offsetHeight || 260, Math.max(0, vh - margin * 2));
    const maxLeft = Math.max(margin, vw - width - margin);
    const maxTop = Math.max(margin, vh - height - margin);
    const left = Math.round(Math.min(maxLeft, Math.max(margin, rawLeft)));
    const top = Math.round(Math.min(maxTop, Math.max(margin, rawTop)));
    this.customPosition = { left, top };
    this.rootEl.classList.add('is-floating');
    this.rootEl.style.left = `${left}px`;
    this.rootEl.style.top = `${top}px`;
  }

  resetPosition() {
    this.customPosition = null;
    if (!this.rootEl) return;
    this.rootEl.classList.remove('is-floating', 'is-dragging');
    this.rootEl.style.left = '';
    this.rootEl.style.top = '';
  }

  _getHostMount() {
    const fsEl = document.fullscreenElement || document.webkitFullscreenElement || null;
    if (fsEl && fsEl instanceof Element) {
      return fsEl;
    }
    return this.mountEl;
  }

  _syncHostMount() {
    if (!this.rootEl) return;
    const targetHost = this.visible ? this._getHostMount() : this.mountEl;
    if (targetHost && this.rootEl.parentNode !== targetHost) {
      targetHost.appendChild(this.rootEl);
    }
    if (this.visible && this.customPosition) {
      this._applyClampedPosition(this.customPosition.left, this.customPosition.top);
    }
  }

  _handleWindowResize() {
    if (this.visible && this.customPosition) {
      this._applyClampedPosition(this.customPosition.left, this.customPosition.top);
    }
  }

  _handleDragMove(event) {
    if (!this._isDragging) return;
    if (this._dragPointerId !== null && event.pointerId !== undefined && event.pointerId !== this._dragPointerId) {
      return;
    }
    if (!this._dragMoved) {
      const dx = Math.abs((event.clientX ?? 0) - (this._dragStartX ?? 0));
      const dy = Math.abs((event.clientY ?? 0) - (this._dragStartY ?? 0));
      if (dx < 3 && dy < 3) {
        return;
      }
      this._dragMoved = true;
      this.rootEl?.classList.add('is-floating', 'is-dragging');
    }
    if (event.cancelable) event.preventDefault();
    this._applyClampedPosition(event.clientX - this._dragOffsetX, event.clientY - this._dragOffsetY);
  }

  _handleDragEnd(event) {
    if (!this._isDragging) return;
    if (
      this._dragPointerId !== null &&
      event &&
      event.pointerId !== undefined &&
      event.pointerId !== this._dragPointerId
    ) {
      return;
    }
    this._isDragging = false;
    this._dragMoved = false;
    this._dragPointerId = null;
    this.rootEl?.classList.remove('is-dragging');
  }

  _handleDocumentPointerDown(event) {
    if (!this.visible) return;
    const target = event.target;
    if (!(target instanceof Element)) return;
    if (this.rootEl.contains(target)) return;
    if (target.closest('[data-anti-keylogger="true"]')) return;
    if (target.closest('[data-keyboard-toggle="true"]')) return;
    this.hide();
  }

  _handleWindowKeyDown(event) {
    if (!this.visible) return;
    if (event.key === 'Escape') {
      if (event.cancelable) event.preventDefault();
      this.hide();
    }
  }

  _bindEvents() {
    this.rootEl.addEventListener('mousedown', (event) => {
      const target = event.target;
      if (target instanceof Element && !target.closest('input, label, button, select')) {
        if (event.cancelable) event.preventDefault();
      }
    });

    const startDrag = (event) => {
      const target = event.target;
      if (target instanceof Element && target.closest('button, input, label, a, select')) {
        return;
      }
      if (event.pointerType === 'mouse' && event.button !== 0) {
        return;
      }
      if (event.cancelable) event.preventDefault();

      const rect = this.rootEl.getBoundingClientRect();
      this._isDragging = true;
      this._dragMoved = false;
      this._dragStartX = event.clientX;
      this._dragStartY = event.clientY;
      this._dragPointerId = event.pointerId ?? null;
      this._dragOffsetX = event.clientX - rect.left;
      this._dragOffsetY = event.clientY - rect.top;
    };

    this.rootEl.addEventListener('pointerdown', startDrag);

    this.headerEl.addEventListener('dblclick', (event) => {
      const target = event.target;
      if (target instanceof Element && target.closest('button, input, label, a, select')) {
        return;
      }
      this.resetPosition();
    });

    window.addEventListener('pointermove', this._onDragMove, { passive: false });
    window.addEventListener('pointerup', this._onDragEnd);
    window.addEventListener('pointercancel', this._onDragEnd);
    window.addEventListener('blur', this._onDragEnd);
    window.addEventListener('resize', this._onWindowResize);
    document.addEventListener('fullscreenchange', this._onFullscreenChange);
    document.addEventListener('webkitfullscreenchange', this._onFullscreenChange);

    document.addEventListener('pointerdown', this._onDocumentPointerDown, true);
    window.addEventListener('keydown', this._onWindowKeyDown, true);

    this.pasteBtn.addEventListener('click', async () => {
      if (!this.activeTargetEl) return;
      try {
        if (navigator.clipboard && typeof navigator.clipboard.readText === 'function') {
          const clipText = await navigator.clipboard.readText();
          if (clipText) {
            this.antiKeylogger.pasteIntoField(this.activeTargetEl, clipText);
            this.syncFromBuffer();
          }
        }
      } catch {
        // Pano izni yoksa sessizce yoksay
      }
    });

    this.layoutToggleBtn.addEventListener('click', () => {
      const next = this.layoutMode === 'qwerty' ? 'shuffled' : 'qwerty';
      this.setLayoutMode(next);
    });

    this.shuffleBtn.addEventListener('click', () => {
      if (this.layoutMode !== 'shuffled') {
        this.setLayoutMode('shuffled');
      } else {
        this.shuffleLayout();
      }
    });

    this.closeBtn.addEventListener('click', () => {
      this.hide();
    });

    this.virtualOnlyCheckbox.addEventListener('change', () => {
      const locked = this.virtualOnlyCheckbox.checked;
      this.antiKeylogger?.setVirtualOnlyLock(locked);
      this.onLockChange(locked);
    });

    this.paranoidCheckbox.addEventListener('change', () => {
      this.setParanoidShuffle(this.paranoidCheckbox.checked);
    });

    this.rootEl.addEventListener('click', (event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const keyBtn = target.closest('button.sk-key');
      if (!keyBtn) return;

      const action = keyBtn.dataset.action;
      if (action) {
        this._handleActionKey(action);
        return;
      }

      const charVal = keyBtn.dataset.charValue;
      if (charVal) {
        this._handleCharKey(charVal);
      }
    });
  }

  _handleCharKey(charVal) {
    if (!this.activeTargetEl) return;
    this.antiKeylogger.appendChar(this.activeTargetEl, charVal);
    this.syncFromBuffer();

    if (this.paranoidShuffle) {
      this.shuffleLayout();
    }
  }

  _handleActionKey(action) {
    switch (action) {
      case 'shift':
        this.shiftEnabled = !this.shiftEnabled;
        if (this.shiftEnabled) {
          this.symbolMode = false;
        }
        this._renderKeyLabels();
        break;
      case 'symbol':
        this.symbolMode = !this.symbolMode;
        this._renderKeyLabels();
        break;
      case 'space':
        if (this.activeTargetEl) {
          this.antiKeylogger.appendChar(this.activeTargetEl, ' ');
          this.syncFromBuffer();
          if (this.paranoidShuffle) {
            this.shuffleLayout();
          }
        }
        break;
      case 'backspace':
        if (this.activeTargetEl) {
          this.antiKeylogger.backspace(this.activeTargetEl);
          this.syncFromBuffer();
        }
        break;
      case 'clear':
        if (this.activeTargetEl) {
          this.antiKeylogger.clearField(this.activeTargetEl);
          this.syncFromBuffer();
        }
        break;
      case 'submit':
        if (this.activeTargetEl) {
          const target = this.activeTargetEl;
          this.hide();
          this.antiKeylogger.submitField(target);
        }
        break;
      default:
        break;
    }
  }

  getLayoutMode() {
    return this.layoutMode;
  }

  setLayoutMode(mode) {
    const normalized = mode === 'shuffled' ? 'shuffled' : 'qwerty';
    this.layoutMode = normalized;
    if (normalized === 'shuffled') {
      this._randomizePools();
    } else {
      this._resetQwertyPools();
    }
    this.refreshTranslations();
    this._renderKeyLabels();
    this.onLayoutChange(normalized);
  }

  isParanoidShuffle() {
    return this.paranoidShuffle;
  }

  setParanoidShuffle(enabled) {
    const next = Boolean(enabled);
    this.paranoidShuffle = next;
    if (this.paranoidCheckbox) {
      this.paranoidCheckbox.checked = next;
    }
    if (next) {
      if (this.layoutMode !== 'shuffled') {
        this.layoutMode = 'shuffled';
        this.onLayoutChange('shuffled');
      }
      this.shuffleLayout();
      this.refreshTranslations();
    }
    this.onParanoidChange(next);
  }

  shuffleLayout() {
    this._randomizePools();
    this._renderKeyLabels();
  }

  refreshTranslations() {
    if (!this.rootEl) return;
    this.rootEl.setAttribute('aria-label', t('skTitle'));
    if (this.headerEl) {
      this.headerEl.title = t('skDragHint');
    }
    this.pasteBtn.textContent = t('skBtnPaste');
    this.layoutToggleBtn.textContent =
      this.layoutMode === 'shuffled' ? t('skLayoutShuffled') : t('skLayoutQwerty');
    this.layoutToggleBtn.classList.toggle('is-mode-on', this.layoutMode === 'shuffled');
    this.shuffleBtn.textContent = t('skBtnShuffle');
    this.closeBtn.textContent = t('skBtnClose');
    this.closeBtn.setAttribute('aria-label', t('skBtnClose'));
    this.lockLabelTextEl.textContent = t('skVirtualOnlyLabel');
    this.paranoidLabelTextEl.textContent = t('skParanoidLabel');
    this.shiftBtn.textContent = t('skShift');
    this.symbolBtn.textContent = t('skSymbol');
    this.spaceBtn.textContent = t('skSpace');
    this.backspaceBtn.textContent = t('skBackspace');
    this.clearBtn.textContent = t('skClear');
    this.submitBtn.textContent = t('skSubmit');

    if (this.activeTargetEl) {
      this.syncFromBuffer();
    } else {
      this.targetLabelEl.textContent = `${t('skTargetPrefix')}: ${t('skTargetNone')}`;
    }
  }

  _renderKeyLabels() {
    for (let i = 0; i < this.digitButtons.length; i += 1) {
      const digit = this.currentDigits[i];
      const btn = this.digitButtons[i];
      btn.textContent = digit;
      btn.dataset.charValue = digit;
    }

    const activePool = this.symbolMode ? this.currentSymbols : this.currentLetters;
    for (let i = 0; i < this.mainButtons.length; i += 1) {
      let ch = activePool[i];
      if (!this.symbolMode && this.shiftEnabled) {
        ch = ch.toLocaleUpperCase('tr-TR');
      }
      const btn = this.mainButtons[i];
      btn.textContent = ch;
      btn.dataset.charValue = ch;
    }

    this.shiftBtn.classList.toggle('is-mode-on', this.shiftEnabled && !this.symbolMode);
    this.symbolBtn.classList.toggle('is-mode-on', this.symbolMode);
  }

  syncLockCheckbox(locked) {
    if (this.virtualOnlyCheckbox) {
      this.virtualOnlyCheckbox.checked = Boolean(locked);
    }
  }

  syncFromBuffer() {
    if (!this.activeTargetEl) return;
    const meta = this.antiKeylogger.getFieldMeta(this.activeTargetEl);
    if (!meta) return;

    this.targetLabelEl.textContent = `${t('skTargetPrefix')}: ${meta.label}`;
    this.ramPreviewEl.textContent = meta.preview;
    this.spaceBtn.disabled = !meta.allowSpace;
    this.pasteBtn.classList.toggle('hidden', !meta.allowPaste);
  }

  openFor(inputEl) {
    if (!inputEl || inputEl.disabled) return;
    const switchedTarget = this.activeTargetEl !== inputEl;
    this.activeTargetEl = inputEl;

    if (this.layoutMode === 'shuffled' || this.paranoidShuffle) {
      if (!this.visible || switchedTarget) {
        this._randomizePools();
      }
    } else {
      this._resetQwertyPools();
    }
    this._renderKeyLabels();

    const wasVisible = this.visible;
    this.visible = true;
    this._syncHostMount();
    this.antiKeylogger?.setVirtualKeyboardOpen(true);
    this.rootEl.classList.remove('hidden');
    document.body.classList.add('has-secure-keyboard');
    if (this.customPosition) {
      this._applyClampedPosition(this.customPosition.left, this.customPosition.top);
    }
    this.syncLockCheckbox(this.antiKeylogger.isVirtualOnlyLocked());
    this.refreshTranslations();
    this.syncFromBuffer();

    if (!wasVisible || switchedTarget) {
      this.onVisibilityChange(true, inputEl);
    }

    const inStageFullscreen = Boolean(
      document.fullscreenElement ||
        document.webkitFullscreenElement ||
        this.activeTargetEl.closest?.('.is-pseudo-fullscreen')
    );

    if (!this.customPosition && !inStageFullscreen) {
      window.requestAnimationFrame(() => {
        if (!this.activeTargetEl || !this.visible) return;
        if (typeof this.activeTargetEl.scrollIntoView === 'function') {
          this.activeTargetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
        window.requestAnimationFrame(() => {
          if (!this.activeTargetEl || !this.visible || !this.rootEl) return;
          const targetRect = this.activeTargetEl.getBoundingClientRect();
          const dockRect = this.rootEl.getBoundingClientRect();
          const overlap = targetRect.bottom - (dockRect.top - 12);
          if (overlap > 0 && typeof window.scrollBy === 'function') {
            window.scrollBy({ top: overlap, behavior: 'smooth' });
          }
        });
      });
    }
  }

  hide() {
    const wasVisible = this.visible;
    this._isDragging = false;
    this._dragPointerId = null;
    this.visible = false;
    this.activeTargetEl = null;
    this.rootEl.classList.remove('is-dragging');
    this.rootEl.classList.add('hidden');
    if (this.mountEl && this.rootEl.parentNode !== this.mountEl) {
      this.mountEl.appendChild(this.rootEl);
    }
    document.body.classList.remove('has-secure-keyboard');
    this.antiKeylogger?.setVirtualKeyboardOpen(false);
    this.antiKeylogger?.clearActiveField();
    if (wasVisible) {
      this.onVisibilityChange(false, null);
    }
  }

  isOpen() {
    return this.visible;
  }

  destroy() {
    this.hide();
    window.removeEventListener('pointermove', this._onDragMove);
    window.removeEventListener('pointerup', this._onDragEnd);
    window.removeEventListener('pointercancel', this._onDragEnd);
    window.removeEventListener('blur', this._onDragEnd);
    window.removeEventListener('resize', this._onWindowResize);
    document.removeEventListener('fullscreenchange', this._onFullscreenChange);
    document.removeEventListener('webkitfullscreenchange', this._onFullscreenChange);
    document.removeEventListener('pointerdown', this._onDocumentPointerDown, true);
    window.removeEventListener('keydown', this._onWindowKeyDown, true);
    if (this.rootEl && this.rootEl.parentNode) {
      this.rootEl.parentNode.removeChild(this.rootEl);
    }
  }
}
