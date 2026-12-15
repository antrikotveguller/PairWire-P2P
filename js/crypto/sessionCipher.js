import { MAX_SKIP, hmacChainRatchetStep, zeroizeBuffer } from './ecdhRatchet.js';

export { MAX_SKIP };

const IV_LENGTH = 12;
const PADDING_BLOCK_SIZE = 512;
const ISO_DELIMITER = 0x80;
const MAX_STORED_SKIPPED_KEYS = MAX_SKIP * 3;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function getCrypto() {
  const cryptoObj = globalThis.crypto || globalThis.window?.crypto;
  if (!cryptoObj || !cryptoObj.subtle || !cryptoObj.getRandomValues) {
    throw new Error('Web Crypto API kullanılabilir değil.');
  }
  return cryptoObj;
}

function bytesToBase64(bytes) {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode.apply(null, Array.from(slice));
  }
  return btoa(binary);
}

function base64ToBytes(base64) {
  if (typeof base64 !== 'string' || base64.length === 0 || base64.length % 4 === 1) {
    throw new Error('Şifreli mesaj Base64 verisi geçersiz.');
  }
  let binary;
  try {
    binary = atob(base64);
  } catch {
    throw new Error('Şifreli mesaj Base64 biçimi bozuk.');
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function normalizeRole(role) {
  return role === 'initiator' || role === 'responder' ? role : null;
}

function getExpectedPeerRole(role) {
  if (role === 'initiator') return 'responder';
  if (role === 'responder') return 'initiator';
  return null;
}

function buildAadBytes(meta = {}) {
  const normalized = {
    id: typeof meta.id === 'string' ? meta.id : '',
    timestamp: typeof meta.timestamp === 'number' ? meta.timestamp : 0,
    ttlMs: typeof meta.ttlMs === 'number' ? meta.ttlMs : 0,
    keyId: typeof meta.keyId === 'string' ? meta.keyId : 'initial',
    n: typeof meta.n === 'number' && Number.isInteger(meta.n) && meta.n >= 0 ? meta.n : 0,
    pn: typeof meta.pn === 'number' && Number.isInteger(meta.pn) && meta.pn >= 0 ? meta.pn : 0,
  };
  if (meta.senderRole === 'initiator' || meta.senderRole === 'responder') {
    normalized.senderRole = meta.senderRole;
  }
  return textEncoder.encode(JSON.stringify(normalized));
}

async function deriveInitialChainSeed(aesKey, keyId) {
  const cryptoObj = getCrypto();
  if (!aesKey || aesKey.extractable !== true) {
    throw new Error('Tek kullanımlık zincir tohumu olmadan dışa aktarılamayan dönem anahtarı kullanılamaz.');
  }
  const rawKey = new Uint8Array(await cryptoObj.subtle.exportKey('raw', aesKey));
  try {
    const ikm = await cryptoObj.subtle.importKey('raw', rawKey, 'HKDF', false, ['deriveBits']);
    const seed = new Uint8Array(
      await cryptoObj.subtle.deriveBits(
        {
          name: 'HKDF',
          hash: 'SHA-256',
          salt: textEncoder.encode(`PairWire-ChainSeed-${keyId}`),
          info: textEncoder.encode('PairWire-Symmetric-Ratchet-v1'),
        },
        ikm,
        256
      )
    );
    return seed;
  } finally {
    zeroizeBuffer(rawKey);
  }
}

async function deriveDirectionalChains(seedBytes, role, keyId) {
  const normalizedRole = normalizeRole(role);
  if (!normalizedRole) {
    return {
      sendChainKey: new Uint8Array(seedBytes),
      recvChainKey: new Uint8Array(seedBytes),
    };
  }

  const cryptoObj = getCrypto();
  const ikm = await cryptoObj.subtle.importKey('raw', seedBytes, 'HKDF', false, ['deriveBits']);
  const salt = textEncoder.encode(`PairWire-Directional-Salt-v2:${keyId}`);
  const [initToRespBits, respToInitBits] = await Promise.all([
    cryptoObj.subtle.deriveBits(
      {
        name: 'HKDF',
        hash: 'SHA-256',
        salt,
        info: textEncoder.encode('PairWire-Chain-InitToResp-v2'),
      },
      ikm,
      256
    ),
    cryptoObj.subtle.deriveBits(
      {
        name: 'HKDF',
        hash: 'SHA-256',
        salt,
        info: textEncoder.encode('PairWire-Chain-RespToInit-v2'),
      },
      ikm,
      256
    ),
  ]);

  const initToResp = new Uint8Array(initToRespBits);
  const respToInit = new Uint8Array(respToInitBits);
  return normalizedRole === 'initiator'
    ? { sendChainKey: initToResp, recvChainKey: respToInit }
    : { sendChainKey: respToInit, recvChainKey: initToResp };
}

/**
 * ISO/IEC 7816-4 (0x80 işaretçisi) + kriptografik rastgele bayt dolgusu ile
 * düz metni sabit 512 Byte (veya 512 Byte'ın katları) boyutuna tamamlar.
 * Biçim: [4B msgLen | UTF-8 msg | 0x80 | CSPRNG rastgele dolgu...]
 */
function padMessage512(plaintext) {
  const cryptoObj = getCrypto();
  const msgBytes = textEncoder.encode(plaintext);
  const minLength = 4 + msgBytes.length + 1;
  const targetLength = Math.max(
    PADDING_BLOCK_SIZE,
    Math.ceil(minLength / PADDING_BLOCK_SIZE) * PADDING_BLOCK_SIZE
  );

  const padded = new Uint8Array(targetLength);
  new DataView(padded.buffer).setUint32(0, msgBytes.length, false);
  padded.set(msgBytes, 4);
  padded[4 + msgBytes.length] = ISO_DELIMITER;

  const tailOffset = 4 + msgBytes.length + 1;
  if (tailOffset < targetLength) {
    const tailView = padded.subarray(tailOffset);
    cryptoObj.getRandomValues(tailView);
  }

  zeroizeBuffer(msgBytes);
  return padded;
}

/**
 * 512 Byte ISO/IEC 7816-4 + rastgele dolguyu doğrular, temizler ve belleği sıfırlar.
 */
function unpadMessage512(padded) {
  try {
    if (
      !(padded instanceof Uint8Array) ||
      padded.byteLength < PADDING_BLOCK_SIZE ||
      padded.byteLength % PADDING_BLOCK_SIZE !== 0
    ) {
      throw new Error('Dolgulu paket boyutu geçersiz.');
    }

    const msgLen = new DataView(padded.buffer, padded.byteOffset, padded.byteLength).getUint32(
      0,
      false
    );
    if (4 + msgLen >= padded.byteLength || padded[4 + msgLen] !== ISO_DELIMITER) {
      throw new Error('ISO/IEC 7816-4 dolgu işaretçisi doğrulanamadı.');
    }

    const msgSlice = padded.slice(4, 4 + msgLen);
    const decoded = textDecoder.decode(msgSlice);
    zeroizeBuffer(msgSlice);
    return decoded;
  } finally {
    zeroizeBuffer(padded);
  }
}

/**
 * ECDH P-384 + HKDF Root Ratchet + HMAC-SHA256 Symmetric Chain Ratchet (yönlü
 * gönderici/alıcı zincirleri, tek kullanımlık mesaj anahtarları, MAX_SKIP=100 sıra dışı
 * teslimat ve anında RAM sıfırlama) + sabit 512 Byte ISO/IEC 7816-4 trafik dolgulama.
 */
export class SessionCipher {
  constructor(role = null) {
    this.role = normalizeRole(role);
    this.keys = new Map();
    this.keyOrder = [];
    this.activeKeyId = null;
    this.chains = new Map();
    this.skippedMessageKeys = new Map();
    this.prevSendCount = 0;
  }

  setRole(role) {
    this.role = normalizeRole(role);
  }

  getRole() {
    return this.role;
  }

  _clearEpochChain(keyId) {
    const entry = this.chains.get(keyId);
    if (entry) {
      zeroizeBuffer(entry.rawSeed);
      zeroizeBuffer(entry.sendChainKey);
      zeroizeBuffer(entry.recvChainKey);
      entry.consumedRecv.clear();
      this.chains.delete(keyId);
    }

    const prefix = `${keyId}:`;
    for (const [cacheKey, buf] of this.skippedMessageKeys.entries()) {
      if (cacheKey.startsWith(prefix)) {
        zeroizeBuffer(buf);
        this.skippedMessageKeys.delete(cacheKey);
      }
    }
  }

  _pruneConsumedRecv(epoch) {
    if (epoch.consumedRecv.size <= MAX_SKIP * 4) return;
    const nextFloor = Math.max(epoch.consumedFloor, epoch.recvCounter - MAX_STORED_SKIPPED_KEYS);
    if (nextFloor <= epoch.consumedFloor) return;
    epoch.consumedFloor = nextFloor;
    for (const n of epoch.consumedRecv) {
      if (n < nextFloor) {
        epoch.consumedRecv.delete(n);
      }
    }
  }

  async _ensureEpochChain(keyId) {
    let entry = this.chains.get(keyId);
    if (entry && entry.sendChainKey && entry.recvChainKey) {
      return entry;
    }

    if (entry && entry.seedPromise) {
      await entry.seedPromise;
      return this.chains.get(keyId);
    }

    const aesKey = this.keys.get(keyId);
    if (!aesKey) {
      throw new Error(`Anahtar dönemi (${keyId}) bulunamadı veya imha edildi.`);
    }

    if (!entry) {
      entry = {
        rawSeed: null,
        sendChainKey: null,
        recvChainKey: null,
        sendCounter: 0,
        recvCounter: 0,
        consumedFloor: 0,
        consumedRecv: new Set(),
        seedPromise: null,
      };
      this.chains.set(keyId, entry);
    }

    entry.seedPromise = (async () => {
      let seed = entry.rawSeed ? new Uint8Array(entry.rawSeed) : null;
      if (entry.rawSeed) {
        zeroizeBuffer(entry.rawSeed);
        entry.rawSeed = null;
      }
      if (!seed) {
        seed = await deriveInitialChainSeed(aesKey, keyId);
      }
      try {
        const { sendChainKey, recvChainKey } = await deriveDirectionalChains(
          seed,
          this.role,
          keyId
        );
        entry.sendChainKey = sendChainKey;
        entry.recvChainKey = recvChainKey;
      } finally {
        zeroizeBuffer(seed);
        entry.seedPromise = null;
      }
    })();

    try {
      await entry.seedPromise;
      return entry;
    } catch (err) {
      this._clearEpochChain(keyId);
      throw err;
    }
  }

  _evictSkippedOverflow() {
    while (this.skippedMessageKeys.size > MAX_STORED_SKIPPED_KEYS) {
      const oldestKey = this.skippedMessageKeys.keys().next().value;
      const oldestBuf = this.skippedMessageKeys.get(oldestKey);
      zeroizeBuffer(oldestBuf);
      this.skippedMessageKeys.delete(oldestKey);
    }
  }

  setInitialKey(aesKey, chainKeyBytes = null, options = {}) {
    const nextRole =
      options && Object.prototype.hasOwnProperty.call(options, 'role')
        ? normalizeRole(options.role)
        : this.role;
    this.destroy();
    this.role = nextRole;
    this.keys.set('initial', aesKey);
    this.keyOrder.push('initial');
    this.activeKeyId = 'initial';
    if (chainKeyBytes instanceof Uint8Array && chainKeyBytes.byteLength === 32) {
      const hasRole = Boolean(this.role);
      this.chains.set('initial', {
        rawSeed: hasRole ? new Uint8Array(chainKeyBytes) : null,
        sendChainKey: hasRole ? null : new Uint8Array(chainKeyBytes),
        recvChainKey: hasRole ? null : new Uint8Array(chainKeyBytes),
        sendCounter: 0,
        recvCounter: 0,
        consumedFloor: 0,
        consumedRecv: new Set(),
        seedPromise: null,
      });
    }
  }

  registerRatchetKey(keyId, aesKey, activate = true, chainKeyBytes = null, options = {}) {
    if (!keyId || !aesKey) return;
    if (options && Object.prototype.hasOwnProperty.call(options, 'role')) {
      this.role = normalizeRole(options.role);
    }
    if (!this.keys.has(keyId)) {
      this.keyOrder.push(keyId);
    }
    this.keys.set(keyId, aesKey);

    if (chainKeyBytes instanceof Uint8Array && chainKeyBytes.byteLength === 32) {
      this._clearEpochChain(keyId);
      const hasRole = Boolean(this.role);
      this.chains.set(keyId, {
        rawSeed: hasRole ? new Uint8Array(chainKeyBytes) : null,
        sendChainKey: hasRole ? null : new Uint8Array(chainKeyBytes),
        recvChainKey: hasRole ? null : new Uint8Array(chainKeyBytes),
        sendCounter: 0,
        recvCounter: 0,
        consumedFloor: 0,
        consumedRecv: new Set(),
        seedPromise: null,
      });
    }

    if (activate) {
      const prevChain = this.activeKeyId ? this.chains.get(this.activeKeyId) : null;
      this.prevSendCount = prevChain ? prevChain.sendCounter : 0;
      this.activeKeyId = keyId;
    }

    // Perfect Forward Secrecy: En fazla son 3 dönem anahtarını geçici tut, eskileri sıfırla
    if (this.keyOrder.length > 3) {
      const nextOrder = [];
      for (let i = 0; i < this.keyOrder.length; i += 1) {
        const id = this.keyOrder[i];
        const remainingSlots = this.keyOrder.length - i;
        if (id === this.activeKeyId || remainingSlots <= 3) {
          nextOrder.push(id);
        } else {
          this.keys.delete(id);
          this._clearEpochChain(id);
        }
      }
      this.keyOrder = nextOrder;
    }
  }

  activateKey(keyId) {
    if (this.keys.has(keyId)) {
      const prevChain = this.activeKeyId ? this.chains.get(this.activeKeyId) : null;
      this.prevSendCount = prevChain ? prevChain.sendCounter : 0;
      this.activeKeyId = keyId;
    }
  }

  isReady() {
    return Boolean(this.activeKeyId && this.keys.has(this.activeKeyId));
  }

  /**
   * Tek kullanımlık HMAC-SHA256 zincir mesaj anahtarı ile mesajı şifreler ve kullanım
   * sonrasında ham mesaj anahtarını ve eski zincir anahtarını anında sıfırlar.
   * @param {string} plaintext
   * @param {{ id?: string, timestamp?: number, ttlMs?: number }} [meta]
   * @returns {Promise<{ keyId: string, n: number, pn: number, iv: string, ct: string }>}
   */
  async encryptMessage(plaintext, meta = {}) {
    const cryptoObj = getCrypto();
    const keyId = this.activeKeyId;
    const baseAesKey = keyId ? this.keys.get(keyId) : null;
    if (!baseAesKey) {
      throw new Error('ECDH P-384 sohbet oturum anahtarı henüz hazır değil.');
    }

    const epoch = await this._ensureEpochChain(keyId);
    const n = epoch.sendCounter;
    const pn = this.prevSendCount;
    epoch.sendCounter += 1;

    const { messageKeyBytes, nextChainKeyBytes } = await hmacChainRatchetStep(epoch.sendChainKey);
    zeroizeBuffer(epoch.sendChainKey);
    epoch.sendChainKey = nextChainKeyBytes;

    const paddedPlaintext = padMessage512(plaintext);
    const iv = cryptoObj.getRandomValues(new Uint8Array(IV_LENGTH));
    const aad = buildAadBytes({
      ...meta,
      keyId,
      n,
      pn,
      senderRole: this.role,
    });

    try {
      const oneTimeAesKey = await cryptoObj.subtle.importKey(
        'raw',
        messageKeyBytes,
        { name: 'AES-GCM', length: 256 },
        false,
        ['encrypt']
      );

      const encrypted = await cryptoObj.subtle.encrypt(
        {
          name: 'AES-GCM',
          iv,
          additionalData: aad,
        },
        oneTimeAesKey,
        paddedPlaintext
      );

      return {
        keyId,
        n,
        pn,
        iv: bytesToBase64(iv),
        ct: bytesToBase64(new Uint8Array(encrypted)),
      };
    } finally {
      zeroizeBuffer(messageKeyBytes);
      zeroizeBuffer(paddedPlaintext);
      zeroizeBuffer(iv);
      zeroizeBuffer(aad);
    }
  }

  /**
   * Tek kullanımlık mesaj anahtarıyla (ve MAX_SKIP=100 sıra dışı önbelleğiyle) mesajı çözer;
   * kullanılan tek kullanımlık mesaj anahtarı silinir ve sıfırlanır (replay/reflection engellenir).
   * @param {string} ivBase64
   * @param {string} ctBase64
   * @param {{ id?: string, timestamp?: number, ttlMs?: number, keyId?: string, n?: number, pn?: number }} [meta]
   * @returns {Promise<string>}
   */
  async decryptMessage(ivBase64, ctBase64, meta = {}) {
    const cryptoObj = getCrypto();
    const keyId = typeof meta.keyId === 'string' && meta.keyId ? meta.keyId : 'initial';
    const baseAesKey = this.keys.get(keyId);
    if (!baseAesKey) {
      throw new Error(`Anahtar dönemi (${keyId}) bulunamadı veya imha edildi.`);
    }

    const epoch = await this._ensureEpochChain(keyId);
    const hasExplicitCounter = typeof meta.n === 'number' && Number.isInteger(meta.n) && meta.n >= 0;
    const targetN = hasExplicitCounter ? meta.n : epoch.recvCounter;

    const targetPn =
      typeof meta.pn === 'number' && Number.isInteger(meta.pn) && meta.pn >= 0 ? meta.pn : 0;

    if (targetN < epoch.consumedFloor || epoch.consumedRecv.has(targetN)) {
      throw new Error('Tek kullanımlık mesaj anahtarı zaten kullanıldı (replay engellendi).');
    }

    const iv = base64ToBytes(ivBase64);
    const ct = base64ToBytes(ctBase64);
    const aad = buildAadBytes({
      ...meta,
      keyId,
      n: targetN,
      pn: targetPn,
      senderRole: getExpectedPeerRole(this.role),
    });

    let messageKeyBytes = null;
    let consumedFromSkipCache = false;
    const skipCacheKey = `${keyId}:${targetN}`;

    try {
      if (iv.byteLength !== IV_LENGTH || ct.byteLength < PADDING_BLOCK_SIZE + 16) {
        throw new Error('Şifreli mesaj paketi geçersiz veya dolgu bozuk.');
      }

      if (targetN < epoch.recvCounter) {
        const cached = this.skippedMessageKeys.get(skipCacheKey);
        if (!cached) {
          throw new Error('Atlanan tek kullanımlık mesaj anahtarı bulunamadı veya imha edildi.');
        }
        messageKeyBytes = cached;
        consumedFromSkipCache = true;
      } else {
        const skipDelta = targetN - epoch.recvCounter;
        if (skipDelta > MAX_SKIP) {
          throw new Error(`Sıra dışı atlanan mesaj sınırı (MAX_SKIP = ${MAX_SKIP}) aşıldı.`);
        }

        // Ara sayaçlardaki mesaj anahtarlarını türet; yalnızca kimlik doğrulama başarılıysa önbelleğe yaz
        let tempCounter = epoch.recvCounter;
        let tempChain = new Uint8Array(epoch.recvChainKey);
        const pendingSkipped = [];

        try {
          while (tempCounter < targetN) {
            const step = await hmacChainRatchetStep(tempChain);
            zeroizeBuffer(tempChain);
            tempChain = step.nextChainKeyBytes;
            pendingSkipped.push({
              cacheKey: `${keyId}:${tempCounter}`,
              messageKeyBytes: step.messageKeyBytes,
            });
            tempCounter += 1;
          }

          const targetStep = await hmacChainRatchetStep(tempChain);
          zeroizeBuffer(tempChain);
          tempChain = targetStep.nextChainKeyBytes;
          messageKeyBytes = targetStep.messageKeyBytes;

          const oneTimeAesKey = await cryptoObj.subtle.importKey(
            'raw',
            messageKeyBytes,
            { name: 'AES-GCM', length: 256 },
            false,
            ['decrypt']
          );

          const decrypted = await cryptoObj.subtle.decrypt(
            {
              name: 'AES-GCM',
              iv,
              additionalData: aad,
            },
            oneTimeAesKey,
            ct
          );

          // Doğrulama başarılı olduktan sonra atlanan anahtarları sakla ve alıcı zincirini ilerlet
          for (const item of pendingSkipped) {
            this.skippedMessageKeys.set(item.cacheKey, item.messageKeyBytes);
            this._evictSkippedOverflow();
          }
          zeroizeBuffer(epoch.recvChainKey);
          epoch.recvChainKey = tempChain;
          epoch.recvCounter = targetN + 1;
          epoch.consumedRecv.add(targetN);
          this._pruneConsumedRecv(epoch);
          return unpadMessage512(new Uint8Array(decrypted));
        } catch (err) {
          for (const item of pendingSkipped) {
            zeroizeBuffer(item.messageKeyBytes);
          }
          zeroizeBuffer(tempChain);
          throw err;
        }
      }

      // Skip cache'ten gelen tek kullanımlık anahtar ile çözme:
      const oneTimeAesKey = await cryptoObj.subtle.importKey(
        'raw',
        messageKeyBytes,
        { name: 'AES-GCM', length: 256 },
        false,
        ['decrypt']
      );

      const decrypted = await cryptoObj.subtle.decrypt(
        {
          name: 'AES-GCM',
          iv,
          additionalData: aad,
        },
        oneTimeAesKey,
        ct
      );

      this.skippedMessageKeys.delete(skipCacheKey);
      epoch.consumedRecv.add(targetN);
      this._pruneConsumedRecv(epoch);
      return unpadMessage512(new Uint8Array(decrypted));
    } finally {
      if (messageKeyBytes && !consumedFromSkipCache) {
        zeroizeBuffer(messageKeyBytes);
      } else if (messageKeyBytes && consumedFromSkipCache && !this.skippedMessageKeys.has(skipCacheKey)) {
        zeroizeBuffer(messageKeyBytes);
      }
      zeroizeBuffer(iv);
      zeroizeBuffer(ct);
      zeroizeBuffer(aad);
    }
  }

  /**
   * PNG LSB Steganografi gibi ikili yükleri aktif ECDH P-384 AES-256-GCM anahtarıyla şifreler.
   */
  async encryptBinary(plainBytes, aadLabel = 'kriptohat-lsb-v1') {
    const cryptoObj = getCrypto();
    if (!(plainBytes instanceof Uint8Array) || plainBytes.byteLength === 0) {
      throw new Error('Şifrelenecek ikili veri geçersiz veya boş.');
    }

    const keyId = this.activeKeyId;
    const aesKey = keyId ? this.keys.get(keyId) : null;
    if (!aesKey) {
      throw new Error('ECDH P-384 sohbet oturum anahtarı henüz hazır değil.');
    }

    const iv = cryptoObj.getRandomValues(new Uint8Array(IV_LENGTH));
    const aad = textEncoder.encode(`${aadLabel}:${keyId}`);

    try {
      const encrypted = await cryptoObj.subtle.encrypt(
        {
          name: 'AES-GCM',
          iv,
          additionalData: aad,
        },
        aesKey,
        plainBytes
      );

      return {
        keyId,
        iv: new Uint8Array(iv),
        ct: new Uint8Array(encrypted),
      };
    } finally {
      zeroizeBuffer(iv);
      zeroizeBuffer(aad);
    }
  }

  /**
   * Şifreli ikili PNG LSB yükünü ilgili ECDH dönem anahtarıyla çözer.
   */
  async decryptBinary(ivBytes, ctBytes, meta = {}) {
    const cryptoObj = getCrypto();
    const keyId = typeof meta.keyId === 'string' && meta.keyId ? meta.keyId : 'initial';
    const aadLabel = typeof meta.aadLabel === 'string' && meta.aadLabel ? meta.aadLabel : 'kriptohat-lsb-v1';
    const aesKey = this.keys.get(keyId);
    if (!aesKey) {
      throw new Error(`Anahtar dönemi (${keyId}) bulunamadı veya imha edildi.`);
    }

    if (!(ivBytes instanceof Uint8Array) || ivBytes.byteLength !== IV_LENGTH) {
      throw new Error('Şifreli steganografi IV verisi geçersiz.');
    }
    if (!(ctBytes instanceof Uint8Array) || ctBytes.byteLength < 17) {
      throw new Error('Şifreli steganografi yükü bozuk veya eksik.');
    }

    const aad = textEncoder.encode(`${aadLabel}:${keyId}`);
    try {
      const decrypted = await cryptoObj.subtle.decrypt(
        {
          name: 'AES-GCM',
          iv: ivBytes,
          additionalData: aad,
        },
        aesKey,
        ctBytes
      );
      return new Uint8Array(decrypted);
    } finally {
      zeroizeBuffer(aad);
    }
  }

  destroy() {
    this.keys.clear();
    this.keyOrder = [];
    this.activeKeyId = null;
    this.prevSendCount = 0;

    for (const entry of this.chains.values()) {
      zeroizeBuffer(entry.rawSeed);
      zeroizeBuffer(entry.sendChainKey);
      zeroizeBuffer(entry.recvChainKey);
      entry.consumedRecv.clear();
    }
    this.chains.clear();

    for (const skippedBuf of this.skippedMessageKeys.values()) {
      zeroizeBuffer(skippedBuf);
    }
    this.skippedMessageKeys.clear();
  }
}
