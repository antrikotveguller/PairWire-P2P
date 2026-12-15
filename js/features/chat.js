const ALLOWED_TTL_MS = new Set([0, 10000, 30000, 60000]);
const RATCHET_MESSAGE_INTERVAL = 10;
const ACCELERATED_RATCHET_MESSAGE_INTERVAL = 2;
const ACCELERATED_RATCHET_TIME_MS = 15000;
const MAX_OUTGOING_QUEUE = 100;
const MAX_RAM_MESSAGES = 500;
const RATCHET_ACK_TIMEOUT_MS = 15000;

function getCryptoApi() {
  return globalThis.crypto || globalThis.window?.crypto || null;
}

function isValidRatchetPacketFields(ratchetId, pub) {
  return (
    typeof ratchetId === 'string' &&
    ratchetId.length > 0 &&
    ratchetId.length <= 128 &&
    typeof pub === 'string' &&
    pub.length >= 100 &&
    pub.length <= 256
  );
}

export class ChatFeature {
  constructor(callbacks = {}) {
    this.callbacks = callbacks;
    this.channel = null;
    this.sessionCipher = null;
    this.ecdhRatchet = null;
    this.ttlMs = 0;
    this.messages = new Map();
    this.outgoingQueue = [];
    this.messagesSinceRatchet = 0;
    this.ratchetInFlight = false;
    this.activeRatchetId = null;
    this.ratchetTimeoutTimer = null;
    this.acceleratedRatchet = false;
    this.acceleratedRatchetTimer = null;
    this.localParticipantId = '';
    this.expectedPeerParticipantId = '';
    this.identityMismatch = false;
    this.lastTypingSentAt = 0;
    this.typingStopTimer = null;
  }

  setSessionCipher(cipher) {
    this.sessionCipher = cipher || null;
  }

  setEcdhRatchet(ratchet) {
    this.ecdhRatchet = ratchet || null;
  }

  setParticipantIdentity(localPid, expectedPeerPid) {
    this.localParticipantId = typeof localPid === 'string' ? localPid : '';
    this.expectedPeerParticipantId = typeof expectedPeerPid === 'string' ? expectedPeerPid : '';
  }

  _isCanonicalRatchetInitiator() {
    if (
      this.localParticipantId &&
      this.expectedPeerParticipantId &&
      this.localParticipantId !== this.expectedPeerParticipantId
    ) {
      return this.localParticipantId < this.expectedPeerParticipantId;
    }
    return true;
  }

  isAcceleratedRatchet() {
    return this.acceleratedRatchet;
  }

  enableAcceleratedRatchet(triggerImmediate = true) {
    const alreadyEnabled = this.acceleratedRatchet;
    this.acceleratedRatchet = true;

    if (this.acceleratedRatchetTimer === null) {
      this.acceleratedRatchetTimer = window.setInterval(() => {
        if (this.isOpen() && !this.ratchetInFlight) {
          void this._triggerKeyRatchet();
        }
      }, ACCELERATED_RATCHET_TIME_MS);
    }

    if (!alreadyEnabled && typeof this.callbacks.onAcceleratedRatchet === 'function') {
      this.callbacks.onAcceleratedRatchet(true, {
        messageInterval: ACCELERATED_RATCHET_MESSAGE_INTERVAL,
        timeIntervalSec: Math.round(ACCELERATED_RATCHET_TIME_MS / 1000),
      });
    }

    if (triggerImmediate && this.isOpen() && !this.ratchetInFlight) {
      this.messagesSinceRatchet = 0;
      void this._triggerKeyRatchet();
    }
  }

  sendIntrusionAlert(reason) {
    const cleanReason =
      String(reason || 'Odaya üçüncü bir kişi erişmeye çalıştı ve bağlantısı engellendi.');
    this._sendOrQueue(
      {
        type: 'intrusion-alert',
        reason: cleanReason,
        timestamp: Date.now(),
      },
      true
    );
    this.enableAcceleratedRatchet(true);
  }

