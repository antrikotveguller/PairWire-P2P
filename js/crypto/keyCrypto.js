const MAGIC_BYTES = new Uint8Array([0x4b, 0x48, 0x53, 0x32]); // "KHS2"
const SPLIT_MAGIC_BYTES = new Uint8Array([0x4b, 0x48, 0x53, 0x58]); // "KHSX"
const SPLIT_ID_LENGTH = 8;
const ROOM_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'; // 32 karakter (0, O, I, 1 hariç)
const ROOM_CODE_LENGTH = 4;

const SALT_LENGTH = 16;
const IV_LENGTH = 12;
export const TOPIC_PBKDF2_ITERATIONS = 310000;
export const PACKET_PBKDF2_ITERATIONS = 100000;
const TIME_WINDOW_MS = 10 * 60 * 1000; // 10 dakikalık UTC zaman penceresi

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function getCrypto() {
  const cryptoObj = globalThis.crypto || globalThis.window?.crypto;
  if (!cryptoObj || !cryptoObj.subtle || !cryptoObj.getRandomValues) {
    throw new Error('Tarayıcınız Web Crypto API desteklemiyor veya güvenli bağlam (HTTPS/localhost) gerekli.');
  }
  return cryptoObj;
}

function ensureWebCryptoAvailable() {
  return getCrypto();
}

function bytesToHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * crypto.getRandomValues() kullanarak 0, O, I, 1 hariç 4 karakterli kriptografik
 * Oda Kodu üretir (Örn: K7M9). 256 % 32 === 0 olduğu için dağılım tam düzgündür.
 * @returns {string}
 */
export function generateRoomCode() {
  ensureWebCryptoAvailable();
  const bytes = getCrypto().getRandomValues(new Uint8Array(ROOM_CODE_LENGTH));
  let code = '';
  for (let i = 0; i < ROOM_CODE_LENGTH; i += 1) {
    code += ROOM_ALPHABET[bytes[i] % ROOM_ALPHABET.length];
  }
  return code;
}

const PASS_UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // I, O hariç
const PASS_LOWER = 'abcdefghijkmnopqrstuvwxyz'; // l, o hariç
const PASS_DIGITS = '23456789'; // 0, 1 hariç
const PASS_SYMBOLS = '!@#$%*_-+=';
const PASS_ALL = `${PASS_UPPER}${PASS_LOWER}${PASS_DIGITS}${PASS_SYMBOLS}`;

function getSecureRandomIndex(maxExclusive) {
  ensureWebCryptoAvailable();
  if (!Number.isInteger(maxExclusive) || maxExclusive <= 0) {
    throw new Error('Geçersiz rastgele aralık.');
  }
  const limit = Math.floor(0x100000000 / maxExclusive) * maxExclusive;
  const word = new Uint32Array(1);
  let value = 0;
  do {
    getCrypto().getRandomValues(word);
    value = word[0];
  } while (value >= limit);
  return value % maxExclusive;
}

/**
 * crypto.getRandomValues() + unbiased rejection sampling ile belirsiz karakterler
 * (0/O/I/l/1) içermeyen, kriptografik olarak güçlü rastgele parola üretir.
 * @param {number} [length=16]
 * @returns {string}
 */
export function generateRandomPassphrase(length = 16) {
  ensureWebCryptoAvailable();
  const targetLen = Math.max(8, Math.min(64, Math.floor(Number(length) || 16)));
  const chars = [];
  const requiredPools = [PASS_UPPER, PASS_LOWER, PASS_DIGITS, PASS_SYMBOLS];

  for (const pool of requiredPools) {
    if (chars.length < targetLen) {
      chars.push(pool[getSecureRandomIndex(pool.length)]);
    }
    if (targetLen >= 12 && chars.length < targetLen) {
      chars.push(pool[getSecureRandomIndex(pool.length)]);
    }
  }

  while (chars.length < targetLen) {
    chars.push(PASS_ALL[getSecureRandomIndex(PASS_ALL.length)]);
  }

  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = getSecureRandomIndex(i + 1);
    const tmp = chars[i];
    chars[i] = chars[j];
    chars[j] = tmp;
  }

  return chars.join('');
}

