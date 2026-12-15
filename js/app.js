import { EcdhRatchet, zeroizeBuffer } from './crypto/ecdhRatchet.js';
import {
  createHybridHandshakeContribution,
  deriveHybridSharedSecret,
} from './crypto/hybridKeyExchange.js';
import { burnKeyHashes } from './crypto/keyBurner.js';
import {
  generateRandomPassphrase,
  generateRoomCode,
  parseInviteOrPassphrase,
} from './crypto/keyCrypto.js';
import { SessionCipher } from './crypto/sessionCipher.js';
import {
  decodeLsbFromPng,
  encodeLsbToPng,
  MAX_STEGO_PAYLOAD_BYTES,
} from './crypto/steganography.js';
import { ChatFeature } from './features/chat.js';
import { FileTransferFeature } from './features/fileTransfer.js';
import { MediaCallFeature } from './features/mediaCall.js';
import { AntiCaptureShield, hashPasswordVerifier } from './security/antiCapture.js';
import { AntiKeyloggerGuard } from './security/antiKeylogger.js';
import { BiometricLockController } from './security/biometricLock.js';
import { DecoyModeController } from './security/decoyMode.js';
import { HardwareAccessGate, HARDWARE_GATE_CUT_MESSAGE } from './security/hardwareGate.js';
import { generateSasFingerprint } from './security/sasVerifier.js';
import { t } from './i18n.js';
import { ensureLegalConsent } from './legalConsent.js';
import { runBootSplash } from './ui/bootSplash.js';
import { SecureVirtualKeyboard } from './ui/secureKeyboard.js';
import { UIController } from './ui/uiController.js';
import { PeerConnectionManager } from './webrtc/connection.js';
import { PinBridgeSession } from './webrtc/pinBridge.js';

const ui = new UIController();
const ecdhRatchet = new EcdhRatchet();
const sessionCipher = new SessionCipher();
const biometricLock = new BiometricLockController();

let currentRole = 'pin-host';
let currentRoomCode = '';
let activeSessionCode = '';
let activeSessionMode = 'data-only';
let deferredMediaStartedForSession = false;
let hasActiveRemoteMedia = false;
let peerConnectedOnce = false;
let joinSeatAuthorized = true;
let pendingIntrusionReason = '';
let isTerminating = false;
let activePinBridge = null;
let localParticipantId = '';
let stegoCarrierFile = null;
let stegoSecretFile = null;
let generatedHostPinActive = false;
let generatedHostPinAutoCopied = false;
let isProgrammaticPinSet = false;
let disconnectGraceTimer = null;
const sessionKeyHashes = new Set();

const DISCONNECT_GRACE_MS = 6000;

function clearDisconnectGraceTimer() {
  if (disconnectGraceTimer !== null) {
    clearTimeout(disconnectGraceTimer);
    disconnectGraceTimer = null;
  }
}

let deferredInstallPrompt = null;

function registerZeroDataServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  const register = () => {
    navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {
      // Statik sunucu veya kısıtlı bağlam durumunda sessizce devam et
    });
  };
  if (document.readyState === 'complete') {
    register();
  } else {
    window.addEventListener('load', register, { once: true });
  }
}

function setupPwaInstallPrompt() {
  const isStandalone =
    window.matchMedia('(display-mode: standalone)').matches ||
    window.navigator.standalone === true;

  if (isStandalone) {
    ui.setPwaInstallVisible(false);
    return;
  }

  const isIos = /iphone|ipad|ipod/i.test(window.navigator.userAgent || '');
  if (isIos) {
    ui.setPwaInstallVisible(true, t('btnPwaInstallIos'));
  }

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredInstallPrompt = event;
    ui.setPwaInstallVisible(true, t('btnPwaInstall'));
  });

  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    ui.setPwaInstallVisible(false);
  });

  if (ui.el.pwaInstallBtn) {
    ui.el.pwaInstallBtn.addEventListener('click', async () => {
      if (deferredInstallPrompt) {
        await deferredInstallPrompt.prompt();
        const choice = await deferredInstallPrompt.userChoice;
        if (choice && choice.outcome === 'accepted') {
          deferredInstallPrompt = null;
          ui.setPwaInstallVisible(false);
        }
        return;
      }

      if (isIos) {
        ui.showIosInstallGuide();
      }
    });
  }
}

async function bootApp() {
  await runBootSplash();
  registerZeroDataServiceWorker();
  await ensureLegalConsent();
}

setupPwaInstallPrompt();
void bootApp();

function refreshHostRoomCode() {
  currentRoomCode = generateRoomCode();
  ui.setHostRoomCode(currentRoomCode);
}

async function copyTextToClipboard(text) {
  if (typeof text !== 'string' || text.length === 0) return false;

  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Iframe veya izin kısıtlaması durumunda fallback dene
  }

  const fallbackArea = document.createElement('textarea');
  fallbackArea.value = text;
  fallbackArea.setAttribute('readonly', '');
  fallbackArea.className = 'visually-hidden';
  document.body.appendChild(fallbackArea);
  fallbackArea.select();
  let copied = false;
  try {
    copied = document.execCommand('copy');
  } catch {
    copied = false;
  }
  fallbackArea.remove();
  return copied;
}

refreshHostRoomCode();

function syncMediaButtonStates() {
  const hasLocalMedia = Boolean(mediaCall.localStream);
  const canAttachMedia = Boolean(peerManager.getVideoSender() || peerManager.getAudioSender());
  ui.updateMediaButtons(
    mediaCall.isMuted,
    mediaCall.isCameraOff,
    mediaCall.isScreenSharing,
    mediaCall.isVirtualScreen,
    mediaCall.facingMode,
    hasLocalMedia,
    canAttachMedia
  );
  ui.setLowDataMode(mediaCall.isLowDataMode());
  ui.setVoiceProfile(mediaCall.getVoiceProfile());
}

function closePinBridgeImmediately() {
  if (activePinBridge) {
    activePinBridge.cleanupAndClose(true);
    activePinBridge = null;
  }
}

const hardwareGate = new HardwareAccessGate({
  modalEl: ui.el.cmdHardwareGateModal,
  approveBtn: ui.el.cmdHardwareGateApproveBtn,
  denyBtn: ui.el.cmdHardwareGateDenyBtn,
  messageEl: ui.el.cmdHardwareGateMessage,
  statusEl: ui.el.cmdHardwareGateStatus,
  onHardwareCut: (message) => {
    ui.showAlert(message, 'info');
    if (peerConnectedOnce) {
      ui.appendChatMessage({
        sender: 'system',
        text: message,
        timestamp: Date.now(),
      });
    }
  },
  onPermissionDetected: ({ kind, state, source }) => {
    if (decoyMode && decoyMode.isActive()) return;
    if (source === 'external-change' && state === 'granted') {
      const kindLabel = kind === 'camera' ? 'Kamera' : 'Mikrofon';
      const notice = `[GÜVENLİK] Tarayıcı ${kindLabel} izni "granted" oldu; akış bir sonraki CMD onayınıza kadar karantina kilidinde tutulacak.`;
      ui.showAlert(notice, 'info');
      if (peerConnectedOnce) {
        ui.appendChatMessage({
          sender: 'system',
          text: notice,
          timestamp: Date.now(),
        });
      }
    }
  },
});
void hardwareGate.startPermissionWatchers();

const mediaCall = new MediaCallFeature({
  hardwareGate,
  getPeerConnection: () => peerManager.getPeerConnection(),
  getVideoSender: () => peerManager.getVideoSender(),
  getAudioSender: () => peerManager.getAudioSender(),
  onRequestPermission: (scopeLabel) => ui.promptHardwarePermission(scopeLabel),
  onLocalStream: (stream, meta) => {
    ui.setLocalVideoStream(stream, meta);
    syncMediaButtonStates();
  },
  onRemoteStream: (stream, meta) => {
    ui.setRemoteVideoStream(stream, meta);
    syncMediaButtonStates();
  },
  onPrepareVirtualScreen: () => {
    ui.showVideoSection(true);
    ui.setVirtualBoardVisible(true);
    antiCapture.clearCurtain();
  },
  onScreenShareChange: (isSharing, isVirtual) => {
    if (isSharing) {
      ui.showVideoSection(true);
      antiCapture.clearCurtain();
    } else {
      if (!mediaCall.localStream && !hasActiveRemoteMedia) {
        ui.showVideoSection(false);
      }
      antiCapture.markFullscreenTransition();
      antiCapture.resetInactivityTimer();
    }
    ui.setVirtualBoardVisible(Boolean(isSharing && isVirtual));
    syncMediaButtonStates();
  },
});

