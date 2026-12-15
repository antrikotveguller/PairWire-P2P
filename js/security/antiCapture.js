import { t } from '../i18n.js';

function isMobileDevice() {
  const hasNav = typeof navigator !== 'undefined';
  const hasWin = typeof window !== 'undefined';
  const ua = hasNav && typeof navigator.userAgent === 'string' ? navigator.userAgent.toLowerCase() : '';
  const coarsePointer =
    hasWin &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(pointer: coarse)').matches;
  const isIpadDesktopUa =
    /macintosh/i.test(ua) &&
    hasNav &&
    typeof navigator.maxTouchPoints === 'number' &&
    navigator.maxTouchPoints > 1;
  return coarsePointer || isIpadDesktopUa || /android|iphone|ipad|ipod|mobile|tablet/i.test(ua);
}

function isDesktopEnvironment() {
  if (typeof window === 'undefined' || isMobileDevice()) return false;
  const screenWidth = window.screen ? window.screen.width : window.innerWidth;
  return screenWidth >= 900 && window.innerWidth >= 600;
}

function clearClipboardSilently() {
  try {
    if (
      typeof navigator !== 'undefined' &&
      navigator.clipboard &&
      typeof navigator.clipboard.writeText === 'function'
    ) {
      void navigator.clipboard.writeText('').catch(() => {});
    }
  } catch {
    // Pano erişimi kısıtlıysa sessizce yoksay
  }
}

function getCryptoJitter(maxOffset) {
  if (!window.crypto || !window.crypto.getRandomValues) return 0;
  const arr = window.crypto.getRandomValues(new Uint8Array(1));
  return (arr[0] % (maxOffset * 2 + 1)) - maxOffset;
}

const INACTIVITY_LOCK_MS = 3 * 60 * 1000; // 3 dakika hareketsizlik kilidi
const MAX_UNLOCK_ATTEMPTS = 3;