  setTtlMs(ms, broadcast = false) {
    const numeric = Number(ms);
    const normalized = ALLOWED_TTL_MS.has(numeric) ? numeric : 0;
    this.ttlMs = normalized;

    if (broadcast && this.channel && this.channel.readyState !== 'closed' && this.channel.readyState !== 'closing') {
      this._sendOrQueue({ type: 'ttl-sync', ttlMs: normalized }, true);
    }
    return normalized;
  }

  getTtlMs() {
    return this.ttlMs;
  }

  _clearRatchetTimeout() {
    if (this.ratchetTimeoutTimer !== null) {
      clearTimeout(this.ratchetTimeoutTimer);
      this.ratchetTimeoutTimer = null;
    }
  }

  _flushOutgoingQueue() {
    if (!this.channel || this.channel.readyState !== 'open') return;
    while (this.outgoingQueue.length > 0 && this.channel && this.channel.readyState === 'open') {
      const serialized = this.outgoingQueue.shift();
      try {
        this.channel.send(serialized);
      } catch {
        this.outgoingQueue.unshift(serialized);
        break;
      }
    }
  }

  attachChannel(channel) {
    this.detach();
    this.channel = channel;

    channel.onopen = () => {
      if (this.channel !== channel) return;
      if (this.localParticipantId) {
        this._sendOrQueue({ type: 'peer-identity-verify', pid: this.localParticipantId }, true);
      }
      this._flushOutgoingQueue();
      if (typeof this.callbacks.onStateChange === 'function') {
        this.callbacks.onStateChange('open');
      }
    };

    channel.onclose = () => {
      if (this.channel !== channel) return;
      this.outgoingQueue = [];
      if (typeof this.callbacks.onPeerTyping === 'function') {
        this.callbacks.onPeerTyping(false);
      }
      if (typeof this.callbacks.onStateChange === 'function') {
        this.callbacks.onStateChange('closed');
      }
    };

    channel.onerror = () => {
      if (this.channel !== channel) return;
      if (typeof this.callbacks.onError === 'function') {
        this.callbacks.onError('Metin veri kanalında bir hata oluştu.');
      }
    };

    channel.onmessage = async (event) => {
      if (this.channel !== channel || typeof event.data !== 'string') return;
      let packet;
      try {
        packet = JSON.parse(event.data);
      } catch {
        return;
      }

      if (!packet || typeof packet !== 'object') return;

      if (this.identityMismatch) {
        return;
      }

      if (
        packet.type === 'chat-cipher' &&
        typeof packet.iv === 'string' &&
        typeof packet.ct === 'string'
      ) {
        if (!this.sessionCipher || !this.sessionCipher.isReady()) {
          if (typeof this.callbacks.onError === 'function') {
            this.callbacks.onError(
              'ECDH P-384 oturum anahtarı hazır olmadığı için gelen mesaj çözülemedi.'
            );
          }
          return;
        }

        const messageId =
          typeof packet.id === 'string' && packet.id
            ? packet.id.slice(0, 128)
            : getCryptoApi().randomUUID();
        const timestamp = typeof packet.timestamp === 'number' ? packet.timestamp : Date.now();
        const rawTtl = Number(packet.ttlMs);
        const ttlMs = ALLOWED_TTL_MS.has(rawTtl) ? rawTtl : 0;
        const keyId = typeof packet.keyId === 'string' && packet.keyId ? packet.keyId : 'initial';
        const msgCounter =
          typeof packet.n === 'number' && Number.isInteger(packet.n) && packet.n >= 0
            ? packet.n
            : undefined;
        const prevChainLen =
          typeof packet.pn === 'number' && Number.isInteger(packet.pn) && packet.pn >= 0
            ? packet.pn
            : undefined;

        let plaintext;
        try {
          plaintext = await this.sessionCipher.decryptMessage(packet.iv, packet.ct, {
            id: messageId,
            timestamp,
            ttlMs,
            keyId,
            n: msgCounter,
            pn: prevChainLen,
          });
        } catch {
          if (typeof this.callbacks.onError === 'function') {
            this.callbacks.onError(
              'Gelen şifreli mesajın AES-GCM doğrulaması veya tek kullanımlık anahtar sırası başarısız oldu.'
            );
          }
          return;
        }

        if (this.channel !== channel) return;

        if (typeof this.callbacks.onPeerTyping === 'function') {
          this.callbacks.onPeerTyping(false);
        }

        const expiresAt = ttlMs > 0 ? Date.now() + ttlMs : null;
        this._storeMessageInRam({
          id: messageId,
          sender: 'peer',
          text: plaintext,
          timestamp,
          ttlMs,
          expiresAt,
        });

        if (typeof this.callbacks.onMessage === 'function') {
          this.callbacks.onMessage({
            id: messageId,
            sender: 'peer',
            text: plaintext,
            timestamp,
            ttlMs,
            expiresAt,
          });
        }

        this._sendOrQueue({ type: 'chat-ack', id: messageId }, true);
      } else if (packet.type === 'ratchet-request') {
        if (this._isCanonicalRatchetInitiator() && !this.ratchetInFlight) {
          void this._triggerKeyRatchet();
        }
      } else if (
        packet.type === 'ratchet-init' &&
        isValidRatchetPacketFields(packet.ratchetId, packet.pub)
      ) {
        await this._handleRatchetInit(packet.ratchetId, packet.pub);
      } else if (
        packet.type === 'ratchet-ack' &&
        isValidRatchetPacketFields(packet.ratchetId, packet.pub)
      ) {
        await this._handleRatchetAck(packet.ratchetId, packet.pub);
      } else if (packet.type === 'chat-ack' && typeof packet.id === 'string') {
        if (typeof this.callbacks.onMessageDelivered === 'function') {
          this.callbacks.onMessageDelivered(packet.id);
        }
      } else if (packet.type === 'ttl-sync') {
        const rawTtl = Number(packet.ttlMs);
        const ttlMs = ALLOWED_TTL_MS.has(rawTtl) ? rawTtl : 0;
        this.ttlMs = ttlMs;
        if (typeof this.callbacks.onTtlSync === 'function') {
          this.callbacks.onTtlSync(ttlMs);
        }
      } else if (packet.type === 'typing') {
        if (typeof this.callbacks.onPeerTyping === 'function') {
          this.callbacks.onPeerTyping(Boolean(packet.isTyping));
        }
      } else if (packet.type === 'peer-identity-verify' && typeof packet.pid === 'string') {
        if (this.expectedPeerParticipantId && packet.pid !== this.expectedPeerParticipantId) {
          this.identityMismatch = true;
          try {
            channel.close();
          } catch {
            // ignore channel close error
          }
          if (typeof this.callbacks.onIntrusionDetected === 'function') {
            this.callbacks.onIntrusionDetected(
              'Veri kanalındaki karşı taraf kimliği el sıkışma kimliğiyle uyuşmuyor (3. kişi müdahalesi tespit edildi ve kanal kapatıldı).'
            );
          }
        }
      } else if (packet.type === 'intrusion-alert') {
        this.enableAcceleratedRatchet(false);
        if (typeof this.callbacks.onIntrusionDetected === 'function') {
          const cleanPeerReason =
            typeof packet.reason === 'string' && packet.reason.trim()
              ? packet.reason.trim().slice(0, 300)
              : 'Üçüncü bir kişi sohbete erişmeye çalıştı; bağlantısı engellendi.';
          this.callbacks.onIntrusionDetected(cleanPeerReason, { fromPeer: true });
        }
      } else if (packet.type === 'session-end') {
        if (typeof this.callbacks.onPeerEndedSession === 'function') {
          this.callbacks.onPeerEndedSession();
        }
      }
    };

    if (channel.readyState === 'open') {
      if (this.localParticipantId) {
        this._sendOrQueue({ type: 'peer-identity-verify', pid: this.localParticipantId }, true);
      }
      this._flushOutgoingQueue();
      if (typeof this.callbacks.onStateChange === 'function') {
        this.callbacks.onStateChange('open');
      }
    }
  }