async function activateSessionCameraAndMic({ showErrors = true } = {}) {
  if (!peerConnectedOnce || isTerminating || (decoyMode && decoyMode.isActive())) {
    return null;
  }

  const videoSender = peerManager.getVideoSender();
  const audioSender = peerManager.getAudioSender();
  if (!videoSender && !audioSender) {
    return null;
  }

  ui.showVideoSection(true);
  try {
    const stream = await mediaCall.attachLocalMediaToTransceivers({ videoSender, audioSender });
    syncMediaButtonStates();
    return stream;
  } catch (error) {
    syncMediaButtonStates();
    if (!mediaCall.localStream && !hasActiveRemoteMedia) {
      ui.showVideoSection(false);
    }
    if (showErrors) {
      if (error?.isHardwareGateCut) {
        ui.showAlert(error.message || HARDWARE_GATE_CUT_MESSAGE, 'info');
      } else if (!error?.isCanceled) {
        ui.showAlert(error?.message || 'Kamera veya mikrofon başlatılamadı.', 'error');
      }
    }
    return null;
  }
}

function maybeActivateDeferredMedia() {
  if (
    isTerminating ||
    (decoyMode && decoyMode.isActive()) ||
    !peerConnectedOnce ||
    !chatFeature.isOpen() ||
    deferredMediaStartedForSession
  ) {
    return;
  }

  deferredMediaStartedForSession = true;
  hardwareGate.setTunnelReady(true);
  syncMediaButtonStates();

  if (activeSessionMode === 'media') {
    void activateSessionCameraAndMic({ showErrors: true });
  }
}

function handleIntrusionDetected(reason, { fromPeer = false } = {}) {
  if (isTerminating || (decoyMode && decoyMode.isActive())) return;

  const detail = reason || t('intrusionDescDefault');
  pendingIntrusionReason = detail;

  ui.showIntrusionAlert(detail);
  ui.setAcceleratedRatchet(true);
  ui.showAlert(t('alertIntrusionToast'), 'error');

  if (peerConnectedOnce || chatFeature.isOpen()) {
    ui.appendChatMessage({
      sender: 'system',
      text: `[GİZLİLİK UYARISI] ${detail} Oturum anahtarı yenileme aralığı hızlandırıldı (2 mesaj / 15 sn).`,
      timestamp: Date.now(),
    });
  }

  if (!fromPeer) {
    chatFeature.sendIntrusionAlert(detail);
  }
}

const chatFeature = new ChatFeature({
  onStateChange: (state) => {
    if (state === 'open') {
      ui.setChatEnabled(true, t('chatStatusOpen'));
      if (!peerConnectedOnce && peerManager.isTunnelConnected()) {
        completeTunnelConnection();
      }
      maybeActivateDeferredMedia();
    } else if (state === 'closed') {
      ui.setChatEnabled(false, t('chatStatusClosed'));
    }
  },
  onMessage: (msg) => {
    ui.appendChatMessage(msg);
  },
  onMessageDelivered: (messageId) => {
    ui.markMessageDelivered(messageId);
  },
  onMessageExpired: (messageId) => {
    ui.removeChatMessage(messageId);
  },
  onMessagesPurged: () => {
    ui.clearChatMessages();
  },
  onRatchetRotated: (ratchetNumber) => {
    ui.setRatchetGeneration(ratchetNumber);
    ui.appendChatMessage({
      sender: 'system',
      text: `Perfect Forward Secrecy: ECDH P-384 oturum anahtarı yenilendi (Ratchet #${ratchetNumber}).`,
      timestamp: Date.now(),
    });
  },
  onMediaKeyRotated: (mediaKeyBytes) => {
    void peerManager.setMediaEncryptionKey(mediaKeyBytes);
  },
  onAcceleratedRatchet: () => {
    ui.setAcceleratedRatchet(true);
    ui.setRatchetGeneration(ecdhRatchet.ratchetCount);
  },
  onIntrusionDetected: (reason, meta) => {
    handleIntrusionDetected(reason, meta || { fromPeer: false });
  },
  onTtlSync: (ttlMs) => {
    ui.setDisappearingTimerValue(ttlMs);
    const label = ttlMs > 0 ? `${ttlMs / 1000} sn` : 'Kapalı';
    ui.appendChatMessage({
      sender: 'system',
      text: `Karşı taraf kaybolan mesaj süresini "${label}" olarak güncelledi.`,
      timestamp: Date.now(),
    });
  },
  onPeerTyping: (isTyping) => {
    ui.setPeerTyping(isTyping);
  },
  onPeerEndedSession: () => {
    destroySession(
      'Karşı taraf sohbeti kalıcı olarak sonlandırdı. ECDH anahtarları zehirlendi ve oturum yakıldı.',
      'info'
    );
  },
  onError: (errMsg) => {
    ui.showAlert(errMsg, 'error');
  },
});

chatFeature.setSessionCipher(sessionCipher);
chatFeature.setEcdhRatchet(ecdhRatchet);

const fileTransferFeature = new FileTransferFeature({
  onStateChange: (state) => {
    ui.setFileTransferEnabled(state === 'open');
  },
  onTransferUpdate: (transfer) => {
    ui.upsertTransferItem(transfer);
  },
  onMetadataStripped: ({ name }) => {
    ui.appendChatMessage({
      sender: 'system',
      text: `EXIF/GPS Sıyırıcı: "${name}" görselindeki tüm konum, cihaz ve tarih meta verileri gönderimden önce silindi.`,
      timestamp: Date.now(),
    });
  },
  onError: (errMsg) => {
    ui.showAlert(errMsg, 'error');
  },
});

let decoyMode = null;
let secureKeyboard = null;

const antiCapture = new AntiCaptureShield({
  shellEl: ui.el.appShell,
  curtainEl: ui.el.privacyCurtain,
  curtainReasonEl: ui.el.privacyCurtainReason,
  resumeBtn: ui.el.privacyResumeBtn,
  autoLockEl: ui.el.autoLockOverlay,
  autoLockForm: ui.el.autoLockForm,
  autoLockInput: ui.el.autoLockPasswordInput,
  autoLockErrorEl: ui.el.autoLockErrorText,
  autoLockAttemptsEl: ui.el.autoLockAttemptsText,
  autoLockBiometricBtn: ui.el.autoLockBiometricBtn,
  watermarkCanvas: ui.el.forensicWatermarkCanvas,
  isSessionActive: () =>
    !(decoyMode && decoyMode.isActive()) && (peerConnectedOnce || Boolean(activePinBridge)),
  isCurtainEnabled: () => {
    if (decoyMode && decoyMode.isActive()) return false;
    if (document.querySelector('.pw-boot-overlay')) return false;
    if (hardwareGate?.isAcquiringMedia) return false;
    if (mediaCall?.isScreenSharing) return false;
    if (ui.el.cmdPermissionModal && !ui.el.cmdPermissionModal.classList.contains('hidden')) {
      return false;
    }
    if (ui.el.cmdHardwareGateModal && !ui.el.cmdHardwareGateModal.classList.contains('hidden')) {
      return false;
    }
    if (ui.el.screenShareNoticeModal && !ui.el.screenShareNoticeModal.classList.contains('hidden')) {
      return false;
    }
    if (ui.el.legalConsentModal && !ui.el.legalConsentModal.classList.contains('hidden')) {
      return false;
    }
    if (ui.el.legalDeclinedScreen && !ui.el.legalDeclinedScreen.classList.contains('hidden')) {
      return false;
    }
    return true;
  },
  isAutoLockEligible: () =>
    !(decoyMode && decoyMode.isActive()) && peerConnectedOnce && !mediaCall?.isScreenSharing,
  readAutoLockInput: () => antiKeylogger.readValue(ui.el.autoLockPasswordInput),
  clearAutoLockInput: () => antiKeylogger.clearField(ui.el.autoLockPasswordInput),
  isVirtualOnlyLocked: () => antiKeylogger.isVirtualOnlyLocked(),
  isBiometricAvailable: () => biometricLock.isReady(),
  onBiometricUnlock: () => biometricLock.verifyUnlock(),
  onBurnSession: (reason) => {
    if (decoyMode && decoyMode.isActive()) return;
    if (peerConnectedOnce || activePinBridge) {
      destroySession(reason, 'error');
    } else {
      ui.showAlert(reason, 'error');
    }
  },
  onSecurityAlert: (msg, level) => {
    if (decoyMode && decoyMode.isActive()) return;
    ui.showAlert(msg, level || 'info');
  },
});

let lastJoinFieldEl = null;

