import { zeroizeBuffer } from './ecdhRatchet.js';

export const MAX_STEGO_PAYLOAD_BYTES = 262144; // 256 KB
const STEGO_MAGIC = [0x4b, 0x4c, 0x42, 0x31]; // "KLB1"
const STEGO_AAD_LABEL = 'kriptohat-lsb-v1';
const KIND_TEXT = 1;
const KIND_FILE = 2;
const MAX_CANVAS_DIM = 2048;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();
const DANGEROUS_MIME_PATTERN = /(html|svg|xml|javascript|ecmascript|vbscript)/i;
const VALID_MIME_PATTERN = /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i;

function sanitizeStegoFilename(rawName) {
  const cleaned = String(rawName || 'gizli_dosya.bin')
    .replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]+/g, '')
    .replace(/[\\/]+/g, '_')
    .trim()
    .replace(/^\.+/, '')
    .slice(0, 180);
  return cleaned || 'gizli_dosya.bin';
}

function sanitizeStegoMime(rawMime) {
  const baseMime = String(rawMime || '')
    .split(';')[0]
    .trim()
    .toLowerCase();
  if (!baseMime || !VALID_MIME_PATTERN.test(baseMime) || DANGEROUS_MIME_PATTERN.test(baseMime)) {
    return 'application/octet-stream';
  }
  return baseMime;
}

function loadImageFromBlob(blob) {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Taşıyıcı görsel tarayıcı tarafından çözümlenemedi.'));
    };
    img.src = objectUrl;
  });
}

function computeCanvasDimensions(naturalWidth, naturalHeight, requiredPixels) {
  let width = Math.max(1, naturalWidth || 1);
  let height = Math.max(1, naturalHeight || 1);

  if (width > MAX_CANVAS_DIM || height > MAX_CANVAS_DIM) {
    const downScale = Math.min(MAX_CANVAS_DIM / width, MAX_CANVAS_DIM / height);
    width = Math.max(1, Math.floor(width * downScale));
    height = Math.max(1, Math.floor(height * downScale));
  }

  const minPixels = Math.max(requiredPixels + 32, 1024);
  if (width * height < minPixels) {
    const upScale = Math.sqrt(minPixels / (width * height));
    width = Math.min(MAX_CANVAS_DIM, Math.ceil(width * upScale));
    height = Math.min(MAX_CANVAS_DIM, Math.ceil(height * upScale));
  }

  if (width * height < requiredPixels) {
    width = Math.min(MAX_CANVAS_DIM, Math.max(width, Math.ceil(requiredPixels / Math.max(1, height))));
    if (width * height < requiredPixels) {
      height = Math.min(MAX_CANVAS_DIM, Math.ceil(requiredPixels / Math.max(1, width)));
    }
  }

  if (width * height < requiredPixels) {
    throw new Error('Seçilen taşıyıcı görsel boyutu gizli veri için yetersiz.');
  }

  return { width, height };
}

function encodeEnvelope({ kind, text, fileName, mimeType, fileBytes }) {
  let dataBytes;
  let safeNameBytes = new Uint8Array(0);
  let safeMimeBytes = new Uint8Array(0);

  if (kind === KIND_TEXT) {
    const cleanText = String(text || '');
    dataBytes = textEncoder.encode(cleanText);
    if (dataBytes.byteLength === 0) {
      throw new Error('Gizlenecek metin boş olamaz.');
    }
    if (dataBytes.byteLength > MAX_STEGO_PAYLOAD_BYTES) {
      zeroizeBuffer(dataBytes);
      throw new Error('Gizli metin 256 KB sınırını aşıyor.');
    }
  } else if (kind === KIND_FILE) {
    if (!(fileBytes instanceof Uint8Array) || fileBytes.byteLength === 0) {
      throw new Error('Gizlenecek dosya geçersiz veya boş.');
    }
    if (fileBytes.byteLength > MAX_STEGO_PAYLOAD_BYTES) {
      throw new Error('Gizli dosya 256 KB (262.144 B) sınırını aşıyor.');
    }
    dataBytes = fileBytes;
    const cleanName = String(fileName || 'gizli_dosya.bin').slice(0, 180);
    const cleanMime = String(mimeType || 'application/octet-stream').slice(0, 120);
    safeNameBytes = textEncoder.encode(cleanName);
    safeMimeBytes = textEncoder.encode(cleanMime);
  } else {
    throw new Error('Desteklenmeyen steganografi yük türü.');
  }

  const totalSize = 5 + safeNameBytes.byteLength + safeMimeBytes.byteLength + dataBytes.byteLength;
  const envelope = new Uint8Array(totalSize);
  const view = new DataView(envelope.buffer);
  envelope[0] = kind;
  view.setUint16(1, safeNameBytes.byteLength, false);
  view.setUint16(3, safeMimeBytes.byteLength, false);

  let offset = 5;
  envelope.set(safeNameBytes, offset);
  offset += safeNameBytes.byteLength;
  envelope.set(safeMimeBytes, offset);
  offset += safeMimeBytes.byteLength;
  envelope.set(dataBytes, offset);

  if (kind === KIND_TEXT) {
    zeroizeBuffer(dataBytes);
  }
  zeroizeBuffer(safeNameBytes);
  zeroizeBuffer(safeMimeBytes);

  return envelope;
}

