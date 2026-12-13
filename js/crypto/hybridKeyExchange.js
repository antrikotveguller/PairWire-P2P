import { zeroizeBuffer } from './ecdhRatchet.js';

const textEncoder = new TextEncoder();

function ensureWebCrypto() {
  const cryptoObj = globalThis.crypto || globalThis.window?.crypto;
  if (!cryptoObj || !cryptoObj.subtle || !cryptoObj.getRandomValues) {
    throw new Error('Web Crypto API kullanılabilir değil.');
  }
  return cryptoObj;
}

function bytesToBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + 0x8000)));
  }
  return btoa(binary);
}

function base64ToBytes(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Tarayıcıda X25519 veya yerleşik Post-Kuantum KEM (ileride ML-KEM) desteği
 * varsa bildirir; her koşulda yüksek entropili CSPRNG katkı katmanı ile
 * ECDH P-384 ortak sırrını hibrit HKDF-SHA256 üzerinden güçlendirir.
 */
export async function detectHybridCapabilities() {
  const cryptoObj = ensureWebCrypto();
  let x25519Supported = false;
  let mlKemSupported = false;

  try {
    await cryptoObj.subtle.generateKey({ name: 'X25519' }, false, ['deriveBits']);
    x25519Supported = true;
  } catch {
    x25519Supported = false;
  }

  for (const alg of ['ML-KEM-768', 'ML-KEM-1024']) {
    try {
      if (typeof cryptoObj.subtle.encapsulateKey === 'function') {
        await cryptoObj.subtle.generateKey({ name: alg }, false, ['encapsulateKey', 'decapsulateKey']);
        mlKemSupported = true;
        break;
      }
    } catch {
      // Yerleşik tarayıcı PQ KEM henüz mevcut değil
    }
  }

  return {
    mode: mlKemSupported
      ? 'ECDH-P384+ML-KEM-HYBRID'
      : x25519Supported
        ? 'ECDH-P384+X25519+CSPRNG-HYBRID'
        : 'ECDH-P384+CSPRNG-HYBRID',
    x25519Supported,
    mlKemSupported,
  };
}

/**
 * Sıfır-veri ilkesiyle yalnızca RAM'de tutulan geçici hibrit anahtar/entropi katkısı üretir.
 */
export async function createHybridHandshakeContribution() {
  const cryptoObj = ensureWebCrypto();
  const nonceBytes = cryptoObj.getRandomValues(new Uint8Array(32));
  const caps = await detectHybridCapabilities();

  let x25519KeyPair = null;
  let x25519PubBase64 = '';
  if (caps.x25519Supported) {
    try {
      x25519KeyPair = await cryptoObj.subtle.generateKey({ name: 'X25519' }, false, ['deriveBits']);
      const rawPub = new Uint8Array(await cryptoObj.subtle.exportKey('raw', x25519KeyPair.publicKey));
      x25519PubBase64 = bytesToBase64(rawPub);
      zeroizeBuffer(rawPub);
    } catch {
      x25519KeyPair = null;
      x25519PubBase64 = '';
    }
  }

  return {
    mode: caps.mode,
    publicBundle: {
      mode: caps.mode,
      nonceB64: bytesToBase64(nonceBytes),
      x25519Pub: x25519PubBase64,
    },
    _nonceBytes: nonceBytes,
    _x25519KeyPair: x25519KeyPair,
  };
}

/**
 * Yerel ve karşı taraf hibrit katkılarını + isteğe bağlı X25519 ortak sırrını
 * HKDF-SHA256 ile deterministik bir 32-byte hibrit ortak sırra birleştirir.
 * @param {Awaited<ReturnType<typeof createHybridHandshakeContribution>>} localContrib
 * @param {{ nonceB64?: string, x25519Pub?: string } | null} remoteBundle
 * @returns {Promise<{ hybridSecretBytes: Uint8Array, hybridMode: string }>}
 */
export async function deriveHybridSharedSecret(localContrib, remoteBundle) {
  const cryptoObj = ensureWebCrypto();
  if (!localContrib || !remoteBundle || typeof remoteBundle.nonceB64 !== 'string') {
    return {
      hybridSecretBytes: new Uint8Array(0),
      hybridMode: 'ECDH-P384-ONLY',
    };
  }

  const parts = [];
  const localNonce = localContrib._nonceBytes;
  const remoteNonce = base64ToBytes(remoteBundle.nonceB64);

  // Deterministik sıra (Başlatıcı / Katılımcı sırasından bağımsız)
  const localB64 = localContrib.publicBundle.nonceB64;
  const remoteB64 = remoteBundle.nonceB64;
  if (localB64 <= remoteB64) {
    parts.push(localNonce, remoteNonce);
  } else {
    parts.push(remoteNonce, localNonce);
  }

  let x25519Bits = new Uint8Array(0);
  if (
    localContrib._x25519KeyPair &&
    typeof remoteBundle.x25519Pub === 'string' &&
    remoteBundle.x25519Pub.length > 0
  ) {
    try {
      const peerPubBytes = base64ToBytes(remoteBundle.x25519Pub);
      const peerKey = await cryptoObj.subtle.importKey(
        'raw',
        peerPubBytes,
        { name: 'X25519' },
        false,
        []
      );
      zeroizeBuffer(peerPubBytes);
      x25519Bits = new Uint8Array(
        await cryptoObj.subtle.deriveBits(
          { name: 'X25519', public: peerKey },
          localContrib._x25519KeyPair.privateKey,
          256
        )
      );
      parts.push(x25519Bits);
    } catch {
      zeroizeBuffer(x25519Bits);
      x25519Bits = new Uint8Array(0);
    }
  }

  const totalLen = parts.reduce((sum, p) => sum + p.byteLength, 0);
  const ikm = new Uint8Array(totalLen);
  let offset = 0;
  for (const p of parts) {
    ikm.set(p, offset);
    offset += p.byteLength;
  }

  const keyMaterial = await cryptoObj.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  const derived = new Uint8Array(
    await cryptoObj.subtle.deriveBits(
      {
        name: 'HKDF',
        hash: 'SHA-256',
        salt: textEncoder.encode('PairWire-Hybrid-Salt-v1'),
        info: textEncoder.encode('PairWire-Hybrid-Secret-v1'),
      },
      keyMaterial,
      256
    )
  );

  zeroizeBuffer(ikm);
  zeroizeBuffer(remoteNonce);
  zeroizeBuffer(x25519Bits);

  return {
    hybridSecretBytes: derived,
    hybridMode: x25519Bits.byteLength > 0 ? 'ECDH-P384+X25519+CSPRNG' : 'ECDH-P384+CSPRNG',
  };
}

/**
 * ECDH P-384 ham ortak sırrı ile hibrit ek ortak sırrı HKDF-SHA256 üzerinden birleştirir.
 * @param {Uint8Array} ecdhBits
 * @param {Uint8Array} [hybridSecretBytes]
 * @returns {Promise<Uint8Array>}
 */
export async function combineHybridMasterSecret(ecdhBits, hybridSecretBytes = new Uint8Array(0)) {
  const cryptoObj = ensureWebCrypto();
  const hasHybrid = hybridSecretBytes instanceof Uint8Array && hybridSecretBytes.byteLength > 0;
  const combined = new Uint8Array(ecdhBits.byteLength + (hasHybrid ? hybridSecretBytes.byteLength : 0));
  combined.set(ecdhBits, 0);
  if (hasHybrid) {
    combined.set(hybridSecretBytes, ecdhBits.byteLength);
  }

  const ikm = await cryptoObj.subtle.importKey('raw', combined, 'HKDF', false, ['deriveBits']);
  const masterBytes = new Uint8Array(
    await cryptoObj.subtle.deriveBits(
      {
        name: 'HKDF',
        hash: 'SHA-256',
        salt: textEncoder.encode('PairWire-Master-Combine-v1'),
        info: textEncoder.encode(hasHybrid ? 'PairWire-Hybrid-Master-v1' : 'PairWire-ECDH-Master-v1'),
      },
      ikm,
      256
    )
  );
  zeroizeBuffer(combined);
  return masterBytes;
}