const antiKeylogger = new AntiKeyloggerGuard({
  isBypassed: () => Boolean(decoyMode && decoyMode.isActive()),
  onFieldActivate: (inputEl, _meta, info = {}) => {
    if (decoyMode && decoyMode.isActive()) return;
    if (inputEl === ui.el.joinRoomCodeInput || inputEl === ui.el.pinJoinInput) {
      lastJoinFieldEl = inputEl;
    }
    if (info.userTriggered || antiKeylogger.isVirtualOnlyLocked() || secureKeyboard?.isOpen()) {
      secureKeyboard?.openFor(inputEl);
    }
  },
  onBufferChange: (inputEl, meta) => {
    if (secureKeyboard && secureKeyboard.isOpen() && antiKeylogger.getActiveField() === inputEl) {
      secureKeyboard.syncFromBuffer();
    }
    if (inputEl === ui.el.pinHostInput && !isProgrammaticPinSet) {
      generatedHostPinActive = false;
      generatedHostPinAutoCopied = false;
      ui.setPinAutoCopyHint(false);
    }
    if (inputEl === ui.el.chatInput || inputEl === ui.el.stageChatInput) {
      if (meta && meta.charCount > 0) {
        chatFeature.notifyTyping();
      } else {
        chatFeature.stopTyping();
      }
    }
  },
  onLockStateChange: (locked) => {
    ui.setVirtualOnlyLockState(locked);
    secureKeyboard?.syncLockCheckbox(locked);
  },
  onPhysicalKeyBlocked: () => {
    if (decoyMode && decoyMode.isActive()) return;
    ui.showAlert(t('alertPhysicalBlocked'), 'info');
  },
  onEscapeKey: () => {
    if (secureKeyboard && secureKeyboard.isOpen()) {
      secureKeyboard.hide();
    }
  },
});

secureKeyboard = new SecureVirtualKeyboard({
  mountEl: document.body,
  antiKeylogger,
  layoutMode: 'qwerty',
  onLockChange: (locked) => {
    ui.setVirtualOnlyLockState(locked);
  },
  onLayoutChange: (layoutMode) => {
    ui.setKeyboardLayoutState(layoutMode);
  },
  onParanoidChange: (enabled) => {
    ui.setParanoidState(enabled);
  },
  onVisibilityChange: (visible, targetEl) => {
    ui.setKeyboardToggleActive(visible, targetEl);
  },
});

function applyJoinClipboardText(rawText, targetField = ui.el.pinJoinInput) {
  const cleaned = typeof rawText === 'string' ? rawText.trim() : '';
  if (!cleaned) return false;

  const parsed = parseInviteOrPassphrase(cleaned);
  let applied = false;

  if (parsed.roomCode && parsed.passphrase) {
    antiKeylogger.setFieldValue(ui.el.joinRoomCodeInput, parsed.roomCode);
    antiKeylogger.setFieldValue(ui.el.pinJoinInput, parsed.passphrase);
    applied = true;
    ui.showAlert(t('alertJoinInvitePasted'), 'success');
  } else if (targetField === ui.el.joinRoomCodeInput) {
    antiKeylogger.setFieldValue(ui.el.joinRoomCodeInput, parsed.passphrase);
    applied = true;
  } else {
    antiKeylogger.setFieldValue(ui.el.pinJoinInput, parsed.passphrase);
    applied = true;
    ui.showAlert(t('alertJoinPinPasted'), 'success');
  }

  if (applied) {
    ui.setJoinPasteFallbackVisible(false);
    ui.showJoinPastedFeedback();
    secureKeyboard?.syncFromBuffer();
  }
  return applied;
}

antiKeylogger.registerField(ui.el.pinHostInput, {
  label: 'ODA PAROLASI (KUR)',
  displayMode: 'mask',
  maxLength: 128,
  allowSpace: true,
  allowPaste: true,
  replaceOnPaste: true,
  onSubmit: () => ui.el.pinHostForm.requestSubmit(),
});

antiKeylogger.registerField(ui.el.joinRoomCodeInput, {
  label: 'ODA KODU (4 KRK)',
  displayMode: 'room-code',
  maxLength: 4,
  allowSpace: false,
  allowPaste: true,
  replaceOnPaste: true,
  onPaste: (text) => applyJoinClipboardText(text, ui.el.joinRoomCodeInput),
  onSubmit: () => {
    if (antiKeylogger.isVirtualOnlyLocked() || secureKeyboard.isOpen()) {
      antiKeylogger.setActiveField(ui.el.pinJoinInput, { openKeyboard: true });
    } else {
      ui.el.pinJoinInput?.focus();
    }
  },
});

antiKeylogger.registerField(ui.el.pinJoinInput, {
  label: 'ODA PAROLASI (KATIL)',
  displayMode: 'mask',
  maxLength: 128,
  allowSpace: true,
  allowPaste: true,
  replaceOnPaste: true,
  onPaste: (text) => applyJoinClipboardText(text, ui.el.pinJoinInput),
  onSubmit: () => ui.el.pinJoinForm.requestSubmit(),
});

antiKeylogger.registerField(ui.el.chatInput, {
  label: 'ŞİFRELİ MESAJ',
  displayMode: 'mask',
  revealInNativeMode: true,
  maxLength: 2048,
  allowSpace: true,
  allowPaste: true,
  onSubmit: () => ui.el.chatForm.requestSubmit(),
});

if (ui.el.stageChatInput) {
  antiKeylogger.registerField(ui.el.stageChatInput, {
    label: 'CANLI SOHBET',
    displayMode: 'mask',
    revealInNativeMode: true,
    maxLength: 2048,
    allowSpace: true,
    allowPaste: true,
    onSubmit: () => ui.el.stageChatForm?.requestSubmit(),
  });
}

antiKeylogger.registerField(ui.el.autoLockPasswordInput, {
  label: 'OTURUM KİLİDİ PAROLASI',
  displayMode: 'mask',
  maxLength: 128,
  allowSpace: true,
  onSubmit: () => ui.el.autoLockForm.requestSubmit(),
});

if (ui.el.stegoSecretTextInput) {
  antiKeylogger.registerField(ui.el.stegoSecretTextInput, {
    label: 'LSB GİZLİ METİN',
    displayMode: 'mask',
    revealInNativeMode: true,
    maxLength: 4096,
    allowSpace: true,
    allowPaste: true,
    onSubmit: () => ui.el.stegoSendBtn?.click(),
  });
}

ui.setVirtualOnlyLockState(antiKeylogger.isVirtualOnlyLocked());
ui.setKeyboardLayoutState(secureKeyboard.getLayoutMode());
ui.setParanoidState(secureKeyboard.isParanoidShuffle());
ui.setKeyboardToggleActive(false, null);
ui.setSessionDestroyVisible(false);
ui.setIsVirtualKeyboardLocked(() => antiKeylogger.isVirtualOnlyLocked());
ui.setOnVideoFullscreenChange(() => {
  antiCapture.markFullscreenTransition();
});
ui.setOnLanguageChange(() => {
  secureKeyboard?.refreshTranslations();
  antiCapture?.refreshTranslations?.();
});
ui.setOnTurnConfigChange((turnConfig) => {
  peerManager.setTurnServer(turnConfig);
});

function populateAutoRandomPassphrase() {
  if (activePinBridge || peerConnectedOnce || ui.el.pinHostInput?.disabled) return '';
  const randomPin = generateRandomPassphrase(16);
  isProgrammaticPinSet = true;
  antiKeylogger.setFieldValue(ui.el.pinHostInput, randomPin);
  isProgrammaticPinSet = false;
  generatedHostPinActive = true;
  generatedHostPinAutoCopied = false;
  ui.setPinAutoCopyHint(false);
  return randomPin;
}

populateAutoRandomPassphrase();

if (ui.el.kbLayoutTopbarBtn) {
  ui.el.kbLayoutTopbarBtn.addEventListener('click', () => {
    const next = secureKeyboard.getLayoutMode() === 'qwerty' ? 'shuffled' : 'qwerty';
    secureKeyboard.setLayoutMode(next);
  });
}

if (ui.el.settingsKbLayoutSelect) {
  ui.el.settingsKbLayoutSelect.addEventListener('change', () => {
    secureKeyboard.setLayoutMode(ui.el.settingsKbLayoutSelect.value);
  });
}

if (ui.el.settingsParanoidCheck) {
  ui.el.settingsParanoidCheck.addEventListener('change', () => {
    secureKeyboard.setParanoidShuffle(ui.el.settingsParanoidCheck.checked);
  });
}

if (ui.el.settingsVirtualOnlyCheck) {
  ui.el.settingsVirtualOnlyCheck.addEventListener('change', () => {
    antiKeylogger.setVirtualOnlyLock(ui.el.settingsVirtualOnlyCheck.checked);
  });
}

if (ui.el.virtualOnlyToggleBtn) {
  ui.el.virtualOnlyToggleBtn.addEventListener('click', () => {
    const nextLocked = !antiKeylogger.isVirtualOnlyLocked();
    antiKeylogger.setVirtualOnlyLock(nextLocked);
    ui.showAlert(
      nextLocked ? t('alertPhysicalBlocked') : t('btnVirtualOnlyOff'),
      'info'
    );
  });
}