function decodeEnvelope(envelope) {
  if (!(envelope instanceof Uint8Array) || envelope.byteLength < 6) {
    throw new Error('Çözülen steganografi paketi geçersiz.');
  }

  const view = new DataView(envelope.buffer, envelope.byteOffset, envelope.byteLength);
  const kind = envelope[0];
  const nameLen = view.getUint16(1, false);
  const mimeLen = view.getUint16(3, false);

  const headerEnd = 5 + nameLen + mimeLen;
  if (headerEnd >= envelope.byteLength) {
    throw new Error('Steganografi paket başlığı bozuk.');
  }

  const nameBytes = envelope.subarray(5, 5 + nameLen);
  const mimeBytes = envelope.subarray(5 + nameLen, headerEnd);
  const dataBytes = envelope.slice(headerEnd);

  if (kind === KIND_TEXT) {
    const text = textDecoder.decode(dataBytes);
    zeroizeBuffer(dataBytes);
    return { kind: 'text', text };
  }

  if (kind === KIND_FILE) {
    const name = sanitizeStegoFilename(textDecoder.decode(nameBytes));
    const mimeType = sanitizeStegoMime(textDecoder.decode(mimeBytes));
    const blob = new Blob([dataBytes], { type: mimeType });
    const size = dataBytes.byteLength;
    zeroizeBuffer(dataBytes);
    return { kind: 'file', name, mimeType, size, blob };
  }

  throw new Error('Bilinmeyen steganografi veri biçimi.');
}

function writePacketToRgbLsb(rgbaData, packetBytes) {
  const totalBits = packetBytes.byteLength * 8;
  const maxCapacityBits = Math.floor(rgbaData.length / 4) * 3;
  if (totalBits > maxCapacityBits) {
    throw new Error('Görsel piksel kapasitesi şifreli veriyi taşımak için yetersiz.');
  }

  // Alpha kanalı tüm piksellerde tam opak (255) tutularak PNG ön-çarpım bozulması engellenir
  for (let p = 3; p < rgbaData.length; p += 4) {
    rgbaData[p] = 255;
  }

  let bitIndex = 0;
  for (let byteIdx = 0; byteIdx < packetBytes.byteLength; byteIdx += 1) {
    const currentByte = packetBytes[byteIdx];
    for (let bitPos = 7; bitPos >= 0; bitPos -= 1) {
      const bit = (currentByte >> bitPos) & 1;
      const pixelIndex = Math.floor(bitIndex / 3);
      const channelOffset = bitIndex % 3; // 0: R, 1: G, 2: B
      const dataIdx = pixelIndex * 4 + channelOffset;
      rgbaData[dataIdx] = (rgbaData[dataIdx] & 0xfe) | bit;
      bitIndex += 1;
    }
  }
}

function readBytesFromRgbLsb(rgbaData, startBitOffset, byteCount) {
  const out = new Uint8Array(byteCount);
  let bitIndex = startBitOffset;
  for (let i = 0; i < byteCount; i += 1) {
    let val = 0;
    for (let b = 0; b < 8; b += 1) {
      const pixelIndex = Math.floor(bitIndex / 3);
      const channelOffset = bitIndex % 3;
      const dataIdx = pixelIndex * 4 + channelOffset;
      if (dataIdx >= rgbaData.length) {
        throw new Error('PNG piksel akışı erken sona erdi.');
      }
      val = (val << 1) | (rgbaData[dataIdx] & 1);
      bitIndex += 1;
    }
    out[i] = val;
  }
  return { bytes: out, nextBitOffset: bitIndex };
}

