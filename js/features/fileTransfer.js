import { stripImageMetadata } from '../security/metadataStripper.js';

export const MAX_FILE_SIZE_BYTES = 104857600; // 100 MB (100 * 1024 * 1024)
const CHUNK_SIZE_BYTES = 16384; // 16 KB güvenli SCTP parça boyutu
const BUFFER_LOW_THRESHOLD = 262144; // 256 KB
const BUFFER_HIGH_WATER_MARK = 1048576; // 1 MB
const INCOMING_BLOB_COMPACT_BYTES = 4 * 1024 * 1024; // Her 4 MB'ta parçaları tek Blob segmentine sıkıştır
const PROGRESS_THROTTLE_MS = 100;
const DANGEROUS_MIME_PATTERN = /(html|svg|xml|javascript|ecmascript|vbscript)/i;
const VALID_MIME_PATTERN = /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i;
const SHA256_HEX_PATTERN = /^[0-9a-f]{64}$/i;

function getCryptoApi() {
  return globalThis.crypto || globalThis.window?.crypto || null;
}

async function computeSha256Hex(blobOrBuffer) {
  const cryptoObj = getCryptoApi();
  if (!cryptoObj?.subtle || typeof cryptoObj.subtle.digest !== 'function') {
    throw new Error('Web Crypto SHA-256 doğrulaması kullanılamıyor.');
  }
  const buffer =
    blobOrBuffer instanceof ArrayBuffer ? blobOrBuffer : await blobOrBuffer.arrayBuffer();
  const digest = await cryptoObj.subtle.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export function sanitizeTransferFilename(rawName) {
  const cleaned = String(rawName || 'dosya')
    .replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]+/g, '')
    .replace(/[\\/]+/g, '_')
    .replace(/\.{2,}/g, '.')
    .trim()
    .replace(/^\.+/, '')
    .slice(0, 180);
  return cleaned || 'dosya';
}

export function sanitizeReceivedMime(rawMime) {
  const baseMime = String(rawMime || '')
    .split(';')[0]
    .trim()
    .toLowerCase();
  if (!baseMime || !VALID_MIME_PATTERN.test(baseMime) || DANGEROUS_MIME_PATTERN.test(baseMime)) {
    return 'application/octet-stream';
  }
  return baseMime;
}

export class FileTransferFeature {
  constructor(callbacks = {}) {
    this.callbacks = callbacks;
    this.channel = null;
    this.sendQueue = [];
    this.isSending = false;
    this.activeIncoming = null;
    this.objectUrls = [];
    this._incomingQueue = Promise.resolve();
  }

  _nextTransferId() {
    const cryptoObj = globalThis.crypto || globalThis.window?.crypto;
    if (cryptoObj && typeof cryptoObj.randomUUID === 'function') {
      return cryptoObj.randomUUID();
    }
    throw new Error('Web Crypto randomUUID kullanılamıyor.');
  }

  attachChannel(channel) {
    this.detach();
    this.channel = channel;
    channel.binaryType = 'arraybuffer';
    channel.bufferedAmountLowThreshold = BUFFER_LOW_THRESHOLD;

    channel.onopen = () => {
      if (this.channel !== channel) return;
      if (typeof this.callbacks.onStateChange === 'function') {
        this.callbacks.onStateChange('open');
      }
      if (this.sendQueue.length > 0 && !this.isSending) {
        void this._processSendQueue();
      }
    };

    channel.onclose = () => {
      if (this.channel !== channel) return;
      this.sendQueue = [];
      this._abortActiveIncoming('Bağlantı kapandığı için dosya alımı kesildi.');
      if (typeof this.callbacks.onStateChange === 'function') {
        this.callbacks.onStateChange('closed');
      }
    };

    channel.onerror = () => {
      if (this.channel !== channel) return;
      this._abortActiveIncoming('Dosya transfer kanalında bir hata oluştu.');
      if (typeof this.callbacks.onError === 'function') {
        this.callbacks.onError('Dosya transfer kanalında bir hata oluştu.');
      }
    };

    channel.onmessage = (event) => {
      const payload = event?.data;
      const run = this._incomingQueue.then(async () => {
        if (this.channel !== channel) return;
        await this._handleIncomingMessage(payload);
      });
      this._incomingQueue = run.catch(() => {});
      return run;
    };

    if (channel.readyState === 'open' && typeof this.callbacks.onStateChange === 'function') {
      this.callbacks.onStateChange('open');
    }
  }