function toggleKeyboardForField(targetEl) {
  if (!targetEl || targetEl.disabled) return;
  if (secureKeyboard.isOpen() && antiKeylogger.getActiveField() === targetEl) {
    secureKeyboard.hide();
    return;
  }
  antiKeylogger.setActiveField(targetEl, { openKeyboard: true });
}

if (ui.el.chatKeyboardBtn) {
  ui.el.chatKeyboardBtn.addEventListener('click', () => {
    toggleKeyboardForField(ui.el.chatInput);
  });
}

if (ui.el.stageChatKeyboardBtn) {
  ui.el.stageChatKeyboardBtn.addEventListener('click', () => {
    toggleKeyboardForField(ui.el.stageChatInput);
  });
}

if (ui.el.hostKeyboardBtn) {
  ui.el.hostKeyboardBtn.addEventListener('click', () => {
    toggleKeyboardForField(ui.el.pinHostInput);
  });
}

if (ui.el.joinKeyboardBtn) {
  ui.el.joinKeyboardBtn.addEventListener('click', () => {
    const isJoinTargetOpen =
      secureKeyboard.isOpen() &&
      (antiKeylogger.getActiveField() === ui.el.joinRoomCodeInput ||
        antiKeylogger.getActiveField() === ui.el.pinJoinInput);
    if (isJoinTargetOpen) {
      secureKeyboard.hide();
      return;
    }
    const preferred =
      lastJoinFieldEl && !lastJoinFieldEl.disabled
        ? lastJoinFieldEl
        : antiKeylogger.readValue(ui.el.joinRoomCodeInput).trim().length < 4
          ? ui.el.joinRoomCodeInput
          : ui.el.pinJoinInput;
    antiKeylogger.setActiveField(preferred, { openKeyboard: true });
  });
}

if (ui.el.autoLockKeyboardBtn) {
  ui.el.autoLockKeyboardBtn.addEventListener('click', () => {
    toggleKeyboardForField(ui.el.autoLockPasswordInput);
  });
}

decoyMode = new DecoyModeController({
  triggerBtn: ui.el.decoyTriggerBtn,
  topbarEl: ui.el.topbar,
  appShellEl: ui.el.appShell,
  privacyCurtainEl: ui.el.privacyCurtain,
  autoLockEl: ui.el.autoLockOverlay,
  iosModalEl: ui.el.iosInstallModal,
  decoyViewEl: ui.el.decoyCalcView,
  exprEl: ui.el.calcExprDisplay,
  resultEl: ui.el.calcResultDisplay,
  degModeBtn: ui.el.calcDegModeBtn,
  memBadgeEl: ui.el.calcMemBadge,
  onTriggerDecoy: () => {
    destroySession('', 'info', true);
  },
});

function completeTunnelConnection() {
  if (isTerminating || (decoyMode && decoyMode.isActive()) || peerConnectedOnce) return;
  if (currentRole === 'pin-join' && !joinSeatAuthorized) return;

  peerConnectedOnce = true;

  // Oda sahibi için röle köprüsünü Offer yayını kapalı salt-okunur 3. kişi nöbetçisine al; katılımcı köprüyü kapatır
  if (currentRole === 'pin-host' && activePinBridge) {
    activePinBridge.activateIntrusionWatchdog(({ reason }) => {
      handleIntrusionDetected(reason, { fromPeer: false });
    });
  } else {
    closePinBridgeImmediately();
  }
  burnKeyHashes(sessionKeyHashes);
  secureKeyboard.hide();
  antiKeylogger.clearField(ui.el.pinHostInput);
  antiKeylogger.clearField(ui.el.pinJoinInput);
  antiKeylogger.clearField(ui.el.joinRoomCodeInput);
  generatedHostPinActive = false;
  generatedHostPinAutoCopied = false;
  ui.setPinAutoCopyHint(false);

  ui.setConnectionStatus('connected', t('statusConnected'));
  ui.setMediaE2eeStatus(peerManager.getMediaE2eeStatus());
  ui.setSessionDestroyVisible(true);
  ui.enterCommunicationMode();
  ui.showAccessGrantedBanner();
  antiCapture.setSessionId(activeSessionCode || currentRoomCode);
  antiCapture.startWatermarkLoop();
  antiCapture.resetInactivityTimer();
  syncMediaButtonStates();
  peerManager.startStatsPolling((rttMs) => {
    ui.setRttMs(rttMs);
  });
  ui.showAlert(t('alertTunnelReady'), 'success');
  void biometricLock.enrollForSession(activeSessionCode || currentRoomCode);

  if (pendingIntrusionReason) {
    ui.showIntrusionAlert(pendingIntrusionReason);
    ui.setAcceleratedRatchet(true);
    ui.appendChatMessage({
      sender: 'system',
      text: `[GİZLİLİK UYARISI] ${pendingIntrusionReason} Oturum anahtarı yenileme aralığı hızlandırıldı (2 mesaj / 15 sn).`,
      timestamp: Date.now(),
    });
    pendingIntrusionReason = '';
  }

  maybeActivateDeferredMedia();
}

const peerManager = new PeerConnectionManager({
  onIceGatheringProgress: ({ state, candidateCount }) => {
    const label = t('stageIceGathering', { state, count: candidateCount });
    if (currentRole === 'pin-host' && activePinBridge) {
      ui.setPinHostBusy(true, label);
    } else if (currentRole === 'pin-join' && activePinBridge) {
      ui.setPinJoinBusy(true, label);
    }
  },
  onIceConnectionStateChange: (iceState) => {
    if (isTerminating || (decoyMode && decoyMode.isActive()) || peerConnectedOnce) return;
    let stageLabel = '';
    if (iceState === 'checking') {
      stageLabel = t('stageIceChecking');
    } else if (iceState === 'connected' || iceState === 'completed') {
      stageLabel = t('stageDataChannelOpening');
    }
    if (!stageLabel) return;
    ui.setConnectionStatus('gathering', stageLabel);
    if (currentRole === 'pin-host' && activePinBridge) {
      ui.setPinHostBusy(true, stageLabel);
    } else if (currentRole === 'pin-join' && activePinBridge) {
      ui.setPinJoinBusy(true, stageLabel);
    }
  },
  onMediaE2eeStatusChange: (status) => {
    ui.setMediaE2eeStatus(status);
  },
  onConnectionStateChange: (state) => {
    if (isTerminating || (decoyMode && decoyMode.isActive())) return;

    if (state === 'connecting') {
      ui.setConnectionStatus('gathering', t('statusConnecting'));
    } else if (state === 'connected') {
      clearDisconnectGraceTimer();
      if (peerConnectedOnce) {
        ui.setConnectionStatus('connected', t('statusConnected'));
      } else {
        completeTunnelConnection();
      }
    } else if (state === 'disconnected') {
      if (peerConnectedOnce) {
        ui.setConnectionStatus('gathering', t('statusConnecting'));
        peerManager.tryIceRestart();
        if (disconnectGraceTimer === null) {
          disconnectGraceTimer = window.setTimeout(() => {
            disconnectGraceTimer = null;
            if (!isTerminating && peerConnectedOnce && !peerManager.isTunnelConnected()) {
              destroySession(
                'P2P bağlantısı kesildi. Güvenlik gereği oturum imha edildi ve anahtar belleği sıfırlandı.',
                'error'
              );
            }
          }, DISCONNECT_GRACE_MS);
        }
      } else {
        ui.setConnectionStatus('error', t('statusError'));
        ui.setRttMs(null);
      }
    } else if (state === 'failed' || state === 'closed') {
      clearDisconnectGraceTimer();
      if (peerConnectedOnce) {
        destroySession(
          'P2P bağlantısı kesildi. Güvenlik gereği oturum imha edildi ve anahtar belleği sıfırlandı.',
          'error'
        );
      } else {
        ui.setConnectionStatus('error', t('statusError'));
        ui.setRttMs(null);
      }
    }
  },
  onChatChannel: (channel) => {
    chatFeature.attachChannel(channel);
  },
  onFileChannel: (channel) => {
    fileTransferFeature.attachChannel(channel);
  },
  onRemoteTrack: (stream, meta) => {
    hasActiveRemoteMedia = Boolean(meta && (meta.hasVideo || meta.hasAudio));
    mediaCall.setRemoteStream(stream, meta);
  },
  onRemoteMediaState: ({ hasVideo, hasAudio }) => {
    hasActiveRemoteMedia = Boolean(hasVideo || hasAudio);
    ui.setRemoteMediaState({ hasVideo, hasAudio });
  },
  onIntrusionDetected: (reason) => {
    handleIntrusionDetected(reason, { fromPeer: false });
  },
});

