import { MediaFrameCipher, zeroizeMediaBytes } from '../crypto/mediaFrameCipher.js';

export const DEFAULT_ICE_SERVERS = Object.freeze([
  Object.freeze({ urls: 'stun:stun.l.google.com:19302' }),
  Object.freeze({ urls: 'stun:stun1.l.google.com:19302' }),
]);

const ICE_URI_PATTERN = /^(stuns?|turns?):[^\s]+$/i;

export function normalizeIceServerEntry(entry) {
  if (!entry) return null;

  if (typeof entry === 'string') {
    const urls = entry
      .split(/[\n,]+/)
      .map((item) => item.trim())
      .filter((item) => ICE_URI_PATTERN.test(item));
    if (urls.length === 0) return null;
    return { urls: urls.length === 1 ? urls[0] : urls };
  }

  if (typeof entry !== 'object') return null;

  const rawUrls = entry.urls ?? entry.url;
  let urls = [];
  if (Array.isArray(rawUrls)) {
    urls = rawUrls
      .map((item) => (typeof item === 'string' ? item.trim() : ''))
      .filter((item) => ICE_URI_PATTERN.test(item));
  } else if (typeof rawUrls === 'string') {
    urls = rawUrls
      .split(/[\n,]+/)
      .map((item) => item.trim())
      .filter((item) => ICE_URI_PATTERN.test(item));
  }

  if (urls.length === 0) return null;

  const normalized = {
    urls: urls.length === 1 ? urls[0] : urls,
  };

  if (typeof entry.username === 'string' && entry.username.trim()) {
    normalized.username = entry.username.trim();
  }
  if (typeof entry.credential === 'string' && entry.credential.length > 0) {
    normalized.credential = entry.credential;
  }
  if (entry.credentialType === 'password' || entry.credentialType === 'oauth') {
    normalized.credentialType = entry.credentialType;
  }

  return normalized;
}

export function normalizeIceServers(entries) {
  if (!entries) return [];
  const list = Array.isArray(entries) ? entries : [entries];
  const result = [];
  const seen = new Set();

  for (const item of list) {
    const normalized = normalizeIceServerEntry(item);
    if (!normalized) continue;
    const key = JSON.stringify(normalized);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(normalized);
  }

  return result;
}

export function buildIceConfiguration(customServers = [], { includeDefaultStun = true } = {}) {
  const baseServers = includeDefaultStun
    ? DEFAULT_ICE_SERVERS.map((server) => ({ urls: server.urls }))
    : [];
  const normalizedCustom = normalizeIceServers(customServers);
  const merged = [];
  const seen = new Set();

  for (const server of [...baseServers, ...normalizedCustom]) {
    const key = JSON.stringify(server);
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(server);
  }

  return { iceServers: merged };
}

const ICE_GATHER_TIMEOUT_MS = 9000;
const ICE_NO_CANDIDATE_TIMEOUT_MS = 4500;
const ICE_SRFLX_SETTLE_MS = 800;
const ICE_HOST_SETTLE_MS = 1500;

export class PeerConnectionManager {
  constructor(callbacks = {}, options = {}) {
    this.callbacks = callbacks;
    this.pc = null;
    this.chatChannel = null;
    this.fileChannel = null;
    this.statsTimer = null;
    this.iceWaitAborter = null;
    this.videoTransceiver = null;
    this.audioTransceiver = null;
    this.remoteStream = null;
    this.answerApplied = false;

    const initialServers =
      options.iceServers ??
      callbacks.iceServers ??
      (typeof window !== 'undefined' ? window.__PAIRWIRE_ICE_SERVERS__ : null);
    const initialTurn = options.turnServer ?? callbacks.turnServer ?? null;
    this.customIceServers = normalizeIceServers([
      ...(Array.isArray(initialServers) ? initialServers : initialServers ? [initialServers] : []),
      ...(initialTurn ? [initialTurn] : []),
    ]);

    this.mediaE2eeCapability = this.detectMediaE2eeCapability();
    this.mediaE2eeMode = 'dtls-srtp';
    this.mediaE2eePassthrough = false;
    this.mediaTransformWorker = null;
    this.pendingMediaKeyBytes = null;
    this.transformedSenders = new WeakSet();
    this.transformedReceivers = new WeakSet();
    this.inlineFrameCipher = null;
    this._inlineKeyReadyPromise = null;
    this._trackCleanups = [];
  }

