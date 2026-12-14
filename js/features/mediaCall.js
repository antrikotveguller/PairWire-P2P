import { BandwidthManager } from './bandwidthManager.js';
import { VOICE_PROFILES, VoiceScramblerController } from './voiceScrambler.js';

export class MediaCallFeature {
  constructor(callbacks = {}) {
    this.callbacks = callbacks;
    this.hardwareGate = callbacks.hardwareGate || null;
    this.voiceScrambler = new VoiceScramblerController();
    this.bandwidthManager = new BandwidthManager();
    this.localStream = null;
    this.screenStream = null;
    this.remoteStream = null;
    this.isMuted = false;
    this.isCameraOff = false;
    this.isScreenSharing = false;
    this.isVirtualScreen = false;
    this.facingMode = 'user';
  }

  getVoiceProfile() {
    return this.voiceScrambler.getProfile();
  }

  isLowDataMode() {
    return this.bandwidthManager.isLowDataMode();
  }

  async setVoiceProfile(profile, audioSender = null) {
    return this.voiceScrambler.setProfile(profile, audioSender);
  }

  async setLowDataMode(enabled, peerConnection = null, videoSender = null) {
    return this.bandwidthManager.setLowDataMode(enabled, peerConnection, videoSender);
  }

  async toggleLowDataMode(peerConnection = null, videoSender = null) {
    const nextState = !this.bandwidthManager.isLowDataMode();
    return this.bandwidthManager.setLowDataMode(nextState, peerConnection, videoSender);
  }

  _getPeerConnection() {
    return typeof this.callbacks.getPeerConnection === 'function'
      ? this.callbacks.getPeerConnection()
      : null;
  }

  async _ensurePreFlightPermission(scopeLabel) {
    if (typeof this.callbacks.onRequestPermission === 'function') {
      const approved = await this.callbacks.onRequestPermission(scopeLabel);
      return Boolean(approved);
    }
    return true;
  }