function destroySession(alertMessage = '', alertLevel = 'info', silent = false) {
  if (isTerminating) return;
  isTerminating = true;
  clearDisconnectGraceTimer();

  try {
    chatFeature.sendSessionEndSignal();
  } catch {
    // Kanal zaten kapalı olabilir
  }

  closePinBridgeImmediately();
  burnKeyHashes(sessionKeyHashes);
  sessionKeyHashes.clear();

  void ui.exitVideoFullscreen();
  ui.setSessionDestroyVisible(false);

  antiCapture.stopWatermarkLoop();
  antiCapture.clearAutoLockState();
  antiCapture.clearCurtain();
  antiCapture.setSessionId('BEKLENIYOR');
  biometricLock.clearCredential();
  secureKeyboard.hide();
  antiKeylogger.clearAll();
  lastJoinFieldEl = null;
  generatedHostPinActive = false;
  generatedHostPinAutoCopied = false;
  isProgrammaticPinSet = false;
  stegoCarrierFile = null;
  stegoSecretFile = null;

  // RAM Zeroization: ECDH ve SessionCipher anahtar belleklerinin üzerine rastgele veri yaz
  ecdhRatchet.zeroize();
  sessionCipher.setRole(null);
  sessionCipher.destroy();
  chatFeature.setSessionCipher(sessionCipher);
  chatFeature.setEcdhRatchet(ecdhRatchet);
  chatFeature.setTtlMs(0, false);

  peerConnectedOnce = false;
  joinSeatAuthorized = true;
  pendingIntrusionReason = '';
  deferredMediaStartedForSession = false;
  hasActiveRemoteMedia = false;
  localParticipantId = '';
  activeSessionMode = 'data-only';
  activeSessionCode = '';
  currentRole = 'pin-host';

  chatFeature.setParticipantIdentity('', '');
  chatFeature.detach();
  fileTransferFeature.clearMemory();
  mediaCall.stopAll(peerManager.getVideoSender(), peerManager.getAudioSender());
  hardwareGate.resetSessionGate();
  peerManager.close();
  ui.resetAll();
  refreshHostRoomCode();
  populateAutoRandomPassphrase();

  try {
    if (
      typeof document.hasFocus === 'function' &&
      document.hasFocus() &&
      navigator.clipboard &&
      typeof navigator.clipboard.writeText === 'function'
    ) {
      void navigator.clipboard.writeText('').catch(() => {});
    }
  } catch {
    // Pano erişimi kısıtlıysa sessizce yoksay
  }

  if (!silent && alertMessage) {
    ui.showAlert(alertMessage, alertLevel);
  }

  isTerminating = false;
}

function resetHandshakeRuntime({ refreshCodeAndPin = false } = {}) {
  clearDisconnectGraceTimer();
  closePinBridgeImmediately();
  burnKeyHashes(sessionKeyHashes);
  sessionKeyHashes.clear();
  ecdhRatchet.zeroize();
  sessionCipher.setRole(null);
  sessionCipher.destroy();
  antiCapture.clearAutoLockState();
  antiCapture.clearCurtain();
  antiCapture.setSessionId('BEKLENIYOR');
  mediaCall.stopLocalMedia();
  hardwareGate.resetSessionGate();
  peerManager.close();
  ui.clearSasFingerprint();
  ui.setSessionDestroyVisible(false);
  pendingIntrusionReason = '';
  deferredMediaStartedForSession = false;
  hasActiveRemoteMedia = false;
  activeSessionMode = 'data-only';
  localParticipantId = '';
  activeSessionCode = '';
  if (refreshCodeAndPin) {
    refreshHostRoomCode();
  }
}

// Oda Kodunu Panoya Kopyala
ui.el.copyRoomCodeBtn.addEventListener('click', async () => {
  if (!currentRoomCode) return;

  const copied = await copyTextToClipboard(currentRoomCode);
  if (copied) {
    ui.showCopiedFeedback();
  } else {
    ui.showAlert(
      `Oda Kodu: ${currentRoomCode} (Panoya otomatik kopyalanamadı, manuel okuyabilirsiniz.)`,
      'info'
    );
  }
});

// Rastgele Parola Üret ve Otomatik Panoya Kopyala
if (ui.el.generateHostPinBtn) {
  ui.el.generateHostPinBtn.addEventListener('click', async () => {
    if (activePinBridge || peerConnectedOnce) return;
    ui.hideAlert();

    const randomPin = generateRandomPassphrase(16);
    isProgrammaticPinSet = true;
    antiKeylogger.setFieldValue(ui.el.pinHostInput, randomPin);
    isProgrammaticPinSet = false;
    generatedHostPinActive = true;

    const copied = await copyTextToClipboard(randomPin);
    generatedHostPinAutoCopied = copied;
    ui.setPinAutoCopyHint(copied);

    if (copied) {
      ui.showRandomPinCopiedFeedback();
      ui.showAlert(t('alertRandomPinCopied'), 'success');
    } else {
      ui.showAlert(
        'Rastgele parola üretildi ancak tarayıcı pano kopyalamasına izin vermedi; [ PAROLAYI KOPYALA ] veya [ PAYLAŞ / GÖNDER ] deneyin.',
        'info'
      );
    }
  });
}

// Mevcut Parolayı Panoya Kopyala
if (ui.el.copyHostPinBtn) {
  ui.el.copyHostPinBtn.addEventListener('click', async () => {
    ui.hideAlert();
    const pin = antiKeylogger.readValue(ui.el.pinHostInput).trim();
    if (!pin) {
      ui.showAlert(t('alertPinEmptyCopy'), 'error');
      return;
    }

    const copied = await copyTextToClipboard(pin);
    if (copied) {
      generatedHostPinAutoCopied = true;
      ui.setPinAutoCopyHint(true);
      ui.showHostPinCopiedFeedback();
      ui.showAlert(t('alertPinCopied'), 'success');
    } else {
      ui.showAlert(
        'Parola panoya otomatik kopyalanamadı. Lütfen [ PAYLAŞ / GÖNDER ] düğmesini deneyin.',
        'info'
      );
    }
  });
}

// Oda Kodu ve Parolayı İstediği Uygulamadan Paylaş veya Panoya Kopyala
if (ui.el.shareHostInviteBtn) {
  ui.el.shareHostInviteBtn.addEventListener('click', async () => {
    ui.hideAlert();
    let pin = antiKeylogger.readValue(ui.el.pinHostInput).trim();
    if (!pin) {
      pin = generateRandomPassphrase(16);
      isProgrammaticPinSet = true;
      antiKeylogger.setFieldValue(ui.el.pinHostInput, pin);
      isProgrammaticPinSet = false;
      generatedHostPinActive = true;
    }

    const code = activeSessionCode || currentRoomCode;
    const shareText = t('shareInviteText', { code, pin });
    const shareTitle = t('shareInviteTitle');

    if (navigator.share && typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: shareTitle, text: shareText });
        generatedHostPinAutoCopied = true;
        ui.setPinAutoCopyHint(true);
        return;
      } catch (err) {
        if (err && err.name === 'AbortError') {
          return;
        }
        // Web Share desteklenmiyorsa veya izin kısıtlıysa panoya kopyalama fallback'ine düş
      }
    }

    const copied = await copyTextToClipboard(shareText);
    if (copied) {
      generatedHostPinAutoCopied = true;
      ui.setPinAutoCopyHint(true);
      ui.showShareInviteCopiedFeedback();
      ui.showAlert(t('alertInviteCopied'), 'success');
    } else {
      ui.showAlert('Davet metni otomatik paylaşılamadı veya kopyalanamadı.', 'error');
    }
  });
}

// Odaya Katıl: Panodaki Parolayı veya Daveti Tek Dokunuşla Yapıştır
if (ui.el.pasteJoinPinBtn) {
  ui.el.pasteJoinPinBtn.addEventListener('click', async () => {
    if (activePinBridge || peerConnectedOnce) return;
    ui.hideAlert();

    try {
      if (navigator.clipboard && typeof navigator.clipboard.readText === 'function') {
        const clipText = await navigator.clipboard.readText();
        if (clipText && clipText.trim()) {
          applyJoinClipboardText(clipText, ui.el.pinJoinInput);
          return;
        }
        ui.showAlert(t('alertClipboardEmpty'), 'info');
        return;
      }
    } catch {
      // Pano okuma izni reddedildiyse veya iframe kısıtlıysa doğrudan yapıştırma kutusunu aç
    }

    ui.setJoinPasteFallbackVisible(true);
    if (ui.el.joinPasteFallbackInput) {
      ui.el.joinPasteFallbackInput.value = '';
      ui.el.joinPasteFallbackInput.focus();
    }
  });
}

if (ui.el.joinPasteFallbackInput) {
  const consumeFallbackPaste = (rawValue) => {
    const text = typeof rawValue === 'string' ? rawValue : '';
    ui.el.joinPasteFallbackInput.value = '';
    if (text.trim()) {
      applyJoinClipboardText(text, ui.el.pinJoinInput);
    }
  };

  ui.el.joinPasteFallbackInput.addEventListener('paste', (event) => {
    const pasted = event.clipboardData ? event.clipboardData.getData('text') : '';
    if (pasted) {
      event.preventDefault();
      consumeFallbackPaste(pasted);
    }
  });

  ui.el.joinPasteFallbackInput.addEventListener('input', () => {
    const val = ui.el.joinPasteFallbackInput.value;
    if (val) {
      consumeFallbackPaste(val);
    }
  });
}

