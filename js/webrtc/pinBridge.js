import { computeKeyHash, isKeyBurned } from '../crypto/keyBurner.js';
import {
  decryptHandshakePacket,
  deriveSplitTopics,
  encryptHandshakePacket,
  getUtcTimeWindow,
  parseSplitPart,
  reconstructPacketXor,
  splitPacketXor,
} from '../crypto/keyCrypto.js';
import { t } from '../i18n.js';

export const RELAY_A_URLS = [
  'wss://broker.emqx.io:8084/mqtt',
  'wss://broker-cn.emqx.io:8084/mqtt',
];
export const RELAY_B_URLS = [
  'wss://broker.hivemq.com:8884/mqtt',
];

function getRootDomain(hostname) {
  const parts = String(hostname || '').toLowerCase().split('.').filter(Boolean);
  return parts.length >= 2 ? parts.slice(-2).join('.') : parts.join('.');
}

export function areRelayPoolsIndependent(poolA = RELAY_A_URLS, poolB = RELAY_B_URLS) {
  if (!Array.isArray(poolA) || !Array.isArray(poolB) || poolA.length === 0 || poolB.length === 0) {
    return false;
  }
  const domainsA = new Set(poolA.map((u) => getRootDomain(new URL(u).hostname)));
  const domainsB = new Set(poolB.map((u) => getRootDomain(new URL(u).hostname)));
  for (const domain of domainsB) {
    if (domainsA.has(domain)) return false;
  }
  return true;
}

const CONNECT_TIMEOUT_MS = 12000;
const SUBACK_TIMEOUT_MS = 1500;
const HOST_WAIT_SECONDS = 180; // 3 dakika
const JOIN_WAIT_SECONDS = 180;
const OFFER_REPUBLISH_INTERVAL_MS = 2200;
const JOIN_PROBE_INTERVAL_MS = 2500;
const SEAT_GRANT_PROBE_INTERVAL_MS = 1000;
const SEAT_GRANT_TIMEOUT_MS = 25000;
const MAX_OFFER_AGE_MS = 5 * 60 * 1000;
const INTRUSION_ALERT_COOLDOWN_MS = 4000;
export const MAX_MQTT_PACKET_BYTES = 512 * 1024; // Tek MQTT paketi üst sınırı (512 KB)
export const MAX_MQTT_RX_BUFFER_BYTES = 1024 * 1024; // RX tampon üst sınırı (1 MB)
export const MAX_PENDING_SPLIT_PARTS = 32;
const MAX_SEEN_NONCES = 256;

function getCrypto() {
  const cryptoObj = globalThis.crypto || globalThis.window?.crypto;
  if (!cryptoObj || !cryptoObj.randomUUID) {
    throw new Error('Web Crypto API kullanılabilir değil.');
  }
  return cryptoObj;
}

function setBoundedSplitPart(partsMap, key, expectedPartType, bodyBytes) {
  let entry = partsMap.get(key);
  if (!entry) {
    if (partsMap.size >= MAX_PENDING_SPLIT_PARTS) {
      const oldestKey = partsMap.keys().next().value;
      const oldest = partsMap.get(oldestKey);
      oldest?.bodyA?.fill(0);
      oldest?.bodyB?.fill(0);
      partsMap.delete(oldestKey);
    }
    entry = { bodyA: null, bodyB: null };
    partsMap.set(key, entry);
  }
  if (expectedPartType === 1) {
    entry.bodyA?.fill(0);
    entry.bodyA = bodyBytes;
  } else {
    entry.bodyB?.fill(0);
    entry.bodyB = bodyBytes;
  }
  return entry;
}

function recordBoundedItem(set, value, maxSize = MAX_SEEN_NONCES) {
  if (!value) return false;
  if (set.has(value)) return true;
  if (set.size >= maxSize) {
    const oldest = set.values().next().value;
    set.delete(oldest);
  }
  set.add(value);
  return false;
}

/**
 * Katılımcının Host tarafından gelen şifreli paket (room-locked-reject / room-seat-grant)
 * karşısında odaya yetkili 2. kişi olarak alınıp alınmayacağını deterministik belirler.
 */
export function evaluateRoomSeatDecision({ localPid, localEcdhPub = '', packet }) {
  if (!packet || typeof packet !== 'object') {
    return { status: 'ignore' };
  }

  if (packet.type === 'room-locked-reject') {
    const targetPid = String(packet.targetPid || '');
    if (!targetPid || targetPid === localPid) {
      return {
        status: 'rejected',
        reason:
          packet.reason ||
          '[ERİŞİM ENGELLENDİ] Bu oda yalnızca 2 kişiyle kilitlidir (2/2 dolu). 3. kişi kesinlikle bağlanamaz ve sohbeti açamaz.',
      };
    }
    return { status: 'ignore' };
  }

  if (packet.type === 'room-seat-grant') {
    const grantedPid = String(packet.grantedPid || '');
    const grantedEcdhPub = String(packet.grantedEcdhPub || '');
    const pidMatches = grantedPid && grantedPid === localPid;
    const keyMatches = !grantedEcdhPub || !localEcdhPub || grantedEcdhPub === localEcdhPub;

    if (pidMatches && keyMatches) {
      return { status: 'granted' };
    }
    return {
      status: 'rejected',
      reason:
        '[ERİŞİM ENGELLENDİ] Oda koltuğu başka bir katılımcıya tahsis edilerek 2/2 kilitlendi. 3. kişi kesinlikle bağlanamaz.',
    };
  }

  return { status: 'continue' };
}

/**
 * EMQX (Part_A) ve HiveMQ (Part_B) kanallarından gelen XOR bölünmüş join-probe
 * parçalarını bellekte birleştirip callback sonrasında tamponları sıfırlar.
 */