/**
 * Panodan yapıştırılan ham parolayı veya "[ PAYLAŞ / GÖNDER ]" davet metnini
 * ayrıştırarak varsa 4 haneli Oda Kodunu ve parolayı döndürür.
 * @param {string} rawText
 * @returns {{ roomCode: string, passphrase: string }}
 */
export function parseInviteOrPassphrase(rawText) {
  const text = typeof rawText === 'string' ? rawText.trim() : '';
  if (!text) {
    return { roomCode: '', passphrase: '' };
  }

  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  if (lines.length >= 2) {
    const codeMatch = lines[0].match(/(?:[:：]\s*|^)([2-9A-HJ-NP-Z]{4})$/i);
    const passMatch = lines[1].match(/^[^:：]{1,40}[:：]\s*(.+)$/);
    if (codeMatch && passMatch && passMatch[1].trim()) {
      return {
        roomCode: codeMatch[1].toUpperCase(),
        passphrase: passMatch[1].trim(),
      };
    }
  }

  return { roomCode: '', passphrase: text };
}


/**
 * Mevcut 10 dakikalık UTC zaman dilimi indeksini döndürür.
 * @param {number} offsetWindows
 * @returns {number}
 */
export function getUtcTimeWindow(offsetWindows = 0) {
  return Math.floor(Date.now() / TIME_WINDOW_MS) + offsetWindows;
}

/**
 * Math.random() kullanmadan 256-bit CSPRNG, crypto.randomUUID() ve yüksek çözünürlüklü
 * zaman damgasını birleştirerek benzersiz oturum kimliği (Session Nonce) üretir.
 * @returns {Promise<string>}
 */
export async function generateSessionEntropy() {
  ensureWebCryptoAvailable();

  const randomBytes = getCrypto().getRandomValues(new Uint8Array(32));
  const uuidBytes = textEncoder.encode(getCrypto().randomUUID());
  const highResTime = performance.timeOrigin + performance.now();
  const timeBuffer = new ArrayBuffer(8);
  new DataView(timeBuffer).setFloat64(0, highResTime, false);
  const timeBytes = new Uint8Array(timeBuffer);

  const combined = new Uint8Array(randomBytes.length + uuidBytes.length + timeBytes.length);
  combined.set(randomBytes, 0);
  combined.set(uuidBytes, randomBytes.length);
  combined.set(timeBytes, randomBytes.length + uuidBytes.length);

  const digest = await getCrypto().subtle.digest('SHA-256', combined);
  return bytesToHex(new Uint8Array(digest));
}

async function deriveTopicRootMaterial(roomCode, userPin, timeWindow) {
  ensureWebCryptoAvailable();

  const normalizedRoom = typeof roomCode === 'string' ? roomCode.trim().toUpperCase() : '';
  if (normalizedRoom.length !== ROOM_CODE_LENGTH) {
    throw new Error('Oda Kodu tam 4 karakter olmalıdır (Örn: K7M9).');
  }

  const normalizedPin = typeof userPin === 'string' ? userPin.trim() : '';
  if (normalizedPin.length === 0) {
    throw new Error('Lütfen geçerli bir parola veya PIN girin.');
  }

  const secretBytes = textEncoder.encode(`${normalizedRoom}:${normalizedPin}`);
  const saltBytes = textEncoder.encode(`PairWire-Topic-KDF-v4:${normalizedRoom}:${timeWindow}`);

  const baseKey = await getCrypto().subtle.importKey('raw', secretBytes, 'PBKDF2', false, [
    'deriveBits',
  ]);
  const rootBits = new Uint8Array(
    await getCrypto().subtle.deriveBits(
      {
        name: 'PBKDF2',
        salt: saltBytes,
        iterations: TOPIC_PBKDF2_ITERATIONS,
        hash: 'SHA-256',
      },
      baseKey,
      256
    )
  );
  secretBytes.fill(0);
  return rootBits;
}

