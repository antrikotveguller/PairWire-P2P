import { MediaFrameCipher } from '../crypto/mediaFrameCipher.js';

const cipher = new MediaFrameCipher();
let passthroughEnabled = false;

function handleTransform(transformer, direction, mediaKind) {
  if (!transformer || !transformer.readable || !transformer.writable) return;

  const streamTransform = new TransformStream({
    async transform(encodedFrame, controller) {
      if (passthroughEnabled) {
        controller.enqueue(encodedFrame);
        return;
      }

      if (!cipher.isReady()) {
        // Anahtar henüz kurulmadıysa şifresiz kare sızdırmak yerine düşür
        return;
      }

      try {
        const inputBytes = new Uint8Array(encodedFrame.data);
        const frameType = typeof encodedFrame.type === 'string' ? encodedFrame.type : '';
        const outputBytes =
          direction === 'encrypt'
            ? await cipher.encryptFrame(inputBytes, { mediaKind, frameType })
            : await cipher.decryptFrame(inputBytes, { mediaKind, frameType });

        encodedFrame.data = outputBytes.buffer;
        controller.enqueue(encodedFrame);
      } catch {
        // Kurcalanmış veya yanlış anahtarlı kare sessizce düşürülür
      }
    },
  });

  transformer.readable.pipeThrough(streamTransform).pipeTo(transformer.writable).catch(() => {});
}

self.addEventListener('message', async (event) => {
  const data = event.data;
  if (!data || typeof data !== 'object') return;

  if (data.type === 'set-key' && data.keyBytes) {
    try {
      const bytes =
        data.keyBytes instanceof Uint8Array
          ? data.keyBytes
          : new Uint8Array(data.keyBytes);
      await cipher.setKeyBytes(bytes);
      bytes.fill(0);
    } catch {
      // ignore invalid key update
    }
  } else if (data.type === 'set-passthrough') {
    passthroughEnabled = Boolean(data.enabled);
  } else if (data.type === 'destroy') {
    passthroughEnabled = false;
    cipher.destroy();
  }
});

self.addEventListener('rtctransform', (event) => {
  const transformer = event.transformer;
  const options = transformer?.options || {};
  const direction = options.direction === 'decrypt' ? 'decrypt' : 'encrypt';
  const mediaKind = options.mediaKind === 'audio' ? 'audio' : 'video';
  handleTransform(transformer, direction, mediaKind);
});