export function createSplitProbeReassembler(onReconstructed) {
  const probeParts = new Map();

  const clear = () => {
    probeParts.forEach((entry) => {
      if (entry.bodyA) entry.bodyA.fill(0);
      if (entry.bodyB) entry.bodyB.fill(0);
    });
    probeParts.clear();
  };

  const acceptPart = (rawPayload, expectedPartType) => {
    if (!rawPayload || rawPayload.length === 0) return;

    let parsed;
    try {
      parsed = parseSplitPart(rawPayload);
    } catch {
      return;
    }

    if (parsed.partType !== expectedPartType) return;

    let entry = probeParts.get(parsed.splitIdHex);
    if (!entry) {
      if (probeParts.size >= 32) {
        const oldestKey = probeParts.keys().next().value;
        const oldest = probeParts.get(oldestKey);
        oldest?.bodyA?.fill(0);
        oldest?.bodyB?.fill(0);
        probeParts.delete(oldestKey);
      }
      entry = { bodyA: null, bodyB: null };
      probeParts.set(parsed.splitIdHex, entry);
    }

    if (expectedPartType === 1) {
      entry.bodyA?.fill(0);
      entry.bodyA = parsed.body;
    } else {
      entry.bodyB?.fill(0);
      entry.bodyB = parsed.body;
    }

    if (!entry.bodyA || !entry.bodyB) return;

    probeParts.delete(parsed.splitIdHex);
    try {
      const reconstructed = reconstructPacketXor(entry.bodyA, entry.bodyB);
      entry.bodyA.fill(0);
      entry.bodyB.fill(0);
      Promise.resolve(onReconstructed(reconstructed))
        .catch(() => {})
        .finally(() => {
          reconstructed.fill(0);
        });
    } catch {
      entry.bodyA.fill(0);
      entry.bodyB.fill(0);
    }
  };

  return { acceptPart, clear };
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function encodeRemainingLength(length) {
  const bytes = [];
  let x = length;
  do {
    let encodedByte = x % 128;
    x = Math.floor(x / 128);
    if (x > 0) {
      encodedByte |= 128;
    }
    bytes.push(encodedByte);
  } while (x > 0);
  return new Uint8Array(bytes);
}

function encodeUtf8String(str) {
  const utf8 = textEncoder.encode(str);
  const out = new Uint8Array(2 + utf8.length);
  out[0] = (utf8.length >> 8) & 0xff;
  out[1] = utf8.length & 0xff;
  out.set(utf8, 2);
  return out;
}

function buildConnectPacket(clientId) {
  const protocolName = encodeUtf8String('MQTT');
  const protocolLevel = 0x04; // MQTT 3.1.1
  const connectFlags = 0x02; // Clean Session
  const keepAlive = 60;

  const variableHeader = new Uint8Array(protocolName.length + 4);
  variableHeader.set(protocolName, 0);
  variableHeader[protocolName.length] = protocolLevel;
  variableHeader[protocolName.length + 1] = connectFlags;
  variableHeader[protocolName.length + 2] = (keepAlive >> 8) & 0xff;
  variableHeader[protocolName.length + 3] = keepAlive & 0xff;

  const clientIdField = encodeUtf8String(clientId);
  const remaining = encodeRemainingLength(variableHeader.length + clientIdField.length);

  const packet = new Uint8Array(
    1 + remaining.length + variableHeader.length + clientIdField.length
  );
  let pos = 0;
  packet[pos++] = 0x10;
  packet.set(remaining, pos);
  pos += remaining.length;
  packet.set(variableHeader, pos);
  pos += variableHeader.length;
  packet.set(clientIdField, pos);
  return packet;
}

function buildSubscribePacket(packetId, topic) {
  const topicField = encodeUtf8String(topic);
  const remaining = encodeRemainingLength(2 + topicField.length + 1);

  const packet = new Uint8Array(1 + remaining.length + 2 + topicField.length + 1);
  let pos = 0;
  packet[pos++] = 0x82;
  packet.set(remaining, pos);
  pos += remaining.length;
  packet[pos++] = (packetId >> 8) & 0xff;
  packet[pos++] = packetId & 0xff;
  packet.set(topicField, pos);
  pos += topicField.length;
  packet[pos] = 0x00; // QoS 0
  return packet;
}

function buildPublishPacket(topic, payloadBytes, retain = false) {
  const topicField = encodeUtf8String(topic);
  const bodyBytes =
    payloadBytes instanceof Uint8Array ? payloadBytes : new Uint8Array(payloadBytes || 0);
  const remaining = encodeRemainingLength(topicField.length + bodyBytes.length);

  const packet = new Uint8Array(1 + remaining.length + topicField.length + bodyBytes.length);
  let pos = 0;
  packet[pos++] = 0x30 | (retain ? 0x01 : 0x00);
  packet.set(remaining, pos);
  pos += remaining.length;
  packet.set(topicField, pos);
  pos += topicField.length;
  packet.set(bodyBytes, pos);
  return packet;
}

export class MqttWsClient {
  constructor() {
    this.ws = null;
    this.pingTimer = null;
    this.connectTimer = null;
    this.packetId = 1;
    this.rxBuffer = new Uint8Array(0);
    this.messageHandlers = new Map();
    this.pendingSubAcks = new Map();
    this.onConnAck = null;
    this.onCloseCallback = null;
    this.isEnded = false;
    this._abortConnect = null;
  }

  connect(url) {
    return new Promise((resolve, reject) => {
      if (this.isEnded) {
        reject(new Error('Bağlantı iptal edildi.'));
        return;
      }

      let settled = false;
      const ws = new WebSocket(url, ['mqtt']);
      ws.binaryType = 'arraybuffer';
      this.ws = ws;

      const clearConnectTimeout = () => {
        if (this.connectTimer !== null) {
          clearTimeout(this.connectTimer);
          this.connectTimer = null;
        }
      };

      const failConnect = (err) => {
        if (settled) return;
        settled = true;
        clearConnectTimeout();
        this._abortConnect = null;
        try {
          ws.close();
        } catch {
          // ignore
        }
        reject(err);
      };

      this._abortConnect = () => {
        failConnect(new Error('Bağlantı iptal edildi.'));
      };

      this.connectTimer = window.setTimeout(() => {
        failConnect(new Error(`MQTT bağlantısı zaman aşımına uğradı: ${url}`));
      }, CONNECT_TIMEOUT_MS);

      this.onConnAck = (returnCode) => {
        if (settled) return;
        settled = true;
        clearConnectTimeout();
        this._abortConnect = null;
        if (returnCode === 0 && !this.isEnded) {
          this.pingTimer = window.setInterval(() => {
            if (this.ws && this.ws.readyState === WebSocket.OPEN) {
              this.ws.send(new Uint8Array([0xc0, 0x00]));
            }
          }, 25000);
          resolve();
        } else {
          reject(new Error(`MQTT broker bağlantıyı reddetti (kod: ${returnCode}).`));
        }
      };

      ws.onopen = () => {
        if (this.isEnded) {
          failConnect(new Error('Bağlantı iptal edildi.'));
          return;
        }
        const clientId = `kh2-${getCrypto().randomUUID().slice(0, 15)}`;
        ws.send(buildConnectPacket(clientId));
      };

      ws.onmessage = (event) => {
        if (this.isEnded || !(event.data instanceof ArrayBuffer)) return;
        const chunk = new Uint8Array(event.data);
        if (chunk.length > MAX_MQTT_PACKET_BYTES || this.rxBuffer.length + chunk.length > MAX_MQTT_RX_BUFFER_BYTES) {
          this.rxBuffer.fill(0);
          this.rxBuffer = new Uint8Array(0);
          this.end(true);
          return;
        }
        const merged = new Uint8Array(this.rxBuffer.length + chunk.length);
        merged.set(this.rxBuffer, 0);
        merged.set(chunk, this.rxBuffer.length);
        this.rxBuffer.fill(0);
        this.rxBuffer = merged;
        this._drainPackets();
      };

      ws.onerror = () => {
        failConnect(new Error(`WebSocket bağlantı hatası: ${url}`));
      };

      ws.onclose = () => {
        failConnect(new Error(`WebSocket kapandı: ${url}`));
        this._resolveAllSubAcks();
        if (!this.isEnded && typeof this.onCloseCallback === 'function') {
          this.onCloseCallback();
        }
      };
    });
  }

  _resolveAllSubAcks() {
    this.pendingSubAcks.forEach((finish) => finish());
    this.pendingSubAcks.clear();
  }

  _drainPackets() {
    while (this.rxBuffer.length >= 2) {
      let multiplier = 1;
      let remainingLength = 0;
      let offset = 1;
      let hasFullHeader = true;

      while (true) {
        if (offset >= this.rxBuffer.length) {
          hasFullHeader = false;
          break;
        }
        const encodedByte = this.rxBuffer[offset++];
        remainingLength += (encodedByte & 127) * multiplier;
        if ((encodedByte & 128) === 0) break;
        multiplier *= 128;
        if (multiplier > 128 * 128 * 128 || remainingLength > MAX_MQTT_PACKET_BYTES) {
          this.rxBuffer.fill(0);
          this.rxBuffer = new Uint8Array(0);
          this.end(true);
          return;
        }
      }

      if (!hasFullHeader) return;
      if (remainingLength > MAX_MQTT_PACKET_BYTES) {
        this.rxBuffer.fill(0);
        this.rxBuffer = new Uint8Array(0);
        this.end(true);
        return;
      }
      const totalPacketLength = offset + remainingLength;
      if (this.rxBuffer.length < totalPacketLength) return;

      const packet = this.rxBuffer.slice(0, totalPacketLength);
      const rest = this.rxBuffer.slice(totalPacketLength);
      this.rxBuffer.fill(0);
      this.rxBuffer = rest;
      this._handlePacket(packet, offset);
    }
  }

  _handlePacket(packet, bodyStart) {
    const firstByte = packet[0];
    const packetType = (firstByte >> 4) & 0x0f;
    const flags = firstByte & 0x0f;

    if (packetType === 2 && packet.length >= bodyStart + 2) {
      const returnCode = packet[bodyStart + 1];
      if (typeof this.onConnAck === 'function') {
        this.onConnAck(returnCode);
      }
      return;
    }

    if (packetType === 9 && packet.length >= bodyStart + 2) {
      const ackPacketId = (packet[bodyStart] << 8) | packet[bodyStart + 1];
      const finish = this.pendingSubAcks.get(ackPacketId);
      if (typeof finish === 'function') {
        finish();
      }
      return;
    }

    if (packetType === 3) {
      let pos = bodyStart;
      if (pos + 2 > packet.length) return;
      const topicLen = (packet[pos] << 8) | packet[pos + 1];
      pos += 2;
      if (pos + topicLen > packet.length) return;
      const topic = textDecoder.decode(packet.slice(pos, pos + topicLen));
      pos += topicLen;

      const qos = (flags >> 1) & 0x03;
      if (qos > 0) {
        pos += 2;
      }
      if (pos > packet.length) return;

      const payload = packet.slice(pos);
      const handler = this.messageHandlers.get(topic);
      if (typeof handler === 'function') {
        handler(payload);
      }
    }
  }

  subscribe(topic, onMessage) {
    this.messageHandlers.set(topic, onMessage);
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return Promise.resolve();
    }
    this.packetId = (this.packetId % 65535) + 1;
    const subId = this.packetId;

    return new Promise((resolve) => {
      let done = false;
      let timer = null;
      const finish = () => {
        if (done) return;
        done = true;
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
        this.pendingSubAcks.delete(subId);
        resolve();
      };
      this.pendingSubAcks.set(subId, finish);
      timer = window.setTimeout(finish, SUBACK_TIMEOUT_MS);
      try {
        this.ws.send(buildSubscribePacket(subId, topic));
      } catch {
        finish();
      }
    });
  }

  publish(topic, payloadBytes, { retain = false } = {}) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    try {
      this.ws.send(buildPublishPacket(topic, payloadBytes, retain));
      return true;
    } catch {
      return false;
    }
  }

  end(force = false) {
    this.isEnded = true;

    if (this.connectTimer !== null) {
      clearTimeout(this.connectTimer);
      this.connectTimer = null;
    }
    if (this.pingTimer !== null) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }

    if (typeof this._abortConnect === 'function') {
      const abort = this._abortConnect;
      this._abortConnect = null;
      abort();
    }

    this._resolveAllSubAcks();
    this.messageHandlers.clear();
    this.onConnAck = null;
    this.onCloseCallback = null;
    if (this.rxBuffer.length > 0) {
      this.rxBuffer.fill(0);
      this.rxBuffer = new Uint8Array(0);
    }

    if (this.ws) {
      const closingWs = this.ws;
      this.ws = null;
      try {
        closingWs.onopen = null;
        closingWs.onmessage = null;
        closingWs.onerror = null;
        closingWs.onclose = null;
        if (!force && closingWs.readyState === WebSocket.OPEN) {
          closingWs.send(new Uint8Array([0xe0, 0x00]));
        }
        closingWs.close();
      } catch {
        // ignore close errors
      }
    }
  }
}