async function hkdfExpandHex(rootBits, infoLabel) {
  const hkdfKey = await getCrypto().subtle.importKey('raw', rootBits, 'HKDF', false, ['deriveBits']);
  const derived = new Uint8Array(
    await getCrypto().subtle.deriveBits(
      {
        name: 'HKDF',
        hash: 'SHA-256',
        salt: textEncoder.encode('PairWire-Topic-Domain-v4'),
        info: textEncoder.encode(infoLabel),
      },
      hkdfKey,
      256
    )
  );
  const hex = bytesToHex(derived);
  derived.fill(0);
  return hex;
}

/**
 * Oda Kodu + Kullanıcı Parolası + 10 Dakikalık UTC Zaman Penceresi bileşiminden
 * PBKDF2-SHA256 (310.000 iterasyon) + HKDF-SHA256 ile birleşik gizli anahtar ve kör MQTT topic
 * adresini (p2p-secure-v4/<hash>/...) türetir.
 * @param {string} roomCode
 * @param {string} userPin
 * @param {number} [timeWindow]
 * @returns {Promise<{ compositeSecret: string, topicHash: string, offerTopic: string, answerTopic: string, timeWindow: number }>}
 */
export async function deriveCompositeTopic(roomCode, userPin, timeWindow = getUtcTimeWindow(0)) {
  const rootBits = await deriveTopicRootMaterial(roomCode, userPin, timeWindow);
  try {
    const [compositeSecret, topicHash] = await Promise.all([
      hkdfExpandHex(rootBits, 'PairWire-Composite-Secret-v4'),
      hkdfExpandHex(rootBits, 'PairWire-Topic-Master-v4'),
    ]);

    return {
      compositeSecret,
      topicHash,
      offerTopic: `p2p-secure-v4/${topicHash}/offer`,
      answerTopic: `p2p-secure-v4/${topicHash}/answer`,
      timeWindow,
    };
  } finally {
    rootBits.fill(0);
  }
}

/**
 * Tek bir aracı broker'ın tüm handshake paketini veya ortak topic adresini görmesini
 * önlemek için PBKDF2 + HKDF tabanlı bağımsız iki kör kanal (EMQX + HiveMQ) türetir.
 * @param {string} roomCode
 * @param {string} userPin
 * @param {number} [timeWindow]
 */
export async function deriveSplitTopics(roomCode, userPin, timeWindow = getUtcTimeWindow(0)) {
  const rootBits = await deriveTopicRootMaterial(roomCode, userPin, timeWindow);
  try {
    const [compositeSecret, topicHash, topicHashA, topicHashB] = await Promise.all([
      hkdfExpandHex(rootBits, 'PairWire-Composite-Secret-v4'),
      hkdfExpandHex(rootBits, 'PairWire-Topic-Master-v4'),
      hkdfExpandHex(rootBits, 'PairWire-RelayA-EMQX-v4'),
      hkdfExpandHex(rootBits, 'PairWire-RelayB-HIVEMQ-v4'),
    ]);

    return {
      compositeSecret,
      topicHash,
      offerTopic: `p2p-secure-v4/${topicHash}/offer`,
      answerTopic: `p2p-secure-v4/${topicHash}/answer`,
      timeWindow,
      topicHashA,
      topicHashB,
      offerTopicA: `p2p-secure-v4/${topicHashA}/offer`,
      answerTopicA: `p2p-secure-v4/${topicHashA}/answer`,
      probeTopicA: `p2p-secure-v4/${topicHashA}/probe`,
      offerTopicB: `p2p-secure-v4/${topicHashB}/offer`,
      answerTopicB: `p2p-secure-v4/${topicHashB}/answer`,
      probeTopicB: `p2p-secure-v4/${topicHashB}/probe`,
    };
  } finally {
    rootBits.fill(0);
  }
}

