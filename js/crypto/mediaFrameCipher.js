const MAGIC_FOOTER = new Uint8Array([0x50, 0x57, 0x45, 0x32]); // "PWE2"
const IV_LENGTH = 12;
const SENDER_SALT_LENGTH = 4;
const COUNTER_LENGTH = 8;
const GCM_TAG_LENGTH = 16;
const FOOTER_TOTAL_LENGTH = IV_LENGTH + MAGIC_FOOTER.length; // 16 byte

const textEncoder = new TextEncoder();

function getCrypto() {
  const cryptoObj = globalThis.crypto || globalThis.window?.crypto;
  if (!cryptoObj || !cryptoObj.subtle || !cryptoObj.getRandomValues) {
    throw new Error('Medya kare şifreleme için Web Crypto API gerekli.');
  }
  return cryptoObj;
}

export function zeroizeMediaBytes(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0) return;
  const cryptoObj = globalThis.crypto || globalThis.window?.crypto;
  if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
    cryptoObj.getRandomValues(bytes);
  }
  bytes.fill(0);
}

/**
 * Oturum rootKey baytlarından HKDF-SHA256 ile ayrı 256-bit medya çerçeve (frame) şifreleme
 * anahtarı türetir. Metin sohbet anahtarlarıyla alan ayrımı (domain separation) sağlar.
 * @param {Uint8Array} rootKeyBytes
 * @param {string} [epochLabel]
 * @returns {Promise<Uint8Array>}
 */
export async function deriveMediaFrameKeyBytes(rootKeyBytes, epochLabel = 'epoch-0') {
  const cryptoObj = getCrypto();
  if (!(rootKeyBytes instanceof Uint8Array) || rootKeyBytes.byteLength < 16) {
    throw new Error('Medya E2EE anahtarı türetmek için geçerli rootKey gerekli.');
  }

  const ikm = await cryptoObj.subtle.importKey('raw', rootKeyBytes, 'HKDF', false, ['deriveBits']);
  const derived = await cryptoObj.subtle.deriveBits(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: textEncoder.encode('PairWire-Media-Frame-Salt-v1'),
      info: textEncoder.encode(`PairWire-Media-E2EE-v1:${String(epochLabel)}`),
    },
    ikm,
    256
  );
  return new Uint8Array(derived);
}

function bytesToHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * WebRTC Insertable Streams / RTCRtpScriptTransform için kare bazlı (frame-by-frame)
 * AES-256-GCM şifreleyici ve çözücü. Şifrelenmemiş RTP/kodek başlığını AAD ile korur.
 */
export class MediaFrameCipher {
  constructor() {
    this.aesKey = null;
    this.rawKeyBytes = null;
    this.prevAesKey = null;
    this.prevRawKeyBytes = null;
    this.senderSalt = getCrypto().getRandomValues(new Uint8Array(SENDER_SALT_LENGTH));
    this.localSenderSaltHex = bytesToHex(this.senderSalt);
    this.prevSenderSaltHex = '';
    this.sendCounter = 0n;
    this.seenCurrentBySender = new Map();
    this.seenPrevBySender = new Map();
  }

  isReady() {
    return Boolean(this.aesKey);
  }

  async setKeyBytes(keyBytes) {
    const cryptoObj = getCrypto();
    if (!(keyBytes instanceof Uint8Array) || keyBytes.byteLength !== 32) {
      throw new Error('Medya kare anahtarı tam 32 bayt olmalıdır.');
    }

    const nextRaw = new Uint8Array(keyBytes);
    const nextAesKey = await cryptoObj.subtle.importKey(
      'raw',
      nextRaw,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );

    if (this.prevRawKeyBytes) {
      zeroizeMediaBytes(this.prevRawKeyBytes);
    }
    this.prevRawKeyBytes = this.rawKeyBytes;
    this.prevAesKey = this.aesKey;
    this.prevSenderSaltHex = this.localSenderSaltHex;

    this.rawKeyBytes = nextRaw;
    this.aesKey = nextAesKey;
    this.senderSalt = cryptoObj.getRandomValues(new Uint8Array(SENDER_SALT_LENGTH));
    this.localSenderSaltHex = bytesToHex(this.senderSalt);
    this.sendCounter = 0n;
    this.seenPrevBySender = this.seenCurrentBySender;
    this.seenCurrentBySender = new Map();
  }

