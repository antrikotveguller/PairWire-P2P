const SAS_EMOJIS = [
  '🛡️', '🐺', '⚡', '🔮', '🦁', '🦅', '🦊', '🐉',
  '🧭', '⚓', '🗝️', '🔒', '🔥', '❄️', '🌙', '☀️',
  '⭐', '☄️', '💎', '🛰️', '🧬', '🧲', '⚙️', '🔭',
  '🦉', '🦈', '🐙', '🦂', '🦚', '🦏', '🦒', '🦓',
  '🌲', '🌵', '🌋', '🌊', '🌪️', '🌈', '🍀', '🍄',
  '🎯', '🎲', '🧩', '♟️', '🪁', '📯', '🔔', '⏳',
  '⚗️', '🧪', '📡', '🔋', '💡', '🔦', '🪓', '🏹',
  '🏔️', '🏝️', '🏰', '🗿', '🚀', '🛸', '⛵', '🚂',
];

const textEncoder = new TextEncoder();

function getCrypto() {
  const cryptoObj = globalThis.crypto || globalThis.window?.crypto;
  if (!cryptoObj || !cryptoObj.subtle) {
    throw new Error('SAS / Safety Number için Web Crypto API gerekli.');
  }
  return cryptoObj;
}

function formatSafetyDigitsFromHash(hashBytes) {
  // 60 haneli Signal tarzı güvenlik numarası: 12 blok x 5 hane (00000-99999)
  const blocks = [];
  for (let i = 0; i < 12; i += 1) {
    const o = (i * 2) % (hashBytes.length - 3);
    const val =
      ((hashBytes[o] << 24) |
        (hashBytes[o + 1] << 16) |
        (hashBytes[o + 2] << 8) |
        hashBytes[o + 3]) >>>
      0;
    blocks.push(String(val % 100000).padStart(5, '0'));
  }
  return blocks.join(' ');
}

/**
 * Ortak ECDH P-384 anahtarından ve varsa her iki tarafın açık anahtarlarından
 * deterministik 4 Emoji + 4 haneli Hex + 60 haneli Signal Safety Number üretir.
 * Sıralama iki açık anahtarı sözlüksel (lexicographical) olarak sıraladığı için
 * Oda Kur ve Odaya Katıl tarafları birebir aynı Güvenlik Numarasını üretir.
 *
 * @param {Uint8Array | ArrayBuffer} sharedKeyBytes
 * @param {{
 *   localPubBase64?: string,
 *   remotePubBase64?: string,
 *   iterations?: number,
 * }} [options]
 * @returns {Promise<{
 *   emojis: string[],
 *   hexCode: string,
 *   safetyNumber: string,
 *   formatted: string,
 *   copyableText: string
 * }>}
 */
export async function generateSasFingerprint(sharedKeyBytes, options = {}) {
  const cryptoObj = getCrypto();
  const baseBytes =
    sharedKeyBytes instanceof Uint8Array ? sharedKeyBytes : new Uint8Array(sharedKeyBytes);

  const pubA = typeof options.localPubBase64 === 'string' ? options.localPubBase64 : '';
  const pubB = typeof options.remotePubBase64 === 'string' ? options.remotePubBase64 : '';
  const sortedPubs = pubA <= pubB ? [pubA, pubB] : [pubB, pubA];
  const pubBytes = textEncoder.encode(`${sortedPubs[0]}|${sortedPubs[1]}`);

  const initialSeed = new Uint8Array(baseBytes.byteLength + pubBytes.byteLength);
  initialSeed.set(baseBytes, 0);
  initialSeed.set(pubBytes, baseBytes.byteLength);

  // Temel emoji parmak izi için anahtarın kendisi de desteklenir
  const primaryDigest = new Uint8Array(await cryptoObj.subtle.digest('SHA-256', baseBytes));

  // Signal tarzı iteratif SHA-256 Güvenlik Numarası türetimi
  const iterations =
    typeof options.iterations === 'number' && options.iterations >= 1
      ? Math.min(options.iterations, 5200)
      : 1024;
  let safetyDigest = new Uint8Array(await cryptoObj.subtle.digest('SHA-256', initialSeed));
  for (let i = 1; i < iterations; i += 1) {
    const nextInput = new Uint8Array(safetyDigest.byteLength + initialSeed.byteLength);
    nextInput.set(safetyDigest, 0);
    nextInput.set(initialSeed, safetyDigest.byteLength);
    safetyDigest = new Uint8Array(await cryptoObj.subtle.digest('SHA-256', nextInput));
  }

  const hashBytes = pubA || pubB ? safetyDigest : primaryDigest;
  const selectedEmojis = [];
  const usedIndices = new Set();

  for (let i = 0; i < 4; i += 1) {
    let idx = hashBytes[i] % SAS_EMOJIS.length;
    while (usedIndices.has(idx)) {
      idx = (idx + 1) % SAS_EMOJIS.length;
    }
    usedIndices.add(idx);
    selectedEmojis.push(SAS_EMOJIS[idx]);
  }

  const hexByte1 = hashBytes[16].toString(16).padStart(2, '0').toUpperCase();
  const hexByte2 = hashBytes[17].toString(16).padStart(2, '0').toUpperCase();
  const hexCode = `${hexByte1}${hexByte2}`;
  const safetyNumber = formatSafetyDigitsFromHash(safetyDigest);
  const formatted = `${selectedEmojis.join(' ')} [${hexCode}]`;

  return {
    emojis: selectedEmojis,
    hexCode,
    safetyNumber,
    formatted,
    copyableText: `${formatted} · ${safetyNumber}`,
  };
}