/**
 * Şifreli el sıkışma paketini CSPRNG tek kullanımlık maske ile XOR'layarak
 * tek başına anlamsız 2 bağımsız parçaya böler (Secret Splitting).
 * @param {Uint8Array} packetBytes
 * @returns {{ partA: Uint8Array, partB: Uint8Array, splitIdHex: string }}
 */
export function splitPacketXor(packetBytes) {
  ensureWebCryptoAvailable();
  const payload = packetBytes instanceof Uint8Array ? packetBytes : new Uint8Array(packetBytes);
  const splitId = getCrypto().getRandomValues(new Uint8Array(SPLIT_ID_LENGTH));
  const mask = getCrypto().getRandomValues(new Uint8Array(payload.byteLength));
  const xored = new Uint8Array(payload.byteLength);

  for (let i = 0; i < payload.byteLength; i += 1) {
    xored[i] = payload[i] ^ mask[i];
  }

  const headerLen = SPLIT_MAGIC_BYTES.length + 1 + SPLIT_ID_LENGTH;
  const partA = new Uint8Array(headerLen + mask.byteLength);
  partA.set(SPLIT_MAGIC_BYTES, 0);
  partA[SPLIT_MAGIC_BYTES.length] = 0x01;
  partA.set(splitId, SPLIT_MAGIC_BYTES.length + 1);
  partA.set(mask, headerLen);

  const partB = new Uint8Array(headerLen + xored.byteLength);
  partB.set(SPLIT_MAGIC_BYTES, 0);
  partB[SPLIT_MAGIC_BYTES.length] = 0x02;
  partB.set(splitId, SPLIT_MAGIC_BYTES.length + 1);
  partB.set(xored, headerLen);

  mask.fill(0);
  xored.fill(0);

  return {
    partA,
    partB,
    splitIdHex: bytesToHex(splitId),
  };
}

/**
 * @param {Uint8Array | ArrayBuffer} rawInput
 * @returns {{ partType: 1 | 2, splitIdHex: string, body: Uint8Array }}
 */
export function parseSplitPart(rawInput) {
  const bytes = rawInput instanceof Uint8Array ? rawInput : new Uint8Array(rawInput);
  const headerLen = SPLIT_MAGIC_BYTES.length + 1 + SPLIT_ID_LENGTH;
  if (bytes.byteLength <= headerLen) {
    throw new Error('Bölünmüş paket parçası geçersiz.');
  }

  for (let i = 0; i < SPLIT_MAGIC_BYTES.length; i += 1) {
    if (bytes[i] !== SPLIT_MAGIC_BYTES[i]) {
      throw new Error('Bölünmüş paket başlığı tanınamadı.');
    }
  }

  const partType = bytes[SPLIT_MAGIC_BYTES.length];
  if (partType !== 1 && partType !== 2) {
    throw new Error('Geçersiz paket parça indeksi.');
  }

  const splitId = bytes.subarray(SPLIT_MAGIC_BYTES.length + 1, headerLen);
  const body = bytes.slice(headerLen);

  return {
    partType,
    splitIdHex: bytesToHex(splitId),
    body,
  };
}

/**
 * EMQX (Part_A) ve HiveMQ (Part_B) parçalarını bellekte XOR ile yeniden birleştirir.
 * @param {Uint8Array} bodyA
 * @param {Uint8Array} bodyB
 * @returns {Uint8Array}
 */
export function reconstructPacketXor(bodyA, bodyB) {
  if (
    !(bodyA instanceof Uint8Array) ||
    !(bodyB instanceof Uint8Array) ||
    bodyA.byteLength === 0 ||
    bodyA.byteLength !== bodyB.byteLength
  ) {
    throw new Error('Röle parçaları birleştirilemedi: boyut uyuşmazlığı.');
  }

  const reconstructed = new Uint8Array(bodyA.byteLength);
  for (let i = 0; i < bodyA.byteLength; i += 1) {
    reconstructed[i] = bodyA[i] ^ bodyB[i];
  }
  return reconstructed;
}