export class PinBridgeSession {
  constructor() {
    this.clientA = null;
    this.clientB = null;
    this.pendingClients = new Set();
    this.countdownTimer = null;
    this.republishTimer = null;
    this.probeTimer = null;
    this.seatGrantTimers = [];
    this.extraWatchdogReassembler = null;
    this.canceled = false;
    this.roomLocked = false;
    this.hostParticipantId = '';
    this.lockedPeerParticipantId = '';
    this.lockedPeerEcdhPub = '';
    this.watchdogRoomCode = '';
    this.watchdogPin = '';
    this.watchdogStartWindow = 0;
    this.watchdogTopics = null;
    this.watchdogExtraTopics = null;
    this.onIntrusionAttempt = null;
    this.lastIntrusionAlertAt = 0;
  }

  _emitIntrusionAlert(reason) {
    const now = Date.now();
    if (now - this.lastIntrusionAlertAt < INTRUSION_ALERT_COOLDOWN_MS) {
      return;
    }
    this.lastIntrusionAlertAt = now;
    if (typeof this.onIntrusionAttempt === 'function') {
      this.onIntrusionAttempt({
        source: 'relay-guard',
        reason,
        detectedAt: now,
      });
    }
  }

  async _publishSeatGrant(topics, grantedPid, grantedEcdhPub = '') {
    if (!topics || !this.clientA || !this.clientB || this.canceled || !grantedPid) return;
    try {
      const { packet } = await encryptHandshakePacket(
        {
          version: 2,
          type: 'room-seat-grant',
          grantedPid,
          grantedEcdhPub,
          hostPid: this.hostParticipantId,
          createdAt: Date.now(),
        },
        topics.compositeSecret
      );
      const { partA, partB } = splitPacketXor(packet);
      packet.fill(0);
      this.clientA.publish(topics.offerTopicA, partA, { retain: false });
      this.clientB.publish(topics.offerTopicB, partB, { retain: false });
      partA.fill(0);
      partB.fill(0);
    } catch {
      // Gönderim hatasında sessiz devam et
    }
  }