  tryIceRestart() {
    if (!this._isConnectionAlive(this.pc)) return false;
    try {
      if (typeof this.pc.restartIce === 'function') {
        this.pc.restartIce();
        return true;
      }
    } catch {
      // Tarayıcı aktif oturumda restartIce desteklemiyorsa false dön
    }
    return false;
  }

  getIceServers() {
    return buildIceConfiguration(this.customIceServers, { includeDefaultStun: true }).iceServers;
  }

  getRtcConfiguration() {
    return buildIceConfiguration(this.customIceServers, { includeDefaultStun: true });
  }

  hasTurnServer() {
    return this.customIceServers.some((server) => {
      const list = Array.isArray(server.urls) ? server.urls : [server.urls];
      return list.some((uri) => /^turns?:/i.test(String(uri || '')));
    });
  }

  setIceServers(iceServers = []) {
    this.customIceServers = normalizeIceServers(iceServers);
    const rtcConfig = this.getRtcConfiguration();
    if (this._isConnectionAlive(this.pc) && typeof this.pc.setConfiguration === 'function') {
      try {
        this.pc.setConfiguration(rtcConfig);
      } catch {
        // Tarayıcı aktif oturumda setConfiguration desteklemiyorsa sonraki bağlantıda uygulanır
      }
    }
    return rtcConfig;
  }

  setTurnServer(turnConfig = null) {
    if (!turnConfig) {
      return this.setIceServers([]);
    }
    const normalized = normalizeIceServerEntry(turnConfig);
    return this.setIceServers(normalized ? [normalized] : []);
  }

  detectMediaE2eeCapability() {
    const hasScriptTransform =
      typeof window !== 'undefined' &&
      typeof window.RTCRtpScriptTransform === 'function' &&
      typeof Worker === 'function';
    if (hasScriptTransform) {
      return 'script-transform';
    }

    const hasCreateEncodedStreams =
      typeof RTCRtpSender !== 'undefined' &&
      typeof RTCRtpSender.prototype?.createEncodedStreams === 'function' &&
      typeof RTCRtpReceiver !== 'undefined' &&
      typeof RTCRtpReceiver.prototype?.createEncodedStreams === 'function';
    if (hasCreateEncodedStreams) {
      return 'insertable-streams';
    }

    return 'dtls-srtp';
  }

  getMediaE2eeStatus() {
    return {
      mode: this.mediaE2eeMode,
      frameEncrypted:
        this.mediaE2eeMode === 'script-transform' || this.mediaE2eeMode === 'insertable-streams',
    };
  }

  isTunnelConnected() {
    if (!this._isConnectionAlive(this.pc)) return false;
    if (this.pc.connectionState === 'connected') return true;
    const iceReady =
      this.pc.iceConnectionState === 'connected' || this.pc.iceConnectionState === 'completed';
    return Boolean(iceReady && this.chatChannel && this.chatChannel.readyState === 'open');
  }

  _notifyMediaE2eeStatus() {
    if (typeof this.callbacks.onMediaE2eeStatusChange === 'function') {
      this.callbacks.onMediaE2eeStatusChange(this.getMediaE2eeStatus());
    }
  }

  _ensureTransformWorker() {
    if (this.mediaTransformWorker || this.mediaE2eeCapability !== 'script-transform') {
      return this.mediaTransformWorker;
    }
    try {
      const worker = new Worker('./js/webrtc/mediaTransformWorker.js', {
        type: 'module',
      });
      worker.onerror = () => {
        try {
          worker.terminate();
        } catch {
          // ignore
        }
        if (this.mediaTransformWorker === worker) {
          this.mediaTransformWorker = null;
          this.mediaE2eeMode = 'dtls-srtp';
          this._notifyMediaE2eeStatus();
        }
      };
      this.mediaTransformWorker = worker;
      if (this.mediaE2eePassthrough) {
        this.mediaTransformWorker.postMessage({ type: 'set-passthrough', enabled: true });
      }
      if (this.pendingMediaKeyBytes) {
        const copy = new Uint8Array(this.pendingMediaKeyBytes);
        this.mediaTransformWorker.postMessage({ type: 'set-key', keyBytes: copy }, [copy.buffer]);
      }
    } catch {
      this.mediaTransformWorker = null;
    }
    return this.mediaTransformWorker;
  }

  setMediaPassthrough(enabled) {
    this.mediaE2eePassthrough = Boolean(enabled);
    if (this.mediaTransformWorker) {
      this.mediaTransformWorker.postMessage({
        type: 'set-passthrough',
        enabled: this.mediaE2eePassthrough,
      });
    }
    if (this.mediaE2eePassthrough) {
      this.mediaE2eeMode = 'dtls-srtp';
      this._notifyMediaE2eeStatus();
    }
  }