export async function hashPasswordVerifier(pin) {
  if (!window.crypto || !window.crypto.subtle) return '';
  const bytes = new TextEncoder().encode((pin || '').trim());
  const digest = await window.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export class AntiCaptureShield {
  /**
   * @param {{
   *   shellEl: HTMLElement,
   *   curtainEl: HTMLElement,
   *   curtainReasonEl: HTMLElement,
   *   resumeBtn: HTMLElement,
   *   autoLockEl: HTMLElement,
   *   autoLockForm: HTMLFormElement,
   *   autoLockInput: HTMLInputElement,
   *   autoLockErrorEl: HTMLElement,
   *   autoLockAttemptsEl: HTMLElement,
   *   watermarkCanvas: HTMLCanvasElement,
   *   isSessionActive: () => boolean,
   *   isCurtainEnabled?: () => boolean,
   *   isAutoLockEligible: () => boolean,
   *   onBurnSession: (reason: string) => void,
   *   onSecurityAlert: (msg: string, level?: string) => void,
   * }} options
   */
  constructor(options) {
    this.el = {
      shell: options.shellEl,
      curtain: options.curtainEl,
      curtainReason: options.curtainReasonEl,
      resumeBtn: options.resumeBtn,
      autoLock: options.autoLockEl,
      autoLockForm: options.autoLockForm,
      autoLockInput: options.autoLockInput,
      autoLockError: options.autoLockErrorEl,
      autoLockAttempts: options.autoLockAttemptsEl,
      autoLockBiometricBtn: options.autoLockBiometricBtn || null,
      watermarkCanvas: options.watermarkCanvas,
    };

    this.callbacks = {
      isSessionActive: options.isSessionActive || (() => false),
      isCurtainEnabled:
        options.isCurtainEnabled || options.isSessionActive || (() => true),
      isAutoLockEligible: options.isAutoLockEligible || (() => false),
      onBurnSession: options.onBurnSession || (() => {}),
      onSecurityAlert: options.onSecurityAlert || (() => {}),
      readAutoLockInput:
        options.readAutoLockInput || (() => (this.el.autoLockInput ? this.el.autoLockInput.value : '')),
      clearAutoLockInput:
        options.clearAutoLockInput ||
        (() => {
          if (this.el.autoLockInput) this.el.autoLockInput.value = '';
        }),
      isVirtualOnlyLocked: options.isVirtualOnlyLocked || (() => false),
      isBiometricAvailable: options.isBiometricAvailable || (() => false),
      onBiometricUnlock: options.onBiometricUnlock || null,
    };

    this.sessionId = 'BEKLENIYOR';
    this.curtainActive = false;
    this.curtainReasonKey = 'privacyCurtainText';
    this.curtainCustomReason = '';
    this.autoLockActive = false;
    this.passwordVerifierHash = '';
    this.wrongUnlockAttempts = 0;
    this.inactivityTimer = null;
    this.lastActivityMark = 0;
    this.watermarkTimer = null;
    this.devToolsTimer = null;
    this.devToolsLatchTimer = null;
    this.devToolsBurnLatch = false;
    this.devToolsSignalActive = false;
    this.lastFullscreenTransitionAt = 0;
    this.lastViewport = {
      w: window.innerWidth,
      h: window.innerHeight,
      t: Date.now(),
    };
    this._boundCleanups = [];

    this._bindPrivacyCurtain();
    this._bindAutoLock();
    this._bindShortcutAndClipboardLock();
    this._bindDevToolsMonitor();
    this.renderWatermark();
  }

  _addListener(target, eventName, handler, options) {
    if (!target || typeof target.addEventListener !== 'function') return;
    target.addEventListener(eventName, handler, options);
    this._boundCleanups.push(() => {
      target.removeEventListener?.(eventName, handler, options);
    });
  }

  setPasswordVerifierHash(hashHex) {
    this.passwordVerifierHash = hashHex || '';
    this.wrongUnlockAttempts = 0;
    this.resetInactivityTimer();
  }

  resetInactivityTimer() {
    this._resetInactivityTimer();
  }

  refreshTranslations() {
    if (this.el.curtainReason && this.curtainReasonKey) {
      this.el.curtainReason.textContent = t(this.curtainReasonKey);
    }
    if (this.autoLockActive && this.el.autoLockAttempts) {
      const remaining = Math.max(0, MAX_UNLOCK_ATTEMPTS - this.wrongUnlockAttempts);
      this.el.autoLockAttempts.textContent = t('autoLockAttempts', {
        remaining,
        max: MAX_UNLOCK_ATTEMPTS,
      });
    }
  }

  clearAutoLockState() {
    this.passwordVerifierHash = '';
    this.wrongUnlockAttempts = 0;
    this.autoLockActive = false;
    if (this.inactivityTimer !== null) {
      clearTimeout(this.inactivityTimer);
      this.inactivityTimer = null;
    }
    if (this.el.autoLock) {
      this.el.autoLock.classList.add('hidden');
    }
    this.callbacks.clearAutoLockInput();
    if (this.el.autoLockError) {
      this.el.autoLockError.textContent = '';
    }
    if (this.el.autoLockBiometricBtn) {
      this.el.autoLockBiometricBtn.classList.add('hidden');
      this.el.autoLockBiometricBtn.disabled = false;
    }
    if (!this.curtainActive && this.el.shell) {
      this.el.shell.classList.remove('is-privacy-blurred');
    }
  }

  clearCurtain() {
    this.curtainActive = false;
    this.curtainReasonKey = 'privacyCurtainText';
    this.curtainCustomReason = '';
    if (this.el.curtain) {
      this.el.curtain.classList.add('hidden');
    }
    if (!this.autoLockActive && this.el.shell) {
      this.el.shell.classList.remove('is-privacy-blurred');
    }
    this.lastViewport = {
      w: window.innerWidth,
      h: window.innerHeight,
      t: Date.now(),
    };
  }

  markFullscreenTransition() {
    this.lastFullscreenTransitionAt = Date.now();
    this.lastViewport = {
      w: window.innerWidth,
      h: window.innerHeight,
      t: Date.now(),
    };
  }

  _releaseNativeFullscreen() {
    try {
      if (document.fullscreenElement && typeof document.exitFullscreen === 'function') {
        this.markFullscreenTransition();
        void document.exitFullscreen().catch(() => {});
      } else if (
        document.webkitFullscreenElement &&
        typeof document.webkitExitFullscreen === 'function'
      ) {
        this.markFullscreenTransition();
        document.webkitExitFullscreen();
      }
    } catch {
      // ignore fullscreen exit errors
    }
  }

  setSessionId(sessionId) {
    this.sessionId = sessionId || 'OTURUM';
    this.devToolsBurnLatch = false;
    this.renderWatermark();
  }

  startWatermarkLoop() {
    this.stopWatermarkLoop();
    this.renderWatermark();
    this.watermarkTimer = window.setInterval(() => {
      this.renderWatermark();
    }, 4000);
  }

  stopWatermarkLoop() {
    if (this.watermarkTimer !== null) {
      clearInterval(this.watermarkTimer);
      this.watermarkTimer = null;
    }
    this._clearWatermarkCanvas();
  }

  _clearWatermarkCanvas() {
    const canvas = this.el.watermarkCanvas;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
  }

  renderWatermark() {
    const canvas = this.el.watermarkCanvas;
    if (!canvas) return;

    const rect = canvas.getBoundingClientRect();
    const width = Math.max(320, Math.floor(rect.width || window.innerWidth));
    const height = Math.max(240, Math.floor(rect.height || window.innerHeight));

    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, width, height);

    if (!this.callbacks.isSessionActive()) {
      return;
    }

    const timeLabel = new Date().toLocaleTimeString('tr-TR', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    const stamp = `ID:${this.sessionId} · ${timeLabel}`;

    const jitterX = getCryptoJitter(28);
    const jitterY = getCryptoJitter(20);

    ctx.save();
    ctx.fillStyle = '#f8fafc';
    ctx.font = '600 13px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textBaseline = 'middle';

    const stepX = 280;
    const stepY = 140;

    for (let y = -height + jitterY; y < height * 2; y += stepY) {
      for (let x = -width + jitterX; x < width * 2; x += stepX) {
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(-0.34);
        ctx.fillText(stamp, 0, 0);
        ctx.restore();
      }
    }

    ctx.restore();
  }

  activateCurtain(reasonText = '', reasonKey = '') {
    if (!this.callbacks.isCurtainEnabled()) {
      return;
    }

    if (reasonKey) {
      this.curtainReasonKey = reasonKey;
      this.curtainCustomReason = '';
    } else if (reasonText) {
      this.curtainReasonKey = '';
      this.curtainCustomReason = reasonText;
    } else {
      this.curtainReasonKey = 'privacyCurtainText';
      this.curtainCustomReason = '';
    }

    const resolvedText = this.curtainReasonKey
      ? t(this.curtainReasonKey)
      : this.curtainCustomReason;

    if (this.curtainActive) {
      if (resolvedText) {
        this.el.curtainReason.textContent = resolvedText;
      }
      return;
    }

    this._releaseNativeFullscreen();
    this.curtainActive = true;
    this.el.curtainReason.textContent = resolvedText;
    this.el.shell.classList.add('is-privacy-blurred');
    this.el.curtain.classList.remove('hidden');
  }

  tryResumeCurtain() {
    if (!this.curtainActive) return;
    if (document.hidden) return;
    if (typeof document.hasFocus === 'function' && !document.hasFocus()) {
      window.focus();
    }

    this.curtainActive = false;
    if (!this.autoLockActive) {
      this.el.shell.classList.remove('is-privacy-blurred');
    }
    this.el.curtain.classList.add('hidden');
    if (this.autoLockActive && this.el.autoLockInput) {
      this.el.autoLockInput.focus();
    }
    this.lastViewport = {
      w: window.innerWidth,
      h: window.innerHeight,
      t: Date.now(),
    };
  }

  _resetInactivityTimer() {
    if (this.inactivityTimer !== null) {
      clearTimeout(this.inactivityTimer);
      this.inactivityTimer = null;
    }

    if (
      !this.callbacks.isAutoLockEligible() ||
      !this.passwordVerifierHash ||
      this.autoLockActive
    ) {
      return;
    }

    this.inactivityTimer = window.setTimeout(() => {
      this._activateAutoLock();
    }, INACTIVITY_LOCK_MS);
  }

  _activateAutoLock() {
    if (
      this.autoLockActive ||
      !this.callbacks.isAutoLockEligible() ||
      !this.passwordVerifierHash
    ) {
      return;
    }

    this._releaseNativeFullscreen();
    this.autoLockActive = true;
    this.wrongUnlockAttempts = 0;
    if (this.inactivityTimer !== null) {
      clearTimeout(this.inactivityTimer);
      this.inactivityTimer = null;
    }

    this.el.shell.classList.add('is-privacy-blurred');
    if (this.el.autoLockError) {
      this.el.autoLockError.textContent = '';
    }
    if (this.el.autoLockAttempts) {
      this.el.autoLockAttempts.textContent = t('autoLockAttempts', {
        remaining: MAX_UNLOCK_ATTEMPTS,
        max: MAX_UNLOCK_ATTEMPTS,
      });
    }
    if (this.el.autoLockBiometricBtn) {
      const bioReady = Boolean(this.callbacks.isBiometricAvailable());
      this.el.autoLockBiometricBtn.classList.toggle('hidden', !bioReady);
      this.el.autoLockBiometricBtn.disabled = false;
    }
    this.callbacks.clearAutoLockInput();
    if (this.el.autoLock) {
      this.el.autoLock.classList.remove('hidden');
      this.el.autoLockInput?.focus();
    }
  }

  _bindAutoLock() {
    const onUserActivity = () => {
      if (this.autoLockActive) return;
      const now = Date.now();
      if (now - this.lastActivityMark < 500) return;
      this.lastActivityMark = now;
      this._resetInactivityTimer();
    };

    ['mousemove', 'mousedown', 'keydown', 'touchstart', 'scroll', 'input'].forEach((evt) => {
      this._addListener(window, evt, onUserActivity, { passive: true });
    });

    if (this.el.autoLockBiometricBtn) {
      this._addListener(this.el.autoLockBiometricBtn, 'click', async () => {
        if (!this.autoLockActive || typeof this.callbacks.onBiometricUnlock !== 'function') return;
        this.el.autoLockBiometricBtn.disabled = true;
        if (this.el.autoLockError) {
          this.el.autoLockError.textContent = t('autoLockBioWait');
        }
        try {
          const result = await this.callbacks.onBiometricUnlock();
          if (!this.autoLockActive) return;

          if (result && result.verified) {
            this.autoLockActive = false;
            this.wrongUnlockAttempts = 0;
            this.callbacks.clearAutoLockInput();
            if (this.el.autoLockError) this.el.autoLockError.textContent = '';
            if (this.el.autoLock) this.el.autoLock.classList.add('hidden');
            if (!this.curtainActive) {
              this.el.shell.classList.remove('is-privacy-blurred');
            }
            this._resetInactivityTimer();
            this.callbacks.onSecurityAlert(t('autoLockUnlockedBio'), 'success');
            return;
          }

          if (this.el.autoLockError) {
            this.el.autoLockError.textContent =
              (result && result.fallbackReason) || t('autoLockWrongPin');
          }
          this.el.autoLockInput?.focus();
        } finally {
          if (this.el.autoLockBiometricBtn) {
            this.el.autoLockBiometricBtn.disabled = false;
          }
        }
      });
    }

    if (this.el.autoLockForm) {
      this._addListener(this.el.autoLockForm, 'submit', async (event) => {
        event.preventDefault();
        if (!this.autoLockActive) return;

        const entered = (this.callbacks.readAutoLockInput() || '').trim();
        const enteredHash = await hashPasswordVerifier(entered);

        if (enteredHash && enteredHash === this.passwordVerifierHash) {
          this.autoLockActive = false;
          this.wrongUnlockAttempts = 0;
          this.callbacks.clearAutoLockInput();
          if (this.el.autoLockError) this.el.autoLockError.textContent = '';
          if (this.el.autoLock) this.el.autoLock.classList.add('hidden');
          if (!this.curtainActive) {
            this.el.shell.classList.remove('is-privacy-blurred');
          }
          this._resetInactivityTimer();
          this.callbacks.onSecurityAlert(t('autoLockUnlockedPin'), 'success');
          return;
        }

        this.wrongUnlockAttempts += 1;
        const remaining = MAX_UNLOCK_ATTEMPTS - this.wrongUnlockAttempts;
        this.callbacks.clearAutoLockInput();

        if (remaining <= 0) {
          this.clearAutoLockState();
          this.callbacks.onBurnSession(t('autoLockBurned'));
          return;
        }

        if (this.el.autoLockError) {
          this.el.autoLockError.textContent = t('autoLockWrongPin');
        }
        if (this.el.autoLockAttempts) {
          this.el.autoLockAttempts.textContent = t('autoLockAttempts', {
            remaining,
            max: MAX_UNLOCK_ATTEMPTS,
          });
        }
      });
    }
  }

  _bindPrivacyCurtain() {
    this._addListener(window, 'blur', () => {
      if (this.callbacks.isCurtainEnabled()) {
        this.activateCurtain('', 'privacyCurtainText');
      }
    });

    this._addListener(document, 'visibilitychange', () => {
      if (
        (document.hidden || document.visibilityState === 'hidden') &&
        this.callbacks.isCurtainEnabled()
      ) {
        this.activateCurtain('', 'privacyCurtainText');
      }
    });

    this._addListener(window, 'pagehide', () => {
      if (this.callbacks.isCurtainEnabled()) {
        this.activateCurtain('', 'privacyCurtainText');
      }
    });

    const onFullscreenTransition = () => {
      this.markFullscreenTransition();
    };
    this._addListener(document, 'fullscreenchange', onFullscreenTransition);
    this._addListener(document, 'webkitfullscreenchange', onFullscreenTransition);

    this._addListener(window, 'resize', () => {
      const now = Date.now();
      const dw = Math.abs(window.innerWidth - this.lastViewport.w);
      const dh = Math.abs(window.innerHeight - this.lastViewport.h);
      const dt = now - this.lastViewport.t;

      const activeTag = document.activeElement ? document.activeElement.tagName : '';
      const isTypingField =
        activeTag === 'INPUT' || activeTag === 'TEXTAREA' || activeTag === 'SELECT';
      const isFullscreenContext = Boolean(
        document.fullscreenElement ||
          document.webkitFullscreenElement ||
          document.querySelector?.('.is-pseudo-fullscreen') ||
          now - this.lastFullscreenTransitionAt < 900
      );

      // Mobil sanal klavye açılıp kapanırken ve tam ekran geçişlerinde oluşan boyut değişimlerini yoksay
      if (
        !isMobileDevice() &&
        !isTypingField &&
        !isFullscreenContext &&
        this.callbacks.isSessionActive() &&
        dt < 450 &&
        (dw > 120 || dh > 120)
      ) {
        this.activateCurtain('', 'privacyCurtainResizeReason');
      }

      this.lastViewport = {
        w: window.innerWidth,
        h: window.innerHeight,
        t: now,
      };

      if (this.callbacks.isSessionActive()) {
        this.renderWatermark();
      }
    });

    const handleResume = (event) => {
      event.stopPropagation();
      this.tryResumeCurtain();
    };

    this._addListener(this.el.curtain, 'click', handleResume);
    this._addListener(this.el.resumeBtn, 'click', handleResume);
  }

  _triggerDevToolsNotice() {
    if (!this.callbacks.isSessionActive()) return;
    if (this.devToolsBurnLatch) return;
    this.devToolsBurnLatch = true;

    this.activateCurtain('', 'privacyCurtainDevToolsReason');
    this.callbacks.onSecurityAlert(t('alertDevToolsNotice'), 'info');

    if (this.devToolsLatchTimer !== null) {
      clearTimeout(this.devToolsLatchTimer);
    }
    this.devToolsLatchTimer = window.setTimeout(() => {
      this.devToolsBurnLatch = false;
      this.devToolsLatchTimer = null;
    }, 4000);
  }

  _isEditableTarget(target) {
    const el = target instanceof Element ? target : target?.parentElement;
    if (!el) return false;
    return (
      el.tagName === 'INPUT' ||
      el.tagName === 'TEXTAREA' ||
      el.tagName === 'SELECT' ||
      el.isContentEditable
    );
  }

  _isChatComposerTarget(target) {
    const el = target instanceof Element ? target : target?.parentElement;
    const active = document.activeElement;
    const check = (node) =>
      Boolean(
        node &&
          (node.id === 'chatInput' ||
            node.id === 'stageChatInput' ||
            node.id === 'msg-input' ||
            node.id === 'stegoSecretTextInput')
      );
    return check(el) || check(active);
  }

  _isDropzoneTarget(target) {
    const el = target instanceof Element ? target : target?.parentElement;
    if (!el) return false;
    return Boolean(el.closest('.file-dropzone, #chatDropTarget, [data-allow-drag="true"]'));
  }

  _bindShortcutAndClipboardLock() {
    this._addListener(document, 'contextmenu', (event) => {
      event.preventDefault();
    });

    this._addListener(document, 'copy', (event) => {
      event.preventDefault();
      clearClipboardSilently();
      this.callbacks.onSecurityAlert(t('alertClipboardCopyBlocked'), 'info');
    });

    this._addListener(document, 'cut', (event) => {
      event.preventDefault();
      clearClipboardSilently();
    });

    this._addListener(document, 'paste', (event) => {
      if (this._isChatComposerTarget(event.target) && !this.callbacks.isVirtualOnlyLocked()) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
    });

    this._addListener(document, 'selectstart', (event) => {
      if (this._isEditableTarget(event.target)) {
        return;
      }
      event.preventDefault();
    });

    this._addListener(document, 'dragstart', (event) => {
      if (this._isDropzoneTarget(event.target)) {
        return;
      }
      event.preventDefault();
    });

    const handleKeyEvent = (event) => {
      const key = (event.key || '').toLowerCase();
      const ctrlOrMeta = event.ctrlKey || event.metaKey;

      if (key === 'printscreen' || event.code === 'PrintScreen' || event.keyCode === 44) {
        event.preventDefault();
        event.stopPropagation();
        clearClipboardSilently();
        if (this.callbacks.isCurtainEnabled()) {
          this.activateCurtain('', 'privacyCurtainPrintScreenReason');
        }
        this.callbacks.onSecurityAlert(t('alertPrintScreenBlocked'), 'info');
        return;
      }

      const isF12 = key === 'f12' || event.keyCode === 123;
      const isDevToolsCombo =
        ctrlOrMeta && event.shiftKey && !event.altKey && (key === 'i' || key === 'j' || key === 'c');
      const isMacDevToolsCombo =
        event.metaKey && event.altKey && !event.ctrlKey && (key === 'i' || key === 'j' || key === 'c');

      if (isF12 || isDevToolsCombo || isMacDevToolsCombo) {
        event.preventDefault();
        event.stopPropagation();
        this._triggerDevToolsNotice();
        return;
      }

      if (ctrlOrMeta) {
        if (key === 'v' && !event.altKey && !event.shiftKey) {
          if (this._isChatComposerTarget(event.target) && !this.callbacks.isVirtualOnlyLocked()) {
            return;
          }
          event.preventDefault();
          event.stopPropagation();
          this.callbacks.onSecurityAlert(t('alertPasteChatOnly'), 'info');
          return;
        }

        if (key === 'c' || key === 'x' || key === 'a') {
          event.preventDefault();
          event.stopPropagation();
          if (key === 'c' || key === 'x') {
            clearClipboardSilently();
          }
          if (key === 'a') {
            try {
              window.getSelection()?.removeAllRanges();
            } catch {
              // Seçim temizlenemediyse devam et
            }
          }
          this.callbacks.onSecurityAlert(t('alertCopyCutSelectBlocked'), 'info');
          return;
        }

        if (!event.altKey && (key === 's' || key === 'p' || key === 'u')) {
          event.preventDefault();
          event.stopPropagation();
          this.callbacks.onSecurityAlert(t('alertSavePrintViewBlocked'), 'info');
        }
      }
    };

    this._addListener(window, 'keydown', handleKeyEvent, true);
    this._addListener(
      window,
      'keyup',
      (event) => {
        const key = (event.key || '').toLowerCase();
        if (key === 'printscreen' || event.code === 'PrintScreen' || event.keyCode === 44) {
          event.preventDefault();
          clearClipboardSilently();
          if (this.callbacks.isCurtainEnabled()) {
            this.activateCurtain('', 'privacyCurtainPrintScreenReason');
          }
        }
      },
      true
    );
  }

  _bindDevToolsMonitor() {
    this.devToolsTimer = window.setInterval(() => {
      if (!this.callbacks.isSessionActive()) {
        this.devToolsSignalActive = false;
        return;
      }
      // Tarayıcı tabanlı DevTools sinyalleri kesin değildir (yanıltıcı pozitif verebilir);
      // yalnızca masaüstü ortamda uyarı ve geçici görsel örtü uygulamak için kullanılır.
      if (!isDesktopEnvironment() || window.self !== window.top) return;

      const widthGap = window.outerWidth - window.innerWidth;
      const heightGap = window.outerHeight - window.innerHeight;
      let detectedSignal = widthGap > 200 || heightGap > 200;

      if (!detectedSignal) {
        let consoleOpen = false;
        const probe = new Image();
        Object.defineProperty(probe, 'id', {
          get: () => {
            consoleOpen = true;
            return 'pairwire-probe';
          },
        });
        console.debug(probe);
        detectedSignal = consoleOpen;
      }

      if (detectedSignal) {
        if (!this.devToolsSignalActive) {
          this.devToolsSignalActive = true;
          this._triggerDevToolsNotice();
        }
      } else {
        this.devToolsSignalActive = false;
      }
    }, 2000);
  }

  destroy() {
    while (this._boundCleanups.length > 0) {
      const cleanup = this._boundCleanups.pop();
      try {
        cleanup();
      } catch {
        // ignore listener removal error
      }
    }
    this.stopWatermarkLoop();
    this.clearAutoLockState();
    if (this.devToolsTimer !== null) {
      clearInterval(this.devToolsTimer);
      this.devToolsTimer = null;
    }
    if (this.devToolsLatchTimer !== null) {
      clearTimeout(this.devToolsLatchTimer);
      this.devToolsLatchTimer = null;
    }
  }
}