  async _publishLockedRejection(topics, targetPid = '') {
    if (!topics || !this.clientA || !this.clientB) return;
    try {
      const { packet } = await encryptHandshakePacket(
        {
          version: 2,
          type: 'room-locked-reject',
          targetPid,
          reason: 'Bu oda yalnızca 2 kişiyle kilitlidir (2/2 dolu).',
          createdAt: Date.now(),
        },
        topics.compositeSecret
      );
      const { partA, partB } = splitPacketXor(packet);
      packet.fill(0);
      this.clientA.publish(topics.offerTopicA, partA, { retain: false });
      this.clientB.publish(topics.offerTopicB, partB, { retain: false });
      partA.fill(0);
      partB.fill(0);
    } catch {
      // Gönderim hatasında sessiz devam et
    }
  }

  /**
   * P2P bağlantı kurulduktan sonra Offer/Answer yayınını kalıcı olarak durdurur,
   * yalnızca 3. kişi sızma/katılım denemelerini tespit edip reddetmek için
   * (bir sonraki 10 dakikalık UTC penceresi dahil) nöbetçi moda geçer.
   */
  activateIntrusionWatchdog(onIntrusionAttempt) {
    if (this.canceled || !this.clientA || !this.clientB || !this.watchdogTopics) {
      return false;
    }
    this._clearTimers();
    this.roomLocked = true;
    this.onIntrusionAttempt = typeof onIntrusionAttempt === 'function' ? onIntrusionAttempt : null;
    this.clientA.onCloseCallback = null;
    this.clientB.onCloseCallback = null;

    // 10 dakikalık UTC penceresi devrilse dahi 3. kişi katılım denemelerini yakalamak için +1 pencereye abone ol
    if (this.watchdogRoomCode && this.watchdogPin && !this.watchdogExtraTopics) {
      void deriveSplitTopics(
        this.watchdogRoomCode,
        this.watchdogPin,
        this.watchdogStartWindow + 1
      )
        .then((nextTopics) => {
          if (this.canceled || !this.roomLocked || !this.clientA || !this.clientB) return;
          this.watchdogExtraTopics = nextTopics;
          const extraProbeReassembler = createSplitProbeReassembler(async (reconstructedProbe) => {
            if (this.canceled || !this.roomLocked || !reconstructedProbe || reconstructedProbe.length < 24) {
              return;
            }
            try {
              const probe = await decryptHandshakePacket(
                reconstructedProbe,
                nextTopics.compositeSecret
              );
              const probePid = String(probe?.pid || '');
              if (
                probe &&
                probe.type === 'join-probe' &&
                probePid &&
                probePid !== this.lockedPeerParticipantId &&
                probePid !== this.hostParticipantId
              ) {
                await this._publishLockedRejection(nextTopics, probePid);
                await this._publishSeatGrant(
                  nextTopics,
                  this.lockedPeerParticipantId,
                  this.lockedPeerEcdhPub
                );
                this._emitIntrusionAlert(
                  'Üçüncü bir kişi sonraki zaman penceresi üzerinden aynı Oda Kodu ve Parola ile odaya erişmeye çalıştı. Erişim engellendi.'
                );
              }
            } catch {
              // Yabancı veya anahtarsız gürültü yoksayılır
            }
          });
          this.extraWatchdogReassembler = extraProbeReassembler;
          this.clientA.subscribe(nextTopics.probeTopicA, (payload) => {
            if (this.canceled || !this.roomLocked) {
              extraProbeReassembler.clear();
              return;
            }
            extraProbeReassembler.acceptPart(payload, 1);
          });
          this.clientB.subscribe(nextTopics.probeTopicB, (payload) => {
            if (this.canceled || !this.roomLocked) {
              extraProbeReassembler.clear();
              return;
            }
            extraProbeReassembler.acceptPart(payload, 2);
          });
        })
        .catch(() => {});
    }
    return true;
  }

  _clearTimers() {
    if (this.countdownTimer !== null) {
      clearInterval(this.countdownTimer);
      this.countdownTimer = null;
    }
    if (this.republishTimer !== null) {
      clearInterval(this.republishTimer);
      this.republishTimer = null;
    }
    if (this.probeTimer !== null) {
      clearInterval(this.probeTimer);
      this.probeTimer = null;
    }
    if (Array.isArray(this.seatGrantTimers)) {
      while (this.seatGrantTimers.length > 0) {
        clearTimeout(this.seatGrantTimers.pop());
      }
    }
  }