// Oda Kur (Otomatik Oda Kodu + Parola + ECDH P-384 Ephemeral Key)
ui.el.pinHostForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (activePinBridge || peerConnectedOnce) return;
  ui.hideAlert();

  const pin = antiKeylogger.readValue(ui.el.pinHostInput).trim();
  if (!pin) {
    ui.showAlert('Lütfen odayı başlatmak için bir parola veya PIN belirleyin.', 'error');
    if (antiKeylogger.isVirtualOnlyLocked()) {
      antiKeylogger.setActiveField(ui.el.pinHostInput, { openKeyboard: true });
    } else {
      ui.el.pinHostInput?.focus();
    }
    return;
  }
  secureKeyboard.hide();

  const shouldAutoCopyOnStart = generatedHostPinActive && !generatedHostPinAutoCopied;
  const autoCopyPromise = shouldAutoCopyOnStart ? copyTextToClipboard(pin) : null;

  currentRole = 'pin-host';
  joinSeatAuthorized = true;
  pendingIntrusionReason = '';
  activeSessionCode = currentRoomCode;
  const mode = ui.getPinSessionMode();
  activeSessionMode = mode;
  deferredMediaStartedForSession = false;
  hasActiveRemoteMedia = false;

  ui.setPinHostBusy(true, t('stagePreparingOffer'));
  ui.setSessionDestroyVisible(true);
  ui.setPinCountdownSeconds(180);
  ui.setConnectionStatus('gathering', t('statusGathering'));

  const bridge = new PinBridgeSession();
  activePinBridge = bridge;
  let hostHybridContrib = null;

  if (autoCopyPromise) {
    void autoCopyPromise.then((copied) => {
      if (copied && !bridge.canceled && activePinBridge === bridge) {
        generatedHostPinAutoCopied = true;
        ui.setPinAutoCopyHint(true);
        ui.showHostPinCopiedFeedback();
        ui.showAlert(t('alertRandomPinCopied'), 'success');
      }
    });
  }

  try {
    hardwareGate.resetSessionGate();
    localParticipantId = window.crypto.randomUUID();
    const verifierHash = await hashPasswordVerifier(pin);
    antiCapture.setPasswordVerifierHash(verifierHash);

    const ecdhPub = await ecdhRatchet.createEphemeralKeyPair();
    hostHybridContrib = await createHybridHandshakeContribution();

    // Kamera ve mikrofon P2P tünel + sohbet açılana kadar başlatılmaz; yalnızca transceiver rezerve edilir
    const offerBundle = await peerManager.createOfferBundle(mode, {
      ecdhPub,
      hybridPub: hostHybridContrib.publicBundle,
    });
    if (bridge.canceled) {
      throw new Error('Oda oturumu iptal edildi.');
    }
    ui.setConnectionStatus('gathering', t('statusWaitingPeer', { code: currentRoomCode }));

    const { answerBundle, peerParticipantId, topicHash, offerHash, answerHash } =
      await bridge.publishOfferAndWaitAnswer({
        roomCode: currentRoomCode,
        pin,
        participantId: localParticipantId,
        offerBundle,
        onCountdownTick: (secondsLeft) => {
          ui.setPinCountdownSeconds(secondsLeft);
        },
        onStatus: (statusText) => {
          ui.setPinHostBusy(true, statusText);
        },
        onIntrusionAttempt: ({ reason }) => {
          handleIntrusionDetected(reason, { fromPeer: false });
        },
      });

    if (bridge.canceled) {
      throw new Error('Oda oturumu iptal edildi.');
    }

    if (!answerBundle.ecdhPub || typeof answerBundle.ecdhPub !== 'string') {
      throw new Error('Karşı tarafın ECDH P-384 açık anahtarı alınamadı.');
    }

    const hybridResult = await deriveHybridSharedSecret(
      hostHybridContrib,
      answerBundle.hybridPub || null
    );
    zeroizeBuffer(hostHybridContrib._nonceBytes);
    hostHybridContrib = null;

    const { aesKey, sharedKeyBytes, chainKeyBytes, mediaKeyBytes } =
      await ecdhRatchet.deriveSharedAesKey(answerBundle.ecdhPub, null, {
        hybridSecretBytes: hybridResult.hybridSecretBytes,
      });
    zeroizeBuffer(hybridResult.hybridSecretBytes);

    const sas = await generateSasFingerprint(sharedKeyBytes, {
      localPubBase64: ecdhPub,
      remotePubBase64: answerBundle.ecdhPub,
    });
    zeroizeBuffer(sharedKeyBytes);

    sessionCipher.setInitialKey(aesKey, chainKeyBytes, { role: 'initiator' });
    zeroizeBuffer(chainKeyBytes);
    await peerManager.setMediaEncryptionKey(mediaKeyBytes);
    zeroizeBuffer(mediaKeyBytes);

    chatFeature.setSessionCipher(sessionCipher);
    chatFeature.setParticipantIdentity(localParticipantId, peerParticipantId);
    ui.setSasFingerprint(sas);
    ui.setRatchetGeneration(0);

    sessionKeyHashes.add(topicHash);
    sessionKeyHashes.add(offerHash);
    sessionKeyHashes.add(answerHash);

    ui.setPinHostBusy(true, t('stageAnswerReceived'));
    await peerManager.applyAnswerBundle(answerBundle);
    if (peerManager.isTunnelConnected()) {
      completeTunnelConnection();
    }
  } catch (error) {
    if (hostHybridContrib?._nonceBytes) {
      zeroizeBuffer(hostHybridContrib._nonceBytes);
      hostHybridContrib = null;
    }
    const wasCanceled = (bridge.canceled || error?.isCanceled) && !peerConnectedOnce;
    const isGateCut = Boolean(error?.isHardwareGateCut);
    resetHandshakeRuntime({ refreshCodeAndPin: true });

    ui.setPinHostBusy(false);
    populateAutoRandomPassphrase();
    ui.setConnectionStatus(
      wasCanceled || isGateCut ? 'idle' : 'error',
      wasCanceled || isGateCut ? t('statusReady') : t('statusHostError')
    );

    if (isGateCut) {
      ui.showAlert(error.message || HARDWARE_GATE_CUT_MESSAGE, 'info');
    } else if (!wasCanceled) {
      ui.showAlert(error?.message || 'Oda başlatılamadı.', 'error');
    }
  }
});

// Oda Kur İptal
ui.el.pinHostCancelBtn.addEventListener('click', () => {
  resetHandshakeRuntime({ refreshCodeAndPin: true });
  ui.setPinHostBusy(false);
  populateAutoRandomPassphrase();
  ui.setConnectionStatus('idle', t('statusReady'));
  ui.showAlert('Oda bekleme işlemi iptal edildi ve yeni Oda Kodu üretildi.', 'info');
});