  async _triggerKeyRatchet() {
    if (
      !this.ecdhRatchet ||
      !this.sessionCipher ||
      !this.channel ||
      this.channel.readyState !== 'open' ||
      this.ratchetInFlight
    ) {
      return;
    }

    if (!this._isCanonicalRatchetInitiator()) {
      this._sendOrQueue({ type: 'ratchet-request' }, true);
      return;
    }

    this.ratchetInFlight = true;
    let createdRatchetId = null;
    try {
      const { ratchetId, pubBase64 } = await this.ecdhRatchet.beginRatchetStep();
      if (!this.channel || !this.ecdhRatchet || !this.ratchetInFlight) {
        this.ecdhRatchet?.abortRatchetStep(ratchetId);
        return;
      }
      createdRatchetId = ratchetId;
      this.activeRatchetId = ratchetId;

      const sentOrQueued = this._sendOrQueue(
        {
          type: 'ratchet-init',
          ratchetId,
          pub: pubBase64,
        },
        true
      );

      if (!sentOrQueued) {
        this.ecdhRatchet.abortRatchetStep(ratchetId);
        this.ratchetInFlight = false;
        this.activeRatchetId = null;
        return;
      }

      this._clearRatchetTimeout();
      this.ratchetTimeoutTimer = window.setTimeout(() => {
        if (this.ratchetInFlight && this.activeRatchetId === createdRatchetId) {
          this.ecdhRatchet?.abortRatchetStep(createdRatchetId);
          this.ratchetInFlight = false;
          this.activeRatchetId = null;
        }
        this.ratchetTimeoutTimer = null;
      }, RATCHET_ACK_TIMEOUT_MS);
    } catch {
      if (createdRatchetId) {
        this.ecdhRatchet?.abortRatchetStep(createdRatchetId);
      }
      this._clearRatchetTimeout();
      this.ratchetInFlight = false;
      this.activeRatchetId = null;
    }
  }

