import { zeroizeBuffer } from '../crypto/ecdhRatchet.js';

function isSameBytes(a, b) {
  if (!(a instanceof Uint8Array) || !(b instanceof Uint8Array)) return false;
  if (a.byteLength !== b.byteLength) return false;
  let diff = 0;
  for (let i = 0; i < a.byteLength; i += 1) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

/**
 * WebAuthn tabanlı yerel biyometrik (Parmak İzi / FaceID / Windows Hello) oturum kilidi.
 * Kimlik bilgileri kesinlikle localStorage/IndexedDB'ye yazılmaz; yalnızca RAM içinde tutulur
 * ve oturum yakıldığında csprng ile sıfırlanır.
 */
export class BiometricLockController {
  constructor() {
    this.credentialRawId = null;
    this.supportedChecked = false;
    this.platformSupported = false;
  }

  async isSupported() {
    if (this.supportedChecked) {
      return this.platformSupported;
    }

    try {
      if (
        typeof window.PublicKeyCredential !== 'function' ||
        !navigator.credentials ||
        typeof navigator.credentials.create !== 'function' ||
        typeof navigator.credentials.get !== 'function'
      ) {
        this.platformSupported = false;
        this.supportedChecked = true;
        return false;
      }

      if (typeof window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable === 'function') {
        this.platformSupported = Boolean(
          await window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()
        );
      } else {
        this.platformSupported = false;
      }
    } catch {
      this.platformSupported = false;
    }

    this.supportedChecked = true;
    return this.platformSupported;
  }

  isReady() {
    return Boolean(this.credentialRawId && this.credentialRawId.byteLength > 0);
  }

  /**
   * Aktif P2P oturumu açıldığında cihazın yerleşik doğrulayıcısı ile geçici RAM kimliği oluşturur.
   * Kullanıcı iptal ederse veya cihaz desteklemiyorsa oturumu kesmez, sessizce parola yedeklemesine düşer.
   * @param {string} [sessionLabel]
   * @returns {Promise<boolean>}
   */
  async enrollForSession(sessionLabel = 'OTURUM') {
    this.clearCredential();

    const supported = await this.isSupported();
    if (!supported) {
      return false;
    }

    const challenge = window.crypto.getRandomValues(new Uint8Array(32));
    const userId = window.crypto.getRandomValues(new Uint8Array(16));

    try {
      const rp = { name: 'PairWire P2P' };
      const host = window.location.hostname;
      if (host && host !== '127.0.0.1') {
        rp.id = host;
      }

      const credential = await navigator.credentials.create({
        publicKey: {
          challenge,
          rp,
          user: {
            id: userId,
            name: `pairwire_${String(sessionLabel || 'oturum').slice(0, 16)}`,
            displayName: 'PairWire P2P Oturum Sahibi',
          },
          pubKeyCredParams: [
            { alg: -7, type: 'public-key' },
            { alg: -257, type: 'public-key' },
          ],
          authenticatorSelection: {
            authenticatorAttachment: 'platform',
            userVerification: 'required',
            residentKey: 'discouraged',
          },
          timeout: 60000,
          attestation: 'none',
        },
      });

      if (credential && credential.rawId) {
        this.credentialRawId = new Uint8Array(credential.rawId);
        return true;
      }
      return false;
    } catch {
      this.clearCredential();
      return false;
    } finally {
      zeroizeBuffer(challenge);
      zeroizeBuffer(userId);
    }
  }

  /**
   * 3 dakikalık hareketsizlik kilidini cihaz biyometrisi ile açmayı dener.
   * @returns {Promise<{ verified: boolean, fallbackReason?: string }>}
   */
  async verifyUnlock() {
    if (!this.isReady()) {
      return {
        verified: false,
        fallbackReason: 'Biyometrik kilit hazır değil; oda parolası ve sanal klavyeyi kullanın.',
      };
    }

    const challenge = window.crypto.getRandomValues(new Uint8Array(32));
    try {
      const assertion = await navigator.credentials.get({
        publicKey: {
          challenge,
          allowCredentials: [
            {
              id: this.credentialRawId,
              type: 'public-key',
            },
          ],
          userVerification: 'required',
          timeout: 60000,
        },
      });

      if (assertion && assertion.rawId && isSameBytes(new Uint8Array(assertion.rawId), this.credentialRawId)) {
        return { verified: true };
      }

      return {
        verified: false,
        fallbackReason: 'Biyometrik yanıt doğrulanamadı. Oda parolası ve sanal klavye ile devam edin.',
      };
    } catch {
      return {
        verified: false,
        fallbackReason: 'Biyometrik doğrulama iptal edildi veya başarısız oldu; parola ve sanal klavye ile kilidi açın.',
      };
    } finally {
      zeroizeBuffer(challenge);
    }
  }

  clearCredential() {
    if (this.credentialRawId) {
      zeroizeBuffer(this.credentialRawId);
      this.credentialRawId = null;
    }
  }
}