// Odaya Katıl (4 Karakter Oda Kodu + Parola + ECDH P-384 Ephemeral Key)
ui.el.pinJoinForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (activePinBridge || peerConnectedOnce) return;
  ui.hideAlert();

  const roomCode = antiKeylogger.readValue(ui.el.joinRoomCodeInput).trim().toUpperCase();
  const pin = antiKeylogger.readValue(ui.el.pinJoinInput).trim();

  if (roomCode.length !== 4) {
    ui.showAlert('Lütfen karşı tarafın verdiği 4 karakterli Oda Kodunu eksiksiz girin.', 'error');
    if (antiKeylogger.isVirtualOnlyLocked()) {
      antiKeylogger.setActiveField(ui.el.joinRoomCodeInput, { openKeyboard: true });
    } else {
      ui.el.joinRoomCodeInput?.focus();
    }
    return;
  }

  if (!pin) {
    ui.showAlert('Lütfen ortak parolayı veya PIN kodunu girin.', 'error');
    if (antiKeylogger.isVirtualOnlyLocked()) {
      antiKeylogger.setActiveField(ui.el.pinJoinInput, { openKeyboard: true });
    } else {
      ui.el.pinJoinInput?.focus();
    }
    return;
  }
  secureKeyboard.hide();

  currentRole = 'pin-join';
  joinSeatAuthorized = false;
  pendingIntrusionReason = '';
  activeSessionCode = roomCode;
  const mode = ui.getPinSessionMode();
  activeSessionMode = mode;
  deferredMediaStartedForSession = false;
  hasActiveRemoteMedia = false;

  ui.setPinJoinBusy(true, t('statusSearchingRoom'));
  ui.setSessionDestroyVisible(true);
  ui.setConnectionStatus('gathering', t('statusSearchingRoom'));

  const bridge = new PinBridgeSession();
  activePinBridge = bridge;

  try {
    hardwareGate.resetSessionGate();
    localParticipantId = window.crypto.randomUUID();
    const verifierHash = await hashPasswordVerifier(pin);
    antiCapture.setPasswordVerifierHash(verifierHash);

    const { hostParticipantId, topicHash, offerHash, answerHash } = await bridge.fetchOfferAndSendAnswer({
      roomCode,
      pin,
      participantId: localParticipantId,
      onStatus: (statusText) => {
        ui.setPinJoinBusy(true, statusText);
      },
      onOfferDecrypted: async (offerBundle) => {
        if (!offerBundle.ecdhPub || typeof offerBundle.ecdhPub !== 'string') {
          throw new Error('Oda sahibinin ECDH P-384 açık anahtarı eksik.');
        }

        const hybridContrib = await createHybridHandshakeContribution();
        const ecdhPub = await ecdhRatchet.createEphemeralKeyPair();
        const hybridResult = await deriveHybridSharedSecret(
          hybridContrib,
          offerBundle.hybridPub || null
        );
        zeroizeBuffer(hybridContrib._nonceBytes);

        const { aesKey, sharedKeyBytes, chainKeyBytes, mediaKeyBytes } =
          await ecdhRatchet.deriveSharedAesKey(offerBundle.ecdhPub, null, {
            hybridSecretBytes: hybridResult.hybridSecretBytes,
          });
        zeroizeBuffer(hybridResult.hybridSecretBytes);

        const sas = await generateSasFingerprint(sharedKeyBytes, {
          localPubBase64: ecdhPub,
          remotePubBase64: offerBundle.ecdhPub,
        });
        zeroizeBuffer(sharedKeyBytes);

        sessionCipher.setInitialKey(aesKey, chainKeyBytes, { role: 'responder' });
        zeroizeBuffer(chainKeyBytes);
        await peerManager.setMediaEncryptionKey(mediaKeyBytes);
        zeroizeBuffer(mediaKeyBytes);

        chatFeature.setSessionCipher(sessionCipher);
        ui.setSasFingerprint(sas);
        ui.setRatchetGeneration(0);

        // Kamera ve mikrofon P2P tünel + sohbet açılana kadar başlatılmaz; transceiver eşlenir
        return peerManager.createAnswerBundle(offerBundle, mode, {
          ecdhPub,
          hybridPub: hybridContrib.publicBundle,
        });
      },
    });

    joinSeatAuthorized = true;
    chatFeature.setParticipantIdentity(localParticipantId, hostParticipantId);
    sessionKeyHashes.add(topicHash);
    sessionKeyHashes.add(offerHash);
    sessionKeyHashes.add(answerHash);

    if (peerManager.isTunnelConnected()) {
      completeTunnelConnection();
    } else {
      ui.setPinJoinBusy(true, t('statusBuildingTunnel'));
      ui.setConnectionStatus('gathering', t('statusBuildingTunnel'));
    }
  } catch (error) {
    const wasCanceled = (bridge.canceled || error?.isCanceled) && !peerConnectedOnce;
    const isGateCut = Boolean(error?.isHardwareGateCut);
    const isRoomLocked = Boolean(error?.isRoomLocked);
    joinSeatAuthorized = true;
    resetHandshakeRuntime({ refreshCodeAndPin: false });

    ui.setPinJoinBusy(false, '');
    ui.setConnectionStatus(
      wasCanceled || isGateCut ? 'idle' : 'error',
      isRoomLocked ? t('statusAccessDenied') : wasCanceled || isGateCut ? t('statusReady') : t('statusJoinError')
    );

    if (isGateCut) {
      ui.showAlert(error.message || HARDWARE_GATE_CUT_MESSAGE, 'info');
    } else if (isRoomLocked) {
      ui.showAlert(error.message || t('alertRoomLockedFallback'), 'error');
    } else if (!wasCanceled) {
      ui.showAlert(error?.message || 'Odaya katılınamadı.', 'error');
    }
  }
});

// Odaya Katıl İptal
ui.el.pinJoinCancelBtn.addEventListener('click', () => {
  joinSeatAuthorized = true;
  resetHandshakeRuntime({ refreshCodeAndPin: false });
  ui.setPinJoinBusy(false, '');
  ui.setConnectionStatus('idle', t('statusReady'));
  ui.showAlert('Odaya katılım iptal edildi.', 'info');
});

// =========================================================================
// AKTİF P2P İLETİŞİM KONTROLLERİ
// =========================================================================

ui.el.toggleMicBtn.addEventListener('click', () => {
  mediaCall.toggleAudio();
  syncMediaButtonStates();
});

ui.el.toggleCamBtn.addEventListener('click', () => {
  if (!mediaCall.localStream) {
    void activateSessionCameraAndMic({ showErrors: true });
    return;
  }
  mediaCall.toggleVideo();
  syncMediaButtonStates();
});

if (ui.el.enableMediaCallBtn) {
  ui.el.enableMediaCallBtn.addEventListener('click', () => {
    void activateSessionCameraAndMic({ showErrors: true });
  });
}

ui.el.switchCameraBtn.addEventListener('click', async () => {
  ui.hideAlert();
  try {
    const videoSender = peerManager.getVideoSender();
    await mediaCall.switchCamera(videoSender);
    syncMediaButtonStates();
  } catch (error) {
    ui.showAlert(
      error?.message || 'Kamera değiştirilemedi.',
      error?.isHardwareGateCut ? 'info' : 'error'
    );
  }
});

const handleScreenShareToggle = async () => {
  ui.hideAlert();
  try {
    const videoSender = peerManager.getVideoSender();
    const audioSender = peerManager.getAudioSender();
    const result = await mediaCall.toggleScreenShare(
      videoSender,
      ui.el.virtualBoardCanvas,
      audioSender
    );
    if (result && result.hardwareCut) {
      ui.showAlert(HARDWARE_GATE_CUT_MESSAGE, 'info');
    } else if (result && result.unsupportedOnMobile) {
      ui.showScreenShareNoticeModal({
        isStandalonePwa: Boolean(result.isStandalonePwa),
        canUseVirtualBoard: Boolean(result.canUseVirtualBoard),
        onOpenVirtualBoard: async () => {
          try {
            await mediaCall.startVirtualScreenShare(
              peerManager.getVideoSender(),
              ui.el.virtualBoardCanvas
            );
            syncMediaButtonStates();
          } catch (boardError) {
            ui.showAlert(boardError?.message || t('screenShareStartError'), 'error');
          }
        },
      });
    } else if (result && result.active && result.virtual) {
      ui.showAlert(t('alertVirtualBoardFallback'), 'info');
    }
    syncMediaButtonStates();
  } catch (error) {
    ui.showAlert(error?.message || t('screenShareStartError'), 'error');
  }
};

ui.el.toggleScreenShareBtn.addEventListener('click', handleScreenShareToggle);
if (ui.el.enableScreenShareBtn) {
  ui.el.enableScreenShareBtn.addEventListener('click', handleScreenShareToggle);
}
const handleVideoFullscreenToggle = () => {
  void ui.toggleVideoFullscreen();
};
if (ui.el.toggleVideoFullscreenBtn) {
  ui.el.toggleVideoFullscreenBtn.addEventListener('click', handleVideoFullscreenToggle);
}
if (ui.el.videoStageFullscreenBtn) {
  ui.el.videoStageFullscreenBtn.addEventListener('click', handleVideoFullscreenToggle);
}
ui.el.stopVirtualBoardBtn.addEventListener('click', async () => {
  const videoSender = peerManager.getVideoSender();
  const audioSender = peerManager.getAudioSender();
  await mediaCall.stopScreenShare(videoSender, audioSender);
  syncMediaButtonStates();
});

if (ui.el.lowDataModeBtn) {
  ui.el.lowDataModeBtn.addEventListener('click', async () => {
    const res = await mediaCall.toggleLowDataMode(
      peerManager.getPeerConnection(),
      peerManager.getVideoSender()
    );
    ui.setLowDataMode(res.lowDataMode);
    if (peerConnectedOnce) {
      ui.appendChatMessage({
        sender: 'system',
        text: res.lowDataMode
          ? '[OPSEC MEDYA] Düşük Veri / Termal Mod açıldı (Video: 150 kbps · 15 fps · 0.5x ölçek; Ses ve şifreli mesaj kanalı korunuyor).'
          : '[OPSEC MEDYA] Düşük Veri / Termal Mod kapatıldı (Video normal kaliteye döndürüldü).',
        timestamp: Date.now(),
      });
    }
  });
}