  async attachLocalMediaToTransceivers({ videoSender = null, audioSender = null } = {}) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('Tarayıcınız kamera/mikrofon erişimini (getUserMedia) desteklemiyor.');
    }

    const approved = await this._ensurePreFlightPermission('Kamera ve Mikrofon');
    if (!approved) {
      const cancelError = new Error('Donanım erişimi kullanıcı tarafından iptal edildi.');
      cancelError.isCanceled = true;
      throw cancelError;
    }

    await this.stopLocalMedia(videoSender, audioSender);

    let stream = null;
    const enhancedAudio = this.bandwidthManager.getAudioConstraints();
    try {
      this.hardwareGate?.setAcquiringMedia(true);
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'user' },
          audio: enhancedAudio,
        });
      } catch {
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: true,
            audio: enhancedAudio,
          });
        } catch {
          stream = await navigator.mediaDevices.getUserMedia({
            video: true,
            audio: true,
          });
        }
      }
    } catch (error) {
      if (error && error.name === 'NotAllowedError') {
        throw new Error('Kamera veya mikrofon izni reddedildi. Görüşme için izin vermelisiniz.');
      }
      if (error && error.name === 'NotFoundError') {
        throw new Error('Sistemde kullanılabilir kamera veya mikrofon bulunamadı.');
      }
      if (error && error.name === 'NotReadableError') {
        throw new Error('Kamera veya mikrofon başka bir uygulama tarafından kullanılıyor.');
      }
      throw new Error('Medya akışı başlatılamadı: ' + (error?.message || 'Bilinmeyen hata'));
    } finally {
      this.hardwareGate?.setAcquiringMedia(false);
    }

    if (this.hardwareGate) {
      const gateResult = await this.hardwareGate.quarantineAndConfirm(stream, {
        scopeLabel: 'KAMERA / MİKROFON',
        forcePrompt: true,
      });

      if (!gateResult.approved) {
        const cutError = new Error(
          gateResult.aborted
            ? 'Donanım erişim onayı oturum sıfırlandığı için iptal edildi.'
            : '[BİLGİ] Donanım erişimi uygulama düzeyinde iptal edildi. Tam güvenlik için tarayıcı adres çubuğundan izni sıfırlayabilirsiniz.'
        );
        cutError.isHardwareGateCut = !gateResult.aborted;
        cutError.isCanceled = Boolean(gateResult.aborted);
        throw cutError;
      }
    }

    const videoTrack = stream.getVideoTracks()[0] || null;
    const audioTrack = stream.getAudioTracks()[0] || null;

    if (videoSender && videoTrack) {
      await videoSender.replaceTrack(videoTrack);
      await this.bandwidthManager.syncPeerSenders(this._getPeerConnection(), videoSender);
    }
    if (audioTrack) {
      await this.voiceScrambler.attachAudioTrack(audioTrack, audioSender);
    }

    this.localStream = stream;
    this.isMuted = !audioTrack;
    this.isCameraOff = !videoTrack;
    this.voiceScrambler.setMuted(this.isMuted);
    this.isScreenSharing = false;
    this.isVirtualScreen = false;
    this.facingMode = 'user';

    if (typeof this.callbacks.onLocalStream === 'function') {
      this.callbacks.onLocalStream(stream, {
        isScreenShare: false,
        facingMode: this.facingMode,
      });
    }

    return stream;
  }

  async startLocalMedia(videoSender = null, audioSender = null) {
    return this.attachLocalMediaToTransceivers({ videoSender, audioSender });
  }

  setRemoteStream(stream, meta = {}) {
    this.remoteStream = stream;
    if (typeof this.callbacks.onRemoteStream === 'function') {
      this.callbacks.onRemoteStream(stream, meta);
    }
  }

  toggleAudio() {
    if (!this.localStream) return false;
    this.isMuted = !this.isMuted;
    this.localStream.getAudioTracks().forEach((track) => {
      track.enabled = !this.isMuted;
    });
    this.voiceScrambler.setMuted(this.isMuted);
    return this.isMuted;
  }

  toggleVideo() {
    if (!this.localStream) return false;
    this.isCameraOff = !this.isCameraOff;
    this.localStream.getVideoTracks().forEach((track) => {
      track.enabled = !this.isCameraOff;
    });
    return this.isCameraOff;
  }

  async switchCamera(videoSender = null) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('Kamera değiştirme bu cihazda desteklenmiyor.');
    }

    if (!this.localStream) {
      const approved = await this._ensurePreFlightPermission('Kamera');
      if (!approved) {
        throw new Error('Kamera erişimi kullanıcı tarafından iptal edildi.');
      }
    }

    const nextFacingMode = this.facingMode === 'user' ? 'environment' : 'user';
    let newStream = null;
    try {
      this.hardwareGate?.setAcquiringMedia(true);
      newStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: nextFacingMode } },
        audio: false,
      });
    } finally {
      this.hardwareGate?.setAcquiringMedia(false);
    }

    if (this.hardwareGate) {
      const gateResult = await this.hardwareGate.quarantineAndConfirm(newStream, {
        scopeLabel: 'KAMERA',
        forcePrompt: !this.hardwareGate.isSessionConfirmed(),
      });
      if (!gateResult.approved) {
        const cutError = new Error(
          gateResult.aborted
            ? 'Kamera değişikliği iptal edildi.'
            : '[BİLGİ] Donanım erişimi uygulama düzeyinde iptal edildi. Tam güvenlik için tarayıcı adres çubuğundan izni sıfırlayabilirsiniz.'
        );
        cutError.isHardwareGateCut = !gateResult.aborted;
        throw cutError;
      }
    }

    const newVideoTrack = newStream.getVideoTracks()[0];
    if (!newVideoTrack) {
      newStream.getTracks().forEach((t) => t.stop());
      throw new Error('Yeni kamera akışı alınamadı.');
    }

    newVideoTrack.enabled = !this.isCameraOff;

    if (this.localStream) {
      this.localStream.getVideoTracks().forEach((oldTrack) => {
        this.localStream.removeTrack(oldTrack);
        oldTrack.stop();
      });
      this.localStream.addTrack(newVideoTrack);
    } else {
      this.localStream = new MediaStream([newVideoTrack]);
    }

    this.facingMode = nextFacingMode;

    if (!this.isScreenSharing && videoSender) {
      await videoSender.replaceTrack(newVideoTrack);
      await this.bandwidthManager.syncPeerSenders(this._getPeerConnection(), videoSender);
    }

    if (!this.isScreenSharing && typeof this.callbacks.onLocalStream === 'function') {
      this.callbacks.onLocalStream(this.localStream, {
        isScreenShare: false,
        facingMode: this.facingMode,
      });
    }

    return this.facingMode;
  }

  _hasDisplayMediaSupport() {
    return Boolean(
      (navigator.mediaDevices && typeof navigator.mediaDevices.getDisplayMedia === 'function') ||
        typeof navigator.getDisplayMedia === 'function'
    );
  }

  async _acquireNativeDisplayStream() {
    const constraintVariants = [
      { video: { cursor: 'always' }, audio: false },
      { video: true, audio: false },
    ];
    const startedAt = performance.now();

    for (let i = 0; i < constraintVariants.length; i += 1) {
      const constraints = constraintVariants[i];
      try {
        if (navigator.mediaDevices && typeof navigator.mediaDevices.getDisplayMedia === 'function') {
          return {
            status: 'ok',
            stream: await navigator.mediaDevices.getDisplayMedia(constraints),
          };
        }

        if (typeof navigator.getDisplayMedia === 'function') {
          return {
            status: 'ok',
            stream: await navigator.getDisplayMedia(constraints),
          };
        }

        return { status: 'unsupported', stream: null };
      } catch (error) {
        const elapsedMs = performance.now() - startedAt;
        const errName = error?.name || '';
        const errMsg = error?.message || '';

        const isConstraintMismatch =
          i === 0 && (errName === 'OverconstrainedError' || errName === 'TypeError');
        if (isConstraintMismatch) {
          continue;
        }

        const isPolicyOrUnsupported =
          errName === 'NotSupportedError' ||
          errName === 'TypeError' ||
          errName === 'NotFoundError' ||
          errName === 'SecurityError' ||
          /policy|disallowed|feature|iframe|support/i.test(errMsg) ||
          (errName === 'NotAllowedError' && elapsedMs < 150);

        if (isPolicyOrUnsupported) {
          return { status: 'unsupported', stream: null };
        }

        if (errName === 'AbortError' || errName === 'NotAllowedError') {
          return { status: 'canceled', stream: null };
        }

        return { status: 'unsupported', stream: null };
      }
    }

    return { status: 'unsupported', stream: null };
  }

  async startVirtualScreenShare(videoSender, canvasEl) {
    if (!videoSender) {
      throw new Error('Ekran paylaşımı için aktif P2P video gönderici bulunamadı.');
    }
    if (!canvasEl) {
      throw new Error('Sanal ekran tahtası bulunamadı.');
    }

    const captureFn =
      canvasEl.captureStream || canvasEl.mozCaptureStream || canvasEl.webkitCaptureStream;

    if (typeof captureFn !== 'function') {
      throw new Error('Tarayıcınız sanal ekran akışını (captureStream) desteklemiyor.');
    }

    // Tuval display:none iken captureStream kare üretmez; akış yakalanmadan önce paneli görünür yap ve çiz
    if (typeof this.callbacks.onPrepareVirtualScreen === 'function') {
      this.callbacks.onPrepareVirtualScreen();
    } else if (typeof this.callbacks.onScreenShareChange === 'function') {
      this.callbacks.onScreenShareChange(true, true);
    }

    let virtualStream = null;
    try {
      virtualStream = captureFn.call(canvasEl, 30);
      const virtualTrack = virtualStream.getVideoTracks()[0];

      if (!virtualTrack) {
        virtualStream.getTracks().forEach((t) => t.stop());
        throw new Error('Sanal ekran video akışı başlatılamadı.');
      }

      virtualTrack.enabled = true;
      try {
        if ('contentHint' in virtualTrack) {
          virtualTrack.contentHint = 'detail';
        }
      } catch {
        // contentHint salt okunursa yoksay
      }

      await videoSender.replaceTrack(virtualTrack);
      await this.bandwidthManager.syncPeerSenders(this._getPeerConnection(), videoSender);
      if (typeof virtualTrack.requestFrame === 'function') {
        try {
          virtualTrack.requestFrame();
        } catch {
          // ignore
        }
      }
    } catch (error) {
      if (virtualStream) {
        virtualStream.getTracks().forEach((t) => t.stop());
      }
      if (typeof this.callbacks.onScreenShareChange === 'function') {
        this.callbacks.onScreenShareChange(false, false);
      }
      throw error;
    }

    this.screenStream = virtualStream;
    this.isScreenSharing = true;
    this.isVirtualScreen = true;

    if (typeof this.callbacks.onLocalStream === 'function') {
      this.callbacks.onLocalStream(virtualStream, {
        isScreenShare: true,
        facingMode: this.facingMode,
      });
    }
    if (typeof this.callbacks.onScreenShareChange === 'function') {
      this.callbacks.onScreenShareChange(true, true);
    }

    return { active: true, virtual: true };
  }

  async toggleScreenShare(videoSender, canvasEl = null) {
    if (!videoSender) {
      throw new Error('Ekran paylaşımı için oturumun görüntülü görüşme modunda başlatılmış olması gerekir.');
    }

    if (this.isScreenSharing) {
      await this.stopScreenShare(videoSender);
      return { active: false, virtual: false };
    }

    if (!this._hasDisplayMediaSupport()) {
      return this.startVirtualScreenShare(videoSender, canvasEl);
    }

    const approved = await this._ensurePreFlightPermission('Ekran Paylaşımı');
    if (!approved) {
      return { active: false, virtual: false, canceled: true };
    }

    let nativeResult;
    try {
      this.hardwareGate?.setAcquiringMedia(true);
      nativeResult = await this._acquireNativeDisplayStream();
    } finally {
      this.hardwareGate?.setAcquiringMedia(false);
    }

    if (nativeResult.status === 'canceled') {
      return { active: false, virtual: false, canceled: true };
    }

    if (nativeResult.status === 'unsupported' || !nativeResult.stream) {
      return this.startVirtualScreenShare(videoSender, canvasEl);
    }

    const screenStream = nativeResult.stream;
    if (this.hardwareGate) {
      const gateResult = await this.hardwareGate.quarantineAndConfirm(screenStream, {
        scopeLabel: 'EKRAN YAKALAMA',
        forcePrompt: !this.hardwareGate.isSessionConfirmed(),
      });
      if (!gateResult.approved) {
        screenStream.getTracks().forEach((t) => t.stop());
        return {
          active: false,
          virtual: false,
          canceled: true,
          hardwareCut: !gateResult.aborted,
        };
      }
    }

    const screenTrack = screenStream.getVideoTracks()[0];
    if (!screenTrack || screenTrack.readyState === 'ended') {
      screenStream.getTracks().forEach((t) => t.stop());
      return this.startVirtualScreenShare(videoSender, canvasEl);
    }

    screenTrack.enabled = true;
    try {
      if ('contentHint' in screenTrack) {
        screenTrack.contentHint = 'detail';
      }
    } catch {
      // contentHint desteklenmiyorsa yoksay
    }

    await videoSender.replaceTrack(screenTrack);
    await this.bandwidthManager.syncPeerSenders(this._getPeerConnection(), videoSender);
    this.screenStream = screenStream;
    this.isScreenSharing = true;
    this.isVirtualScreen = false;

    screenTrack.onended = () => {
      void this.stopScreenShare(videoSender);
    };

    if (typeof this.callbacks.onLocalStream === 'function') {
      this.callbacks.onLocalStream(screenStream, {
        isScreenShare: true,
        facingMode: this.facingMode,
      });
    }
    if (typeof this.callbacks.onScreenShareChange === 'function') {
      this.callbacks.onScreenShareChange(true, false);
    }

    return { active: true, virtual: false };
  }

  async stopScreenShare(videoSender = null) {
    if (this.screenStream) {
      this.screenStream.getTracks().forEach((track) => {
        track.onended = null;
        track.stop();
      });
      this.screenStream = null;
    }

    this.isScreenSharing = false;
    this.isVirtualScreen = false;

    const cameraTrack = this.localStream ? this.localStream.getVideoTracks()[0] || null : null;
    if (videoSender) {
      try {
        await videoSender.replaceTrack(cameraTrack);
        await this.bandwidthManager.syncPeerSenders(this._getPeerConnection(), videoSender);
      } catch {
        // Gönderici kapanmış olabilir
      }
    }

    if (typeof this.callbacks.onLocalStream === 'function') {
      this.callbacks.onLocalStream(this.localStream, {
        isScreenShare: false,
        facingMode: this.facingMode,
      });
    }
    if (typeof this.callbacks.onScreenShareChange === 'function') {
      this.callbacks.onScreenShareChange(false, false);
    }
  }

  async stopLocalMedia(videoSender = null, audioSender = null) {
    if (videoSender) {
      try {
        await videoSender.replaceTrack(null);
      } catch {
        // Gönderici kapalı olabilir
      }
    }
    if (audioSender) {
      try {
        await audioSender.replaceTrack(null);
      } catch {
        // Gönderici kapalı olabilir
      }
    }

    this.voiceScrambler.destroy({ keepProfile: true });

    if (this.screenStream) {
      this.screenStream.getTracks().forEach((track) => {
        track.onended = null;
        track.stop();
      });
      this.screenStream = null;
    }

    if (this.localStream) {
      this.localStream.getTracks().forEach((track) => {
        track.stop();
      });
      this.localStream = null;
    }

    this.isMuted = false;
    this.isCameraOff = false;
    this.isScreenSharing = false;
    this.isVirtualScreen = false;

    if (typeof this.callbacks.onLocalStream === 'function') {
      this.callbacks.onLocalStream(null, {
        isScreenShare: false,
        facingMode: this.facingMode,
      });
    }
  }

  stopAll(videoSender = null, audioSender = null) {
    this.voiceScrambler.destroy({ keepProfile: false });
    this.bandwidthManager.reset();

    if (this.screenStream) {
      this.screenStream.getTracks().forEach((track) => {
        track.onended = null;
        track.stop();
      });
      this.screenStream = null;
    }

    if (this.localStream) {
      this.localStream.getTracks().forEach((track) => {
        track.stop();
      });
      this.localStream = null;
    }

    if (videoSender) {
      try {
        void videoSender.replaceTrack(null).catch(() => {});
      } catch {
        // ignore sender cleanup
      }
    }
    if (audioSender) {
      try {
        void audioSender.replaceTrack(null).catch(() => {});
      } catch {
        // ignore sender cleanup
      }
    }

    this.isMuted = false;
    this.isCameraOff = false;
    this.isScreenSharing = false;
    this.isVirtualScreen = false;

    if (typeof this.callbacks.onLocalStream === 'function') {
      this.callbacks.onLocalStream(null, {
        isScreenShare: false,
        facingMode: this.facingMode,
      });
    }

    if (this.remoteStream) {
      this.remoteStream.getTracks().forEach((track) => {
        track.stop();
      });
      this.remoteStream = null;
    }
    if (typeof this.callbacks.onRemoteStream === 'function') {
      this.callbacks.onRemoteStream(null);
    }
  }
}

export { VOICE_PROFILES };