  /**
   * Kodek/paketleyici uyumluluğu için korunacak şifrelenmemiş başlık bayt sayısını hesaplar.
   * Video keyframe'de 10 bayt, delta frame'de 3 bayt, ses çerçevesinde 1 bayt korunur.
   */
  static computeUnencryptedHeaderLength(byteLength, mediaKind = 'video', frameType = '') {
    if (byteLength <= 2) return 0;
    const requested =
      mediaKind === 'audio' ? 1 : frameType === 'key' ? 10 : 3;
    return Math.min(requested, Math.max(0, byteLength - 1));
  }

  static _buildAad(unencryptedHeader, iv, mediaKind) {
    const kindByte = mediaKind === 'audio' ? 0x01 : 0x02;
    const aad = new Uint8Array(unencryptedHeader.byteLength + iv.byteLength + 1);
    aad.set(unencryptedHeader, 0);
    aad.set(iv, unencryptedHeader.byteLength);
    aad[aad.byteLength - 1] = kindByte;
    return aad;
  }

  static _recordSeenCounter(seenMap, senderHex, counter) {
    let seenSet = seenMap.get(senderHex);
    if (!seenSet) {
      if (seenMap.size >= 16) {
        const oldestSender = seenMap.keys().next().value;
        seenMap.delete(oldestSender);
      }
      seenSet = new Set();
      seenMap.set(senderHex, seenSet);
    }
    seenSet.add(counter);
    if (seenSet.size > 4096) {
      const first = seenSet.values().next().value;
      seenSet.delete(first);
    }
  }

  /**
   * @param {Uint8Array | ArrayBuffer} frameData
   * @param {{ mediaKind?: 'video' | 'audio', frameType?: string, unencryptedBytes?: number }} [meta]
   * @returns {Promise<Uint8Array>}
   */
  async encryptFrame(frameData, meta = {}) {
    const cryptoObj = getCrypto();
    if (!this.aesKey) {
      throw new Error('Medya çerçeve anahtarı hazır değil.');
    }

    const input = frameData instanceof Uint8Array ? frameData : new Uint8Array(frameData);
    const mediaKind = meta.mediaKind === 'audio' ? 'audio' : 'video';
    const headerLen =
      typeof meta.unencryptedBytes === 'number'
        ? Math.min(Math.max(0, meta.unencryptedBytes), input.byteLength)
        : MediaFrameCipher.computeUnencryptedHeaderLength(
            input.byteLength,
            mediaKind,
            meta.frameType || ''
          );

    const unencryptedHeader = input.subarray(0, headerLen);
    const plaintextBody = input.subarray(headerLen);

    const counter = this.sendCounter;
    this.sendCounter += 1n;

    const iv = new Uint8Array(IV_LENGTH);
    iv.set(this.senderSalt, 0);
    new DataView(iv.buffer).setBigUint64(SENDER_SALT_LENGTH, counter, false);

    const aad = MediaFrameCipher._buildAad(unencryptedHeader, iv, mediaKind);

    const encryptedBuf = await cryptoObj.subtle.encrypt(
      {
        name: 'AES-GCM',
        iv,
        additionalData: aad,
      },
      this.aesKey,
      plaintextBody
    );
    const encryptedBody = new Uint8Array(encryptedBuf);

    const out = new Uint8Array(headerLen + encryptedBody.byteLength + FOOTER_TOTAL_LENGTH);
    let offset = 0;
    out.set(unencryptedHeader, offset);
    offset += headerLen;
    out.set(encryptedBody, offset);
    offset += encryptedBody.byteLength;
    out.set(iv, offset);
    offset += IV_LENGTH;
    out.set(MAGIC_FOOTER, offset);

    return out;
  }

