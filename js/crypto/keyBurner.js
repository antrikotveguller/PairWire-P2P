const BURNED_KEYS_STORAGE_KEY = 'burned_keys';

function readBurnedKeysArray() {
  try {
    const raw = window.localStorage.getItem(BURNED_KEYS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((item) => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

function writeBurnedKeysArray(list) {
  try {
    window.localStorage.setItem(BURNED_KEYS_STORAGE_KEY, JSON.stringify(list));
  } catch {
    try {
      const trimmed = list.slice(-200);
      window.localStorage.setItem(BURNED_KEYS_STORAGE_KEY, JSON.stringify(trimmed));
    } catch {
      // localStorage erişilemiyorsa sessiz geç
    }
  }
}

/**
 * Verilen binary paketin SHA-256 özetini hex olarak hesaplar.
 * @param {ArrayBuffer | Uint8Array} bufferOrBytes
 * @returns {Promise<string>}
 */
export async function computeKeyHash(bufferOrBytes) {
  if (!window.crypto || !window.crypto.subtle) {
    throw new Error('SHA-256 hesaplaması için Web Crypto API gereklidir.');
  }
  const bytes =
    bufferOrBytes instanceof Uint8Array ? bufferOrBytes : new Uint8Array(bufferOrBytes);
  const digest = await window.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Birleşik hash veya paket özetinin yakılanlar listesinde olup olmadığını kontrol eder.
 * @param {string} hash
 * @returns {boolean}
 */
export function isKeyBurned(hash) {
  if (!hash) return false;
  return readBurnedKeysArray().includes(hash);
}

/**
 * Tek bir birleşik hash veya paket özetini yakılanlar listesine ekler.
 * @param {string} hash
 */
export function burnKeyHash(hash) {
  if (!hash) return;
  const list = readBurnedKeysArray();
  if (!list.includes(hash)) {
    list.push(hash);
    writeBurnedKeysArray(list);
  }
}

/**
 * Birden fazla birleşik hash'i topluca yakar.
 * @param {Iterable<string>} hashes
 */
export function burnKeyHashes(hashes) {
  const list = readBurnedKeysArray();
  let changed = false;

  for (const hash of hashes) {
    if (hash && !list.includes(hash)) {
      list.push(hash);
      changed = true;
    }
  }

  if (changed) {
    writeBurnedKeysArray(list);
  }
}