  async setMediaEncryptionKey(keyBytes) {
    if (!(keyBytes instanceof Uint8Array) || keyBytes.byteLength !== 32) {
      return;
    }

    if (this.pendingMediaKeyBytes) {
      zeroizeMediaBytes(this.pendingMediaKeyBytes);
    }
    this.pendingMediaKeyBytes = new Uint8Array(keyBytes);

    if (this.mediaTransformWorker) {
      const copy = new Uint8Array(this.pendingMediaKeyBytes);
      this.mediaTransformWorker.postMessage({ type: 'set-key', keyBytes: copy }, [copy.buffer]);
    }

    if (this.inlineFrameCipher) {
      this._inlineKeyReadyPromise = this.inlineFrameCipher.setKeyBytes(this.pendingMediaKeyBytes);
      await this._inlineKeyReadyPromise;
    }
  }

  _attachEncodedStreamPipe(streams, direction, mediaKind) {
    if (!streams || !streams.readable || !streams.writable) return false;
    if (!this.inlineFrameCipher) {
      this.inlineFrameCipher = new MediaFrameCipher();
      if (this.pendingMediaKeyBytes) {
        this._inlineKeyReadyPromise = this.inlineFrameCipher.setKeyBytes(this.pendingMediaKeyBytes);
      }
    }

    const cipher = this.inlineFrameCipher;
    const manager = this;
    const transform = new TransformStream({
      async transform(encodedFrame, controller) {
        if (manager._inlineKeyReadyPromise) {
          await manager._inlineKeyReadyPromise.catch(() => {});
        }
        if (manager.mediaE2eePassthrough) {
          controller.enqueue(encodedFrame);
          return;
        }
        if (!cipher.isReady()) return;
        try {
          const inputBytes = new Uint8Array(encodedFrame.data);
          const frameType = typeof encodedFrame.type === 'string' ? encodedFrame.type : '';
          const outputBytes =
            direction === 'encrypt'
              ? await cipher.encryptFrame(inputBytes, { mediaKind, frameType })
              : await cipher.decryptFrame(inputBytes, { mediaKind, frameType });
          encodedFrame.data = outputBytes.buffer;
          controller.enqueue(encodedFrame);
        } catch {
          // Kurcalanmış veya anahtarsız kare düşürülür
        }
      },
    });

    streams.readable.pipeThrough(transform).pipeTo(streams.writable).catch(() => {});
    return true;
  }

  _applySenderTransform(sender, mediaKind) {
    if (!sender || this.transformedSenders.has(sender)) return;

    if (this.mediaE2eeCapability === 'script-transform' && typeof window.RTCRtpScriptTransform === 'function') {
      const worker = this._ensureTransformWorker();
      if (worker) {
        try {
          sender.transform = new window.RTCRtpScriptTransform(worker, {
            direction: 'encrypt',
            mediaKind,
          });
          this.transformedSenders.add(sender);
          this.mediaE2eeMode = 'script-transform';
          this._notifyMediaE2eeStatus();
          return;
        } catch {
          // Fallback to insertable streams or DTLS-SRTP
        }
      }
    }

    if (typeof sender.createEncodedStreams === 'function') {
      try {
        const streams = sender.createEncodedStreams();
        if (this._attachEncodedStreamPipe(streams, 'encrypt', mediaKind)) {
          this.transformedSenders.add(sender);
          this.mediaE2eeMode = 'insertable-streams';
          this._notifyMediaE2eeStatus();
          return;
        }
      } catch {
        // Fallback to DTLS-SRTP
      }
    }

    this.mediaE2eeMode = 'dtls-srtp';
    this._notifyMediaE2eeStatus();
  }

  _applyReceiverTransform(receiver, mediaKind) {
    if (!receiver || this.transformedReceivers.has(receiver)) return;

    if (this.mediaE2eeCapability === 'script-transform' && typeof window.RTCRtpScriptTransform === 'function') {
      const worker = this._ensureTransformWorker();
      if (worker) {
        try {
          receiver.transform = new window.RTCRtpScriptTransform(worker, {
            direction: 'decrypt',
            mediaKind,
          });
          this.transformedReceivers.add(receiver);
          this.mediaE2eeMode = 'script-transform';
          this._notifyMediaE2eeStatus();
          return;
        } catch {
          // Fallback below
        }
      }
    }

    if (typeof receiver.createEncodedStreams === 'function') {
      try {
        const streams = receiver.createEncodedStreams();
        if (this._attachEncodedStreamPipe(streams, 'decrypt', mediaKind)) {
          this.transformedReceivers.add(receiver);
          this.mediaE2eeMode = 'insertable-streams';
          this._notifyMediaE2eeStatus();
          return;
        }
      } catch {
        // Fallback below
      }
    }
  }