if (Array.isArray(ui.el.voiceProfileBtns)) {
  ui.el.voiceProfileBtns.forEach((btn) => {
    btn.addEventListener('click', async () => {
      const requestedProfile = btn.dataset.voiceProfile || 'NORMAL';
      const appliedProfile = await mediaCall.setVoiceProfile(
        requestedProfile,
        peerManager.getAudioSender()
      );
      ui.setVoiceProfile(appliedProfile);
      if (peerConnectedOnce) {
        ui.appendChatMessage({
          sender: 'system',
          text: `[OPSEC SES] Gerçek zamanlı ses değiştirici profili güncellendi: [ ${appliedProfile} ].`,
          timestamp: Date.now(),
        });
      }
    });
  });
}

if (ui.el.disappearingTimerSelect) {
  ui.el.disappearingTimerSelect.addEventListener('change', () => {
    const ttlMs = chatFeature.setTtlMs(ui.el.disappearingTimerSelect.value, true);
    const label = ttlMs > 0 ? `${ttlMs / 1000} sn` : 'Kapalı';
    ui.appendChatMessage({
      sender: 'system',
      text: `Kendini imha eden mesaj süresi "${label}" olarak ayarlandı.`,
      timestamp: Date.now(),
    });
  });
}

const handleChatSubmit = async (inputEl) => {
  try {
    const plainText = antiKeylogger.readValue(inputEl);
    const sent = await chatFeature.sendMessage(plainText);
    if (sent) {
      antiKeylogger.clearField(inputEl);
      secureKeyboard?.syncFromBuffer();
      secureKeyboard?.hide();
    }
  } catch (error) {
    ui.showAlert(error?.message || 'Mesaj gönderilemedi.', 'error');
  }
};

ui.el.chatForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  await handleChatSubmit(ui.el.chatInput);
});

if (ui.el.stageChatForm && ui.el.stageChatInput) {
  ui.el.stageChatForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    await handleChatSubmit(ui.el.stageChatInput);
  });
}

const handleOutgoingFile = (file) => {
  ui.hideAlert();
  try {
    fileTransferFeature.enqueueFile(file);
  } catch (error) {
    ui.showAlert(error?.message || 'Dosya gönderilemedi.', 'error');
  }
};

ui.bindDropzone(ui.el.fileTransferDropzone, ui.el.fileTransferInput, handleOutgoingFile);
ui.bindContainerDropzone(ui.el.chatDropTarget, handleOutgoingFile);

// =========================================================================
// PNG LSB STEGANOGRAFİ MODU
// =========================================================================

if (ui.el.stegoModeToggleBtn) {
  ui.el.stegoModeToggleBtn.addEventListener('click', () => {
    ui.setStegoPanelVisible(!ui.isStegoPanelVisible());
  });
}

if (ui.el.stegoClosePanelBtn) {
  ui.el.stegoClosePanelBtn.addEventListener('click', () => {
    if (antiKeylogger.getActiveField() === ui.el.stegoSecretTextInput) {
      secureKeyboard.hide();
    }
    ui.setStegoPanelVisible(false);
  });
}

if (ui.el.stegoCarrierInput) {
  ui.el.stegoCarrierInput.addEventListener('change', () => {
    const file = ui.el.stegoCarrierInput.files && ui.el.stegoCarrierInput.files[0];
    if (!file) return;
    if (!file.type || !file.type.startsWith('image/')) {
      ui.showAlert('Taşıyıcı olarak yalnızca geçerli bir görsel seçilebilir.', 'error');
      ui.el.stegoCarrierInput.value = '';
      return;
    }
    stegoCarrierFile = file;
    ui.setStegoCarrierLabel(`${file.name} (${Math.ceil(file.size / 1024)} KB)`);
    ui.el.stegoCarrierInput.value = '';
  });
}

if (ui.el.stegoSecretFileInput) {
  ui.el.stegoSecretFileInput.addEventListener('change', () => {
    const file = ui.el.stegoSecretFileInput.files && ui.el.stegoSecretFileInput.files[0];
    if (!file) return;
    if (file.size <= 0 || file.size > MAX_STEGO_PAYLOAD_BYTES) {
      ui.showAlert('PNG içine gömülecek gizli dosya 1 B ile 256 KB arasında olmalıdır.', 'error');
      ui.el.stegoSecretFileInput.value = '';
      return;
    }
    stegoSecretFile = file;
    ui.setStegoSecretFileLabel(`${file.name} (${Math.ceil(file.size / 1024)} KB)`, true);
    ui.el.stegoSecretFileInput.value = '';
  });
}

if (ui.el.stegoClearSecretFileBtn) {
  ui.el.stegoClearSecretFileBtn.addEventListener('click', () => {
    stegoSecretFile = null;
    if (ui.el.stegoSecretFileInput) ui.el.stegoSecretFileInput.value = '';
    ui.setStegoSecretFileLabel('Gizli dosya seçilmedi', false);
  });
}

if (ui.el.stegoSendBtn) {
  ui.el.stegoSendBtn.addEventListener('click', async () => {
    ui.hideAlert();
    if (!fileTransferFeature.isOpen()) {
      ui.showAlert('PNG LSB gönderimi için P2P dosya kanalı açık olmalıdır.', 'error');
      return;
    }
    if (!stegoCarrierFile) {
      ui.showAlert('Lütfen önce taşıyıcı bir görsel seçin.', 'error');
      return;
    }

    const secretText = ui.el.stegoSecretTextInput
      ? antiKeylogger.readValue(ui.el.stegoSecretTextInput)
      : '';

    if (!stegoSecretFile && !secretText.trim()) {
      ui.showAlert('Gizlenecek bir metin yazın veya maks. 256 KB bir dosya seçin.', 'error');
      return;
    }

    ui.setStegoSendBusy(true);
    try {
      const { pngFile, width, height } = await encodeLsbToPng({
        carrierFile: stegoCarrierFile,
        secretText,
        secretFile: stegoSecretFile,
        sessionCipher,
      });

      // Steganografi bitlerinin bozulmaması için EXIF sıyırıcı canvas yeniden çizimini atla
      fileTransferFeature.enqueueFile(pngFile, { skipMetadataStrip: true });

      ui.appendChatMessage({
        sender: 'system',
        text: `PNG LSB Steganografi: Şifreli veri ${width}x${height} kayıpsız "${pngFile.name}" içine gömüldü ve aktarıma alındı.`,
        timestamp: Date.now(),
      });

      if (antiKeylogger.getActiveField() === ui.el.stegoSecretTextInput) {
        secureKeyboard.hide();
      }
      if (ui.el.stegoSecretTextInput) {
        antiKeylogger.clearField(ui.el.stegoSecretTextInput);
      }
      stegoCarrierFile = null;
      stegoSecretFile = null;
      ui.resetStegoComposer();
    } catch (error) {
      ui.showAlert(error?.message || 'PNG LSB steganografi paketi oluşturulamadı.', 'error');
    } finally {
      ui.setStegoSendBusy(false);
    }
  });
}

ui.setOnDecodeStegoFile(async (_transferId, fileName, blob, btnEl) => {
  ui.hideAlert();
  if (btnEl) btnEl.disabled = true;
  try {
    const decoded = await decodeLsbFromPng(blob, sessionCipher);
    ui.showStegoDecodedResult(fileName, decoded);
    ui.showAlert(`"${fileName}" içindeki şifreli LSB verisi çözüldü.`, 'success');
  } catch (error) {
    ui.showAlert(error?.message || 'PNG LSB verisi çözülemedi.', 'error');
  } finally {
    if (btnEl) btnEl.disabled = false;
  }
});

if (ui.el.stegoDecodeCloseBtn) {
  ui.el.stegoDecodeCloseBtn.addEventListener('click', () => {
    ui.clearStegoDecodedResult();
  });
}

const handlePermanentEnd = () => {
  destroySession(t('alertSessionDestroyed'), 'info');
};

ui.el.panicDestroyBtn.addEventListener('click', handlePermanentEnd);
ui.el.endChatBtn.addEventListener('click', handlePermanentEnd);
if (ui.el.intrusionEndChatBtn) {
  ui.el.intrusionEndChatBtn.addEventListener('click', handlePermanentEnd);
}
if (ui.el.intrusionDismissBtn) {
  ui.el.intrusionDismissBtn.addEventListener('click', () => {
    ui.hideIntrusionAlert();
  });
}
if (ui.el.cmdTitleCloseBtn) {
  ui.el.cmdTitleCloseBtn.addEventListener('click', handlePermanentEnd);
}
if (ui.el.cmdTitleMinBtn) {
  ui.el.cmdTitleMinBtn.addEventListener('click', () => {
    decoyMode.activate();
  });
}
if (ui.el.cmdTitleMaxBtn) {
  ui.el.cmdTitleMaxBtn.addEventListener('click', async () => {
    try {
      if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
        await document.documentElement.requestFullscreen();
      } else if (document.fullscreenElement && document.exitFullscreen) {
        await document.exitFullscreen();
      }
    } catch {
      // Iframe tam ekran kısıtı varsa sessizce yoksay
    }
  });
}