  isOpen() {
    return Boolean(this.channel && this.channel.readyState === 'open');
  }

  validateFile(file) {
    if (!file) {
      throw new Error('Geçerli bir dosya seçilmedi.');
    }
    if (file.size === 0) {
      throw new Error('Boş (0 bayt) dosyalar aktarılamaz.');
    }
    if (file.size > MAX_FILE_SIZE_BYTES) {
      throw new Error(
        `"${file.name}" dosyası 100 MB (104.857.600 bayt) sınırını aşıyor.`
      );
    }
  }

  enqueueFile(file, options = {}) {
    if (
      !this.channel ||
      (this.channel.readyState !== 'open' && this.channel.readyState !== 'connecting')
    ) {
      throw new Error('Dosya göndermek için P2P dosya transfer kanalı açık olmalıdır.');
    }

    this.validateFile(file);

    const transferId = this._nextTransferId();
    const task = {
      id: transferId,
      file,
      skipMetadataStrip: Boolean(options && options.skipMetadataStrip),
    };

    this._emitUpdate({
      id: transferId,
      direction: 'send',
      name: file.name,
      size: file.size,
      mimeType: file.type || 'application/octet-stream',
      transferredBytes: 0,
      percent: 0,
      status: 'queued',
    });

    this.sendQueue.push(task);
    if (this.channel.readyState === 'open') {
      void this._processSendQueue();
    }
    return transferId;
  }

  async _processSendQueue() {
    if (this.isSending) return;
    if (!this.channel || this.channel.readyState !== 'open') return;
    this.isSending = true;

    try {
      while (this.sendQueue.length > 0 && this.channel && this.channel.readyState === 'open') {
        const task = this.sendQueue.shift();
        try {
          await this._sendSingleFile(task);
        } catch (error) {
          this._emitUpdate({
            id: task.id,
            direction: 'send',
            name: task.file.name,
            size: task.file.size,
            transferredBytes: 0,
            percent: 0,
            status: 'error',
            errorMessage: error?.message || 'Dosya gönderimi başarısız oldu.',
          });
        }
      }
    } finally {
      this.isSending = false;
    }
  }

  async _sendSingleFile(task) {
    const { id } = task;
    let { file } = task;
    const channel = this.channel;

    if (!channel || channel.readyState !== 'open') {
      throw new Error('Dosya transfer kanalı kapalı.');
    }

    if (!task.skipMetadataStrip) {
      const strippedResult = await stripImageMetadata(file);
      if (strippedResult.stripped) {
        file = strippedResult.file;
        task.file = file;
        if (typeof this.callbacks.onMetadataStripped === 'function') {
          this.callbacks.onMetadataStripped({
            name: file.name,
            originalSize: strippedResult.originalSize,
            cleanedSize: strippedResult.cleanedSize,
          });
        }
      }
    }

    this.validateFile(file);

    const fileSha256 = await computeSha256Hex(file);

    if (!this.channel || this.channel !== channel || channel.readyState !== 'open') {
      throw new Error('Dosya hazırlanırken veri kanalı kapandı.');
    }

    this._emitUpdate({
      id,
      direction: 'send',
      name: file.name,
      size: file.size,
      transferredBytes: 0,
      percent: 0,
      status: 'transferring',
    });

    const totalChunks = Math.ceil(file.size / CHUNK_SIZE_BYTES);
    channel.send(
      JSON.stringify({
        type: 'file-meta',
        id,
        name: sanitizeTransferFilename(file.name),
        size: file.size,
        mimeType: file.type || 'application/octet-stream',
        totalChunks,
      })
    );

    let offset = 0;
    let sentChunks = 0;
    let lastEmitAt = 0;
    let lastPercent = -1;

    while (offset < file.size) {
      if (!this.channel || this.channel !== channel || channel.readyState !== 'open') {
        throw new Error('Gönderim sırasında bağlantı kesildi.');
      }

      if (channel.bufferedAmount > BUFFER_HIGH_WATER_MARK) {
        await this._waitForBufferDrain(channel);
        if (!this.channel || this.channel !== channel || channel.readyState !== 'open') {
          throw new Error('Gönderim sırasında bağlantı kesildi.');
        }
      }

      const slice = file.slice(offset, offset + CHUNK_SIZE_BYTES);
      const chunkBuffer = await slice.arrayBuffer();

      if (chunkBuffer.byteLength === 0) {
        throw new Error('Dosya parçası okunamadı.');
      }

      if (!this.channel || this.channel !== channel || channel.readyState !== 'open') {
        throw new Error('Gönderim sırasında bağlantı kesildi.');
      }

      channel.send(chunkBuffer);

      offset += chunkBuffer.byteLength;
      sentChunks += 1;
      const percent = Math.min(100, Math.round((offset / file.size) * 100));
      const now = performance.now();

      if (
        offset >= file.size ||
        percent !== lastPercent && now - lastEmitAt >= PROGRESS_THROTTLE_MS
      ) {
        lastEmitAt = now;
        lastPercent = percent;
        this._emitUpdate({
          id,
          direction: 'send',
          name: file.name,
          size: file.size,
          transferredBytes: offset,
          percent,
          status: 'transferring',
        });
      }
    }

    if (offset !== file.size || sentChunks !== totalChunks) {
      throw new Error('Dosya gönderimi bütünlük kontrolünden geçemedi.');
    }

    if (!this.channel || this.channel !== channel || channel.readyState !== 'open') {
      throw new Error('Tamamlama sinyali gönderilirken bağlantı kesildi.');
    }

    channel.send(
      JSON.stringify({
        type: 'file-complete',
        id,
        size: file.size,
        totalChunks: sentChunks,
        sha256: fileSha256,
      })
    );

    this._emitUpdate({
      id,
      direction: 'send',
      name: file.name,
      size: file.size,
      transferredBytes: file.size,
      percent: 100,
      status: 'completed',
    });
  }