/**
 * Gizli metni veya maks. 256 KB dosyayı aktif ECDH oturum anahtarıyla şifreler,
 * taşıyıcı görselin RGB LSB bitlerine yazar ve kayıpsız PNG dosyası üretir.
 * @param {{
 *   carrierFile: File|Blob,
 *   secretText?: string,
 *   secretFile?: File|null,
 *   sessionCipher: import('./sessionCipher.js').SessionCipher,
 * }} params
 * @returns {Promise<{ pngFile: File, payloadBytes: number, width: number, height: number }>}
 */
export async function encodeLsbToPng({ carrierFile, secretText = '', secretFile = null, sessionCipher }) {
  const carrierType = (carrierFile?.type || '').toLowerCase();
  if (!carrierFile || !carrierType.startsWith('image/') || carrierType === 'image/svg+xml') {
    throw new Error('Lütfen geçerli bir taşıyıcı görsel dosyası seçin (SVG desteklenmez).');
  }
  if (!sessionCipher || !sessionCipher.isReady()) {
    throw new Error('Steganografi şifrelemesi için aktif ECDH oturum anahtarı gerekir.');
  }

  let envelope = null;
  let secretFileBytes = null;
  let packet = null;
  let canvas = null;

  try {
    if (secretFile) {
      if (secretFile.size <= 0 || secretFile.size > MAX_STEGO_PAYLOAD_BYTES) {
        throw new Error('Gizli dosya 1 B ile 256 KB (262.144 B) arasında olmalıdır.');
      }
      secretFileBytes = new Uint8Array(await secretFile.arrayBuffer());
      envelope = encodeEnvelope({
        kind: KIND_FILE,
        fileName: secretFile.name,
        mimeType: secretFile.type,
        fileBytes: secretFileBytes,
      });
    } else {
      envelope = encodeEnvelope({
        kind: KIND_TEXT,
        text: secretText,
      });
    }

    const payloadBytes = envelope.byteLength;
    const { keyId, iv, ct } = await sessionCipher.encryptBinary(envelope, STEGO_AAD_LABEL);
    zeroizeBuffer(envelope);
    envelope = null;

    const keyIdBytes = textEncoder.encode(keyId);
    if (keyIdBytes.byteLength === 0 || keyIdBytes.byteLength > 64) {
      zeroizeBuffer(iv);
      zeroizeBuffer(ct);
      throw new Error('ECDH anahtar kimliği steganografi sınırı dışında.');
    }

    const packetLength = 4 + 1 + keyIdBytes.byteLength + iv.byteLength + 4 + ct.byteLength;
    packet = new Uint8Array(packetLength);
    let offset = 0;

    packet.set(STEGO_MAGIC, offset);
    offset += 4;
    packet[offset] = keyIdBytes.byteLength;
    offset += 1;
    packet.set(keyIdBytes, offset);
    offset += keyIdBytes.byteLength;
    packet.set(iv, offset);
    offset += iv.byteLength;
    new DataView(packet.buffer).setUint32(offset, ct.byteLength, false);
    offset += 4;
    packet.set(ct, offset);

    zeroizeBuffer(iv);
    zeroizeBuffer(ct);

    const img = await loadImageFromBlob(carrierFile);
    const requiredPixels = Math.ceil((packet.byteLength * 8) / 3);
    const { width, height } = computeCanvasDimensions(
      img.naturalWidth || img.width,
      img.naturalHeight || img.height,
      requiredPixels
    );

    canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;

    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      throw new Error('PNG LSB kodlaması için 2D Canvas bağlamı oluşturulamadı.');
    }

    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    const imageData = ctx.getImageData(0, 0, width, height);
    writePacketToRgbLsb(imageData.data, packet);
    ctx.putImageData(imageData, 0, 0);

    const pngBlob = await new Promise((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (blob) {
          resolve(blob);
        } else {
          reject(new Error('Kayıpsız PNG çıktısı oluşturulamadı.'));
        }
      }, 'image/png');
    });

    canvas.width = 0;
    canvas.height = 0;

    const baseName = (carrierFile.name || 'tasiyici')
      .replace(/\.[^/.]+$/, '')
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .slice(0, 36);
    const pngFile = new File([pngBlob], `${baseName || 'stego'}_lsb.png`, { type: 'image/png' });

    return { pngFile, payloadBytes, width, height };
  } finally {
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
    if (envelope) zeroizeBuffer(envelope);
    if (secretFileBytes) zeroizeBuffer(secretFileBytes);
    if (packet) zeroizeBuffer(packet);
  }
}

