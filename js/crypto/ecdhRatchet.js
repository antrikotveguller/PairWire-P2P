import { combineHybridMasterSecret } from './hybridKeyExchange.js';
import { deriveMediaFrameKeyBytes } from './mediaFrameCipher.js';

export const MAX_SKIP = 100;

const textEncoder = new TextEncoder();

function getCrypto() {
  const cryptoObj = globalThis.crypto || globalThis.window?.crypto;
  if (!cryptoObj || !cryptoObj.subtle || !cryptoObj.getRandomValues) {
    throw new Error('Web Crypto API kullanılabilir değil.');
  }
  return cryptoObj;
}

export function zeroizeBuffer(buf) {
  if (!buf) return;
  const view =
    buf instanceof Uint8Array
      ? buf
      : buf instanceof ArrayBuffer
        ? new Uint8Array(buf)
        : null;
  if (!view || view.byteLength === 0) return;

  const cryptoObj = globalThis.crypto || globalThis.window?.crypto;
  if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
    cryptoObj.getRandomValues(view);
  }
  view.fill(0);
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
    throw new Error('ECDH açık anahtar Base64 biçimi geçersiz.');
  }
  let binary;
  try {
    binary = atob(base64);
  } catch {
    throw new Error('ECDH açık anahtarı Base64 çözülemedi.');
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function isValidP384RawPublicKeyBytes(bytes) {
  // Uncompressed NIST P-384 point: 0x04 || X(48B) || Y(48B) = 97 bytes
  return bytes instanceof Uint8Array && bytes.byteLength === 97 && bytes[0] === 0x04;
}

/**
 * Signal Double Ratchet KDF_RK: HKDF-SHA256 kullanarak mevcut rootKey ve yeni ECDH ortak
 * sırrından 32-byte yeni rootKey ile 32-byte zincir anahtarı (chainKey) türetir.
 * @param {Uint8Array} rootKeyBytes
 * @param {Uint8Array} dhOutputBytes
 * @returns {Promise<{ nextRootKey: Uint8Array, nextChainKey: Uint8Array }>}
 */
export async function hkdfRootRatchetStep(rootKeyBytes, dhOutputBytes) {
  const cryptoObj = getCrypto();
  const ikm = await cryptoObj.subtle.importKey('raw', dhOutputBytes, 'HKDF', false, ['deriveBits']);
  const derived = new Uint8Array(
    await cryptoObj.subtle.deriveBits(
      {
        name: 'HKDF',
        hash: 'SHA-256',
        salt: rootKeyBytes,
        info: textEncoder.encode('PairWire-DoubleRatchet-Root-v1'),
      },
      ikm,
      512
    )
  );
  return {
    nextRootKey: derived.slice(0, 32),
    nextChainKey: derived.slice(32, 64),
  };
}

/**
 * Signal Double Ratchet KDF_CK: HMAC-SHA256 kullanarak zincir anahtarını tek yönlü ilerletir.
 * 0x01 etiketiyle tek kullanımlık 32-byte mesaj anahtarı, 0x02 etiketiyle sonraki zincir anahtarı türetilir.
 * @param {Uint8Array} chainKeyBytes
 * @returns {Promise<{ messageKeyBytes: Uint8Array, nextChainKeyBytes: Uint8Array }>}
 */
export async function hmacChainRatchetStep(chainKeyBytes) {
  const cryptoObj = getCrypto();
  const hmacKey = await cryptoObj.subtle.importKey(
    'raw',
    chainKeyBytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );

  const [msgSig, nextChainSig] = await Promise.all([
    cryptoObj.subtle.sign('HMAC', hmacKey, new Uint8Array([0x01])),
    cryptoObj.subtle.sign('HMAC', hmacKey, new Uint8Array([0x02])),
  ]);

  return {
    messageKeyBytes: new Uint8Array(msgSig),
    nextChainKeyBytes: new Uint8Array(nextChainSig),
  };
}

/**
 * ECDH P-384 + HKDF-SHA256 Root Ratchet + HMAC-SHA256 Symmetric Chain Ratchet
 * + RAM Zeroization (Zeroize) modülü.
 */
export class EcdhRatchet {
  constructor() {
    this.localKeyPair = null;
    this.localPubBytes = null;
    this.localPubBase64 = '';
    this.remotePubBase64 = '';
    this.rootKeyBytes = null;
    this.trackedBuffers = [];
    this.ratchetCount = 0;
    this.pendingRatchets = new Map();
    this._ratchetLock = Promise.resolve();
  }

  _withRatchetLock(task) {
    const run = this._ratchetLock.then(task, task);
    this._ratchetLock = run.catch(() => {});
    return run;
  }

  _trackBuffer(uint8) {
    if (uint8 instanceof Uint8Array) {
      this.trackedBuffers.push(uint8);
    }
    return uint8;
  }

  getLocalPublicKeyBase64() {
    return this.localPubBase64;
  }

  getRemotePublicKeyBase64() {
    return this.remotePubBase64;
  }

  getRootKeySnapshot() {
    return this.rootKeyBytes ? new Uint8Array(this.rootKeyBytes) : null;
  }

  /**
   * El sıkışma için geçici ECDH P-384 anahtar çifti üretir ve Base64 açık anahtarı döndürür.
   * @returns {Promise<string>}
   */
  async createEphemeralKeyPair() {
    const cryptoObj = getCrypto();

    const keyPair = await cryptoObj.subtle.generateKey(
      {
        name: 'ECDH',
        namedCurve: 'P-384',
      },
      false,
      ['deriveBits', 'deriveKey']
    );

    const rawPub = new Uint8Array(await cryptoObj.subtle.exportKey('raw', keyPair.publicKey));
    this.localKeyPair = keyPair;
    this.localPubBytes = this._trackBuffer(rawPub);
    this.localPubBase64 = bytesToBase64(rawPub);

    return this.localPubBase64;
  }

  /**
   * Karşı tarafın ECDH P-384 açık anahtarıyla (ve varsa hibrit PQ/CSPRNG katkısıyla)
   * Double Ratchet rootKey + ortak AES-256-GCM oturum anahtarı + Medya E2EE anahtarı türetir.
   * @param {string} peerPubBase64
   * @param {CryptoKeyPair | null} [keyPairOverride]
   * @param {{ hybridSecretBytes?: Uint8Array }} [options]
   * @returns {Promise<{
   *   aesKey: CryptoKey,
   *   sharedKeyBytes: Uint8Array,
   *   rootKeyBytes: Uint8Array,
   *   chainKeyBytes: Uint8Array,
   *   mediaKeyBytes: Uint8Array
   * }>}
   */
  async deriveSharedAesKey(peerPubBase64, keyPairOverride = null, options = {}) {
    const cryptoObj = getCrypto();
    const activePair = keyPairOverride || this.localKeyPair;
    if (!activePair || !activePair.privateKey) {
      throw new Error('Yerel ECDH P-384 özel anahtarı hazır değil.');
    }

    if (!keyPairOverride) {
      this.remotePubBase64 = peerPubBase64;
    }

    const peerPubBytes = this._trackBuffer(base64ToBytes(peerPubBase64));
    if (!isValidP384RawPublicKeyBytes(peerPubBytes)) {
      throw new Error('Karşı tarafın ECDH P-384 açık anahtar noktası geçersiz.');
    }
    const peerPublicKey = await cryptoObj.subtle.importKey(
      'raw',
      peerPubBytes,
      {
        name: 'ECDH',
        namedCurve: 'P-384',
      },
      false,
      []
    );

    // ECDH P-384 ham ortak sırrı (384 bit = 48 bayt)
    const dhBits = new Uint8Array(
      await cryptoObj.subtle.deriveBits(
        {
          name: 'ECDH',
          public: peerPublicKey,
        },
        activePair.privateKey,
        384
      )
    );
    this._trackBuffer(dhBits);

    const hybridSecret = options?.hybridSecretBytes;
    const ikmMaterial =
      hybridSecret instanceof Uint8Array && hybridSecret.byteLength > 0
        ? await combineHybridMasterSecret(dhBits, hybridSecret)
        : dhBits;
    if (ikmMaterial !== dhBits) {
      this._trackBuffer(ikmMaterial);
    }

    const activeSalt =
      this.rootKeyBytes instanceof Uint8Array && this.rootKeyBytes.byteLength === 32
        ? this.rootKeyBytes
        : textEncoder.encode('PairWire-Initial-Root-Salt-v1');

    const { nextRootKey, nextChainKey } = await hkdfRootRatchetStep(activeSalt, ikmMaterial);

    if (this.rootKeyBytes) {
      zeroizeBuffer(this.rootKeyBytes);
    }
    this.rootKeyBytes = this._trackBuffer(new Uint8Array(nextRootKey));

    // Oturum mesaj anahtarı türetimi (geriye dönük uyumluluk + SAS için 32 bayt)
    const sessionKeyMaterial = await cryptoObj.subtle.importKey(
      'raw',
      nextChainKey,
      'HKDF',
      false,
      ['deriveBits']
    );
    const rawSessionBytes = new Uint8Array(
      await cryptoObj.subtle.deriveBits(
        {
          name: 'HKDF',
          hash: 'SHA-256',
          salt: nextRootKey,
          info: textEncoder.encode('PairWire-Epoch-Session-Key-v1'),
        },
        sessionKeyMaterial,
        256
      )
    );
    this._trackBuffer(rawSessionBytes);

    const aesKey = await cryptoObj.subtle.importKey(
      'raw',
      rawSessionBytes,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );

    const mediaKeyBytes = await deriveMediaFrameKeyBytes(
      nextRootKey,
      `epoch-${this.ratchetCount}`
    );
    this._trackBuffer(mediaKeyBytes);
    this._trackBuffer(nextRootKey);
    this._trackBuffer(nextChainKey);

    return {
      aesKey,
      sharedKeyBytes: new Uint8Array(rawSessionBytes),
      rootKeyBytes: new Uint8Array(nextRootKey),
      chainKeyBytes: new Uint8Array(nextChainKey),
      mediaKeyBytes: new Uint8Array(mediaKeyBytes),
    };
  }

  /**
   * Her N mesajda bir yeni ECDH P-384 ratchet başlatıcısı için geçici anahtar çifti hazırlar.
   * @returns {Promise<{ ratchetId: string, pubBase64: string }>}
   */
  async beginRatchetStep() {
    const cryptoObj = getCrypto();
    const ratchetId = cryptoObj.randomUUID();
    const keyPair = await cryptoObj.subtle.generateKey(
      {
        name: 'ECDH',
        namedCurve: 'P-384',
      },
      false,
      ['deriveBits', 'deriveKey']
    );
    const rawPub = this._trackBuffer(
      new Uint8Array(await cryptoObj.subtle.exportKey('raw', keyPair.publicKey))
    );
    this.pendingRatchets.set(ratchetId, keyPair);
    return {
      ratchetId,
      pubBase64: bytesToBase64(rawPub),
    };
  }

  /**
   * Karşı taraftan gelen ratchet-init isteğini yanıtlar ve HKDF Root Ratchet adımını çalıştırır.
   * @param {string} peerPubBase64
   * @returns {Promise<{ pubBase64: string, aesKey: CryptoKey, chainKeyBytes: Uint8Array, mediaKeyBytes: Uint8Array, ratchetNumber: number }>}
   */
  async respondRatchetStep(peerPubBase64) {
    return this._withRatchetLock(async () => {
      const cryptoObj = getCrypto();
      const keyPair = await cryptoObj.subtle.generateKey(
        {
          name: 'ECDH',
          namedCurve: 'P-384',
        },
        false,
        ['deriveBits', 'deriveKey']
      );
      const rawPub = this._trackBuffer(
        new Uint8Array(await cryptoObj.subtle.exportKey('raw', keyPair.publicKey))
      );

      const { aesKey, sharedKeyBytes, chainKeyBytes, mediaKeyBytes } = await this.deriveSharedAesKey(
        peerPubBase64,
        keyPair
      );
      zeroizeBuffer(sharedKeyBytes);
      this.ratchetCount += 1;

      return {
        pubBase64: bytesToBase64(rawPub),
        aesKey,
        chainKeyBytes,
        mediaKeyBytes,
        ratchetNumber: this.ratchetCount,
      };
    });
  }

  /**
   * Karşı tarafın ratchet-ack açık anahtarı ile yeni HKDF Root Ratchet dönemini tamamlar.
   * @param {string} ratchetId
   * @param {string} peerPubBase64
   * @returns {Promise<{ aesKey: CryptoKey, chainKeyBytes: Uint8Array, mediaKeyBytes: Uint8Array, ratchetNumber: number }>}
   */
  async completeRatchetStep(ratchetId, peerPubBase64) {
    return this._withRatchetLock(async () => {
      const keyPair = this.pendingRatchets.get(ratchetId);
      if (!keyPair) {
        throw new Error('Bekleyen ECDH ratchet oturumu bulunamadı.');
      }
      this.pendingRatchets.delete(ratchetId);

      const { aesKey, sharedKeyBytes, chainKeyBytes, mediaKeyBytes } = await this.deriveSharedAesKey(
        peerPubBase64,
        keyPair
      );
      zeroizeBuffer(sharedKeyBytes);
      this.ratchetCount += 1;

      return {
        aesKey,
        chainKeyBytes,
        mediaKeyBytes,
        ratchetNumber: this.ratchetCount,
      };
    });
  }

  abortRatchetStep(ratchetId) {
    if (ratchetId) {
      this.pendingRatchets.delete(ratchetId);
    }
  }

  /**
   * RAM Zeroization: Tüm izlenen anahtar dizilerinin üzerine rastgele veri yazıp sıfırlar.
   */
  zeroize() {
    for (const buf of this.trackedBuffers) {
      zeroizeBuffer(buf);
    }
    this.trackedBuffers = [];
    if (this.rootKeyBytes) {
      zeroizeBuffer(this.rootKeyBytes);
      this.rootKeyBytes = null;
    }
    this.localPubBytes = null;
    this.localPubBase64 = '';
    this.remotePubBase64 = '';
    this.localKeyPair = null;
    this.pendingRatchets.clear();
    this.ratchetCount = 0;
  }
}