  _waitForBufferDrain(channel) {
    return new Promise((resolve, reject) => {
      if (channel.readyState !== 'open') {
        reject(new Error('Veri kanalı kapandı.'));
        return;
      }

      if (channel.bufferedAmount <= BUFFER_LOW_THRESHOLD) {
        resolve();
        return;
      }

      let settled = false;
      let pollTimer = null;

      const cleanup = () => {
        if (pollTimer !== null) {
          clearInterval(pollTimer);
          pollTimer = null;
        }
        channel.removeEventListener('bufferedamountlow', onLow);
        channel.removeEventListener('close', onClose);
        channel.removeEventListener('error', onClose);
      };

      const onLow = () => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve();
      };

      const onClose = () => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error('Tampon boşalmayı beklerken bağlantı kapandı.'));
      };

      channel.addEventListener('bufferedamountlow', onLow);
      channel.addEventListener('close', onClose);
      channel.addEventListener('error', onClose);

      pollTimer = globalThis.setInterval(() => {
        if (channel.readyState !== 'open') {
          onClose();
        } else if (channel.bufferedAmount <= BUFFER_LOW_THRESHOLD) {
          onLow();
        }
      }, 50);
    });
  }

  _compactPendingBuffers(incoming) {
    if (!incoming || incoming.pendingBuffers.length === 0) return;
    incoming.blobParts.push(new Blob(incoming.pendingBuffers));
    incoming.pendingBuffers = [];
    incoming.pendingBytes = 0;
  }

  _failIncomingIntegrity(reason) {
    this._abortActiveIncoming(reason);
    if (typeof this.callbacks.onError === 'function') {
      this.callbacks.onError(reason);
    }
  }

  async _handleIncomingMessage(data) {
    if (typeof data === 'string') {
      let packet;
      try {
        packet = JSON.parse(data);
      } catch {
        return;
      }

      if (!packet || typeof packet !== 'object') return;

      if (packet.type === 'file-meta') {
        if (
          typeof packet.size !== 'number' ||
          !Number.isSafeInteger(packet.size) ||
          packet.size <= 0 ||
          packet.size > MAX_FILE_SIZE_BYTES
        ) {
          if (typeof this.callbacks.onError === 'function') {
            this.callbacks.onError('Karşı taraftan 100 MB sınırını aşan veya geçersiz dosya bildirimi geldi.');
          }
          return;
        }

        let expectedChunks = null;
        if (packet.totalChunks !== undefined) {
          if (
            typeof packet.totalChunks !== 'number' ||
            !Number.isSafeInteger(packet.totalChunks) ||
            packet.totalChunks <= 0 ||
            packet.totalChunks > packet.size
          ) {
            if (typeof this.callbacks.onError === 'function') {
              this.callbacks.onError('Karşı taraftan geçersiz dosya parça sayısı bildirimi geldi.');
            }
            return;
          }
          expectedChunks = packet.totalChunks;
        }

        if (this.activeIncoming) {
          this._abortActiveIncoming('Yeni dosya transferi başlatıldığı için önceki aktarım kesildi.');
        }

        this.activeIncoming = {
          id: packet.id || this._nextTransferId(),
          name: sanitizeTransferFilename(packet.name),
          size: packet.size,
          expectedChunks,
          mimeType: sanitizeReceivedMime(packet.mimeType),
          receivedBytes: 0,
          receivedChunks: 0,
          blobParts: [],
          pendingBuffers: [],
          pendingBytes: 0,
          lastEmitAt: 0,
          lastPercent: -1,
        };

        this._emitUpdate({
          id: this.activeIncoming.id,
          direction: 'receive',
          name: this.activeIncoming.name,
          size: this.activeIncoming.size,
          transferredBytes: 0,
          percent: 0,
          status: 'transferring',
        });
      } else if (packet.type === 'file-complete') {
        if (!this.activeIncoming || this.activeIncoming.id !== packet.id) return;

        const incoming = this.activeIncoming;
        if (incoming.receivedBytes !== incoming.size) {
          this._failIncomingIntegrity(
            `Dosya bütünlüğü hatası: "${incoming.name}" eksik veya bozuk alındı (${incoming.receivedBytes} / ${incoming.size} bayt).`
          );
          return;
        }

        if (incoming.expectedChunks !== null && incoming.receivedChunks !== incoming.expectedChunks) {
          this._failIncomingIntegrity(
            `Dosya bütünlüğü hatası: "${incoming.name}" parça sayısı uyuşmuyor (${incoming.receivedChunks} / ${incoming.expectedChunks}).`
          );
          return;
        }

        if (
          (packet.size !== undefined && packet.size !== incoming.size) ||
          (packet.totalChunks !== undefined && packet.totalChunks !== incoming.receivedChunks)
        ) {
          this._failIncomingIntegrity(
            `Dosya bütünlüğü hatası: "${incoming.name}" tamamlanma bildirimi alınan veriyle uyuşmuyor.`
          );
          return;
        }

        const expectedSha256 = typeof packet.sha256 === 'string' ? packet.sha256.trim().toLowerCase() : '';
        if (!SHA256_HEX_PATTERN.test(expectedSha256)) {
          this._failIncomingIntegrity(
            `Dosya bütünlüğü hatası: "${incoming.name}" için geçerli SHA-256 doğrulama özeti eksik.`
          );
          return;
        }

        this.activeIncoming = null;

        this._compactPendingBuffers(incoming);
        const blob = new Blob(incoming.blobParts, { type: incoming.mimeType });
        incoming.blobParts = [];
        incoming.pendingBuffers = [];

        if (blob.size !== incoming.size) {
          const reason = `Dosya bütünlüğü hatası: "${incoming.name}" oluşturulan dosya boyutu uyuşmuyor.`;
          this._emitUpdate({
            id: incoming.id,
            direction: 'receive',
            name: incoming.name,
            size: incoming.size,
            transferredBytes: blob.size,
            percent: 0,
            status: 'error',
            errorMessage: reason,
          });
          if (typeof this.callbacks.onError === 'function') {
            this.callbacks.onError(reason);
          }
          return;
        }

        let actualSha256 = '';
        try {
          actualSha256 = await computeSha256Hex(blob);
        } catch {
          actualSha256 = '';
        }

        if (!actualSha256 || actualSha256 !== expectedSha256) {
          const reason = `Dosya bütünlüğü hatası: "${incoming.name}" SHA-256 özeti uyuşmuyor (bozulma veya müdahale olabilir).`;
          this._emitUpdate({
            id: incoming.id,
            direction: 'receive',
            name: incoming.name,
            size: incoming.size,
            transferredBytes: incoming.receivedBytes,
            percent: 0,
            status: 'error',
            errorMessage: reason,
          });
          if (typeof this.callbacks.onError === 'function') {
            this.callbacks.onError(reason);
          }
          return;
        }

        if (!this.channel) {
          return;
        }

        const downloadUrl = URL.createObjectURL(blob);
        this.objectUrls.push(downloadUrl);

        this._emitUpdate({
          id: incoming.id,
          direction: 'receive',
          name: incoming.name,
          size: incoming.size,
          mimeType: incoming.mimeType,
          transferredBytes: incoming.receivedBytes,
          percent: 100,
          status: 'completed',
          downloadUrl,
          blob,
        });
      }
      return;
    }

    if (!this.activeIncoming) return;

    const buffer = data instanceof ArrayBuffer ? data : await data.arrayBuffer();
    if (!this.activeIncoming) return;

    if (buffer.byteLength === 0) {
      this._failIncomingIntegrity(
        `Dosya bütünlüğü hatası: "${this.activeIncoming.name}" aktarımında boş veri parçası alındı.`
      );
      return;
    }

    if (
      this.activeIncoming.receivedBytes + buffer.byteLength > this.activeIncoming.size ||
      this.activeIncoming.receivedBytes + buffer.byteLength > MAX_FILE_SIZE_BYTES
    ) {
      this._failIncomingIntegrity(
        `Dosya bütünlüğü hatası: "${this.activeIncoming.name}" için gelen veri bildirilen boyutu aştı.`
      );
      return;
    }

    if (
      this.activeIncoming.expectedChunks !== null &&
      this.activeIncoming.receivedChunks + 1 > this.activeIncoming.expectedChunks
    ) {
      this._failIncomingIntegrity(
        `Dosya bütünlüğü hatası: "${this.activeIncoming.name}" parça sayısı bildirilen toplamı aştı.`
      );
      return;
    }

    this.activeIncoming.pendingBuffers.push(buffer);
    this.activeIncoming.pendingBytes += buffer.byteLength;
    this.activeIncoming.receivedBytes += buffer.byteLength;
    this.activeIncoming.receivedChunks += 1;

    if (this.activeIncoming.pendingBytes >= INCOMING_BLOB_COMPACT_BYTES) {
      this._compactPendingBuffers(this.activeIncoming);
    }

    const percent = Math.min(
      100,
      Math.round((this.activeIncoming.receivedBytes / this.activeIncoming.size) * 100)
    );
    const now = performance.now();

    if (
      this.activeIncoming.receivedBytes >= this.activeIncoming.size ||
      (percent !== this.activeIncoming.lastPercent &&
        now - this.activeIncoming.lastEmitAt >= PROGRESS_THROTTLE_MS)
    ) {
      this.activeIncoming.lastEmitAt = now;
      this.activeIncoming.lastPercent = percent;
      this._emitUpdate({
        id: this.activeIncoming.id,
        direction: 'receive',
        name: this.activeIncoming.name,
        size: this.activeIncoming.size,
        transferredBytes: this.activeIncoming.receivedBytes,
        percent,
        status: 'transferring',
      });
    }
  }

  _abortActiveIncoming(reason) {
    if (!this.activeIncoming) return;
    const aborted = this.activeIncoming;
    aborted.blobParts = [];
    aborted.pendingBuffers = [];
    aborted.pendingBytes = 0;
    this.activeIncoming = null;
    this._emitUpdate({
      id: aborted.id,
      direction: 'receive',
      name: aborted.name,
      size: aborted.size,
      transferredBytes: aborted.receivedBytes,
      percent: Math.min(100, Math.round((aborted.receivedBytes / aborted.size) * 100)),
      status: 'error',
      errorMessage: reason,
    });
  }

  _emitUpdate(transferState) {
    if (typeof this.callbacks.onTransferUpdate === 'function') {
      this.callbacks.onTransferUpdate(transferState);
    }
  }

  detach() {
    this.sendQueue = [];
    this.isSending = false;
    this._abortActiveIncoming('Transfer kanalı kapatıldı.');

    if (!this.channel) return;
    this.channel.onopen = null;
    this.channel.onclose = null;
    this.channel.onerror = null;
    this.channel.onmessage = null;
    this.channel = null;
  }

  clearMemory() {
    this.detach();
    this.objectUrls.forEach((url) => URL.revokeObjectURL(url));
    this.objectUrls = [];
  }
}