  async _connectRelayFromPool(urls, relayLabel) {
    let lastError = null;
    const attemptUrls = urls.length > 0 ? [urls[0], ...urls] : urls;
    for (let i = 0; i < attemptUrls.length; i += 1) {
      const url = attemptUrls[i];
      if (this.canceled) {
        throw new Error('Oda oturumu iptal edildi.');
      }
      if (i === 1) {
        await new Promise((r) => setTimeout(r, 300));
        if (this.canceled) {
          throw new Error('Oda oturumu iptal edildi.');
        }
      }
      const client = new MqttWsClient();
      this.pendingClients.add(client);
      try {
        await client.connect(url);
        this.pendingClients.delete(client);
        if (this.canceled) {
          client.end(true);
          throw new Error('Oda oturumu iptal edildi.');
        }
        return { client, brokerUrl: url };
      } catch (error) {
        this.pendingClients.delete(client);
        client.end(true);
        lastError = error;
      }
    }
    throw new Error(
      `${relayLabel} (MQTT WebSocket) sunucusuna bağlanılamadı: ` +
        (lastError?.message || 'Ağ hatası')
    );
  }

  async _connectDualRelays() {
    const [relayA, relayB] = await Promise.all([
      this._connectRelayFromPool(RELAY_A_URLS, 'EMQX Röle-A'),
      this._connectRelayFromPool(RELAY_B_URLS, 'HiveMQ Röle-B'),
    ]);
    return {
      clientA: relayA.client,
      clientB: relayB.client,
      brokerA: relayA.brokerUrl,
      brokerB: relayB.brokerUrl,
    };
  }