  _preferVp8OnVideoTransceiver(transceiver) {
    if (
      !transceiver ||
      typeof transceiver.setCodecPreferences !== 'function' ||
      typeof RTCRtpReceiver === 'undefined' ||
      typeof RTCRtpReceiver.getCapabilities !== 'function'
    ) {
      return;
    }
    try {
      const caps = RTCRtpReceiver.getCapabilities('video');
      if (!caps || !Array.isArray(caps.codecs) || caps.codecs.length === 0) return;
      const vp8 = [];
      const others = [];
      for (const codec of caps.codecs) {
        const mime = String(codec.mimeType || '').toLowerCase();
        if (mime === 'video/vp8') {
          vp8.push(codec);
        } else {
          others.push(codec);
        }
      }
      if (vp8.length > 0) {
        transceiver.setCodecPreferences([...vp8, ...others]);
      }
    } catch {
      // Tarayıcı codec tercihini desteklemiyorsa varsayılan sırayla devam et
    }
  }

  _attachAllTransceiverTransforms() {
    if (this.videoTransceiver) {
      this._applySenderTransform(this.videoTransceiver.sender, 'video');
      this._applyReceiverTransform(this.videoTransceiver.receiver, 'video');
    }
    if (this.audioTransceiver) {
      this._applySenderTransform(this.audioTransceiver.sender, 'audio');
      this._applyReceiverTransform(this.audioTransceiver.receiver, 'audio');
    }
  }

  getPeerConnection() {
    return this.pc;
  }

  _isConnectionAlive(pc = this.pc) {
    return Boolean(
      pc &&
        this.pc === pc &&
        pc.signalingState !== 'closed' &&
        pc.connectionState !== 'closed'
    );
  }