  /**
   * @param {Uint8Array | ArrayBuffer} encryptedFrameData
   * @param {{ mediaKind?: 'video' | 'audio', frameType?: string, unencryptedBytes?: number, enforceReplayGuard?: boolean }} [meta]
   * @returns {Promise<Uint8Array>}
   */
  async decryptFrame(encryptedFrameData, meta = {}) {
    const cryptoObj = getCrypto();
    if (!this.aesKey) {
      throw new Error('Medya çerçeve anahtarı hazır değil.');
    }

    const input =
      encryptedFrameData instanceof Uint8Array
        ? encryptedFrameData
        : new Uint8Array(encryptedFrameData);

    const minTotalLen = GCM_TAG_LENGTH + FOOTER_TOTAL_LENGTH;
    if (input.byteLength < minTotalLen) {
      throw new Error('Şifreli medya karesi eksik veya bozuk.');
    }

    const footerStart = input.byteLength - MAGIC_FOOTER.length;
    for (let i = 0; i < MAGIC_FOOTER.length; i += 1) {
      if (input[footerStart + i] !== MAGIC_FOOTER[i]) {
        throw new Error('Medya karesi E2EE imzası doğrulanamadı.');
      }
    }

    const ivStart = footerStart - IV_LENGTH;
    const iv = input.subarray(ivStart, footerStart);
    const mediaKind = meta.mediaKind === 'audio' ? 'audio' : 'video';

    const senderHex = bytesToHex(iv.subarray(0, SENDER_SALT_LENGTH));
    if (
      senderHex === this.localSenderSaltHex ||
      (this.prevSenderSaltHex && senderHex === this.prevSenderSaltHex)
    ) {
      throw new Error('Kendi medya karesinin geri yansıtılması (reflection) reddedildi.');
    }

    const counter = new DataView(iv.buffer, iv.byteOffset, iv.byteLength).getBigUint64(
      SENDER_SALT_LENGTH,
      false
    );
    const replayGuard = meta.enforceReplayGuard !== false;

    // Tahmin edilebilir şifrelenmemiş başlık uzunluğu: göndericiyle birebir aynı kural
    const candidateHeaderLens = [];
    if (typeof meta.unencryptedBytes === 'number') {
      candidateHeaderLens.push(Math.min(Math.max(0, meta.unencryptedBytes), ivStart - GCM_TAG_LENGTH));
    } else {
      const inferredOriginalLen = ivStart - GCM_TAG_LENGTH;
      const primary = MediaFrameCipher.computeUnencryptedHeaderLength(
        inferredOriginalLen,
        mediaKind,
        meta.frameType || ''
      );
      candidateHeaderLens.push(primary);
      // WebRTC alıcısında frameType bilgisi gelmeyebilir; alternatif başlık uzunluklarını AAD ile dene
      if (mediaKind === 'video') {
        for (const alt of [10, 3, 0]) {
          if (!candidateHeaderLens.includes(alt) && alt <= ivStart - GCM_TAG_LENGTH) {
            candidateHeaderLens.push(alt);
          }
        }
      }
    }

    let lastError = null;
    const epochSlots = [
      { key: this.aesKey, seenMap: this.seenCurrentBySender },
      ...(this.prevAesKey ? [{ key: this.prevAesKey, seenMap: this.seenPrevBySender }] : []),
    ];

    for (const slot of epochSlots) {
      if (!slot.key) continue;
      if (replayGuard && slot.seenMap.get(senderHex)?.has(counter)) {
        throw new Error('Tekrarlanan medya karesi (replay) reddedildi.');
      }

      for (const headerLen of candidateHeaderLens) {
        if (headerLen < 0 || headerLen > ivStart - GCM_TAG_LENGTH) continue;
        const unencryptedHeader = input.subarray(0, headerLen);
        const cipherBody = input.subarray(headerLen, ivStart);
        const aad = MediaFrameCipher._buildAad(unencryptedHeader, iv, mediaKind);

        try {
          const plainBuf = await cryptoObj.subtle.decrypt(
            {
              name: 'AES-GCM',
              iv,
              additionalData: aad,
            },
            slot.key,
            cipherBody
          );
          const plainBody = new Uint8Array(plainBuf);

          if (replayGuard) {
            MediaFrameCipher._recordSeenCounter(slot.seenMap, senderHex, counter);
          }

          const out = new Uint8Array(headerLen + plainBody.byteLength);
          out.set(unencryptedHeader, 0);
          out.set(plainBody, headerLen);
          return out;
        } catch (err) {
          lastError = err;
        }
      }
    }

    throw lastError || new Error('Medya karesi şifresi çözülemedi veya kurcalandı.');
  }

  destroy() {
    if (this.rawKeyBytes) {
      zeroizeMediaBytes(this.rawKeyBytes);
      this.rawKeyBytes = null;
    }
    if (this.prevRawKeyBytes) {
      zeroizeMediaBytes(this.prevRawKeyBytes);
      this.prevRawKeyBytes = null;
    }
    this.aesKey = null;
    this.prevAesKey = null;
    this.prevSenderSaltHex = '';
    this.sendCounter = 0n;
    this.seenCurrentBySender.clear();
    this.seenPrevBySender.clear();
  }
}