  /**
   * Oda Kur (Başlatıcı): Şifreli Offer paketini XOR ile 2 rastgele parçaya ayırır;
   * Part_A'yı EMQX'e (<hash_A>), Part_B'yi HiveMQ'ya (<hash_B>) yayınlar.
   * İlk geçerli Answer geldiğinde oda 2 kişiyle kilitlenir; sonraki tüm 3. kişi
   * probe/answer girişimleri reddedilir ve güvenlik ihlali bildirilir.
   */
  async publishOfferAndWaitAnswer({
    roomCode,
    pin,
    participantId,
    offerBundle,
    onCountdownTick,
    onStatus,
    onIntrusionAttempt,
  }) {
    this.canceled = false;
    this.roomLocked = false;
    this.hostParticipantId = participantId || getCrypto().randomUUID();
    this.lockedPeerParticipantId = '';
    this.lockedPeerEcdhPub = '';
    this.watchdogRoomCode = roomCode;
    this.watchdogPin = pin;
    this.watchdogStartWindow = getUtcTimeWindow(0);
    this.watchdogExtraTopics = null;
    this.onIntrusionAttempt = typeof onIntrusionAttempt === 'function' ? onIntrusionAttempt : null;

    const topics = await deriveSplitTopics(roomCode, pin, this.watchdogStartWindow);
    this.watchdogTopics = topics;

    const {
      compositeSecret,
      topicHash,
      offerTopicA,
      answerTopicA,
      probeTopicA,
      offerTopicB,
      answerTopicB,
      probeTopicB,
    } = topics;

    if (isKeyBurned(topicHash)) {
      throw new Error(
        'Bu Oda Kodu ve Parola kombinasyonu yakıldı ve geçersizdir. Yeni bir oda veya parola seçin.'
      );
    }

    const offerPayload = {
      ...offerBundle,
      participantId: this.hostParticipantId,
    };

    const { packet: offerPacket, sessionNonce: offerNonce } = await encryptHandshakePacket(
      offerPayload,
      compositeSecret
    );
    const offerHash = await computeKeyHash(offerPacket);
    const { partA: offerPartA, partB: offerPartB } = splitPacketXor(offerPacket);
    offerPacket.fill(0);

    if (typeof onStatus === 'function') {
      onStatus(t('stageMqttConnecting'));
    }

    const { clientA, clientB } = await this._connectDualRelays();
    if (this.canceled) {
      clientA.end(true);
      clientB.end(true);
      throw new Error('Oda oturumu iptal edildi.');
    }

    this.clientA = clientA;
    this.clientB = clientB;

    return new Promise((resolve, reject) => {
      let settled = false;
      let drainingAnswers = false;
      let secondsLeft = HOST_WAIT_SECONDS;
      let lastProbePublishAt = 0;
      const answerParts = new Map();
      const pendingAnswerPackets = [];
      const seenAnswerNonces = new Set();

      const clearAnswerParts = () => {
        answerParts.forEach((entry) => {
          if (entry.bodyA) entry.bodyA.fill(0);
          if (entry.bodyB) entry.bodyB.fill(0);
        });
        answerParts.clear();
        while (pendingAnswerPackets.length > 0) {
          const item = pendingAnswerPackets.shift();
          item?.fill(0);
        }
      };

      const finishError = (err) => {
        if (settled) return;
        settled = true;
        clearAnswerParts();
        offerPartA.fill(0);
        offerPartB.fill(0);
        this.cleanupAndClose(true);
        reject(err);
      };

      const publishSplitOfferOnce = () => {
        if (settled || this.canceled || this.roomLocked) return;
        clientA.publish(offerTopicA, offerPartA, { retain: false });
        clientB.publish(offerTopicB, offerPartB, { retain: false });
      };

      const drainAnswerQueue = async () => {
        if (drainingAnswers) return;
        drainingAnswers = true;
        try {
          while (pendingAnswerPackets.length > 0 && !this.canceled) {
            const reconstructed = pendingAnswerPackets.shift();
            if (!reconstructed) continue;

            if (this.roomLocked) {
              try {
                const rogueAnswer = await decryptHandshakePacket(reconstructed, compositeSecret);
                if (recordBoundedItem(seenAnswerNonces, String(rogueAnswer?.sessionNonce || ''))) {
                  continue;
                }
                const roguePid = String(rogueAnswer?.participantId || rogueAnswer?.ecdhPub || '');
                if (
                  roguePid &&
                  roguePid !== this.lockedPeerParticipantId &&
                  roguePid !== this.hostParticipantId
                ) {
                  await this._publishLockedRejection(topics, roguePid);
                  await this._publishSeatGrant(
                    topics,
                    this.lockedPeerParticipantId,
                    this.lockedPeerEcdhPub
                  );
                  this._emitIntrusionAlert(
                    'Üçüncü bir kişi odaya el sıkışma yanıtı göndererek erişmeye çalıştı ve bağlantısı engellendi.'
                  );
                }
              } catch {
                // Anahtarsız gürültü paketi yoksayılır
              } finally {
                reconstructed.fill(0);
              }
              continue;
            }

            if (settled) {
              reconstructed.fill(0);
              continue;
            }

            try {
              const answerHash = await computeKeyHash(reconstructed);
              if (settled || this.canceled || isKeyBurned(answerHash)) {
                reconstructed.fill(0);
                continue;
              }

              const answerBundle = await decryptHandshakePacket(reconstructed, compositeSecret);
              reconstructed.fill(0);

              if (settled || this.canceled) continue;
              if (!answerBundle || answerBundle.type !== 'answer' || typeof answerBundle.sdp !== 'string') {
                continue;
              }
              if (recordBoundedItem(seenAnswerNonces, String(answerBundle.sessionNonce || ''))) {
                continue;
              }

              const peerPid = String(answerBundle.participantId || answerBundle.ecdhPub || '');
              const peerEcdhPub = String(answerBundle.ecdhPub || '');
              this.roomLocked = true;
              this.lockedPeerParticipantId = peerPid;
              this.lockedPeerEcdhPub = peerEcdhPub;
              settled = true;

              this._clearTimers();
              clearAnswerParts();
              offerPartA.fill(0);
              offerPartB.fill(0);

              // Yetkili 2. kişiye şifreli koltuk onayını art arda yayınla (3. kişiler bunu alamaz)
              void this._publishSeatGrant(topics, peerPid, peerEcdhPub);
              this.seatGrantTimers.push(
                globalThis.setTimeout(() => {
                  if (!this.canceled && this.roomLocked) {
                    void this._publishSeatGrant(topics, peerPid, peerEcdhPub);
                  }
                }, 350),
                globalThis.setTimeout(() => {
                  if (!this.canceled && this.roomLocked) {
                    void this._publishSeatGrant(topics, peerPid, peerEcdhPub);
                  }
                }, 850)
              );

              resolve({
                answerBundle,
                peerParticipantId: peerPid,
                compositeSecret,
                offerNonce,
                answerNonce: answerBundle.sessionNonce || '',
                topicHash,
                offerHash,
                answerHash,
              });
            } catch {
              reconstructed.fill(0);
            }
          }
        } finally {
          drainingAnswers = false;
          if (pendingAnswerPackets.length > 0 && !this.canceled) {
            void drainAnswerQueue();
          }
        }
      };

      const tryProcessAnswerPart = (rawPayload, expectedPartType) => {
        if (this.canceled || !rawPayload || rawPayload.length === 0) {
          return;
        }
        if (settled && !this.roomLocked) {
          return;
        }

        let parsed;
        try {
          parsed = parseSplitPart(rawPayload);
        } catch {
          return;
        }

        if (parsed.partType !== expectedPartType) {
          return;
        }

        const entry = setBoundedSplitPart(
          answerParts,
          parsed.splitIdHex,
          expectedPartType,
          parsed.body
        );

        if (!entry.bodyA || !entry.bodyB) {
          return;
        }

        answerParts.delete(parsed.splitIdHex);
        try {
          const reconstructed = reconstructPacketXor(entry.bodyA, entry.bodyB);
          entry.bodyA.fill(0);
          entry.bodyB.fill(0);
          if (pendingAnswerPackets.length < 16) {
            pendingAnswerPackets.push(reconstructed);
            void drainAnswerQueue();
          } else {
            reconstructed.fill(0);
          }
        } catch {
          entry.bodyA.fill(0);
          entry.bodyB.fill(0);
        }
      };

      if (typeof onCountdownTick === 'function') {
        onCountdownTick(secondsLeft);
      }

      this.countdownTimer = window.setInterval(() => {
        if (settled || this.canceled) return;
        secondsLeft -= 1;
        if (typeof onCountdownTick === 'function') {
          onCountdownTick(Math.max(0, secondsLeft));
        }
        if (secondsLeft <= 0) {
          finishError(
            new Error('3 dakikalık bekleme süresi doldu. Yeni bir oda başlatın.')
          );
        }
      }, 1000);

      const handleRelayDisconnect = () => {
        if (!settled && !this.canceled) {
          finishError(new Error('Çift röle WebSocket bağlantılarından biri kapandı.'));
        }
      };

      clientA.onCloseCallback = handleRelayDisconnect;
      clientB.onCloseCallback = handleRelayDisconnect;

      const handleProbe = async (reconstructedProbeBytes) => {
        if (this.canceled || !reconstructedProbeBytes || reconstructedProbeBytes.length < 24) {
          return;
        }

        let probe;
        try {
          probe = await decryptHandshakePacket(reconstructedProbeBytes, compositeSecret);
        } catch {
          // Anahtarı doğrulayamayan yabancı trafik yoksayılır
          return;
        }

        if (!probe || probe.type !== 'join-probe') {
          return;
        }

        if (!this.roomLocked) {
          if (settled || drainingAnswers) return;
          const now = Date.now();
          if (now - lastProbePublishAt >= 350) {
            lastProbePublishAt = now;
            publishSplitOfferOnce();
          }
          return;
        }

        // Oda 2 kişiyle kilitlendikten sonra gelen kimliği doğrulanmış probe sinyali:
        const probePid = String(probe.pid || '');
        if (probePid === this.lockedPeerParticipantId) {
          await this._publishSeatGrant(
            topics,
            this.lockedPeerParticipantId,
            this.lockedPeerEcdhPub
          );
          return;
        }
        if (
          probePid &&
          probePid !== this.lockedPeerParticipantId &&
          probePid !== this.hostParticipantId
        ) {
          await this._publishLockedRejection(topics, probePid);
          await this._publishSeatGrant(
            topics,
            this.lockedPeerParticipantId,
            this.lockedPeerEcdhPub
          );
          this._emitIntrusionAlert(
            'Üçüncü bir kişi aynı Oda Kodu ve Parola ile odaya katılmaya çalıştı. Erişim engellendi.'
          );
        }
      };

      const probeReassembler = createSplitProbeReassembler(handleProbe);

      const subPromises = [
        clientA.subscribe(probeTopicA, (payload) => {
          if (this.canceled) {
            probeReassembler.clear();
            return;
          }
          probeReassembler.acceptPart(payload, 1);
        }),
        clientB.subscribe(probeTopicB, (payload) => {
          if (this.canceled) {
            probeReassembler.clear();
            return;
          }
          probeReassembler.acceptPart(payload, 2);
        }),
        clientA.subscribe(answerTopicA, (payloadBytes) => {
          tryProcessAnswerPart(payloadBytes, 1);
        }),
        clientB.subscribe(answerTopicB, (payloadBytes) => {
          tryProcessAnswerPart(payloadBytes, 2);
        }),
      ];

      void Promise.all(subPromises).then(() => {
        if (settled || this.canceled || this.roomLocked) return;
        publishSplitOfferOnce();
        this.republishTimer = window.setInterval(() => {
          if (settled || this.canceled || drainingAnswers || this.roomLocked) return;
          publishSplitOfferOnce();
        }, OFFER_REPUBLISH_INTERVAL_MS);

        if (typeof onStatus === 'function') {
          onStatus(t('stageOfferPublishedProbeWait'));
        }
      });
    });
  }

