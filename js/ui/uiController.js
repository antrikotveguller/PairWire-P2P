import { LANG_LABELS, SUPPORTED_LANGS, getCurrentLang, setCurrentLang, t } from '../i18n.js';
import { openLegalDocumentViewer, renderLegalConsentCards } from '../legalConsent.js';

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatTime(timestamp) {
  return new Date(timestamp).toLocaleTimeString(getCurrentLang() === 'tr' ? 'tr-TR' : undefined, {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function formatCountdown(totalSeconds) {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export class UIController {
  constructor() {
    this.el = {
      appShell: document.getElementById('appShell'),
      cmdTitleMinBtn: document.getElementById('cmdTitleMinBtn'),
      cmdTitleMaxBtn: document.getElementById('cmdTitleMaxBtn'),
      cmdTitleCloseBtn: document.getElementById('cmdTitleCloseBtn'),
      topbar: document.getElementById('topbar'),
      privacyCurtain: document.getElementById('privacyCurtain'),
      privacyCurtainReason: document.getElementById('privacyCurtainReason'),
      privacyResumeBtn: document.getElementById('privacyResumeBtn'),
      autoLockOverlay: document.getElementById('autoLockOverlay'),
      autoLockForm: document.getElementById('autoLockForm'),
      autoLockPasswordInput: document.getElementById('autoLockPasswordInput'),
      autoLockKeyboardBtn: document.getElementById('autoLockKeyboardBtn'),
      autoLockAttemptsText: document.getElementById('autoLockAttemptsText'),
      autoLockErrorText: document.getElementById('autoLockErrorText'),
      autoLockBiometricBtn: document.getElementById('autoLockBiometricBtn'),
      decoyTriggerBtn: document.getElementById('decoyTriggerBtn'),
      decoyCalcView: document.getElementById('decoyCalcView'),
      calcExprDisplay: document.getElementById('calcExprDisplay'),
      calcResultDisplay: document.getElementById('calcResultDisplay'),
      calcDegModeBtn: document.getElementById('calcDegModeBtn'),
      calcMemBadge: document.getElementById('calcMemBadge'),
      forensicWatermarkCanvas: document.getElementById('forensicWatermarkCanvas'),

      pwaInstallBtn: document.getElementById('pwaInstallBtn'),
      iosInstallModal: document.getElementById('iosInstallModal'),
      iosInstallCloseBtn: document.getElementById('iosInstallCloseBtn'),
      cmdPermissionModal: document.getElementById('cmdPermissionModal'),
      cmdPermissionScope: document.getElementById('cmdPermissionScope'),
      cmdPermissionContinueBtn: document.getElementById('cmdPermissionContinueBtn'),
      cmdPermissionCancelBtn: document.getElementById('cmdPermissionCancelBtn'),
      cmdHardwareGateModal: document.getElementById('cmdHardwareGateModal'),
      cmdHardwareGateMessage: document.getElementById('cmdHardwareGateMessage'),
      cmdHardwareGateStatus: document.getElementById('cmdHardwareGateStatus'),
      cmdHardwareGateApproveBtn: document.getElementById('cmdHardwareGateApproveBtn'),
      cmdHardwareGateDenyBtn: document.getElementById('cmdHardwareGateDenyBtn'),
      screenShareNoticeModal: document.getElementById('screenShareNoticeModal'),
      screenShareNoticeDesc: document.getElementById('screenShareNoticeDesc'),
      screenShareOpenBoardBtn: document.getElementById('screenShareOpenBoardBtn'),
      screenShareNoticeOkBtn: document.getElementById('screenShareNoticeOkBtn'),

      connectionStateText: document.getElementById('connectionStateText'),
      rttIndicator: document.getElementById('rttIndicator'),
      kbLayoutTopbarBtn: document.getElementById('kbLayoutTopbarBtn'),
      virtualOnlyToggleBtn: document.getElementById('virtualOnlyToggleBtn'),
      settingsBtn: document.getElementById('settingsBtn'),
      settingsModal: document.getElementById('settingsModal'),
      settingsLangSelect: document.getElementById('settingsLangSelect'),
      settingsKbLayoutSelect: document.getElementById('settingsKbLayoutSelect'),
      settingsParanoidCheck: document.getElementById('settingsParanoidCheck'),
      settingsVirtualOnlyCheck: document.getElementById('settingsVirtualOnlyCheck'),
      settingsTurnUrlInput: document.getElementById('settingsTurnUrlInput'),
      settingsTurnUserInput: document.getElementById('settingsTurnUserInput'),
      settingsTurnPassInput: document.getElementById('settingsTurnPassInput'),
      settingsTurnClearBtn: document.getElementById('settingsTurnClearBtn'),
      settingsCloseBtn: document.getElementById('settingsCloseBtn'),
      settingsLegalDocBtns: Array.from(document.querySelectorAll('[data-legal-doc]')),
      panicDestroyBtn: document.getElementById('panicDestroyBtn'),
      globalAlert: document.getElementById('globalAlert'),
      globalAlertText: document.getElementById('globalAlertText'),
      globalAlertClose: document.getElementById('globalAlertClose'),

      wizardView: document.getElementById('wizardView'),
      pinModePanel: document.getElementById('pinModePanel'),

      pinModeData: document.getElementById('pinModeData'),
      pinModeMedia: document.getElementById('pinModeMedia'),
      hostRoomCodeDisplay: document.getElementById('hostRoomCodeDisplay'),
      copyRoomCodeBtn: document.getElementById('copyRoomCodeBtn'),
      pinHostForm: document.getElementById('pinHostForm'),
      pinHostInput: document.getElementById('pinHostInput'),
      generateHostPinBtn: document.getElementById('generateHostPinBtn'),
      copyHostPinBtn: document.getElementById('copyHostPinBtn'),
      shareHostInviteBtn: document.getElementById('shareHostInviteBtn'),
      hostKeyboardBtn: document.getElementById('hostKeyboardBtn'),
      pinAutoCopyHint: document.getElementById('pinAutoCopyHint'),
      pinHostStartBtn: document.getElementById('pinHostStartBtn'),
      pinHostCancelBtn: document.getElementById('pinHostCancelBtn'),
      pinWaitingBox: document.getElementById('pinWaitingBox'),
      pinHostStatusText: document.getElementById('pinHostStatusText'),
      pinCountdownText: document.getElementById('pinCountdownText'),

      pinJoinForm: document.getElementById('pinJoinForm'),
      joinRoomCodeInput: document.getElementById('joinRoomCodeInput'),
      pinJoinInput: document.getElementById('pinJoinInput'),
      pasteJoinPinBtn: document.getElementById('pasteJoinPinBtn'),
      joinKeyboardBtn: document.getElementById('joinKeyboardBtn'),
      joinPasteFallbackRow: document.getElementById('joinPasteFallbackRow'),
      joinPasteFallbackInput: document.getElementById('joinPasteFallbackInput'),
      pinJoinStartBtn: document.getElementById('pinJoinStartBtn'),
      pinJoinCancelBtn: document.getElementById('pinJoinCancelBtn'),
      pinJoinStatusText: document.getElementById('pinJoinStatusText'),

      commLayout: document.getElementById('commLayout'),
      commView: document.getElementById('commView'),
      accessGrantedBanner: document.getElementById('accessGrantedBanner'),
      intrusionAlertBanner: document.getElementById('intrusionAlertBanner'),
      intrusionAlertText: document.getElementById('intrusionAlertText'),
      intrusionEndChatBtn: document.getElementById('intrusionEndChatBtn'),
      intrusionDismissBtn: document.getElementById('intrusionDismissBtn'),
      videoSection: document.getElementById('videoSection'),
      videoStage: document.getElementById('videoStage'),
      remoteVideoWrap: document.getElementById('remoteVideoWrap'),
      mediaE2eeBadge: document.getElementById('mediaE2eeBadge'),
      mediaStatusLabel: document.getElementById('mediaStatusLabel'),
      remoteVideo: document.getElementById('remoteVideo'),
      remoteVideoPlaceholder: document.getElementById('remoteVideoPlaceholder'),
      localPipWrap: document.getElementById('localPipWrap'),
      localVideo: document.getElementById('localVideo'),
      hidePipBtn: document.getElementById('hidePipBtn'),
      showPipBtn: document.getElementById('showPipBtn'),
      stageChatToggleBtn: document.getElementById('stageChatToggleBtn'),
      videoStageFullscreenBtn: document.getElementById('videoStageFullscreenBtn'),
      stageLiveChatPanel: document.getElementById('stageLiveChatPanel'),
      stageChatCloseBtn: document.getElementById('stageChatCloseBtn'),
      stageChatChannelBadge: document.getElementById('stageChatChannelBadge'),
      stageChatMessages: document.getElementById('stageChatMessages'),
      stageChatEmptyState: document.getElementById('stageChatEmptyState'),
      stageTypingIndicator: document.getElementById('stageTypingIndicator'),
      stageChatForm: document.getElementById('stageChatForm'),
      stageChatInput: document.getElementById('stageChatInput'),
      stageChatKeyboardBtn: document.getElementById('stageChatKeyboardBtn'),
      stageChatSendBtn: document.getElementById('stageChatSendBtn'),
      toggleMicBtn: document.getElementById('toggleMicBtn'),
      toggleCamBtn: document.getElementById('toggleCamBtn'),
      switchCameraBtn: document.getElementById('switchCameraBtn'),
      toggleScreenShareBtn: document.getElementById('toggleScreenShareBtn'),
      toggleVideoFullscreenBtn: document.getElementById('toggleVideoFullscreenBtn'),
      lowDataModeBtn: document.getElementById('lowDataModeBtn'),
      voiceProfileBtns: Array.from(document.querySelectorAll('.voice-profile-btn')),

      virtualBoardPanel: document.getElementById('virtualBoardPanel'),
      stopVirtualBoardBtn: document.getElementById('stopVirtualBoardBtn'),
      virtualImageInput: document.getElementById('virtualImageInput'),
      clearVirtualImageBtn: document.getElementById('clearVirtualImageBtn'),
      clearVirtualStrokesBtn: document.getElementById('clearVirtualStrokesBtn'),
      virtualNoteInput: document.getElementById('virtualNoteInput'),
      virtualBoardCanvas: document.getElementById('virtualBoardCanvas'),

      fileTransferDropzone: document.getElementById('fileTransferDropzone'),
      fileTransferInput: document.getElementById('fileTransferInput'),
      fileTransferHint: document.getElementById('fileTransferHint'),
      transferList: document.getElementById('transferList'),
      transferEmptyState: document.getElementById('transferEmptyState'),
      stegoDecodeBox: document.getElementById('stegoDecodeBox'),
      stegoDecodeTitle: document.getElementById('stegoDecodeTitle'),
      stegoDecodeCloseBtn: document.getElementById('stegoDecodeCloseBtn'),
      stegoDecodeText: document.getElementById('stegoDecodeText'),
      stegoDecodeFileRow: document.getElementById('stegoDecodeFileRow'),
      stegoDecodeFileMeta: document.getElementById('stegoDecodeFileMeta'),
      stegoDecodeDownloadLink: document.getElementById('stegoDecodeDownloadLink'),

      chatDropTarget: document.getElementById('chatDropTarget'),
      chatChannelStatus: document.getElementById('chatChannelStatus'),
      stegoModeToggleBtn: document.getElementById('stegoModeToggleBtn'),
      enableMediaCallBtn: document.getElementById('enableMediaCallBtn'),
      enableScreenShareBtn: document.getElementById('enableScreenShareBtn'),
      sasVerifyBtn: document.getElementById('sasVerifyBtn'),
      sasBadgeText: document.getElementById('sasBadgeText'),
      sasStatusBadge: document.getElementById('sasStatusBadge'),
      sasInfoPopover: document.getElementById('sasInfoPopover'),
      sasPopoverEmojis: document.getElementById('sasPopoverEmojis'),
      sasRatchetMeta: document.getElementById('sasRatchetMeta'),
      sasSafetyNumberText: document.getElementById('sasSafetyNumberText'),
      sasCopySafetyBtn: document.getElementById('sasCopySafetyBtn'),
      sasVerifyStateText: document.getElementById('sasVerifyStateText'),
      sasMarkVerifiedBtn: document.getElementById('sasMarkVerifiedBtn'),
      disappearingTimerSelect: document.getElementById('disappearingTimerSelect'),
      chatMessages: document.getElementById('chatMessages'),
      chatEmptyState: document.getElementById('chatEmptyState'),
      typingIndicator: document.getElementById('typingIndicator'),
      stegoComposerPanel: document.getElementById('stegoComposerPanel'),
      stegoClosePanelBtn: document.getElementById('stegoClosePanelBtn'),
      stegoCarrierInput: document.getElementById('stegoCarrierInput'),
      stegoCarrierLabel: document.getElementById('stegoCarrierLabel'),
      stegoSecretTextInput: document.getElementById('stegoSecretTextInput'),
      stegoSecretFileInput: document.getElementById('stegoSecretFileInput'),
      stegoSecretFileLabel: document.getElementById('stegoSecretFileLabel'),
      stegoClearSecretFileBtn: document.getElementById('stegoClearSecretFileBtn'),
      stegoSendBtn: document.getElementById('stegoSendBtn'),
      chatForm: document.getElementById('chatForm'),
      chatInput: document.getElementById('chatInput'),
      chatKeyboardBtn: document.getElementById('chatKeyboardBtn'),
      chatSendBtn: document.getElementById('chatSendBtn'),
      endChatBtn: document.getElementById('endChatBtn'),
    };

    this.transferRows = new Map();
    this.receivedFileBlobs = new Map();
    this.onDecodeStegoFile = null;
    this.stegoDecodeObjectUrl = null;
    this.messageAckEls = new Map();
    this.messageRows = new Map();
    this.expiryTicker = null;
    this._pendingAudioUnlockCleanup = null;
    this.copyFeedbackTimer = null;
    this.randomPinFeedbackTimer = null;
    this.pinCopyFeedbackTimer = null;
    this.inviteCopyFeedbackTimer = null;
    this.joinPasteFeedbackTimer = null;
    this.safetyCopyTimer = null;
    this.accessBannerTimer = null;
    this.pendingPermissionResolve = null;
    this.screenShareNoticeState = {
      open: false,
      isStandalonePwa: false,
      canUseVirtualBoard: false,
      onOpenVirtualBoard: null,
    };
    this.currentRatchetCount = 0;
    this.acceleratedRatchetActive = false;
    this.lastSasCopyableText = '';
    this.sasVerified = false;
    this.lastMediaE2eeStatus = { mode: 'dtls-srtp', frameEncrypted: false };
    this.lastConnectionStateKey = 'idle';
    this.lastRttMs = null;
    this.lastVirtualOnlyLock = false;
    this.lastKbLayoutMode = 'qwerty';
    this.lastChatEnabled = false;
    this.lastFileTransferEnabled = false;
    this.lastMediaState = [false, false, false, false, 'user', false, false];
    this.isVideoStageFullscreen = false;
    this.stageChatUserHidden = false;
    this.isVirtualKeyboardLockedCallback = () => false;
    this.onVideoFullscreenChange = null;
    this.onLanguageChange = null;
    this.onTurnConfigChange = null;

    this.boardState = {
      activeTimer: null,
      penColor: '#f8fafc',
      strokes: [],
      activeStroke: null,
      backgroundImage: null,
      backgroundImageUrl: null,
      noteText: '',
      heartbeatPhase: 0,
    };

    this._bindAlertClose();
    this._bindIosModal();
    this._bindPermissionModal();
    this._bindScreenShareNoticeModal();
    this._bindSettingsModal();
    this._bindSasBadge();
    this._bindRoomCodeInput();
    this._bindPipControls();
    this._bindPipDrag();
    this._bindVideoFullscreen();
    this._bindVirtualBoard();
    this.renderVirtualBoardFrame();
    this.applyTranslations(getCurrentLang());
  }

  _bindSettingsModal() {
    if (this.el.settingsLangSelect) {
      this.el.settingsLangSelect.textContent = '';
      for (const lang of SUPPORTED_LANGS) {
        const opt = document.createElement('option');
        opt.value = lang;
        opt.textContent = LANG_LABELS[lang] || lang.toUpperCase();
        this.el.settingsLangSelect.appendChild(opt);
      }
      this.el.settingsLangSelect.value = getCurrentLang();
      this.el.settingsLangSelect.addEventListener('change', () => {
        const nextLang = setCurrentLang(this.el.settingsLangSelect.value);
        this.applyTranslations(nextLang);
        if (typeof this.onLanguageChange === 'function') {
          this.onLanguageChange(nextLang);
        }
      });
    }

    if (this.el.settingsBtn && this.el.settingsModal) {
      this.el.settingsBtn.addEventListener('click', () => {
        if (this.el.settingsLangSelect) {
          this.el.settingsLangSelect.value = getCurrentLang();
        }
        this.el.settingsModal.classList.remove('hidden');
      });
    }

    const closeSettings = () => {
      this.el.settingsModal?.classList.add('hidden');
    };
    this.el.settingsCloseBtn?.addEventListener('click', closeSettings);
    this.el.settingsModal?.addEventListener('click', (event) => {
      if (event.target === this.el.settingsModal) {
        closeSettings();
      }
    });

    if (Array.isArray(this.el.settingsLegalDocBtns)) {
      this.el.settingsLegalDocBtns.forEach((btn) => {
        btn.addEventListener('click', () => {
          const docId = btn.dataset.legalDoc;
          if (docId) {
            openLegalDocumentViewer(docId);
          }
        });
      });
    }

    const notifyTurnConfig = () => {
      if (typeof this.onTurnConfigChange === 'function') {
        this.onTurnConfigChange(this.getTurnConfig());
      }
    };
    [this.el.settingsTurnUrlInput, this.el.settingsTurnUserInput, this.el.settingsTurnPassInput].forEach(
      (inputEl) => {
        if (!inputEl) return;
        inputEl.addEventListener('input', notifyTurnConfig);
        inputEl.addEventListener('change', notifyTurnConfig);
      }
    );
    this.el.settingsTurnClearBtn?.addEventListener('click', () => {
      if (this.el.settingsTurnUrlInput) this.el.settingsTurnUrlInput.value = '';
      if (this.el.settingsTurnUserInput) this.el.settingsTurnUserInput.value = '';
      if (this.el.settingsTurnPassInput) this.el.settingsTurnPassInput.value = '';
      notifyTurnConfig();
    });
  }

  getTurnConfig() {
    const urls = (this.el.settingsTurnUrlInput?.value || '').trim();
    if (!urls) return null;
    return {
      urls,
      username: (this.el.settingsTurnUserInput?.value || '').trim(),
      credential: this.el.settingsTurnPassInput?.value || '',
    };
  }

  setOnTurnConfigChange(handler) {
    this.onTurnConfigChange = typeof handler === 'function' ? handler : null;
  }

  setOnLanguageChange(handler) {
    this.onLanguageChange = typeof handler === 'function' ? handler : null;
  }

  applyTranslations(lang = getCurrentLang()) {
    setCurrentLang(lang, { persist: false });
    document.title = t('appTitle');

    document.querySelectorAll('[data-i18n]').forEach((el) => {
      const key = el.getAttribute('data-i18n');
      if (key) {
        el.textContent = t(key);
      }
    });

    document.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
      const key = el.getAttribute('data-i18n-placeholder');
      if (key) {
        el.setAttribute('placeholder', t(key));
      }
    });

    document.querySelectorAll('[data-i18n-title]').forEach((el) => {
      const key = el.getAttribute('data-i18n-title');
      if (key) {
        el.setAttribute('title', t(key));
      }
    });

    const legalSummaryList = document.getElementById('legalSummaryList');
    const legalConsentModal = document.getElementById('legalConsentModal');
    if (legalSummaryList && legalConsentModal && !legalConsentModal.classList.contains('hidden')) {
      renderLegalConsentCards(legalSummaryList);
    }

    this.setVirtualOnlyLockState(this.lastVirtualOnlyLock);
    this.setKeyboardLayoutState(this.lastKbLayoutMode);
    this.setRttMs(this.lastRttMs);
    this._renderRatchetMeta();
    this.setSasVerified(this.sasVerified);
    this.setMediaE2eeStatus(this.lastMediaE2eeStatus);
    this.updateMediaButtons(...this.lastMediaState);
    this.syncVideoFullscreenState();
    this.setPinAutoCopyHint(this.el.pinAutoCopyHint?.classList.contains('is-copied'));
    this.setChatEnabled(
      this.lastChatEnabled,
      this.lastChatEnabled ? t('chatStatusOpen') : t('chatStatusClosed')
    );
    this.setFileTransferEnabled(this.lastFileTransferEnabled);

    document.querySelectorAll('.chat-who[data-sender]').forEach((whoEl) => {
      const sender = whoEl.dataset.sender;
      whoEl.textContent = sender === 'self' ? t('videoLabelSelf') : t('videoLabelPeer');
    });
    document.querySelectorAll('.chat-ack[data-delivered]').forEach((ackEl) => {
      const isDelivered = ackEl.dataset.delivered === 'true';
      ackEl.textContent = ` ${isDelivered ? t('chatAckDelivered') : t('chatAckSending')}`;
    });

    if (this.lastConnectionStateKey === 'idle') {
      this.setConnectionStatus('idle', t('statusReady'));
    } else if (this.lastConnectionStateKey === 'connected') {
      this.setConnectionStatus('connected', t('statusConnected'));
    }

    if (this.screenShareNoticeState.open && this.el.screenShareNoticeDesc) {
      this.el.screenShareNoticeDesc.textContent = this.screenShareNoticeState.isStandalonePwa
        ? t('screenShareUnsupportedPwaBody')
        : t('screenShareUnsupportedMobileBody');
    }
  }

  _bindPermissionModal() {
    if (!this.el.cmdPermissionModal) return;

    const finish = (granted) => {
      this.el.cmdPermissionModal.classList.add('hidden');
      if (this.pendingPermissionResolve) {
        const resolve = this.pendingPermissionResolve;
        this.pendingPermissionResolve = null;
        resolve(granted);
      }
    };

    if (this.el.cmdPermissionContinueBtn) {
      this.el.cmdPermissionContinueBtn.addEventListener('click', () => finish(true));
    }
    if (this.el.cmdPermissionCancelBtn) {
      this.el.cmdPermissionCancelBtn.addEventListener('click', () => finish(false));
    }
    this.el.cmdPermissionModal.addEventListener('click', (event) => {
      if (event.target === this.el.cmdPermissionModal) {
        finish(false);
      }
    });
  }

  dismissPermissionPrompt() {
    if (this.el.cmdPermissionModal) {
      this.el.cmdPermissionModal.classList.add('hidden');
    }
    if (this.pendingPermissionResolve) {
      const resolve = this.pendingPermissionResolve;
      this.pendingPermissionResolve = null;
      resolve(false);
    }
  }

  promptHardwarePermission(scopeLabel = 'DONANIM ERİŞİMİ') {
    if (!this.el.cmdPermissionModal) {
      return Promise.resolve(true);
    }
    this.dismissPermissionPrompt();

    if (this.el.cmdPermissionScope) {
      this.el.cmdPermissionScope.textContent = `KAPSAM: ${String(scopeLabel).toUpperCase()}`;
    }
    this.el.cmdPermissionModal.classList.remove('hidden');

    return new Promise((resolve) => {
      this.pendingPermissionResolve = resolve;
      window.requestAnimationFrame(() => {
        this.el.cmdPermissionContinueBtn?.focus();
      });
    });
  }

  _bindScreenShareNoticeModal() {
    if (!this.el.screenShareNoticeModal) return;

    this.el.screenShareNoticeOkBtn?.addEventListener('click', () => {
      this.dismissScreenShareNotice();
    });
    this.el.screenShareOpenBoardBtn?.addEventListener('click', () => {
      const handler = this.screenShareNoticeState.onOpenVirtualBoard;
      this.dismissScreenShareNotice();
      if (typeof handler === 'function') {
        void handler();
      }
    });
    this.el.screenShareNoticeModal.addEventListener('click', (event) => {
      if (event.target === this.el.screenShareNoticeModal) {
        this.dismissScreenShareNotice();
      }
    });
  }

  dismissScreenShareNotice() {
    this.screenShareNoticeState = {
      open: false,
      isStandalonePwa: false,
      canUseVirtualBoard: false,
      onOpenVirtualBoard: null,
    };
    this.el.screenShareNoticeModal?.classList.add('hidden');
  }

  showScreenShareNoticeModal({
    isStandalonePwa = false,
    canUseVirtualBoard = false,
    onOpenVirtualBoard = null,
  } = {}) {
    this.screenShareNoticeState = {
      open: true,
      isStandalonePwa: Boolean(isStandalonePwa),
      canUseVirtualBoard: Boolean(canUseVirtualBoard),
      onOpenVirtualBoard: typeof onOpenVirtualBoard === 'function' ? onOpenVirtualBoard : null,
    };

    if (this.el.screenShareNoticeDesc) {
      this.el.screenShareNoticeDesc.textContent = isStandalonePwa
        ? t('screenShareUnsupportedPwaBody')
        : t('screenShareUnsupportedMobileBody');
    }
    if (this.el.screenShareOpenBoardBtn) {
      this.el.screenShareOpenBoardBtn.classList.toggle(
        'hidden',
        !canUseVirtualBoard || typeof onOpenVirtualBoard !== 'function'
      );
    }

    if (this.el.screenShareNoticeModal) {
      this.el.screenShareNoticeModal.classList.remove('hidden');
      window.requestAnimationFrame(() => {
        this.el.screenShareNoticeOkBtn?.focus();
      });
    } else {
      this.showAlert(
        isStandalonePwa
          ? t('screenShareUnsupportedPwaBody')
          : t('screenShareUnsupportedMobileBody'),
        'info'
      );
    }
  }

  _bindSasBadge() {
    if (this.el.sasVerifyBtn && this.el.sasInfoPopover) {
      this.el.sasVerifyBtn.addEventListener('click', () => {
        const willOpen = this.el.sasInfoPopover.classList.contains('hidden');
        this.el.sasInfoPopover.classList.toggle('hidden', !willOpen);
        this.el.sasVerifyBtn.setAttribute('aria-expanded', String(willOpen));
      });
    }

    if (this.el.sasCopySafetyBtn) {
      this.el.sasCopySafetyBtn.addEventListener('click', async () => {
        const textToCopy =
          this.lastSasCopyableText || this.el.sasSafetyNumberText?.textContent || '';
        if (!textToCopy) return;

        let copied = false;
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(textToCopy);
            copied = true;
          }
        } catch {
          copied = false;
        }

        if (!copied) {
          const fallbackArea = document.createElement('textarea');
          fallbackArea.value = textToCopy;
          fallbackArea.setAttribute('readonly', '');
          fallbackArea.className = 'visually-hidden';
          document.body.appendChild(fallbackArea);
          fallbackArea.select();
          try {
            copied = document.execCommand('copy');
          } catch {
            copied = false;
          }
          fallbackArea.remove();
        }

        if (copied) {
          if (this.safetyCopyTimer !== null) {
            clearTimeout(this.safetyCopyTimer);
          }
          this.el.sasCopySafetyBtn.textContent = t('btnCopiedSafety');
          this.safetyCopyTimer = window.setTimeout(() => {
            if (this.el.sasCopySafetyBtn) {
              this.el.sasCopySafetyBtn.textContent = t('btnCopySafety');
            }
            this.safetyCopyTimer = null;
          }, 1800);
        } else {
          this.showAlert(textToCopy, 'info');
        }
      });
    }

    if (this.el.sasMarkVerifiedBtn) {
      this.el.sasMarkVerifiedBtn.addEventListener('click', () => {
        this.setSasVerified(!this.sasVerified);
      });
    }
  }

  setSasVerified(verified) {
    this.sasVerified = Boolean(verified);
    if (this.el.sasVerifyBtn) {
      this.el.sasVerifyBtn.classList.toggle('is-verified', this.sasVerified);
    }
    if (this.el.sasStatusBadge) {
      this.el.sasStatusBadge.textContent = this.sasVerified
        ? t('sasVerifiedShort')
        : t('sasUnverifiedShort');
    }
    if (this.el.sasVerifyStateText) {
      this.el.sasVerifyStateText.textContent = this.sasVerified
        ? t('sasStatusVerified')
        : t('sasStatusUnverified');
      this.el.sasVerifyStateText.classList.toggle('is-verified', this.sasVerified);
    }
    if (this.el.sasMarkVerifiedBtn) {
      this.el.sasMarkVerifiedBtn.setAttribute('aria-pressed', String(this.sasVerified));
      this.el.sasMarkVerifiedBtn.classList.toggle('is-verified', this.sasVerified);
      this.el.sasMarkVerifiedBtn.textContent = this.sasVerified
        ? t('btnUnmarkSasVerified')
        : t('btnMarkSasVerified');
    }
  }

  setMediaE2eeStatus(status = { mode: 'dtls-srtp', frameEncrypted: false }) {
    const frameEncrypted = Boolean(status && status.frameEncrypted);
    this.lastMediaE2eeStatus = {
      mode: status?.mode || (frameEncrypted ? 'script-transform' : 'dtls-srtp'),
      frameEncrypted,
    };
    if (!this.el.mediaE2eeBadge) return;
    this.el.mediaE2eeBadge.textContent = frameEncrypted
      ? t('mediaE2eeFrameActive')
      : t('mediaE2eeDtlsFallback');
    this.el.mediaE2eeBadge.classList.toggle('is-e2ee-frame', frameEncrypted);
  }

  setSasFingerprint({ formatted, safetyNumber = '', copyableText = '' }) {
    if (this.el.sasBadgeText) {
      this.el.sasBadgeText.textContent = formatted;
    }
    if (this.el.sasPopoverEmojis) {
      this.el.sasPopoverEmojis.textContent = formatted;
    }
    if (this.el.sasSafetyNumberText) {
      this.el.sasSafetyNumberText.textContent =
        safetyNumber || '----- ----- ----- ----- ----- ----- ----- ----- ----- ----- ----- -----';
    }
    this.lastSasCopyableText = copyableText || safetyNumber || formatted || '';
    this.setSasVerified(false);
    if (this.el.sasVerifyBtn) {
      this.el.sasVerifyBtn.classList.remove('hidden');
    }
  }

  _renderRatchetMeta() {
    if (!this.el.sasRatchetMeta) return;
    const base = `ECDH P-384 · Ratchet #${this.currentRatchetCount}`;
    this.el.sasRatchetMeta.textContent = this.acceleratedRatchetActive
      ? `${base} · ${t('ratchetFastBadge')}`
      : base;
  }

  setRatchetGeneration(count) {
    this.currentRatchetCount = Number.isFinite(Number(count)) ? Number(count) : 0;
    this._renderRatchetMeta();
  }

  setAcceleratedRatchet(active) {
    this.acceleratedRatchetActive = Boolean(active);
    this._renderRatchetMeta();
  }

  clearSasFingerprint() {
    if (this.safetyCopyTimer !== null) {
      clearTimeout(this.safetyCopyTimer);
      this.safetyCopyTimer = null;
    }
    this.lastSasCopyableText = '';
    if (this.el.sasCopySafetyBtn) {
      this.el.sasCopySafetyBtn.textContent = t('btnCopySafety');
    }
    if (this.el.sasVerifyBtn) {
      this.el.sasVerifyBtn.classList.add('hidden');
      this.el.sasVerifyBtn.setAttribute('aria-expanded', 'false');
    }
    if (this.el.sasInfoPopover) {
      this.el.sasInfoPopover.classList.add('hidden');
    }
    if (this.el.sasBadgeText) {
      this.el.sasBadgeText.textContent = '🛡️ 🐺 ⚡ 🔮 [----]';
    }
    if (this.el.sasPopoverEmojis) {
      this.el.sasPopoverEmojis.textContent = '🛡️ 🐺 ⚡ 🔮 [----]';
    }
    if (this.el.sasSafetyNumberText) {
      this.el.sasSafetyNumberText.textContent =
        '----- ----- ----- ----- ----- ----- ----- ----- ----- ----- ----- -----';
    }
    this.acceleratedRatchetActive = false;
    this.setSasVerified(false);
    this.setRatchetGeneration(0);
  }

  _bindIosModal() {
    if (!this.el.iosInstallCloseBtn || !this.el.iosInstallModal) return;
    this.el.iosInstallCloseBtn.addEventListener('click', () => {
      this.el.iosInstallModal.classList.add('hidden');
    });
    this.el.iosInstallModal.addEventListener('click', (event) => {
      if (event.target === this.el.iosInstallModal) {
        this.el.iosInstallModal.classList.add('hidden');
      }
    });
  }

  setPwaInstallVisible(visible, label = 'Uygulamayı Yükle') {
    if (!this.el.pwaInstallBtn) return;
    this.el.pwaInstallBtn.classList.toggle('hidden', !visible);
    this.el.pwaInstallBtn.textContent = label;
  }

  showIosInstallGuide() {
    if (this.el.iosInstallModal) {
      this.el.iosInstallModal.classList.remove('hidden');
    }
  }

  _bindRoomCodeInput() {
    this.el.joinRoomCodeInput.addEventListener('input', () => {
      const cleaned = this.el.joinRoomCodeInput.value
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '')
        .slice(0, 4);
      if (this.el.joinRoomCodeInput.value !== cleaned) {
        this.el.joinRoomCodeInput.value = cleaned;
      }
    });
  }

  _bindAlertClose() {
    this.el.globalAlertClose.addEventListener('click', () => {
      this.hideAlert();
    });
  }

  _bindPipControls() {
    this.el.hidePipBtn.addEventListener('click', () => {
      this.el.localPipWrap.classList.add('hidden');
      this.el.showPipBtn.classList.remove('hidden');
    });

    this.el.showPipBtn.addEventListener('click', () => {
      this.el.localPipWrap.classList.remove('hidden');
      this.el.showPipBtn.classList.add('hidden');
    });
  }

  _bindVideoFullscreen() {
    const onChange = () => {
      this.syncVideoFullscreenState();
      if (typeof this.onVideoFullscreenChange === 'function') {
        this.onVideoFullscreenChange(this.isVideoStageFullscreen);
      }
    };
    document.addEventListener('fullscreenchange', onChange);
    document.addEventListener('webkitfullscreenchange', onChange);
    window.addEventListener('keydown', (event) => {
      if (
        event.key === 'Escape' &&
        this.el.videoStage?.classList.contains('is-pseudo-fullscreen')
      ) {
        void this.exitVideoFullscreen();
      }
    });

    const toggleStageChat = () => {
      this.stageChatUserHidden = !this.stageChatUserHidden;
      this.syncVideoFullscreenState();
    };
    this.el.stageChatToggleBtn?.addEventListener('click', toggleStageChat);
    this.el.stageChatCloseBtn?.addEventListener('click', () => {
      this.stageChatUserHidden = true;
      this.syncVideoFullscreenState();
    });
  }

  setIsVirtualKeyboardLocked(handler) {
    this.isVirtualKeyboardLockedCallback =
      typeof handler === 'function' ? handler : () => false;
  }

  setOnVideoFullscreenChange(handler) {
    this.onVideoFullscreenChange = typeof handler === 'function' ? handler : null;
  }

  isVideoStageInFullscreen() {
    const stage = this.el.videoStage;
    if (!stage) return false;
    return Boolean(
      document.fullscreenElement === stage ||
        document.webkitFullscreenElement === stage ||
        stage.classList.contains('is-pseudo-fullscreen')
    );
  }

  syncVideoFullscreenState() {
    const active = this.isVideoStageInFullscreen();
    this.isVideoStageFullscreen = active;
    const label = active ? t('btnVideoExitFullscreen') : t('btnVideoFullscreen');
    [this.el.videoStageFullscreenBtn, this.el.toggleVideoFullscreenBtn].forEach((btn) => {
      if (!btn) return;
      btn.textContent = label;
      btn.setAttribute('aria-pressed', String(active));
      btn.classList.toggle('is-active-toggle', active);
    });

    const showStageChat = active && !this.stageChatUserHidden;
    if (this.el.stageLiveChatPanel) {
      this.el.stageLiveChatPanel.classList.toggle('hidden', !showStageChat);
    }
    if (this.el.stageChatToggleBtn) {
      this.el.stageChatToggleBtn.textContent = this.stageChatUserHidden
        ? t('btnStageChatShow')
        : t('btnStageChatHide');
      this.el.stageChatToggleBtn.setAttribute('aria-pressed', String(!this.stageChatUserHidden));
      this.el.stageChatToggleBtn.classList.toggle('is-active-toggle', !this.stageChatUserHidden);
    }
    if (showStageChat && this.el.stageChatMessages) {
      this.el.stageChatMessages.scrollTop = this.el.stageChatMessages.scrollHeight;
    }
  }

  async toggleVideoFullscreen() {
    const stage = this.el.videoStage;
    if (!stage) return false;
    if (this.isVideoStageInFullscreen()) {
      return this.exitVideoFullscreen();
    }

    if (typeof this.onVideoFullscreenChange === 'function') {
      this.onVideoFullscreenChange(true);
    }

    if (!this.isVirtualKeyboardLockedCallback()) {
      try {
        if (typeof stage.requestFullscreen === 'function') {
          await stage.requestFullscreen();
          this.syncVideoFullscreenState();
          return true;
        }
        if (typeof stage.webkitRequestFullscreen === 'function') {
          stage.webkitRequestFullscreen();
          this.syncVideoFullscreenState();
          return true;
        }
      } catch {
        // iOS Safari veya iframe tam ekran kısıtı varsa CSS tam ekran katmanına geç
      }
    }

    stage.classList.add('is-pseudo-fullscreen');
    this.syncVideoFullscreenState();
    return true;
  }

  async exitVideoFullscreen() {
    const stage = this.el.videoStage;
    if (typeof this.onVideoFullscreenChange === 'function') {
      this.onVideoFullscreenChange(false);
    }
    if (stage) {
      stage.classList.remove('is-pseudo-fullscreen');
    }
    try {
      if (stage && document.fullscreenElement === stage && document.exitFullscreen) {
        await document.exitFullscreen();
      } else if (stage && document.webkitFullscreenElement === stage && document.webkitExitFullscreen) {
        document.webkitExitFullscreen();
      }
    } catch {
      // Tam ekran çıkışı zaten gerçekleşmiş olabilir
    }
    this.syncVideoFullscreenState();
    return false;
  }

  setSessionDestroyVisible(visible) {
    const show = Boolean(visible);
    if (this.el.panicDestroyBtn) {
      this.el.panicDestroyBtn.classList.toggle('hidden', !show);
    }
    if (this.el.cmdTitleCloseBtn) {
      this.el.cmdTitleCloseBtn.classList.toggle('hidden', !show);
    }
  }

  _bindPipDrag() {
    const pip = this.el.localPipWrap;
    const stage = this.el.remoteVideoWrap || this.el.videoStage;
    let dragging = false;
    let offsetX = 0;
    let offsetY = 0;

    const getCoords = (event) => {
      if (event.touches && event.touches[0]) {
        return { x: event.touches[0].clientX, y: event.touches[0].clientY };
      }
      return { x: event.clientX, y: event.clientY };
    };

    const startDrag = (event) => {
      if (event.target && event.target.closest('button')) return;
      const stageRect = stage.getBoundingClientRect();
      const pipRect = pip.getBoundingClientRect();
      const { x, y } = getCoords(event);

      dragging = true;
      offsetX = x - pipRect.left;
      offsetY = y - pipRect.top;

      pip.style.right = 'auto';
      pip.style.bottom = 'auto';
      pip.style.left = `${pipRect.left - stageRect.left}px`;
      pip.style.top = `${pipRect.top - stageRect.top}px`;
      pip.classList.add('is-dragging');
    };

    const moveDrag = (event) => {
      if (!dragging) return;
      if (event.cancelable) event.preventDefault();

      const stageRect = stage.getBoundingClientRect();
      const pipWidth = pip.offsetWidth;
      const pipHeight = pip.offsetHeight;
      const { x, y } = getCoords(event);

      const minMargin = 8;
      const maxLeft = Math.max(minMargin, stageRect.width - pipWidth - minMargin);
      const maxTop = Math.max(minMargin, stageRect.height - pipHeight - minMargin);

      const nextLeft = Math.min(maxLeft, Math.max(minMargin, x - stageRect.left - offsetX));
      const nextTop = Math.min(maxTop, Math.max(minMargin, y - stageRect.top - offsetY));

      pip.style.left = `${nextLeft}px`;
      pip.style.top = `${nextTop}px`;
    };

    const endDrag = () => {
      if (!dragging) return;
      dragging = false;
      pip.classList.remove('is-dragging');

      const stageRect = stage.getBoundingClientRect();
      const pipRect = pip.getBoundingClientRect();
      const centerX = pipRect.left - stageRect.left + pipRect.width / 2;
      const centerY = pipRect.top - stageRect.top + pipRect.height / 2;

      const margin = 12;
      const snapLeft =
        centerX < stageRect.width / 2
          ? margin
          : Math.max(margin, stageRect.width - pipRect.width - margin);
      const snapTop =
        centerY < stageRect.height / 2
          ? margin
          : Math.max(margin, stageRect.height - pipRect.height - margin);

      pip.style.left = `${snapLeft}px`;
      pip.style.top = `${snapTop}px`;
    };

    pip.addEventListener('mousedown', startDrag);
    window.addEventListener('mousemove', moveDrag);
    window.addEventListener('mouseup', endDrag);

    pip.addEventListener('touchstart', startDrag, { passive: true });
    window.addEventListener('touchmove', moveDrag, { passive: false });
    window.addEventListener('touchend', endDrag);
  }

  _bindVirtualBoard() {
    const canvas = this.el.virtualBoardCanvas;

    const swatches = document.querySelectorAll('.swatch-btn');
    swatches.forEach((btn) => {
      btn.addEventListener('click', () => {
        swatches.forEach((item) => item.classList.remove('active'));
        btn.classList.add('active');
        this.boardState.penColor = btn.getAttribute('data-color') || '#f8fafc';
      });
    });

    const getCanvasPoint = (event) => {
      const rect = canvas.getBoundingClientRect();
      const clientX = event.touches && event.touches[0] ? event.touches[0].clientX : event.clientX;
      const clientY = event.touches && event.touches[0] ? event.touches[0].clientY : event.clientY;
      return {
        x: ((clientX - rect.left) / rect.width) * canvas.width,
        y: ((clientY - rect.top) / rect.height) * canvas.height,
      };
    };

    const startStroke = (event) => {
      if (event.cancelable) event.preventDefault();
      const pt = getCanvasPoint(event);
      this.boardState.activeStroke = {
        color: this.boardState.penColor,
        width: 5,
        points: [pt],
      };
      this.boardState.strokes.push(this.boardState.activeStroke);
      this.renderVirtualBoardFrame();
    };

    const moveStroke = (event) => {
      if (!this.boardState.activeStroke) return;
      if (event.cancelable) event.preventDefault();
      const pt = getCanvasPoint(event);
      this.boardState.activeStroke.points.push(pt);
      this.renderVirtualBoardFrame();
    };

    const endStroke = () => {
      this.boardState.activeStroke = null;
    };

    canvas.addEventListener('mousedown', startStroke);
    window.addEventListener('mousemove', moveStroke);
    window.addEventListener('mouseup', endStroke);

    canvas.addEventListener('touchstart', startStroke, { passive: false });
    canvas.addEventListener('touchmove', moveStroke, { passive: false });
    window.addEventListener('touchend', endStroke);

    this.el.virtualNoteInput.addEventListener('input', () => {
      this.boardState.noteText = this.el.virtualNoteInput.value;
      this.renderVirtualBoardFrame();
    });

    this.el.virtualImageInput.addEventListener('change', () => {
      const file = this.el.virtualImageInput.files && this.el.virtualImageInput.files[0];
      if (!file) return;

      if (this.boardState.backgroundImageUrl) {
        URL.revokeObjectURL(this.boardState.backgroundImageUrl);
      }

      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        this.boardState.backgroundImage = img;
        this.boardState.backgroundImageUrl = url;
        this.renderVirtualBoardFrame();
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
      };
      img.src = url;
      this.el.virtualImageInput.value = '';
    });

    this.el.clearVirtualImageBtn.addEventListener('click', () => {
      if (this.boardState.backgroundImageUrl) {
        URL.revokeObjectURL(this.boardState.backgroundImageUrl);
      }
      this.boardState.backgroundImage = null;
      this.boardState.backgroundImageUrl = null;
      this.renderVirtualBoardFrame();
    });

    this.el.clearVirtualStrokesBtn.addEventListener('click', () => {
      this.boardState.strokes = [];
      this.boardState.activeStroke = null;
      this.renderVirtualBoardFrame();
    });
  }

  renderVirtualBoardFrame() {
    const canvas = this.el.virtualBoardCanvas;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;

    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 1;
    const step = 40;
    for (let x = step; x < w; x += step) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
    for (let y = step; y < h; y += step) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }

    if (this.boardState.backgroundImage) {
      const img = this.boardState.backgroundImage;
      const scale = Math.min(w / img.width, h / img.height);
      const drawW = img.width * scale;
      const drawH = img.height * scale;
      const drawX = (w - drawW) / 2;
      const drawY = (h - drawH) / 2;
      ctx.drawImage(img, drawX, drawY, drawW, drawH);
    }

    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const stroke of this.boardState.strokes) {
      if (!stroke.points.length) continue;
      ctx.strokeStyle = stroke.color;
      ctx.lineWidth = stroke.width;
      ctx.beginPath();
      ctx.moveTo(stroke.points[0].x, stroke.points[0].y);
      if (stroke.points.length === 1) {
        ctx.lineTo(stroke.points[0].x + 0.1, stroke.points[0].y + 0.1);
      } else {
        for (let i = 1; i < stroke.points.length; i += 1) {
          ctx.lineTo(stroke.points[i].x, stroke.points[i].y);
        }
      }
      ctx.stroke();
    }

    const note = (this.boardState.noteText || '').trim();
    if (note.length > 0) {
      ctx.fillStyle = '#0a0a0a';
      ctx.fillRect(0, h - 84, w, 84);

      ctx.fillStyle = '#ffffff';
      ctx.font = '700 32px Consolas, "Lucida Console", "Courier New", monospace';
      ctx.textBaseline = 'middle';
      ctx.fillText(note.slice(0, 72), 32, h - 42, w - 64);
    }

    // Canlı kare kalp atışı: statik tahta beklerken dahi captureStream ve VP8 kodlayıcısının kare üretmesini sağlar
    this.boardState.heartbeatPhase = (this.boardState.heartbeatPhase + 1) % 2;
    const isBright = this.boardState.heartbeatPhase === 0;
    ctx.fillStyle = 'rgba(0, 0, 0, 0.72)';
    ctx.fillRect(w - 138, 16, 122, 32);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
    ctx.lineWidth = 1;
    ctx.strokeRect(w - 138, 16, 122, 32);
    ctx.fillStyle = isBright ? '#10b981' : '#059669';
    ctx.beginPath();
    ctx.arc(w - 118, 32, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#f8fafc';
    ctx.font = '700 14px Consolas, "Lucida Console", "Courier New", monospace';
    ctx.textBaseline = 'middle';
    ctx.fillText('LIVE BOARD', w - 104, 32);
  }

  setVirtualBoardVisible(visible) {
    this.el.virtualBoardPanel.classList.toggle('hidden', !visible);

    if (visible) {
      this.renderVirtualBoardFrame();
      if (this.boardState.activeTimer === null) {
        this.boardState.activeTimer = window.setInterval(() => {
          this.renderVirtualBoardFrame();
        }, 100);
      }
    } else if (this.boardState.activeTimer !== null) {
      clearInterval(this.boardState.activeTimer);
      this.boardState.activeTimer = null;
    }
  }

  clearVirtualBoardMemory() {
    this.setVirtualBoardVisible(false);
    this.boardState.strokes = [];
    this.boardState.activeStroke = null;
    this.boardState.noteText = '';
    this.el.virtualNoteInput.value = '';
    if (this.boardState.backgroundImageUrl) {
      URL.revokeObjectURL(this.boardState.backgroundImageUrl);
    }
    this.boardState.backgroundImage = null;
    this.boardState.backgroundImageUrl = null;
    this.renderVirtualBoardFrame();
  }

  bindDropzone(dropzoneEl, inputEl, onFileSelected) {
    const openPicker = (event) => {
      if (event && event.target === inputEl) return;
      if (dropzoneEl.classList.contains('is-disabled')) return;
      inputEl.click();
    };

    dropzoneEl.addEventListener('click', openPicker);
    dropzoneEl.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        openPicker();
      }
    });

    inputEl.addEventListener('change', () => {
      const file = inputEl.files && inputEl.files[0];
      if (file) {
        onFileSelected(file);
      }
      inputEl.value = '';
    });

    dropzoneEl.addEventListener('dragover', (event) => {
      event.preventDefault();
      if (!dropzoneEl.classList.contains('is-disabled')) {
        dropzoneEl.classList.add('is-dragover');
      }
    });

    dropzoneEl.addEventListener('dragleave', () => {
      dropzoneEl.classList.remove('is-dragover');
    });

    dropzoneEl.addEventListener('drop', (event) => {
      event.preventDefault();
      dropzoneEl.classList.remove('is-dragover');
      if (dropzoneEl.classList.contains('is-disabled')) return;
      const file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
      if (file) {
        onFileSelected(file);
      }
    });
  }

  bindContainerDropzone(containerEl, onFileSelected) {
    containerEl.addEventListener('dragover', (event) => {
      if (event.dataTransfer && Array.from(event.dataTransfer.types).includes('Files')) {
        event.preventDefault();
        containerEl.classList.add('is-dragover');
      }
    });

    containerEl.addEventListener('dragleave', (event) => {
      if (!containerEl.contains(event.relatedTarget)) {
        containerEl.classList.remove('is-dragover');
      }
    });

    containerEl.addEventListener('drop', (event) => {
      containerEl.classList.remove('is-dragover');
      const file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
      if (file) {
        event.preventDefault();
        onFileSelected(file);
      }
    });
  }

  showAlert(message, level = 'error') {
    this.el.globalAlertText.textContent = message;
    this.el.globalAlert.setAttribute('data-level', level);
    this.el.globalAlert.classList.remove('hidden');
  }

  hideAlert() {
    this.el.globalAlert.classList.add('hidden');
    this.el.globalAlertText.textContent = '';
  }

  setConnectionStatus(stateKey, labelText) {
    this.lastConnectionStateKey = stateKey;
    this.el.connectionStateText.setAttribute('data-state', stateKey);
    this.el.connectionStateText.textContent = labelText;
  }

  setRttMs(rttMs) {
    this.lastRttMs = rttMs;
    this.el.rttIndicator.textContent =
      typeof rttMs === 'number' ? t('rttLabel', { ms: rttMs }) : t('rttEmpty');
  }

  setHostRoomCode(code) {
    this.el.hostRoomCodeDisplay.textContent = code || '----';
  }

  showCopiedFeedback() {
    if (this.copyFeedbackTimer !== null) {
      clearTimeout(this.copyFeedbackTimer);
    }
    this.el.copyRoomCodeBtn.textContent = t('btnCopied');
    this.copyFeedbackTimer = window.setTimeout(() => {
      this.el.copyRoomCodeBtn.textContent = t('btnCopy');
      this.copyFeedbackTimer = null;
    }, 1800);
  }

  showRandomPinCopiedFeedback() {
    if (!this.el.generateHostPinBtn) return;
    if (this.randomPinFeedbackTimer !== null) {
      clearTimeout(this.randomPinFeedbackTimer);
    }
    this.el.generateHostPinBtn.textContent = t('btnRandomPinCopied');
    this.randomPinFeedbackTimer = window.setTimeout(() => {
      if (this.el.generateHostPinBtn) {
        this.el.generateHostPinBtn.textContent = t('btnGenerateRandomPin');
      }
      this.randomPinFeedbackTimer = null;
    }, 2200);
  }

  showHostPinCopiedFeedback() {
    if (!this.el.copyHostPinBtn) return;
    if (this.pinCopyFeedbackTimer !== null) {
      clearTimeout(this.pinCopyFeedbackTimer);
    }
    this.el.copyHostPinBtn.textContent = t('btnPinCopied');
    this.pinCopyFeedbackTimer = window.setTimeout(() => {
      if (this.el.copyHostPinBtn) {
        this.el.copyHostPinBtn.textContent = t('btnCopyPin');
      }
      this.pinCopyFeedbackTimer = null;
    }, 2200);
  }

  showShareInviteCopiedFeedback() {
    if (!this.el.shareHostInviteBtn) return;
    if (this.inviteCopyFeedbackTimer !== null) {
      clearTimeout(this.inviteCopyFeedbackTimer);
    }
    this.el.shareHostInviteBtn.textContent = t('btnInviteCopied');
    this.inviteCopyFeedbackTimer = window.setTimeout(() => {
      if (this.el.shareHostInviteBtn) {
        this.el.shareHostInviteBtn.textContent = t('btnShareInvite');
      }
      this.inviteCopyFeedbackTimer = null;
    }, 2200);
  }

  setPinAutoCopyHint(copied) {
    if (!this.el.pinAutoCopyHint) return;
    const isCopied = Boolean(copied);
    this.el.pinAutoCopyHint.classList.toggle('is-copied', isCopied);
    this.el.pinAutoCopyHint.textContent = isCopied
      ? t('pinAutoCopyHintCopied')
      : t('pinAutoCopyHintDefault');
  }

  showJoinPastedFeedback() {
    if (!this.el.pasteJoinPinBtn) return;
    if (this.joinPasteFeedbackTimer !== null) {
      clearTimeout(this.joinPasteFeedbackTimer);
    }
    this.el.pasteJoinPinBtn.textContent = t('btnJoinPasted');
    this.joinPasteFeedbackTimer = window.setTimeout(() => {
      if (this.el.pasteJoinPinBtn) {
        this.el.pasteJoinPinBtn.textContent = t('btnPasteJoinPin');
      }
      this.joinPasteFeedbackTimer = null;
    }, 2200);
  }

  setJoinPasteFallbackVisible(visible) {
    if (!this.el.joinPasteFallbackRow) return;
    const show = Boolean(visible);
    this.el.joinPasteFallbackRow.classList.toggle('hidden', !show);
    if (!show && this.el.joinPasteFallbackInput) {
      this.el.joinPasteFallbackInput.value = '';
    }
  }

  getJoinRoomCode() {
    return this.el.joinRoomCodeInput.value.trim().toUpperCase();
  }

  getPinSessionMode() {
    return this.el.pinModeMedia.checked ? 'media' : 'data-only';
  }

  setPinHostBusy(busy, statusText = '') {
    this.el.pinModeData.disabled = busy;
    this.el.pinModeMedia.disabled = busy;
    this.el.pinHostInput.disabled = busy;
    if (this.el.generateHostPinBtn) this.el.generateHostPinBtn.disabled = busy;
    if (this.el.copyHostPinBtn) this.el.copyHostPinBtn.disabled = busy;
    if (this.el.shareHostInviteBtn) this.el.shareHostInviteBtn.disabled = busy;
    if (this.el.hostKeyboardBtn) this.el.hostKeyboardBtn.disabled = busy;
    this.el.pinHostStartBtn.disabled = busy;
    this.el.joinRoomCodeInput.disabled = busy;
    this.el.pinJoinInput.disabled = busy;
    if (this.el.pasteJoinPinBtn) this.el.pasteJoinPinBtn.disabled = busy;
    if (this.el.joinKeyboardBtn) this.el.joinKeyboardBtn.disabled = busy;
    this.el.pinJoinStartBtn.disabled = busy;
    if (busy) {
      this.setJoinPasteFallbackVisible(false);
    }

    this.el.pinHostCancelBtn.classList.toggle('hidden', !busy);
    this.el.pinWaitingBox.classList.toggle('hidden', !busy);
    if (statusText) {
      this.el.pinHostStatusText.textContent = statusText;
    }
  }

  setPinCountdownSeconds(seconds) {
    this.el.pinCountdownText.textContent = formatCountdown(seconds);
  }

  setPinJoinBusy(busy, statusText = '') {
    this.el.pinModeData.disabled = busy;
    this.el.pinModeMedia.disabled = busy;
    this.el.pinHostInput.disabled = busy;
    if (this.el.generateHostPinBtn) this.el.generateHostPinBtn.disabled = busy;
    if (this.el.copyHostPinBtn) this.el.copyHostPinBtn.disabled = busy;
    if (this.el.shareHostInviteBtn) this.el.shareHostInviteBtn.disabled = busy;
    if (this.el.hostKeyboardBtn) this.el.hostKeyboardBtn.disabled = busy;
    this.el.pinHostStartBtn.disabled = busy;
    this.el.joinRoomCodeInput.disabled = busy;
    this.el.pinJoinInput.disabled = busy;
    if (this.el.pasteJoinPinBtn) this.el.pasteJoinPinBtn.disabled = busy;
    if (this.el.joinKeyboardBtn) this.el.joinKeyboardBtn.disabled = busy;
    this.el.pinJoinStartBtn.disabled = busy;
    if (busy) {
      this.setJoinPasteFallbackVisible(false);
    }

    this.el.pinJoinCancelBtn.classList.toggle('hidden', !busy);
    this.el.pinJoinStatusText.textContent = statusText;
  }

  showWizardView() {
    this.el.wizardView.classList.remove('hidden');
    this.el.commView.classList.add('hidden');
  }

  enterCommunicationMode() {
    this.el.wizardView.classList.add('hidden');
    this.el.commView.classList.remove('hidden');
  }

  showAccessGrantedBanner() {
    if (!this.el.accessGrantedBanner) return;
    if (this.accessBannerTimer !== null) {
      clearTimeout(this.accessBannerTimer);
      this.accessBannerTimer = null;
    }
    this.el.accessGrantedBanner.classList.remove('hidden');
    this.accessBannerTimer = window.setTimeout(() => {
      this.el.accessGrantedBanner?.classList.add('hidden');
      this.accessBannerTimer = null;
    }, 3200);
  }

  showIntrusionAlert(reason = '') {
    if (!this.el.intrusionAlertBanner) return;
    if (this.el.intrusionAlertText) {
      this.el.intrusionAlertText.textContent =
        reason ||
        'Üçüncü bir kişi odaya erişmeye çalıştı. Erişim engellendi ve ECDH oturum anahtarı daha kısa aralıklarla yenilenmeye başlandı.';
    }
    this.el.intrusionAlertBanner.classList.remove('hidden');
  }

  hideIntrusionAlert() {
    if (this.el.intrusionAlertBanner) {
      this.el.intrusionAlertBanner.classList.add('hidden');
    }
  }

  setLowDataMode(enabled) {
    if (!this.el.lowDataModeBtn) return;
    const isOn = Boolean(enabled);
    this.el.lowDataModeBtn.setAttribute('aria-pressed', String(isOn));
    this.el.lowDataModeBtn.classList.toggle('is-cmd-lock-active', isOn);
    this.el.lowDataModeBtn.textContent = isOn
      ? '[ LOW_DATA_MODE: ON ]'
      : '[ LOW_DATA_MODE: OFF ]';
  }

  setVoiceProfile(profile = 'NORMAL') {
    if (!Array.isArray(this.el.voiceProfileBtns)) return;
    const active = String(profile || 'NORMAL');
    this.el.voiceProfileBtns.forEach((btn) => {
      const isSelected = btn.dataset.voiceProfile === active;
      btn.setAttribute('aria-pressed', String(isSelected));
      btn.classList.toggle('is-cmd-lock-active', isSelected);
    });
  }

  showVideoSection(visible) {
    const show = Boolean(visible);
    if (!show) {
      void this.exitVideoFullscreen();
    }
    this.el.videoSection.classList.toggle('hidden', !show);
    this.el.commLayout?.classList.toggle('has-live-media', show);
    this.el.chatMessages?.classList.toggle('is-stream-feed', show);
    if (show && this.el.chatMessages) {
      this.el.chatMessages.scrollTop = this.el.chatMessages.scrollHeight;
    }
  }

  _clearPendingAudioUnlock() {
    if (typeof this._pendingAudioUnlockCleanup === 'function') {
      this._pendingAudioUnlockCleanup();
      this._pendingAudioUnlockCleanup = null;
    }
  }

  _playMediaElement(videoEl, { allowGestureUnlock = false, hasAudio = true } = {}) {
    if (!videoEl || typeof videoEl.play !== 'function') return;
    try {
      const result = videoEl.play();
      if (result && typeof result.catch === 'function') {
        result.catch((err) => {
          if (allowGestureUnlock && err && err.name === 'NotAllowedError') {
            // Sesli otomatik oynatma engellendiyse görüntünün/ekran paylaşımının anında akması için geçici sessiz oynat
            if (!videoEl.muted) {
              videoEl.muted = true;
              void videoEl.play().catch(() => {});
            }
            if (hasAudio) {
              this.showAlert(
                'Tarayıcı uzaktan ses oynatmayı bekletti; sesi açmak için ekrana dokunun.',
                'info'
              );
            }
            this._clearPendingAudioUnlock();
            const unlock = () => {
              this._clearPendingAudioUnlock();
              if (videoEl.srcObject) {
                videoEl.muted = false;
                void videoEl.play().catch(() => {});
              }
            };
            this._pendingAudioUnlockCleanup = () => {
              document.removeEventListener('pointerdown', unlock, true);
              document.removeEventListener('keydown', unlock, true);
            };
            document.addEventListener('pointerdown', unlock, { once: true, capture: true });
            document.addEventListener('keydown', unlock, { once: true, capture: true });
          }
        });
      }
    } catch {
      // ignore synchronous play errors
    }
  }

  setLocalVideoStream(stream, { isScreenShare = false, facingMode = 'user' } = {}) {
    const nextStream = stream || null;
    if (this.el.localVideo.srcObject !== nextStream) {
      this.el.localVideo.srcObject = nextStream;
    }
    if (!nextStream) {
      this.el.localVideo.removeAttribute('src');
      this.el.localVideo.load?.();
    }
    this.el.localVideo.classList.toggle('is-screen-share', Boolean(isScreenShare));
    this.el.localVideo.classList.toggle('is-back-camera', facingMode === 'environment');

    if (nextStream) {
      this.showVideoSection(true);
      this._playMediaElement(this.el.localVideo, { allowGestureUnlock: false });
      this.el.mediaStatusLabel.textContent = isScreenShare
        ? 'Ekran Paylaşımı Aktif'
        : 'Yerel Medya Aktif';
    }
  }

  setRemoteVideoStream(stream, { hasVideo = true, hasAudio = true } = {}) {
    const nextStream = stream || null;
    if (this.el.remoteVideo.srcObject !== nextStream) {
      this.el.remoteVideo.srcObject = nextStream;
    }
    if (!nextStream) {
      this.el.remoteVideo.removeAttribute('src');
      this.el.remoteVideo.load?.();
    }
    this.el.remoteVideoPlaceholder.classList.toggle('hidden', Boolean(nextStream && hasVideo));
    if (nextStream) {
      this.showVideoSection(true);
      this._playMediaElement(this.el.remoteVideo, { allowGestureUnlock: true, hasAudio });
      this.el.mediaStatusLabel.textContent = hasVideo
        ? 'Canlı Görüşme Aktif'
        : 'Ses Akışı Aktif';
    }
  }

  setRemoteMediaState({ hasVideo = false, hasAudio = false } = {}) {
    this.el.remoteVideoPlaceholder.classList.toggle('hidden', Boolean(hasVideo));
    if (hasVideo) {
      this.showVideoSection(true);
      if (this.el.remoteVideo.srcObject) {
        this._playMediaElement(this.el.remoteVideo, { allowGestureUnlock: true, hasAudio });
      }
      this.el.mediaStatusLabel.textContent = 'Canlı Görüşme Aktif';
    } else if (hasAudio) {
      this.showVideoSection(true);
      if (this.el.remoteVideo.srcObject) {
        this._playMediaElement(this.el.remoteVideo, { allowGestureUnlock: true, hasAudio: true });
      }
      this.el.mediaStatusLabel.textContent = 'Ses Akışı Aktif';
    }
  }

  updateMediaButtons(
    isMuted,
    isCameraOff,
    isScreenSharing,
    isVirtualScreen,
    facingMode,
    hasLocalMedia,
    canAttachMedia
  ) {
    this.lastMediaState = [
      isMuted,
      isCameraOff,
      isScreenSharing,
      isVirtualScreen,
      facingMode,
      hasLocalMedia,
      canAttachMedia,
    ];
    this.el.toggleMicBtn.disabled = !hasLocalMedia;
    this.el.toggleCamBtn.disabled = !hasLocalMedia && !canAttachMedia;
    this.el.switchCameraBtn.disabled = !hasLocalMedia || isScreenSharing;
    this.el.toggleScreenShareBtn.disabled = !canAttachMedia;

    if (this.el.enableMediaCallBtn) {
      this.el.enableMediaCallBtn.classList.toggle('hidden', hasLocalMedia || !canAttachMedia);
    }
    if (this.el.enableScreenShareBtn) {
      this.el.enableScreenShareBtn.classList.toggle(
        'hidden',
        hasLocalMedia || isScreenSharing || !canAttachMedia
      );
    }

    this.el.toggleMicBtn.textContent = isMuted ? t('btnMicUnmute') : t('btnMicMute');
    this.el.toggleMicBtn.classList.toggle('is-active-toggle', isMuted);

    this.el.toggleCamBtn.textContent = !hasLocalMedia || isCameraOff ? t('btnCamOn') : t('btnCamOff');
    this.el.toggleCamBtn.classList.toggle('is-active-toggle', hasLocalMedia && isCameraOff);

    this.el.switchCameraBtn.textContent =
      facingMode === 'environment' ? t('btnSwitchCamFront') : t('btnSwitchCamBack');

    this.el.toggleScreenShareBtn.textContent = isScreenSharing
      ? isVirtualScreen
        ? t('btnVirtualScreenStop')
        : t('btnScreenShareStop')
      : t('btnScreenShareStart');
    this.el.toggleScreenShareBtn.classList.toggle('is-active-share', isScreenSharing);
  }

  setVirtualOnlyLockState(locked) {
    const isLocked = Boolean(locked);
    this.lastVirtualOnlyLock = isLocked;
    if (this.el.virtualOnlyToggleBtn) {
      this.el.virtualOnlyToggleBtn.setAttribute('aria-pressed', String(isLocked));
      this.el.virtualOnlyToggleBtn.classList.toggle('is-cmd-lock-active', isLocked);
      this.el.virtualOnlyToggleBtn.textContent = isLocked
        ? t('btnVirtualOnlyOn')
        : t('btnVirtualOnlyOff');
    }
    if (this.el.settingsVirtualOnlyCheck) {
      this.el.settingsVirtualOnlyCheck.checked = isLocked;
    }
  }

  setKeyboardLayoutState(layoutMode) {
    const isShuffled = layoutMode === 'shuffled';
    this.lastKbLayoutMode = isShuffled ? 'shuffled' : 'qwerty';
    if (this.el.kbLayoutTopbarBtn) {
      this.el.kbLayoutTopbarBtn.setAttribute('aria-pressed', String(isShuffled));
      this.el.kbLayoutTopbarBtn.classList.toggle('is-cmd-lock-active', isShuffled);
      this.el.kbLayoutTopbarBtn.textContent = isShuffled
        ? t('skLayoutShuffled')
        : t('skLayoutQwerty');
    }
    if (this.el.settingsKbLayoutSelect) {
      this.el.settingsKbLayoutSelect.value = this.lastKbLayoutMode;
    }
  }

  setParanoidState(enabled) {
    if (this.el.settingsParanoidCheck) {
      this.el.settingsParanoidCheck.checked = Boolean(enabled);
    }
  }

  setKeyboardToggleActive(visible, targetEl = null) {
    const isOpen = Boolean(visible);
    const applyBtnState = (btn, active) => {
      if (!btn) return;
      btn.setAttribute('aria-pressed', String(active));
      btn.classList.toggle('is-active-toggle', active);
    };

    applyBtnState(this.el.chatKeyboardBtn, isOpen && (!targetEl || targetEl === this.el.chatInput));
    applyBtnState(this.el.stageChatKeyboardBtn, isOpen && targetEl === this.el.stageChatInput);
    applyBtnState(this.el.hostKeyboardBtn, isOpen && targetEl === this.el.pinHostInput);
    applyBtnState(
      this.el.joinKeyboardBtn,
      isOpen && (targetEl === this.el.joinRoomCodeInput || targetEl === this.el.pinJoinInput)
    );
    applyBtnState(
      this.el.autoLockKeyboardBtn,
      isOpen && targetEl === this.el.autoLockPasswordInput
    );
  }

  setChatEnabled(enabled, statusText) {
    this.lastChatEnabled = Boolean(enabled);
    this.el.chatChannelStatus.textContent = statusText;
    this.el.chatInput.disabled = !enabled;
    this.el.chatSendBtn.disabled = !enabled;
    if (this.el.chatKeyboardBtn) {
      this.el.chatKeyboardBtn.disabled = !enabled;
    }
    if (this.el.stageChatInput) {
      this.el.stageChatInput.disabled = !enabled;
      this.el.stageChatInput.placeholder = enabled
        ? t('chatInputPlaceholder')
        : t('chatInputDisabled');
    }
    if (this.el.stageChatSendBtn) {
      this.el.stageChatSendBtn.disabled = !enabled;
    }
    if (this.el.stageChatKeyboardBtn) {
      this.el.stageChatKeyboardBtn.disabled = !enabled;
    }
    if (this.el.stageChatChannelBadge) {
      this.el.stageChatChannelBadge.textContent = enabled ? 'ECDH P-384' : t('chatStatusClosed');
    }
    if (this.el.stegoModeToggleBtn) {
      this.el.stegoModeToggleBtn.classList.toggle('hidden', !enabled);
      this.el.stegoModeToggleBtn.disabled = !enabled;
    }
    if (!enabled) {
      this.setStegoPanelVisible(false);
    }
    if (this.el.disappearingTimerSelect) {
      this.el.disappearingTimerSelect.disabled = !enabled;
    }
    this.el.chatInput.placeholder = enabled
      ? t('chatInputPlaceholder')
      : t('chatInputDisabled');
  }

  setOnDecodeStegoFile(handler) {
    this.onDecodeStegoFile = typeof handler === 'function' ? handler : null;
  }

  setStegoPanelVisible(visible) {
    const show = Boolean(visible);
    if (this.el.stegoComposerPanel) {
      this.el.stegoComposerPanel.classList.toggle('hidden', !show);
    }
    if (this.el.stegoModeToggleBtn) {
      this.el.stegoModeToggleBtn.setAttribute('aria-expanded', String(show));
      this.el.stegoModeToggleBtn.classList.toggle('is-cmd-lock-active', show);
    }
  }

  isStegoPanelVisible() {
    return Boolean(this.el.stegoComposerPanel && !this.el.stegoComposerPanel.classList.contains('hidden'));
  }

  setStegoCarrierLabel(text) {
    if (this.el.stegoCarrierLabel) {
      this.el.stegoCarrierLabel.textContent = text || 'Taşıyıcı görsel seçilmedi';
    }
  }

  setStegoSecretFileLabel(text, hasFile = false) {
    if (this.el.stegoSecretFileLabel) {
      this.el.stegoSecretFileLabel.textContent = text || 'Gizli dosya seçilmedi';
    }
    if (this.el.stegoClearSecretFileBtn) {
      this.el.stegoClearSecretFileBtn.classList.toggle('hidden', !hasFile);
    }
  }

  setStegoSendBusy(busy) {
    if (this.el.stegoSendBtn) {
      this.el.stegoSendBtn.disabled = Boolean(busy);
      this.el.stegoSendBtn.textContent = busy
        ? '[ LSB_İŞLENİYOR... ]'
        : '[ PNG_OLUŞTUR_VE_GÖNDER ]';
    }
  }

  resetStegoComposer() {
    this.setStegoPanelVisible(false);
    if (this.el.stegoCarrierInput) this.el.stegoCarrierInput.value = '';
    if (this.el.stegoSecretFileInput) this.el.stegoSecretFileInput.value = '';
    if (this.el.stegoSecretTextInput) this.el.stegoSecretTextInput.value = '';
    this.setStegoCarrierLabel('Taşıyıcı görsel seçilmedi');
    this.setStegoSecretFileLabel('Gizli dosya seçilmedi', false);
    this.setStegoSendBusy(false);
  }

  showStegoDecodedResult(sourceName, decoded) {
    if (!this.el.stegoDecodeBox) return;
    if (this.stegoDecodeObjectUrl) {
      URL.revokeObjectURL(this.stegoDecodeObjectUrl);
      this.stegoDecodeObjectUrl = null;
    }

    if (this.el.stegoDecodeTitle) {
      this.el.stegoDecodeTitle.textContent = `[ DECODE_LSB ] // ${sourceName || 'PNG'} ÇÖZÜLDÜ`;
    }

    if (decoded && decoded.kind === 'text') {
      if (this.el.stegoDecodeText) {
        this.el.stegoDecodeText.textContent = decoded.text;
        this.el.stegoDecodeText.classList.remove('hidden');
      }
      if (this.el.stegoDecodeFileRow) {
        this.el.stegoDecodeFileRow.classList.add('hidden');
      }
    } else if (decoded && decoded.kind === 'file' && decoded.blob) {
      this.stegoDecodeObjectUrl = URL.createObjectURL(decoded.blob);
      if (this.el.stegoDecodeText) {
        this.el.stegoDecodeText.textContent = '';
        this.el.stegoDecodeText.classList.add('hidden');
      }
      if (this.el.stegoDecodeFileMeta) {
        this.el.stegoDecodeFileMeta.textContent = `${decoded.name} (${formatBytes(decoded.size)})`;
      }
      if (this.el.stegoDecodeDownloadLink) {
        this.el.stegoDecodeDownloadLink.href = this.stegoDecodeObjectUrl;
        this.el.stegoDecodeDownloadLink.download = decoded.name || 'gizli_dosya.bin';
      }
      if (this.el.stegoDecodeFileRow) {
        this.el.stegoDecodeFileRow.classList.remove('hidden');
      }
    }

    this.el.stegoDecodeBox.classList.remove('hidden');
  }

  clearStegoDecodedResult() {
    if (this.stegoDecodeObjectUrl) {
      URL.revokeObjectURL(this.stegoDecodeObjectUrl);
      this.stegoDecodeObjectUrl = null;
    }
    if (this.el.stegoDecodeText) {
      this.el.stegoDecodeText.textContent = '';
      this.el.stegoDecodeText.classList.add('hidden');
    }
    if (this.el.stegoDecodeFileMeta) {
      this.el.stegoDecodeFileMeta.textContent = '';
    }
    if (this.el.stegoDecodeDownloadLink) {
      this.el.stegoDecodeDownloadLink.href = '#';
    }
    if (this.el.stegoDecodeFileRow) {
      this.el.stegoDecodeFileRow.classList.add('hidden');
    }
    if (this.el.stegoDecodeBox) {
      this.el.stegoDecodeBox.classList.add('hidden');
    }
  }

  setDisappearingTimerValue(ttlMs) {
    if (this.el.disappearingTimerSelect) {
      this.el.disappearingTimerSelect.value = String(ttlMs || 0);
    }
  }

  setPeerTyping(isTyping) {
    this.el.typingIndicator.classList.toggle('hidden', !isTyping);
    this.el.stageTypingIndicator?.classList.toggle('hidden', !isTyping);
  }

  _ensureExpiryTicker() {
    if (this.expiryTicker !== null) return;
    this.expiryTicker = window.setInterval(() => {
      if (this.messageRows.size === 0) {
        clearInterval(this.expiryTicker);
        this.expiryTicker = null;
        return;
      }

      const now = Date.now();
      this.messageRows.forEach((entry) => {
        if (!entry.expiresAt) return;
        const secsLeft = Math.max(0, Math.ceil((entry.expiresAt - now) / 1000));
        const label = ` · ⏱ ${secsLeft} sn`;
        if (entry.ttlEl) entry.ttlEl.textContent = label;
        if (entry.stageTtlEl) entry.stageTtlEl.textContent = label;
      });
    }, 500);
  }

  _createChatBubbleNode({ sender, text, timestamp, ttlMs = 0, expiresAt = null, delivered }) {
    const bubble = document.createElement('div');
    bubble.className = 'chat-bubble';
    if (sender === 'self') bubble.classList.add('is-self');
    else if (sender === 'peer') bubble.classList.add('is-peer');
    else bubble.className = 'chat-bubble is-system';

    const body = document.createElement('p');
    body.className = 'chat-text';
    body.textContent = text;
    bubble.appendChild(body);

    let ttlSpan = null;
    let ackSpan = null;
    if (sender !== 'system') {
      const meta = document.createElement('span');
      meta.className = 'chat-meta';
      const whoEl = document.createElement('span');
      whoEl.className = 'chat-who';
      whoEl.dataset.sender = sender;
      whoEl.textContent = sender === 'self' ? t('videoLabelSelf') : t('videoLabelPeer');
      meta.appendChild(whoEl);
      meta.appendChild(document.createTextNode(` · ${formatTime(timestamp)}`));

      if (ttlMs > 0 && expiresAt) {
        ttlSpan = document.createElement('span');
        ttlSpan.className = 'chat-ttl';
        const secsLeft = Math.max(1, Math.ceil((expiresAt - Date.now()) / 1000));
        ttlSpan.textContent = ` · ⏱ ${secsLeft} sn`;
        meta.appendChild(ttlSpan);
      }

      if (sender === 'self') {
        ackSpan = document.createElement('span');
        ackSpan.className = 'chat-ack';
        ackSpan.dataset.delivered = delivered ? 'true' : 'false';
        ackSpan.textContent = ` ${delivered ? t('chatAckDelivered') : t('chatAckSending')}`;
        if (delivered) ackSpan.classList.add('is-delivered');
        meta.appendChild(ackSpan);
      }

      bubble.appendChild(meta);
    }

    return { bubble, ttlSpan, ackSpan };
  }

  appendChatMessage({ id, sender, text, timestamp, ttlMs = 0, expiresAt = null, delivered }) {
    this.el.chatEmptyState.classList.add('hidden');
    this.el.stageChatEmptyState?.classList.add('hidden');

    const primary = this._createChatBubbleNode({
      sender,
      text,
      timestamp,
      ttlMs,
      expiresAt,
      delivered,
    });

    let stageNode = null;
    if (this.el.stageChatMessages) {
      stageNode = this._createChatBubbleNode({
        sender,
        text,
        timestamp,
        ttlMs,
        expiresAt,
        delivered,
      });
    }

    if (id) {
      if (primary.ackSpan || stageNode?.ackSpan) {
        this.messageAckEls.set(id, {
          ackEl: primary.ackSpan,
          stageAckEl: stageNode?.ackSpan || null,
        });
      }
      this.messageRows.set(id, {
        bubble: primary.bubble,
        ttlEl: primary.ttlSpan,
        stageBubble: stageNode?.bubble || null,
        stageTtlEl: stageNode?.ttlSpan || null,
        expiresAt,
      });
      if (primary.ttlSpan || stageNode?.ttlSpan) {
        this._ensureExpiryTicker();
      }
    }

    this.el.chatMessages.appendChild(primary.bubble);
    this.el.chatMessages.scrollTop = this.el.chatMessages.scrollHeight;

    if (this.el.stageChatMessages && stageNode) {
      this.el.stageChatMessages.appendChild(stageNode.bubble);
      this.el.stageChatMessages.scrollTop = this.el.stageChatMessages.scrollHeight;
    }
  }

  removeChatMessage(id) {
    const entry = this.messageRows.get(id);
    if (entry) {
      entry.bubble?.remove();
      entry.stageBubble?.remove();
      this.messageRows.delete(id);
    }
    this.messageAckEls.delete(id);

    const remainingBubbles = Array.from(this.el.chatMessages.children).filter(
      (child) => child !== this.el.chatEmptyState
    );
    if (remainingBubbles.length === 0) {
      this.el.chatEmptyState.classList.remove('hidden');
    }

    if (this.el.stageChatMessages) {
      const remainingStage = Array.from(this.el.stageChatMessages.children).filter(
        (child) => child !== this.el.stageChatEmptyState
      );
      if (remainingStage.length === 0) {
        this.el.stageChatEmptyState?.classList.remove('hidden');
      }
    }
  }

  clearChatMessages() {
    if (this.expiryTicker !== null) {
      clearInterval(this.expiryTicker);
      this.expiryTicker = null;
    }
    this.messageRows.clear();
    this.messageAckEls.clear();
    Array.from(this.el.chatMessages.children).forEach((child) => {
      if (child !== this.el.chatEmptyState) {
        child.remove();
      }
    });
    this.el.chatEmptyState.classList.remove('hidden');

    if (this.el.stageChatMessages) {
      Array.from(this.el.stageChatMessages.children).forEach((child) => {
        if (child !== this.el.stageChatEmptyState) {
          child.remove();
        }
      });
      this.el.stageChatEmptyState?.classList.remove('hidden');
    }
  }

  markMessageDelivered(id) {
    const entry = this.messageAckEls.get(id);
    if (!entry) return;
    [entry.ackEl, entry.stageAckEl].forEach((ackEl) => {
      if (!ackEl) return;
      ackEl.dataset.delivered = 'true';
      ackEl.textContent = ` ${t('chatAckDelivered')}`;
      ackEl.classList.add('is-delivered');
    });
  }

  setFileTransferEnabled(enabled) {
    this.lastFileTransferEnabled = Boolean(enabled);
    this.el.fileTransferDropzone.classList.toggle('is-disabled', !enabled);
    this.el.fileTransferInput.disabled = !enabled;
    this.el.fileTransferHint.textContent = enabled
      ? t('transferDropHint')
      : t('transferWaitConnection');
  }

  upsertTransferItem(transfer) {
    this.el.transferEmptyState.classList.add('hidden');

    let row = this.transferRows.get(transfer.id);
    if (!row) {
      const container = document.createElement('div');
      container.className = 'transfer-item';

      const topRow = document.createElement('div');
      topRow.className = 'transfer-item-top';

      const filenameEl = document.createElement('span');
      filenameEl.className = 'transfer-filename';
      filenameEl.title = transfer.name;

      const metaEl = document.createElement('span');
      metaEl.className = 'transfer-meta';

      topRow.appendChild(filenameEl);
      topRow.appendChild(metaEl);

      const track = document.createElement('div');
      track.className = 'progress-track';
      const fill = document.createElement('div');
      fill.className = 'progress-fill';
      track.appendChild(fill);

      const bottomRow = document.createElement('div');
      bottomRow.className = 'transfer-item-bottom';

      const statusEl = document.createElement('span');
      const actionSlot = document.createElement('span');
      actionSlot.className = 'transfer-action-slot';

      bottomRow.appendChild(statusEl);
      bottomRow.appendChild(actionSlot);

      container.appendChild(topRow);
      container.appendChild(track);
      container.appendChild(bottomRow);

      this.el.transferList.prepend(container);

      row = { container, filenameEl, metaEl, fill, statusEl, actionSlot };
      this.transferRows.set(transfer.id, row);
    }

    const directionLabel = transfer.direction === 'send' ? 'Gönderim' : 'Alım';
    row.filenameEl.textContent = `${directionLabel}: ${transfer.name}`;
    row.metaEl.textContent = `${formatBytes(transfer.transferredBytes)} / ${formatBytes(transfer.size)} (${transfer.percent}%)`;

    row.fill.style.width = `${transfer.percent}%`;
    row.fill.classList.toggle('is-complete', transfer.status === 'completed');
    row.fill.classList.toggle('is-error', transfer.status === 'error');

    row.actionSlot.textContent = '';

    if (transfer.status === 'queued') {
      row.statusEl.textContent = 'Sırada bekleniyor...';
    } else if (transfer.status === 'transferring') {
      row.statusEl.textContent =
        transfer.direction === 'send' ? 'Parçalar gönderiliyor...' : 'Parçalar alınıyor...';
    } else if (transfer.status === 'completed') {
      row.statusEl.textContent =
        transfer.direction === 'send' ? 'Gönderim tamamlandı' : 'Alım tamamlandı';

      if (transfer.direction === 'receive' && transfer.downloadUrl) {
        if (transfer.blob) {
          this.receivedFileBlobs.set(transfer.id, transfer.blob);
        }

        const isPng =
          transfer.mimeType === 'image/png' || /\.png$/i.test(transfer.name || '');
        const storedBlob = this.receivedFileBlobs.get(transfer.id);
        if (isPng && storedBlob && typeof this.onDecodeStegoFile === 'function') {
          const decodeBtn = document.createElement('button');
          decodeBtn.type = 'button';
          decodeBtn.className = 'transfer-decode-btn';
          decodeBtn.textContent = '[ DECODE_LSB ]';
          decodeBtn.addEventListener('click', () => {
            void this.onDecodeStegoFile(transfer.id, transfer.name, storedBlob, decodeBtn);
          });
          row.actionSlot.appendChild(decodeBtn);
        }

        const link = document.createElement('a');
        link.href = transfer.downloadUrl;
        const safeDownloadName =
          String(transfer.name || 'dosya')
            .replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069\\/]+/g, '_')
            .replace(/^\.+/, '')
            .slice(0, 180) || 'dosya';
        link.download = safeDownloadName;
        link.className = 'transfer-download-link';
        link.textContent = 'Dosyayı Kaydet';
        row.actionSlot.appendChild(link);
      }
    } else if (transfer.status === 'error') {
      row.statusEl.textContent = transfer.errorMessage || 'Transfer başarısız oldu';
    }
  }

  resetAll() {
    this._clearPendingAudioUnlock();
    void this.exitVideoFullscreen();
    this.setSessionDestroyVisible(false);
    this.dismissPermissionPrompt();
    this.dismissScreenShareNotice();
    this.el.settingsModal?.classList.add('hidden');
    this.el.iosInstallModal?.classList.add('hidden');
    this.hideAlert();
    this.setConnectionStatus('idle', t('statusReady'));
    this.setRttMs(null);

    this.showWizardView();
    this.setPinHostBusy(false);
    this.setPinJoinBusy(false, '');
    this.el.pinHostInput.value = '';
    this.el.joinRoomCodeInput.value = '';
    this.el.pinJoinInput.value = '';
    this.el.pinModeData.checked = true;
    this.setPinCountdownSeconds(180);

    if (this.copyFeedbackTimer !== null) {
      clearTimeout(this.copyFeedbackTimer);
      this.copyFeedbackTimer = null;
    }
    if (this.randomPinFeedbackTimer !== null) {
      clearTimeout(this.randomPinFeedbackTimer);
      this.randomPinFeedbackTimer = null;
    }
    if (this.pinCopyFeedbackTimer !== null) {
      clearTimeout(this.pinCopyFeedbackTimer);
      this.pinCopyFeedbackTimer = null;
    }
    if (this.inviteCopyFeedbackTimer !== null) {
      clearTimeout(this.inviteCopyFeedbackTimer);
      this.inviteCopyFeedbackTimer = null;
    }
    if (this.joinPasteFeedbackTimer !== null) {
      clearTimeout(this.joinPasteFeedbackTimer);
      this.joinPasteFeedbackTimer = null;
    }
    if (this.accessBannerTimer !== null) {
      clearTimeout(this.accessBannerTimer);
      this.accessBannerTimer = null;
    }
    if (this.el.accessGrantedBanner) {
      this.el.accessGrantedBanner.classList.add('hidden');
    }
    this.el.copyRoomCodeBtn.textContent = t('btnCopy');
    if (this.el.generateHostPinBtn) {
      this.el.generateHostPinBtn.textContent = t('btnGenerateRandomPin');
    }
    if (this.el.copyHostPinBtn) {
      this.el.copyHostPinBtn.textContent = t('btnCopyPin');
    }
    if (this.el.shareHostInviteBtn) {
      this.el.shareHostInviteBtn.textContent = t('btnShareInvite');
    }
    if (this.el.pasteJoinPinBtn) {
      this.el.pasteJoinPinBtn.textContent = t('btnPasteJoinPin');
    }
    this.setJoinPasteFallbackVisible(false);
    this.setPinAutoCopyHint(false);

    this.clearVirtualBoardMemory();

    this.setLocalVideoStream(null, { isScreenShare: false, facingMode: 'user' });
    this.setRemoteVideoStream(null);
    this.el.localPipWrap.classList.remove('hidden');
    this.el.showPipBtn.classList.add('hidden');
    this.el.localPipWrap.style.left = '';
    this.el.localPipWrap.style.top = '';
    this.el.localPipWrap.style.right = '';
    this.el.localPipWrap.style.bottom = '';
    this.showVideoSection(false);
    this.setMediaE2eeStatus({ mode: 'dtls-srtp', frameEncrypted: false });
    this.hideIntrusionAlert();
    this.setLowDataMode(false);
    this.setVoiceProfile('NORMAL');
    this.updateMediaButtons(false, false, false, false, 'user', false, false);

    this.stageChatUserHidden = false;
    this.setChatEnabled(false, t('chatStatusClosed'));
    this.clearSasFingerprint();
    this.setDisappearingTimerValue(0);
    this.setPeerTyping(false);
    this.el.chatInput.value = '';
    if (this.el.stageChatInput) this.el.stageChatInput.value = '';
    this.clearChatMessages();

    this.setFileTransferEnabled(false);
    if (this.el.fileTransferInput) this.el.fileTransferInput.value = '';
    if (this.el.virtualImageInput) this.el.virtualImageInput.value = '';
    if (this.el.joinPasteFallbackInput) this.el.joinPasteFallbackInput.value = '';
    this.transferRows.forEach((row) => row.container.remove());
    this.transferRows.clear();
    this.receivedFileBlobs.clear();
    this.clearStegoDecodedResult();
    this.resetStegoComposer();
    this.el.transferEmptyState.classList.remove('hidden');
  }
}