async function deriveCompositeAesKey(compositeSecret, salt, usages) {
  const keyMaterial = await getCrypto().subtle.importKey(
    'raw',
    textEncoder.encode(compositeSecret),
    'PBKDF2',
    false,
    ['deriveKey']
  );

  return getCrypto().subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt,
      iterations: PACKET_PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    keyMaterial,
    {
      name: 'AES-GCM',
      length: 256,
    },
    false,
    usages
  );
}

/**
 * Birleşik gizli anahtardan PBKDF2 (100.000 iterasyon) ile 256-bit AES-GCM anahtarı
 * türeterek WebRTC el sıkışma verisini şifreler:
 * [MAGIC "KHS2"(4B) | SALT(16B) | IV(12B) | CIPHERTEXT]
 * @param {object} payload
 * @param {string} compositeSecret
 * @returns {Promise<{ packet: Uint8Array, sessionNonce: string }>}
 */
export async function encryptHandshakePacket(payload, compositeSecret) {
  ensureWebCryptoAvailable();

  const sessionNonce = payload.sessionNonce || (await generateSessionEntropy());
  const enrichedPayload = {
    ...payload,
    sessionNonce,
  };

  const salt = getCrypto().getRandomValues(new Uint8Array(SALT_LENGTH));
  const iv = getCrypto().getRandomValues(new Uint8Array(IV_LENGTH));
  const aesKey = await deriveCompositeAesKey(compositeSecret, salt, ['encrypt']);

  const plaintextBytes = textEncoder.encode(JSON.stringify(enrichedPayload));
  const encryptedBuffer = await getCrypto().subtle.encrypt(
    {
      name: 'AES-GCM',
      iv,
      additionalData: MAGIC_BYTES,
    },
    aesKey,
    plaintextBytes
  );

  const cipherBytes = new Uint8Array(encryptedBuffer);
  const packet = new Uint8Array(
    MAGIC_BYTES.length + SALT_LENGTH + IV_LENGTH + cipherBytes.length
  );

  let offset = 0;
  packet.set(MAGIC_BYTES, offset);
  offset += MAGIC_BYTES.length;

  packet.set(salt, offset);
  offset += SALT_LENGTH;

  packet.set(iv, offset);
  offset += IV_LENGTH;

  packet.set(cipherBytes, offset);

  return { packet, sessionNonce };
}

/**
 * Birleşik gizli anahtar üzerinden PBKDF2 + AES-GCM (256-bit) şifreli el sıkışma
 * paketini çözer.
 * @param {Uint8Array | ArrayBuffer} input
 * @param {string} compositeSecret
 * @returns {Promise<object>}
 */
export async function decryptHandshakePacket(input, compositeSecret) {
  ensureWebCryptoAvailable();

  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const minLength = MAGIC_BYTES.length + SALT_LENGTH + IV_LENGTH + 16;

  if (bytes.byteLength < minLength) {
    throw new Error('Alınan şifreli paket geçersiz veya eksik.');
  }

  for (let i = 0; i < MAGIC_BYTES.length; i += 1) {
    if (bytes[i] !== MAGIC_BYTES[i]) {
      throw new Error('Alınan paket biçimi tanınamadı.');
    }
  }

  let offset = MAGIC_BYTES.length;
  const salt = bytes.slice(offset, offset + SALT_LENGTH);
  offset += SALT_LENGTH;

  const iv = bytes.slice(offset, offset + IV_LENGTH);
  offset += IV_LENGTH;

  const cipherBytes = bytes.slice(offset);
  const aesKey = await deriveCompositeAesKey(compositeSecret, salt, ['decrypt']);

  try {
    const decryptedBuffer = await getCrypto().subtle.decrypt(
      {
        name: 'AES-GCM',
        iv,
        additionalData: MAGIC_BYTES,
      },
      aesKey,
      cipherBytes
    );

    const jsonText = textDecoder.decode(decryptedBuffer);
    return JSON.parse(jsonText);
  } catch {
    throw new Error('Oda Kodu veya Parola hatalı ya da zaman penceresi uyuşmuyor.');
  }
}