  /**
   * Odaya Katıl (Katılımcı): EMQX (Part_A) ve HiveMQ (Part_B) kanallarından
   * ayrı parçaları toplayıp bellekte XOR ile birleştirir, Offer'ı çözer ve
   * ürettiği Answer paketini yine XOR ile bölerek her iki broker'a dağıtır.
   * Oda 2 kişiyle kilitliyse gelen şifreli `room-locked-reject` sinyalinde bağlantıyı keser.
   */
  async fetchOfferAndSendAnswer({
    roomCode,
    pin,
    participantId,
    onOfferDecrypted,
    onStatus,
  }) {
    this.canceled = false;
    this.roomLocked = false;
    const localPid = participantId || getCrypto().randomUUID();

    const currentWindow = getUtcTimeWindow(0);
    const windowOffsetMs = Date.now() % (10 * 60 * 1000);
    const candidates = [await deriveSplitTopics(roomCode, pin, currentWindow)];

    if (windowOffsetMs < 240000) {
      candidates.push(await deriveSplitTopics(roomCode, pin, currentWindow - 1));
    } else if (windowOffsetMs > 360000) {
      candidates.push(await deriveSplitTopics(roomCode, pin, currentWindow + 1));
    }

    for (const candidate of candidates) {
      if (isKeyBurned(candidate.topicHash)) {
        throw new Error(
          'Bu Oda Kodu ve Parola kombinasyonu yakıldı ve geçersizdir. Yeni bir oda veya parola seçin.'
        );
      }
    }

    if (typeof onStatus === 'function') {
      onStatus(t('stageMqttConnecting'));
    }

    const { clientA, clientB } = await this._connectDualRelays();
    if (this.canceled) {
      clientA.end(true);
      clientB.end(true);
      throw new Error('Bağlantı iptal edildi.');
    }

    this.clientA = clientA;
    this.clientB = clientB;

    return new Promise((resolve, reject) => {
      let settled = false;
      let creatingAnswer = false;
      let drainingOffers = false;
      let sentAnswer = false;
      let localEcdhPub = '';
      let pendingResolveData = null;
      let seatGrantTimer = null;
      let secondsLeft = JOIN_WAIT_SECONDS;
      const offerParts = new Map();
      const pendingOfferPackets = [];

      const clearSeatGrantTimer = () => {
        if (seatGrantTimer !== null) {
          clearTimeout(seatGrantTimer);
          seatGrantTimer = null;
        }
      };

      const clearOfferParts = () => {
        offerParts.forEach((entry) => {
          if (entry.bodyA) entry.bodyA.fill(0);
          if (entry.bodyB) entry.bodyB.fill(0);
        });
        offerParts.clear();
        while (pendingOfferPackets.length > 0) {
          const item = pendingOfferPackets.shift();
          item?.reconstructed?.fill(0);
        }
      };

      const finishError = (err) => {
        if (settled) return;
        settled = true;
        clearSeatGrantTimer();
        clearOfferParts();
        this.cleanupAndClose(true);
        reject(err);
      };

      const finishGranted = () => {
        if (settled || !pendingResolveData) return;
        settled = true;
        clearSeatGrantTimer();
        clearOfferParts();
        this._clearTimers();
        resolve(pendingResolveData);
      };

      const sendProbes = async () => {
        if (settled || this.canceled || (creatingAnswer && !sentAnswer)) return;
        for (const candidate of candidates) {
          try {
            const { packet } = await encryptHandshakePacket(
              { type: 'join-probe', pid: localPid, answered: sentAnswer, ts: Date.now() },
              candidate.compositeSecret
            );
            if (settled || this.canceled) {
              packet.fill(0);
              return;
            }
            const { partA, partB } = splitPacketXor(packet);
            packet.fill(0);
            clientA.publish(candidate.probeTopicA, partA, { retain: false });
            clientB.publish(candidate.probeTopicB, partB, { retain: false });
            partA.fill(0);
            partB.fill(0);
          } catch {
            // probe şifreleme başarısızsa sonraki adıma geç
          }
        }
      };

      this.countdownTimer = window.setInterval(() => {
        if (settled || this.canceled) return;
        secondsLeft -= 1;
        if (secondsLeft <= 0) {
          finishError(
            new Error('Bu Oda Kodu ve Parola ile aktif oda bulunamadı veya süresi doldu.')
          );
        }
      }, 1000);

      const handleRelayDisconnect = () => {
        if (!settled && !this.canceled) {
          finishError(new Error('Çift röle WebSocket bağlantılarından biri kesildi.'));
        }
      };

      clientA.onCloseCallback = handleRelayDisconnect;
      clientB.onCloseCallback = handleRelayDisconnect;

      if (typeof onStatus === 'function') {
        onStatus(t('stageProbeWaitingOffer'));
      }

      const drainOfferQueue = async () => {
        if (drainingOffers) return;
        drainingOffers = true;
        try {
          while (pendingOfferPackets.length > 0 && !settled && !this.canceled) {
            const item = pendingOfferPackets.shift();
            if (!item) continue;
            const { candidate, reconstructed } = item;

            try {
              const offerHash = await computeKeyHash(reconstructed);
              if (settled || this.canceled) {
                reconstructed.fill(0);
                continue;
              }

              let offerBundle;
              try {
                offerBundle = await decryptHandshakePacket(
                  reconstructed,
                  candidate.compositeSecret
                );
              } catch {
                reconstructed.fill(0);
                continue;
              }
              reconstructed.fill(0);

              if (settled || this.canceled) continue;

              const seatDecision = evaluateRoomSeatDecision({
                localPid,
                localEcdhPub,
                packet: offerBundle,
              });

              if (seatDecision.status === 'rejected') {
                const lockErr = new Error(seatDecision.reason);
                lockErr.isRoomLocked = true;
                finishError(lockErr);
                return;
              }

              if (seatDecision.status === 'granted') {
                if (sentAnswer && pendingResolveData) {
                  finishGranted();
                  return;
                }
                continue;
              }

              if (seatDecision.status === 'ignore' || sentAnswer) {
                continue;
              }

              if (isKeyBurned(offerHash)) {
                finishError(new Error('Bu oturum daveti daha önce yakılmış.'));
                return;
              }

              if (
                !offerBundle ||
                offerBundle.type !== 'offer' ||
                typeof offerBundle.sdp !== 'string'
              ) {
                continue;
              }

              if (
                typeof offerBundle.createdAt === 'number' &&
                Date.now() - offerBundle.createdAt > MAX_OFFER_AGE_MS
              ) {
                continue;
              }

              creatingAnswer = true;
              if (typeof onStatus === 'function') {
                onStatus(t('stageOfferReceivedIce'));
              }

              const answerBundle = await onOfferDecrypted(offerBundle);
              if (settled || this.canceled) return;

              localEcdhPub = String(answerBundle.ecdhPub || '');
              const enrichedAnswer = {
                ...answerBundle,
                participantId: localPid,
              };

              const { packet: answerPacket, sessionNonce: answerNonce } =
                await encryptHandshakePacket(enrichedAnswer, candidate.compositeSecret);
              if (settled || this.canceled) {
                answerPacket.fill(0);
                return;
              }

              const answerHash = await computeKeyHash(answerPacket);
              const { partA: answerPartA, partB: answerPartB } = splitPacketXor(answerPacket);
              answerPacket.fill(0);

              if (settled || this.canceled) {
                answerPartA.fill(0);
                answerPartB.fill(0);
                return;
              }

              sentAnswer = true;
              creatingAnswer = false;
              pendingResolveData = {
                hostParticipantId: String(offerBundle.participantId || offerBundle.ecdhPub || ''),
                compositeSecret: candidate.compositeSecret,
                offerNonce: offerBundle.sessionNonce || '',
                answerNonce,
                topicHash: candidate.topicHash,
                offerHash,
                answerHash,
              };

              clientA.publish(candidate.answerTopicA, answerPartA, { retain: false });
              clientB.publish(candidate.answerTopicB, answerPartB, { retain: false });
              answerPartA.fill(0);
              answerPartB.fill(0);

              if (typeof onStatus === 'function') {
                onStatus(t('stageAnswerSentWaitingGrant'));
              }

              void sendProbes();
              if (this.probeTimer !== null) {
                clearInterval(this.probeTimer);
              }
              this.probeTimer = window.setInterval(() => {
                void sendProbes();
              }, SEAT_GRANT_PROBE_INTERVAL_MS);

              clearSeatGrantTimer();
              seatGrantTimer = window.setTimeout(() => {
                if (!settled && !this.canceled) {
                  const lockErr = new Error(
                    '[ERİŞİM ENGELLENDİ] Oda sahibi bu koltuğu onaylamadı veya oda 2 kişiyle kilitli.'
                  );
                  lockErr.isRoomLocked = true;
                  finishError(lockErr);
                }
              }, SEAT_GRANT_TIMEOUT_MS);
            } catch (error) {
              creatingAnswer = false;
              finishError(error);
              return;
            }
          }
        } finally {
          drainingOffers = false;
          if (pendingOfferPackets.length > 0 && !settled && !this.canceled) {
            void drainOfferQueue();
          }
        }
      };

      const tryProcessOfferPart = (candidate, rawPayload, expectedPartType) => {
        if (settled || this.canceled || !rawPayload || rawPayload.length === 0) {
          return;
        }

        let parsed;
        try {
          parsed = parseSplitPart(rawPayload);
        } catch {
          return;
        }

        if (parsed.partType !== expectedPartType) {
          return;
        }

        const partKey = `${candidate.topicHash}:${parsed.splitIdHex}`;
        const entry = setBoundedSplitPart(
          offerParts,
          partKey,
          expectedPartType,
          parsed.body
        );

        if (!entry.bodyA || !entry.bodyB) {
          return;
        }

        offerParts.delete(partKey);
        try {
          const reconstructed = reconstructPacketXor(entry.bodyA, entry.bodyB);
          entry.bodyA.fill(0);
          entry.bodyB.fill(0);
          if (pendingOfferPackets.length < 16) {
            pendingOfferPackets.push({ candidate, reconstructed });
            void drainOfferQueue();
          } else {
            reconstructed.fill(0);
          }
        } catch {
          entry.bodyA.fill(0);
          entry.bodyB.fill(0);
        }
      };

      const subPromises = [];
      for (const candidate of candidates) {
        subPromises.push(
          clientA.subscribe(candidate.offerTopicA, (payloadBytes) => {
            tryProcessOfferPart(candidate, payloadBytes, 1);
          }),
          clientB.subscribe(candidate.offerTopicB, (payloadBytes) => {
            tryProcessOfferPart(candidate, payloadBytes, 2);
          })
        );
      }

      void Promise.all(subPromises).then(() => {
        if (settled || this.canceled) return;
        if (typeof onStatus === 'function') {
          onStatus(t('stageProbeWaitingOffer'));
        }
        void sendProbes();
        if (this.probeTimer === null) {
          this.probeTimer = window.setInterval(() => {
            void sendProbes();
          }, JOIN_PROBE_INTERVAL_MS);
        }
      });
    });
  }

  /**
   * P2P WebRTC tüneli kapandığında veya iptal edildiğinde tüm zamanlayıcıları
   * temizler ve her iki MQTT istemcisini de tamamen kapatır: client.end(true).
   */
  cleanupAndClose(force = true) {
    this.canceled = true;
    this.roomLocked = false;
    this.watchdogTopics = null;
    this.watchdogExtraTopics = null;
    this.watchdogRoomCode = '';
    this.watchdogPin = '';
    this.onIntrusionAttempt = null;
    this.hostParticipantId = '';
    this.lockedPeerParticipantId = '';
    this.lockedPeerEcdhPub = '';
    this._clearTimers();

    if (this.extraWatchdogReassembler) {
      this.extraWatchdogReassembler.clear();
      this.extraWatchdogReassembler = null;
    }

    this.pendingClients.forEach((pending) => {
      try {
        pending.end(true);
      } catch {
        // ignore close errors
      }
    });
    this.pendingClients.clear();

    if (this.clientA) {
      this.clientA.end(force);
      this.clientA = null;
    }

    if (this.clientB) {
      this.clientB.end(force);
      this.clientB = null;
    }
  }
}