  async _handleRatchetInit(ratchetId, peerPubBase64) {
    if (!this.ecdhRatchet || !this.sessionCipher || !this.channel) return;
    if (this.channel.readyState === 'closed' || this.channel.readyState === 'closing') return;

    // Eşzamanlı ratchet-init çarpışma koruması (Tie-Break)
    if (this.ratchetInFlight) {
      const hasDistinctIds =
        this.localParticipantId &&
        this.expectedPeerParticipantId &&
        this.localParticipantId !== this.expectedPeerParticipantId;
      const localWins = hasDistinctIds
        ? this._isCanonicalRatchetInitiator()
        : Boolean(this.activeRatchetId && this.activeRatchetId < ratchetId);

      if (localWins) {
        return;
      }

      if (this.activeRatchetId) {
        this.ecdhRatchet.abortRatchetStep(this.activeRatchetId);
      }
      this._clearRatchetTimeout();
      this.activeRatchetId = null;
      this.ratchetInFlight = false;
    }

    try {
      const { pubBase64, aesKey, chainKeyBytes, mediaKeyBytes, ratchetNumber } =
        await this.ecdhRatchet.respondRatchetStep(peerPubBase64);
      if (!this.channel || !this.sessionCipher) return;

      this.sessionCipher.registerRatchetKey(ratchetId, aesKey, true, chainKeyBytes);
      this.messagesSinceRatchet = 0;

      if (mediaKeyBytes && typeof this.callbacks.onMediaKeyRotated === 'function') {
        void this.callbacks.onMediaKeyRotated(mediaKeyBytes);
      }

      this._sendOrQueue(
        {
          type: 'ratchet-ack',
          ratchetId,
          pub: pubBase64,
        },
        true
      );

      if (typeof this.callbacks.onRatchetRotated === 'function') {
        this.callbacks.onRatchetRotated(ratchetNumber);
      }
    } catch {
      // Hatalı ratchet isteği yoksayılır
    }
  }

