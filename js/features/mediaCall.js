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
    this.preFlightApproved = false;
    this._screenAudioMixContext = null;
    this._screenAudioMixTrack = null;
    this._screenAudioAttached = false;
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

  _resolveVideoSender(videoSender = null) {
    if (videoSender) return videoSender;
    return typeof this.callbacks.getVideoSender === 'function'
      ? this.callbacks.getVideoSender()
      : null;
  }

  _resolveAudioSender(audioSender = null) {
    if (audioSender) return audioSender;
    return typeof this.callbacks.getAudioSender === 'function'
      ? this.callbacks.getAudioSender()
      : null;
  }

  _shouldForceGatePrompt() {
    if (!this.hardwareGate) return false;
    if (this.hardwareGate.hasUnexpectedPermissionGrant?.()) {
      return true;
    }
    if (this.hardwareGate.isSessionConfirmed?.()) {
      return false;
    }
    return !this.preFlightApproved;
  }

  async _ensurePreFlightPermission(scopeLabel) {
    const hasUnexpectedGrant = Boolean(this.hardwareGate?.hasUnexpectedPermissionGrant?.());
    const gateConfirmed = !this.hardwareGate || Boolean(this.hardwareGate.isSessionConfirmed?.());
    if (this.preFlightApproved && !hasUnexpectedGrant && gateConfirmed) {
      return true;
    }

    if (typeof this.callbacks.onRequestPermission === 'function') {
      const approved = Boolean(await this.callbacks.onRequestPermission(scopeLabel));
      if (!approved) {
        this.preFlightApproved = false;
        return false;
      }
      this.preFlightApproved = true;
      this.hardwareGate?.confirmSessionFromPreFlight?.();
      return true;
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
        forcePrompt: this._shouldForceGatePrompt(),
      });

      if (!gateResult.approved) {
        this.preFlightApproved = false;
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
        forcePrompt: this._shouldForceGatePrompt(),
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

  _isStandalonePwa() {
    const nav = typeof navigator !== 'undefined' ? navigator : null;
    const win = typeof window !== 'undefined' ? window : null;
    if (nav && nav.standalone === true) return true;
    if (win && typeof win.matchMedia === 'function') {
      try {
        if (
          win.matchMedia('(display-mode: standalone)').matches ||
          win.matchMedia('(display-mode: fullscreen)').matches ||
          win.matchMedia('(display-mode: minimal-ui)').matches
        ) {
          return true;
        }
      } catch {
        // matchMedia desteklenmiyor
      }
    }
    return false;
  }

  _isMobileEnvironment() {
    const nav = typeof navigator !== 'undefined' ? navigator : null;
    if (!nav) return false;
    if (nav.userAgentData && typeof nav.userAgentData.mobile === 'boolean' && nav.userAgentData.mobile) {
      return true;
    }
    const ua = String(nav.userAgent || '');
    if (/Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Mobile/i.test(ua)) {
      return true;
    }
    if (/Macintosh/i.test(ua) && Number(nav.maxTouchPoints || 0) > 1) {
      return true;
    }
    return false;
  }

  _isSafariDesktop() {
    if (this._isMobileEnvironment()) return false;
    const ua = typeof navigator !== 'undefined' ? String(navigator.userAgent || '') : '';
    return /Safari/i.test(ua) && !/Chrome|Chromium|CriOS|Edg|Firefox|FxiOS|OPR|Brave/i.test(ua);
  }

  _hasVirtualBoardSupport(canvasEl) {
    if (!canvasEl) return false;
    const captureFn =
      canvasEl.captureStream || canvasEl.mozCaptureStream || canvasEl.webkitCaptureStream;
    return typeof captureFn === 'function';
  }

  async _acquireNativeDisplayStream() {
    const isStandalonePwa = this._isStandalonePwa();
    const isMobileOrPwa = this._isMobileEnvironment() || isStandalonePwa;

    if (!this._hasDisplayMediaSupport()) {
      return { status: 'unsupported', stream: null, isMobileOrPwa, isStandalonePwa };
    }

    // Safari ve mobil tarayıcılarda kullanıcının dokunuş aktivasyonunu (user gesture)
    // geçersiz kısıtlamalarla harcamamak için doğrudan standart { video: true, audio: false } çağrılır.
    const constraintVariants =
      isMobileOrPwa || this._isSafariDesktop()
        ? [{ video: true, audio: false }]
        : [
            { video: true, audio: true },
            { video: true, audio: false },
          ];

    for (let i = 0; i < constraintVariants.length; i += 1) {
      const constraints = constraintVariants[i];
      const attemptStartedAt = Date.now();
      try {
        let stream = null;
        if (navigator.mediaDevices && typeof navigator.mediaDevices.getDisplayMedia === 'function') {
          stream = await navigator.mediaDevices.getDisplayMedia(constraints);
        } else if (typeof navigator.getDisplayMedia === 'function') {
          stream = await navigator.getDisplayMedia(constraints);
        } else {
          return { status: 'unsupported', stream: null, isMobileOrPwa, isStandalonePwa };
        }

        const videoTrack =
          stream && typeof stream.getVideoTracks === 'function' ? stream.getVideoTracks()[0] : null;
        if (!videoTrack || videoTrack.readyState === 'ended') {
          if (stream && typeof stream.getTracks === 'function') {
            stream.getTracks().forEach((track) => {
              try {
                track.stop();
              } catch {
                // ignore stop errors
              }
            });
          }
          if (i < constraintVariants.length - 1) {
            continue;
          }
          return { status: 'unsupported', stream: null, isMobileOrPwa, isStandalonePwa };
        }

        return { status: 'ok', stream, isMobileOrPwa, isStandalonePwa };
      } catch (error) {
        const elapsedMs = Date.now() - attemptStartedAt;
        const errName = error?.name || '';
        const errMsg = error?.message || '';

        const isExplicitPolicyBlock =
          errName === 'SecurityError' ||
          (errName === 'NotAllowedError' &&
            /policy|disallowed|permissions-policy|feature|iframe|not allowed in this context/i.test(
              errMsg
            ));

        if (isExplicitPolicyBlock) {
          return { status: 'unsupported', stream: null, isMobileOrPwa, isStandalonePwa };
        }

        if (errName === 'AbortError' || errName === 'NotAllowedError') {
          // Mobil tarayıcı / yüklü PWA (WebAPK) kabuğunda seçici penceresi hiç açılmadan
          // anında ret dönen durumları desteklenmiyor olarak işaretle.
          if (isMobileOrPwa && elapsedMs < 400) {
            return { status: 'unsupported', stream: null, isMobileOrPwa, isStandalonePwa };
          }
          return { status: 'canceled', stream: null, isMobileOrPwa, isStandalonePwa };
        }

        const hasFallbackVariant = i < constraintVariants.length - 1;
        const canRetryWithoutAudio =
          errName === 'OverconstrainedError' ||
          errName === 'TypeError' ||
          errName === 'NotSupportedError' ||
          errName === 'NotFoundError' ||
          errName === 'NotReadableError' ||
          errName === 'InvalidAccessError' ||
          errName === 'InvalidStateError' ||
          Boolean(constraints.audio);

        if (hasFallbackVariant && canRetryWithoutAudio) {
          continue;
        }

        return { status: 'unsupported', stream: null, isMobileOrPwa, isStandalonePwa };
      }
    }

    return { status: 'unsupported', stream: null, isMobileOrPwa, isStandalonePwa };
  }

  _teardownScreenAudioMix() {
    if (this._screenAudioMixTrack) {
      try {
        this._screenAudioMixTrack.stop();
      } catch {
        // ignore stop error
      }
      this._screenAudioMixTrack = null;
    }
    if (this._screenAudioMixContext) {
      const ctx = this._screenAudioMixContext;
      this._screenAudioMixContext = null;
      try {
        if (ctx.state !== 'closed') {
          void ctx.close().catch(() => {});
        }
      } catch {
        // ignore close error
      }
    }
  }

  async _attachScreenAudioTrack(screenAudioTrack, audioSender) {
    this._teardownScreenAudioMix();
    if (!screenAudioTrack || !audioSender) return false;

    screenAudioTrack.enabled = true;
    const micTrack =
      this.voiceScrambler.getProcessedTrack() ||
      (this.localStream && typeof this.localStream.getAudioTracks === 'function'
        ? this.localStream.getAudioTracks()[0] || null
        : null);

    let outboundTrack = screenAudioTrack;
    const AudioCtx = typeof window !== 'undefined' ? window.AudioContext || window.webkitAudioContext : null;

    if (micTrack && micTrack !== screenAudioTrack && micTrack.readyState !== 'ended' && AudioCtx && typeof MediaStream === 'function') {
      let ctx = null;
      try {
        ctx = new AudioCtx({ latencyHint: 'interactive' });
        if (ctx.state === 'suspended') {
          try {
            await ctx.resume();
          } catch {
            // resume failed
          }
        }
        if (ctx.state !== 'suspended') {
          const dest = ctx.createMediaStreamDestination();
          const micSource = ctx.createMediaStreamSource(new MediaStream([micTrack]));
          const sysSource = ctx.createMediaStreamSource(new MediaStream([screenAudioTrack]));
          micSource.connect(dest);
          sysSource.connect(dest);
          const mixedTrack = dest.stream.getAudioTracks()[0] || null;
          if (mixedTrack) {
            this._screenAudioMixContext = ctx;
            this._screenAudioMixTrack = mixedTrack;
            outboundTrack = mixedTrack;
          } else {
            void ctx.close().catch(() => {});
          }
        } else {
          void ctx.close().catch(() => {});
        }
      } catch {
        if (ctx) {
          void ctx.close().catch(() => {});
        }
      }
    }

    try {
      await audioSender.replaceTrack(outboundTrack);
      this._screenAudioAttached = true;
      return true;
    } catch {
      this._teardownScreenAudioMix();
      return false;
    }
  }

  async startVirtualScreenShare(videoSender, canvasEl) {
    const resolvedVideoSender = this._resolveVideoSender(videoSender);
    if (!resolvedVideoSender) {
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

      await resolvedVideoSender.replaceTrack(virtualTrack);
      await this.bandwidthManager.syncPeerSenders(this._getPeerConnection(), resolvedVideoSender);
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
    this._screenAudioAttached = false;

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

  async toggleScreenShare(videoSender, canvasEl = null, audioSender = null) {
    const resolvedVideoSender = this._resolveVideoSender(videoSender);
    const resolvedAudioSender = this._resolveAudioSender(audioSender);

    if (!resolvedVideoSender) {
      throw new Error('Ekran paylaşımı için oturumun görüntülü görüşme modunda başlatılmış olması gerekir.');
    }

    if (this.isScreenSharing) {
      await this.stopScreenShare(resolvedVideoSender, resolvedAudioSender);
      return { active: false, virtual: false };
    }

    const isStandalonePwa = this._isStandalonePwa();
    const isMobileOrPwa = this._isMobileEnvironment() || isStandalonePwa;

    if (!this._hasDisplayMediaSupport()) {
      if (isMobileOrPwa) {
        return {
          active: false,
          virtual: false,
          unsupportedOnMobile: true,
          isStandalonePwa,
          canUseVirtualBoard: this._hasVirtualBoardSupport(canvasEl),
        };
      }
      return this.startVirtualScreenShare(resolvedVideoSender, canvasEl);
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
      if (isMobileOrPwa || nativeResult.isMobileOrPwa) {
        return {
          active: false,
          virtual: false,
          unsupportedOnMobile: true,
          isStandalonePwa: Boolean(nativeResult.isStandalonePwa || isStandalonePwa),
          canUseVirtualBoard: this._hasVirtualBoardSupport(canvasEl),
        };
      }
      return this.startVirtualScreenShare(resolvedVideoSender, canvasEl);
    }

    const screenStream = nativeResult.stream;
    if (this.hardwareGate) {
      const gateResult = await this.hardwareGate.quarantineAndConfirm(screenStream, {
        scopeLabel: 'EKRAN YAKALAMA',
        forcePrompt: this._shouldForceGatePrompt(),
      });
      if (!gateResult.approved) {
        this.preFlightApproved = false;
        screenStream.getTracks().forEach((t) => t.stop());
        return {
          active: false,
          virtual: false,
          canceled: true,
          hardwareCut: !gateResult.aborted,
        };
      }
    }

    const screenTrack =
      typeof screenStream.getVideoTracks === 'function' ? screenStream.getVideoTracks()[0] : null;
    if (!screenTrack || screenTrack.readyState === 'ended') {
      screenStream.getTracks().forEach((t) => t.stop());
      if (isMobileOrPwa) {
        return {
          active: false,
          virtual: false,
          unsupportedOnMobile: true,
          isStandalonePwa,
          canUseVirtualBoard: this._hasVirtualBoardSupport(canvasEl),
        };
      }
      return this.startVirtualScreenShare(resolvedVideoSender, canvasEl);
    }

    screenTrack.enabled = true;
    try {
      if ('contentHint' in screenTrack) {
        screenTrack.contentHint = 'detail';
      }
    } catch {
      // contentHint desteklenmiyorsa yoksay
    }

    try {
      await resolvedVideoSender.replaceTrack(screenTrack);
      await this.bandwidthManager.syncPeerSenders(this._getPeerConnection(), resolvedVideoSender);

      const screenAudioTrack =
        typeof screenStream.getAudioTracks === 'function'
          ? screenStream.getAudioTracks()[0] || null
          : null;
      if (screenAudioTrack && resolvedAudioSender) {
        await this._attachScreenAudioTrack(screenAudioTrack, resolvedAudioSender);
      } else {
        this._screenAudioAttached = false;
      }
    } catch (error) {
      this._teardownScreenAudioMix();
      this._screenAudioAttached = false;
      screenStream.getTracks().forEach((t) => {
        try {
          t.onended = null;
          t.stop();
        } catch {
          // ignore stop error
        }
      });
      throw error;
    }

    this.screenStream = screenStream;
    this.isScreenSharing = true;
    this.isVirtualScreen = false;

    screenTrack.onended = () => {
      void this.stopScreenShare(resolvedVideoSender, resolvedAudioSender);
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

  async stopScreenShare(videoSender = null, audioSender = null) {
    const resolvedVideoSender = this._resolveVideoSender(videoSender);
    const resolvedAudioSender = this._resolveAudioSender(audioSender);

    this._teardownScreenAudioMix();

    if (this.screenStream) {
      this.screenStream.getTracks().forEach((track) => {
        track.onended = null;
        track.enabled = false;
        track.stop();
      });
      this.screenStream = null;
    }

    this.isScreenSharing = false;
    this.isVirtualScreen = false;

    const cameraTrack = this.localStream ? this.localStream.getVideoTracks()[0] || null : null;
    if (cameraTrack) {
      cameraTrack.enabled = !this.isCameraOff;
    }
    if (resolvedVideoSender) {
      try {
        await resolvedVideoSender.replaceTrack(cameraTrack);
        await this.bandwidthManager.syncPeerSenders(this._getPeerConnection(), resolvedVideoSender);
      } catch {
        // Gönderici kapanmış olabilir
      }
    }

    const micAudioTrack = this.localStream ? this.localStream.getAudioTracks()[0] || null : null;
    if (micAudioTrack) {
      micAudioTrack.enabled = !this.isMuted;
    }
    this.voiceScrambler.setMuted(this.isMuted);
    const restoredAudioTrack = this.voiceScrambler.getProcessedTrack() || micAudioTrack || null;
    if (this._screenAudioAttached && resolvedAudioSender) {
      try {
        await resolvedAudioSender.replaceTrack(restoredAudioTrack);
      } catch {
        // Ses göndericisi kapanmış olabilir
      }
    }
    this._screenAudioAttached = false;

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
    const resolvedVideoSender = this._resolveVideoSender(videoSender);
    const resolvedAudioSender = this._resolveAudioSender(audioSender);

    this._teardownScreenAudioMix();
    this._screenAudioAttached = false;

    if (resolvedVideoSender) {
      try {
        await resolvedVideoSender.replaceTrack(null);
      } catch {
        // Gönderici kapalı olabilir
      }
    }
    if (resolvedAudioSender) {
      try {
        await resolvedAudioSender.replaceTrack(null);
      } catch {
        // Gönderici kapalı olabilir
      }
    }

    this.voiceScrambler.destroy({ keepProfile: true });

    if (this.screenStream) {
      this.screenStream.getTracks().forEach((track) => {
        track.onended = null;
        track.enabled = false;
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
    const resolvedVideoSender = this._resolveVideoSender(videoSender);
    const resolvedAudioSender = this._resolveAudioSender(audioSender);

    this._teardownScreenAudioMix();
    this._screenAudioAttached = false;
    this.preFlightApproved = false;
    this.voiceScrambler.destroy({ keepProfile: false });
    this.bandwidthManager.reset();

    if (this.screenStream) {
      this.screenStream.getTracks().forEach((track) => {
        track.onended = null;
        track.enabled = false;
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

    if (resolvedVideoSender) {
      try {
        void resolvedVideoSender.replaceTrack(null).catch(() => {});
      } catch {
        // ignore sender cleanup
      }
    }
    if (resolvedAudioSender) {
      try {
        void resolvedAudioSender.replaceTrack(null).catch(() => {});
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