  _initPeerConnection() {
    this.close({ preserveMediaKey: true });

    const rtcConfig = this.getRtcConfiguration();
    let pc;
    if (this.mediaE2eeCapability === 'insertable-streams') {
      try {
        pc = new RTCPeerConnection({
          ...rtcConfig,
          encodedInsertableStreams: true,
        });
      } catch {
        pc = new RTCPeerConnection(rtcConfig);
      }
    } else {
      pc = new RTCPeerConnection(rtcConfig);
    }

    this.pc = pc;
    this.videoTransceiver = null;
    this.audioTransceiver = null;
    this.remoteStream = new MediaStream();
    this.mediaE2eeMode = 'dtls-srtp';
    this._notifyMediaE2eeStatus();

    pc.onconnectionstatechange = () => {
      if (this.pc !== pc) return;
      if (typeof this.callbacks.onConnectionStateChange === 'function') {
        this.callbacks.onConnectionStateChange(pc.connectionState);
      }
    };

    pc.oniceconnectionstatechange = () => {
      if (this.pc !== pc) return;
      if (typeof this.callbacks.onIceConnectionStateChange === 'function') {
        this.callbacks.onIceConnectionStateChange(pc.iceConnectionState);
      }
      if (
        (pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') &&
        pc.connectionState !== 'connected' &&
        this.chatChannel &&
        this.chatChannel.readyState === 'open' &&
        typeof this.callbacks.onConnectionStateChange === 'function'
      ) {
        this.callbacks.onConnectionStateChange('connected');
        return;
      }
      if (
        pc.iceConnectionState === 'failed' &&
        pc.connectionState !== 'failed' &&
        pc.connectionState !== 'closed' &&
        typeof this.callbacks.onConnectionStateChange === 'function'
      ) {
        this.callbacks.onConnectionStateChange('failed');
      }
    };

    pc.ontrack = (event) => {
      if (this.pc !== pc || !this.remoteStream) return;
      const incomingTrack = event.track;
      if (event.receiver && !this.mediaE2eePassthrough) {
        this._applyReceiverTransform(event.receiver, incomingTrack.kind === 'audio' ? 'audio' : 'video');
      }

      for (const oldTrack of this.remoteStream.getTracks()) {
        if (oldTrack !== incomingTrack && oldTrack.kind === incomingTrack.kind && oldTrack.readyState === 'ended') {
          this.remoteStream.removeTrack(oldTrack);
        }
      }

      const sameKindTracks = this.remoteStream
        .getTracks()
        .filter((t) => t.kind === incomingTrack.kind && t !== incomingTrack && t.readyState !== 'ended');

      if (sameKindTracks.length >= 1) {
        try {
          incomingTrack.stop();
        } catch {
          // ignore
        }
        if (typeof this.callbacks.onIntrusionDetected === 'function') {
          this.callbacks.onIntrusionDetected(
            'WebRTC oturumuna üçüncü veya fazladan medya akışı enjekte etme girişimi engellendi.'
          );
        }
        return;
      }

      if (!this.remoteStream.getTracks().includes(incomingTrack)) {
        this.remoteStream.addTrack(incomingTrack);
      }

      const emitMediaState = (isActivation = false) => {
        if (this.pc !== pc || !this.remoteStream) return;
        const hasVideo = this.remoteStream
          .getVideoTracks()
          .some((t) => t.readyState === 'live' && !t.muted);
        const hasAudio = this.remoteStream
          .getAudioTracks()
          .some((t) => t.readyState === 'live' && !t.muted);

        if (isActivation && (hasVideo || hasAudio)) {
          if (typeof this.callbacks.onRemoteTrack === 'function') {
            this.callbacks.onRemoteTrack(this.remoteStream, { hasVideo, hasAudio });
          }
        }
        if (typeof this.callbacks.onRemoteMediaState === 'function') {
          this.callbacks.onRemoteMediaState({ hasVideo, hasAudio });
        }
      };

      const onUnmute = () => emitMediaState(true);
      const onMute = () => emitMediaState(false);
      const onEnded = () => emitMediaState(false);
      incomingTrack.addEventListener('unmute', onUnmute);
      incomingTrack.addEventListener('mute', onMute);
      incomingTrack.addEventListener('ended', onEnded);
      this._trackCleanups.push(() => {
        incomingTrack.removeEventListener('unmute', onUnmute);
        incomingTrack.removeEventListener('mute', onMute);
        incomingTrack.removeEventListener('ended', onEnded);
      });

      if (!incomingTrack.muted) {
        emitMediaState(true);
      }
    };

    pc.ondatachannel = (event) => {
      if (this.pc !== pc) return;
      const channel = event.channel;
      if (channel.label === 'chat' && !this.chatChannel) {
        this.chatChannel = channel;
        if (typeof this.callbacks.onChatChannel === 'function') {
          this.callbacks.onChatChannel(channel);
        }
      } else if (channel.label === 'file-transfer' && !this.fileChannel) {
        this.fileChannel = channel;
        if (typeof this.callbacks.onFileChannel === 'function') {
          this.callbacks.onFileChannel(channel);
        }
      } else {
        try {
          channel.close();
        } catch {
          // ignore rogue channel close errors
        }
        if (typeof this.callbacks.onIntrusionDetected === 'function') {
          this.callbacks.onIntrusionDetected(
            `Yetkisiz veya fazladan P2P veri kanalı ("${channel.label || 'bilinmeyen'}") açma girişimi engellendi.`
          );
        }
      }
    };

    return pc;
  }

  _waitForVanillaIce(pc) {
    return new Promise((resolve, reject) => {
      if (!this._isConnectionAlive(pc)) {
        reject(new Error('Bağlantı kapatıldığı için ICE toplama iptal edildi.'));
        return;
      }

      if (pc.iceGatheringState === 'complete') {
        resolve();
        return;
      }

      let candidateCount = 0;
      let hasSrflxOrRelay = false;
      let hasRelayCandidate = false;
      let settled = false;
      let timer = null;
      let settleTimer = null;
      let noCandidateTimer = null;

      const cleanupListeners = () => {
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
        if (settleTimer !== null) {
          clearTimeout(settleTimer);
          settleTimer = null;
        }
        if (noCandidateTimer !== null) {
          clearTimeout(noCandidateTimer);
          noCandidateTimer = null;
        }
        pc.removeEventListener('icegatheringstatechange', onGatheringChange);
        pc.removeEventListener('icecandidate', onIceCandidate);
        if (this.iceWaitAborter === abortWait) {
          this.iceWaitAborter = null;
        }
      };

      const finish = () => {
        if (settled) return;
        settled = true;
        cleanupListeners();
        resolve();
      };

      const fail = (err) => {
        if (settled) return;
        settled = true;
        cleanupListeners();
        reject(err);
      };

      const abortWait = () => {
        fail(new Error('Bağlantı iptal edildi.'));
      };

      this.iceWaitAborter = abortWait;

      const notifyProgress = (state) => {
        if (!this._isConnectionAlive(pc)) return;
        if (typeof this.callbacks.onIceGatheringProgress === 'function') {
          this.callbacks.onIceGatheringProgress({
            state,
            candidateCount,
          });
        }
      };

      const scheduleSettle = (delayMs) => {
        if (settleTimer !== null) {
          clearTimeout(settleTimer);
        }
        settleTimer = setTimeout(() => {
          if (this._isConnectionAlive(pc) && pc.localDescription) {
            finish();
          }
        }, delayMs);
      };

      const onGatheringChange = () => {
        if (!this._isConnectionAlive(pc)) {
          abortWait();
          return;
        }
        notifyProgress(pc.iceGatheringState);
        if (pc.iceGatheringState === 'complete') {
          finish();
        }
      };

      const onIceCandidate = (event) => {
        if (!this._isConnectionAlive(pc)) {
          abortWait();
          return;
        }
        if (event.candidate) {
          candidateCount += 1;
          if (noCandidateTimer !== null) {
            clearTimeout(noCandidateTimer);
            noCandidateTimer = null;
          }
          const candStr = event.candidate.candidate || '';
          const candType = event.candidate.type || '';
          if (candType === 'relay' || candStr.includes(' typ relay')) {
            hasRelayCandidate = true;
            hasSrflxOrRelay = true;
          } else if (candType === 'srflx' || candStr.includes(' typ srflx')) {
            hasSrflxOrRelay = true;
          }
          notifyProgress(pc.iceGatheringState);
          const settleDelayMs = hasRelayCandidate
            ? ICE_SRFLX_SETTLE_MS
            : hasSrflxOrRelay && !this.hasTurnServer()
              ? ICE_SRFLX_SETTLE_MS
              : ICE_HOST_SETTLE_MS;
          scheduleSettle(settleDelayMs);
        } else if (pc.iceGatheringState === 'complete') {
          finish();
        }
      };

      noCandidateTimer = setTimeout(() => {
        if (candidateCount === 0 && this._isConnectionAlive(pc) && pc.localDescription) {
          finish();
        }
      }, ICE_NO_CANDIDATE_TIMEOUT_MS);

      timer = setTimeout(() => {
        if (!this._isConnectionAlive(pc)) {
          abortWait();
          return;
        }
        if (pc.localDescription) {
          finish();
        } else {
          fail(new Error('ICE adayları toplanırken zaman aşımı oluştu.'));
        }
      }, ICE_GATHER_TIMEOUT_MS);

      notifyProgress(pc.iceGatheringState);
      pc.addEventListener('icegatheringstatechange', onGatheringChange);
      pc.addEventListener('icecandidate', onIceCandidate);
    });
  }

  async createOfferBundle(mode, extraFields = {}) {
    const pc = this._initPeerConnection();

    this.videoTransceiver = pc.addTransceiver('video', { direction: 'sendrecv' });
    this.audioTransceiver = pc.addTransceiver('audio', { direction: 'sendrecv' });
    this._attachAllTransceiverTransforms();
    if (this.mediaE2eeMode !== 'dtls-srtp') {
      this._preferVp8OnVideoTransceiver(this.videoTransceiver);
    }

    this.chatChannel = pc.createDataChannel('chat', { ordered: true });
    if (typeof this.callbacks.onChatChannel === 'function') {
      this.callbacks.onChatChannel(this.chatChannel);
    }

    this.fileChannel = pc.createDataChannel('file-transfer', { ordered: true });
    if (typeof this.callbacks.onFileChannel === 'function') {
      this.callbacks.onFileChannel(this.fileChannel);
    }

    const offer = await pc.createOffer();
    if (!this._isConnectionAlive(pc)) {
      throw new Error('Oda başlatma işlemi iptal edildi.');
    }

    await pc.setLocalDescription(offer);
    if (!this._isConnectionAlive(pc)) {
      throw new Error('Oda başlatma işlemi iptal edildi.');
    }

    await this._waitForVanillaIce(pc);
    if (!this._isConnectionAlive(pc) || !pc.localDescription) {
      throw new Error('Offer SDP oluşturulamadı veya bağlantı kapandı.');
    }

    return {
      ...extraFields,
      version: 1,
      type: 'offer',
      mode,
      mediaE2eeCap: this.mediaE2eeMode === 'dtls-srtp' ? 'dtls-srtp' : 'frame',
      sdp: pc.localDescription.sdp,
      createdAt: Date.now(),
    };
  }

  async createAnswerBundle(offerPayload, mode, extraFields = {}) {
    if (!offerPayload || offerPayload.type !== 'offer' || typeof offerPayload.sdp !== 'string') {
      throw new Error('Geçersiz davet (Offer) verisi.');
    }

    const pc = this._initPeerConnection();
    const remoteAllowsFrame = offerPayload.mediaE2eeCap !== 'dtls-srtp';
    if (!remoteAllowsFrame) {
      this.mediaE2eePassthrough = true;
    }

    await pc.setRemoteDescription({
      type: 'offer',
      sdp: offerPayload.sdp,
    });
    if (!this._isConnectionAlive(pc)) {
      throw new Error('Bağlantı yanıtı iptal edildi.');
    }

    const transceivers = pc.getTransceivers();
    this.videoTransceiver =
      transceivers.find((t) => t.receiver && t.receiver.track && t.receiver.track.kind === 'video') ||
      null;
    this.audioTransceiver =
      transceivers.find((t) => t.receiver && t.receiver.track && t.receiver.track.kind === 'audio') ||
      null;

    if (this.videoTransceiver) {
      this.videoTransceiver.direction = 'sendrecv';
    } else {
      this.videoTransceiver = pc.addTransceiver('video', { direction: 'sendrecv' });
    }

    if (this.audioTransceiver) {
      this.audioTransceiver.direction = 'sendrecv';
    } else {
      this.audioTransceiver = pc.addTransceiver('audio', { direction: 'sendrecv' });
    }

    if (remoteAllowsFrame && this.mediaE2eeCapability !== 'dtls-srtp') {
      this._attachAllTransceiverTransforms();
      if (this.mediaE2eeMode !== 'dtls-srtp') {
        this._preferVp8OnVideoTransceiver(this.videoTransceiver);
      }
    } else {
      this.setMediaPassthrough(true);
    }

    const answer = await pc.createAnswer();
    if (!this._isConnectionAlive(pc)) {
      throw new Error('Bağlantı yanıtı iptal edildi.');
    }

    await pc.setLocalDescription(answer);
    if (!this._isConnectionAlive(pc)) {
      throw new Error('Bağlantı yanıtı iptal edildi.');
    }

    await this._waitForVanillaIce(pc);
    if (!this._isConnectionAlive(pc) || !pc.localDescription) {
      throw new Error('Yanıt (Answer) SDP oluşturulamadı veya bağlantı kapandı.');
    }

    return {
      ...extraFields,
      version: 1,
      type: 'answer',
      mode: mode || offerPayload.mode || 'data-only',
      mediaE2eeCap: this.mediaE2eeMode === 'dtls-srtp' ? 'dtls-srtp' : 'frame',
      sdp: pc.localDescription.sdp,
      createdAt: Date.now(),
    };
  }

  async applyAnswerBundle(answerPayload) {
    if (!this._isConnectionAlive(this.pc)) {
      throw new Error('WebRTC bağlantısı kapalı durumda olduğu için yanıt uygulanamadı.');
    }

    if (this.answerApplied) {
      throw new Error('Oda iki kişiyle kilitlendiği için ikinci bir bağlantı yanıtı reddedildi.');
    }

    if (!answerPayload || answerPayload.type !== 'answer' || typeof answerPayload.sdp !== 'string') {
      throw new Error('Geçersiz yanıt (Answer) paketi.');
    }

    if (this.pc.signalingState !== 'have-local-offer') {
      throw new Error('Bağlantı durumu yanıt kabul etmek için uygun değil.');
    }

    if (answerPayload.mediaE2eeCap === 'dtls-srtp' && this.mediaE2eeMode !== 'dtls-srtp') {
      this.setMediaPassthrough(true);
    }

    this.answerApplied = true;
    const targetPc = this.pc;
    await targetPc.setRemoteDescription({
      type: 'answer',
      sdp: answerPayload.sdp,
    });
  }

  getVideoSender() {
    if (!this._isConnectionAlive(this.pc)) return null;
    if (this.videoTransceiver && this.videoTransceiver.sender) {
      return this.videoTransceiver.sender;
    }
    const senders = this.pc.getSenders();
    return (
      senders.find((sender) => sender.track && sender.track.kind === 'video') ||
      senders.find((sender) => {
        const transceivers = this.pc.getTransceivers();
        const match = transceivers.find((t) => t.sender === sender);
        return match && match.receiver && match.receiver.track && match.receiver.track.kind === 'video';
      }) ||
      null
    );
  }

  getAudioSender() {
    if (!this._isConnectionAlive(this.pc)) return null;
    if (this.audioTransceiver && this.audioTransceiver.sender) {
      return this.audioTransceiver.sender;
    }
    const senders = this.pc.getSenders();
    return (
      senders.find((sender) => sender.track && sender.track.kind === 'audio') ||
      senders.find((sender) => {
        const transceivers = this.pc.getTransceivers();
        const match = transceivers.find((t) => t.sender === sender);
        return match && match.receiver && match.receiver.track && match.receiver.track.kind === 'audio';
      }) ||
      null
    );
  }

  startStatsPolling(onRttMs, intervalMs = 2000) {
    this.stopStatsPolling();

    const sampleStats = async () => {
      const pc = this.pc;
      if (!this._isConnectionAlive(pc) || pc.connectionState !== 'connected') {
        onRttMs(null);
        return;
      }

      try {
        const stats = await pc.getStats();
        if (!this._isConnectionAlive(pc)) {
          onRttMs(null);
          return;
        }

        let activePair = null;
        stats.forEach((report) => {
          if (report.type === 'candidate-pair') {
            if (report.nominated && report.state === 'succeeded') {
              activePair = report;
            } else if (!activePair && report.state === 'succeeded') {
              activePair = report;
            }
          }
        });

        if (activePair && typeof activePair.currentRoundTripTime === 'number') {
          onRttMs(Math.round(activePair.currentRoundTripTime * 1000));
        } else {
          onRttMs(null);
        }
      } catch {
        onRttMs(null);
      }
    };

    void sampleStats();
    this.statsTimer = window.setInterval(sampleStats, intervalMs);
  }

  stopStatsPolling() {
    if (this.statsTimer !== null) {
      clearInterval(this.statsTimer);
      this.statsTimer = null;
    }
  }

  close({ preserveMediaKey = false } = {}) {
    this.stopStatsPolling();

    if (typeof this.iceWaitAborter === 'function') {
      const abort = this.iceWaitAborter;
      this.iceWaitAborter = null;
      abort();
    }

    if (this.mediaTransformWorker) {
      try {
        this.mediaTransformWorker.postMessage({ type: 'destroy' });
        this.mediaTransformWorker.terminate();
      } catch {
        // ignore worker cleanup
      }
      this.mediaTransformWorker = null;
    }

    if (this.inlineFrameCipher) {
      this.inlineFrameCipher.destroy();
      this.inlineFrameCipher = null;
    }
    this._inlineKeyReadyPromise = null;

    if (Array.isArray(this._trackCleanups)) {
      while (this._trackCleanups.length > 0) {
        const fn = this._trackCleanups.pop();
        try {
          fn();
        } catch {
          // ignore
        }
      }
    }

    if (!preserveMediaKey && this.pendingMediaKeyBytes) {
      zeroizeMediaBytes(this.pendingMediaKeyBytes);
      this.pendingMediaKeyBytes = null;
    }

    this.transformedSenders = new WeakSet();
    this.transformedReceivers = new WeakSet();
    this.mediaE2eePassthrough = false;
    this.mediaE2eeMode = 'dtls-srtp';
    this._notifyMediaE2eeStatus();

    if (this.chatChannel) {
      try {
        this.chatChannel.onopen = null;
        this.chatChannel.onclose = null;
        this.chatChannel.onerror = null;
        this.chatChannel.onmessage = null;
        this.chatChannel.close();
      } catch {
        // ignore close errors
      }
      this.chatChannel = null;
    }

    if (this.fileChannel) {
      try {
        this.fileChannel.onopen = null;
        this.fileChannel.onclose = null;
        this.fileChannel.onerror = null;
        this.fileChannel.onmessage = null;
        this.fileChannel.close();
      } catch {
        // ignore close errors
      }
      this.fileChannel = null;
    }

    this.videoTransceiver = null;
    this.audioTransceiver = null;
    this.answerApplied = false;

    if (this.remoteStream) {
      this.remoteStream.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // ignore track stop errors
        }
      });
      this.remoteStream = null;
    }

    if (this.pc) {
      const closingPc = this.pc;
      this.pc = null;
      try {
        closingPc.onconnectionstatechange = null;
        closingPc.oniceconnectionstatechange = null;
        closingPc.ontrack = null;
        closingPc.ondatachannel = null;
        closingPc.close();
      } catch {
        // ignore close errors
      }
    }
  }
}