/**
 * Alınan kayıpsız PNG dosyasının RGB LSB bitlerinden gizli veriyi çıkarır ve çözer.
 * @param {Blob|File} pngBlob
 * @param {import('./sessionCipher.js').SessionCipher} sessionCipher
 * @returns {Promise<{ kind: 'text', text: string } | { kind: 'file', name: string, mimeType: string, size: number, blob: Blob }>}
 */
export async function decodeLsbFromPng(pngBlob, sessionCipher) {
  if (!pngBlob) {
    throw new Error('Çözümlenecek PNG dosyası bulunamadı.');
  }
  if (!sessionCipher || !sessionCipher.isReady()) {
    throw new Error('Steganografi çözümlemesi için aktif ECDH oturum anahtarı gerekir.');
  }

  let keyIdBytes = null;
  let ivBytes = null;
  let ctBytes = null;
  let plainEnvelope = null;
  let canvas = null;

  try {
    const img = await loadImageFromBlob(pngBlob);
    const width = img.naturalWidth || img.width;
    const height = img.naturalHeight || img.height;
    if (!width || !height) {
      throw new Error('PNG boyutları okunamadı.');
    }

    canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;

    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      throw new Error('PNG çözümü için Canvas bağlamı oluşturulamadı.');
    }

    ctx.drawImage(img, 0, 0, width, height);
    const rgbaData = ctx.getImageData(0, 0, width, height).data;
    canvas.width = 0;
    canvas.height = 0;

    const maxBytesCapacity = Math.floor((width * height * 3) / 8);
    if (maxBytesCapacity < 28) {
      throw new Error('Bu PNG dosyasında geçerli bir LSB verisi yok.');
    }

    let cursor = readBytesFromRgbLsb(rgbaData, 0, 5);
    const header = cursor.bytes;
    if (
      header[0] !== STEGO_MAGIC[0] ||
      header[1] !== STEGO_MAGIC[1] ||
      header[2] !== STEGO_MAGIC[2] ||
      header[3] !== STEGO_MAGIC[3]
    ) {
      throw new Error('Bu PNG dosyasında PairWire LSB steganografi verisi bulunamadı.');
    }

    const keyIdLen = header[4];
    if (keyIdLen === 0 || keyIdLen > 64 || 5 + keyIdLen + 16 > maxBytesCapacity) {
      throw new Error('Steganografi anahtar başlığı geçersiz.');
    }

    cursor = readBytesFromRgbLsb(rgbaData, cursor.nextBitOffset, keyIdLen);
    keyIdBytes = cursor.bytes;
    const keyId = textDecoder.decode(keyIdBytes);

    cursor = readBytesFromRgbLsb(rgbaData, cursor.nextBitOffset, 12);
    ivBytes = cursor.bytes;

    cursor = readBytesFromRgbLsb(rgbaData, cursor.nextBitOffset, 4);
    const ctLen = new DataView(
      cursor.bytes.buffer,
      cursor.bytes.byteOffset,
      cursor.bytes.byteLength
    ).getUint32(0, false);

    const consumedBytes = 5 + keyIdLen + 12 + 4;
    if (ctLen < 17 || consumedBytes + ctLen > maxBytesCapacity || ctLen > MAX_STEGO_PAYLOAD_BYTES + 1024) {
      throw new Error('Şifreli steganografi veri uzunluğu geçersiz veya bozuk.');
    }

    cursor = readBytesFromRgbLsb(rgbaData, cursor.nextBitOffset, ctLen);
    ctBytes = cursor.bytes;

    plainEnvelope = await sessionCipher.decryptBinary(ivBytes, ctBytes, {
      keyId,
      aadLabel: STEGO_AAD_LABEL,
    });

    return decodeEnvelope(plainEnvelope);
  } finally {
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
    if (keyIdBytes) zeroizeBuffer(keyIdBytes);
    if (ivBytes) zeroizeBuffer(ivBytes);
    if (ctBytes) zeroizeBuffer(ctBytes);
    if (plainEnvelope) zeroizeBuffer(plainEnvelope);
  }
}