  async _handleRatchetAck(ratchetId, peerPubBase64) {
    if (!this.ecdhRatchet || !this.sessionCipher) return;
    if (this.activeRatchetId !== ratchetId) return;
    try {
      const { aesKey, chainKeyBytes, mediaKeyBytes, ratchetNumber } =
        await this.ecdhRatchet.completeRatchetStep(ratchetId, peerPubBase64);
      if (!this.sessionCipher) return;

      this.sessionCipher.registerRatchetKey(ratchetId, aesKey, true, chainKeyBytes);
      this.messagesSinceRatchet = 0;

      if (mediaKeyBytes && typeof this.callbacks.onMediaKeyRotated === 'function') {
        void this.callbacks.onMediaKeyRotated(mediaKeyBytes);
      }

      if (typeof this.callbacks.onRatchetRotated === 'function') {
        this.callbacks.onRatchetRotated(ratchetNumber);
      }
    } catch {
      // Hatalı ack yoksayılır
    } finally {
      if (this.activeRatchetId === ratchetId) {
        this._clearRatchetTimeout();
        this.activeRatchetId = null;
        this.ratchetInFlight = false;
      }
    }
  }

  _storeMessageInRam(entry) {
    if (!this.messages.has(entry.id) && this.messages.size >= MAX_RAM_MESSAGES) {
      const oldestKey = this.messages.keys().next().value;
      if (oldestKey !== undefined) {
        const oldest = this.messages.get(oldestKey);
        if (oldest?.timerId !== null && oldest?.timerId !== undefined) {
          clearTimeout(oldest.timerId);
          oldest.timerId = null;
        }
        if (oldest) oldest.text = '';
        this.messages.delete(oldestKey);
      }
    }

    const record = {
      ...entry,
      timerId: null,
    };

    if (record.ttlMs > 0) {
      record.timerId = window.setTimeout(() => {
        this._expireMessage(record.id);
      }, record.ttlMs);
    }

    this.messages.set(record.id, record);
  }

  _expireMessage(id) {
    const entry = this.messages.get(id);
    if (!entry) return;

    if (entry.timerId !== null) {
      clearTimeout(entry.timerId);
      entry.timerId = null;
    }
    entry.text = '';
    this.messages.delete(id);

    if (typeof this.callbacks.onMessageExpired === 'function') {
      this.callbacks.onMessageExpired(id);
    }
  }

  _sendOrQueue(payload, allowQueue = true) {
    const channel = this.channel;
    if (!channel || channel.readyState === 'closing' || channel.readyState === 'closed') {
      return false;
    }

    const serialized = JSON.stringify(payload);

    if (channel.readyState === 'open') {
      this._flushOutgoingQueue();
      if (this.channel === channel && channel.readyState === 'open') {
        try {
          channel.send(serialized);
          return true;
        } catch {
          if (allowQueue && channel.readyState === 'connecting') {
            if (this.outgoingQueue.length >= MAX_OUTGOING_QUEUE) {
              this.outgoingQueue.shift();
            }
            this.outgoingQueue.push(serialized);
            return true;
          }
          return false;
        }
      }
      return false;
    }

    if (allowQueue && channel.readyState === 'connecting') {
      if (this.outgoingQueue.length >= MAX_OUTGOING_QUEUE) {
        this.outgoingQueue.shift();
      }
      this.outgoingQueue.push(serialized);
      return true;
    }

    return false;
  }

  async sendMessage(rawText) {
    if (this.identityMismatch) {
      throw new Error('Karşı taraf kimliği doğrulanamadığı için mesaj gönderimi engellendi.');
    }

    if (
      !this.channel ||
      this.channel.readyState === 'closing' ||
      this.channel.readyState === 'closed'
    ) {
      throw new Error('Mesaj göndermek için P2P metin kanalı açık olmalıdır.');
    }

    if (!this.sessionCipher || !this.sessionCipher.isReady()) {
      throw new Error('ECDH P-384 sohbet oturum anahtarı hazır değil.');
    }

    const text = typeof rawText === 'string' ? rawText.trim() : '';
    if (!text) return null;

    this.stopTyping();

    const id = getCryptoApi().randomUUID();
    const timestamp = Date.now();
    const ttlMs = this.ttlMs;
    const expiresAt = ttlMs > 0 ? timestamp + ttlMs : null;

    const { keyId, n, pn, iv, ct } = await this.sessionCipher.encryptMessage(text, {
      id,
      timestamp,
      ttlMs,
    });

    const packet = {
      type: 'chat-cipher',
      id,
      timestamp,
      ttlMs,
      keyId,
      n,
      pn,
      iv,
      ct,
    };

    const sentOrQueued = this._sendOrQueue(packet, true);
    if (!sentOrQueued) {
      throw new Error('P2P metin kanalı kapandığı için mesaj gönderilemedi.');
    }

    const renderedMessage = {
      id,
      sender: 'self',
      text,
      timestamp,
      ttlMs,
      expiresAt,
      delivered: false,
    };

    this._storeMessageInRam(renderedMessage);

    if (typeof this.callbacks.onMessage === 'function') {
      this.callbacks.onMessage(renderedMessage);
    }

    if (this.isOpen()) {
      this.messagesSinceRatchet += 1;
      const ratchetThreshold = this.acceleratedRatchet
        ? ACCELERATED_RATCHET_MESSAGE_INTERVAL
        : RATCHET_MESSAGE_INTERVAL;
      if (this.messagesSinceRatchet >= ratchetThreshold) {
        this.messagesSinceRatchet = 0;
        void this._triggerKeyRatchet();
      }
    }

    return renderedMessage;
  }

  notifyTyping() {
    if (!this.isOpen()) return;
    const now = Date.now();
    if (now - this.lastTypingSentAt > 1500) {
      this._sendOrQueue({ type: 'typing', isTyping: true }, false);
      this.lastTypingSentAt = now;
    }
    if (this.typingStopTimer !== null) {
      clearTimeout(this.typingStopTimer);
    }
    this.typingStopTimer = window.setTimeout(() => {
      this.stopTyping();
    }, 2000);
  }

  stopTyping() {
    if (this.typingStopTimer !== null) {
      clearTimeout(this.typingStopTimer);
      this.typingStopTimer = null;
    }
    if (this.lastTypingSentAt > 0) {
      this.lastTypingSentAt = 0;
      this._sendOrQueue({ type: 'typing', isTyping: false }, false);
    }
  }

  sendSessionEndSignal() {
    this._sendOrQueue({ type: 'session-end' }, false);
  }

  isOpen() {
    return Boolean(this.channel && this.channel.readyState === 'open');
  }

  purgeRamHistory() {
    this.messages.forEach((entry) => {
      if (entry.timerId !== null) {
        clearTimeout(entry.timerId);
        entry.timerId = null;
      }
      entry.text = '';
    });
    this.messages.clear();

    if (typeof this.callbacks.onMessagesPurged === 'function') {
      this.callbacks.onMessagesPurged();
    }
  }

  detach() {
    if (this.typingStopTimer !== null) {
      clearTimeout(this.typingStopTimer);
      this.typingStopTimer = null;
    }
    if (this.acceleratedRatchetTimer !== null) {
      clearInterval(this.acceleratedRatchetTimer);
      this.acceleratedRatchetTimer = null;
    }
    this._clearRatchetTimeout();
    if (this.activeRatchetId && this.ecdhRatchet) {
      this.ecdhRatchet.abortRatchetStep(this.activeRatchetId);
    }
    this.activeRatchetId = null;
    this.lastTypingSentAt = 0;
    this.messagesSinceRatchet = 0;
    this.ratchetInFlight = false;
    this.acceleratedRatchet = false;
    this.identityMismatch = false;
    this.outgoingQueue = [];
    this.purgeRamHistory();

    if (!this.channel) return;
    this.channel.onopen = null;
    this.channel.onclose = null;
    this.channel.onerror = null;
    this.channel.onmessage = null;
    this.channel = null;
  }
}
