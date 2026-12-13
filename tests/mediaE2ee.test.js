import assert from 'node:assert/strict';
import test from 'node:test';

if (!globalThis.window) {
  globalThis.window = globalThis;
}

const { MediaFrameCipher, deriveMediaFrameKeyBytes } = await import(
  '../js/crypto/mediaFrameCipher.js'
);

test('deriveMediaFrameKeyBytes provides domain separation across epochs', async () => {
  const rootKey = new Uint8Array(32).fill(0x5a);
  const k0 = await deriveMediaFrameKeyBytes(rootKey, 'epoch-0');
  const k1 = await deriveMediaFrameKeyBytes(rootKey, 'epoch-1');
  assert.equal(k0.byteLength, 32);
  assert.equal(k1.byteLength, 32);
  assert.notDeepEqual(k0, k1);
  assert.notDeepEqual(k0, rootKey);
});

test('MediaFrameCipher encrypts/decrypts video & audio frames, preserves unencrypted header, and rejects tampering/replay/wrong key', async () => {
  const rootKey = globalThis.crypto.getRandomValues(new Uint8Array(32));
  const mediaKey = await deriveMediaFrameKeyBytes(rootKey, 'epoch-0');
  const wrongKey = await deriveMediaFrameKeyBytes(rootKey, 'epoch-wrong');

  const senderCipher = new MediaFrameCipher();
  const receiverCipher = new MediaFrameCipher();
  const wrongCipher = new MediaFrameCipher();

  await senderCipher.setKeyBytes(mediaKey);
  await receiverCipher.setKeyBytes(mediaKey);
  await wrongCipher.setKeyBytes(wrongKey);

  // Video key frame (10-byte unencrypted header preserved)
  const rawVideoKeyFrame = new Uint8Array(64);
  for (let i = 0; i < rawVideoKeyFrame.length; i += 1) {
    rawVideoKeyFrame[i] = i & 0xff;
  }

  const encryptedVideo = await senderCipher.encryptFrame(rawVideoKeyFrame, {
    mediaKind: 'video',
    frameType: 'key',
  });
  assert.deepEqual(encryptedVideo.subarray(0, 10), rawVideoKeyFrame.subarray(0, 10));
  assert.notDeepEqual(encryptedVideo.subarray(10, 64), rawVideoKeyFrame.subarray(10, 64));

  const decryptedVideo = await receiverCipher.decryptFrame(encryptedVideo, {
    mediaKind: 'video',
    frameType: 'key',
  });
  assert.deepEqual(decryptedVideo, rawVideoKeyFrame);

  // Replay must reject
  await assert.rejects(() =>
    receiverCipher.decryptFrame(encryptedVideo, { mediaKind: 'video', frameType: 'key' })
  );

  // Tampered unencrypted header must fail AAD check
  const encFresh = await senderCipher.encryptFrame(rawVideoKeyFrame, {
    mediaKind: 'video',
    frameType: 'delta',
  });
  const tamperedHeader = new Uint8Array(encFresh);
  tamperedHeader[0] ^= 0xff;
  await assert.rejects(() =>
    receiverCipher.decryptFrame(tamperedHeader, { mediaKind: 'video', frameType: 'delta' })
  );

  // Tampered ciphertext body must reject
  const tamperedBody = new Uint8Array(encFresh);
  tamperedBody[12] ^= 0x01;
  await assert.rejects(() =>
    receiverCipher.decryptFrame(tamperedBody, { mediaKind: 'video', frameType: 'delta' })
  );

  // Wrong key must reject
  await assert.rejects(() =>
    wrongCipher.decryptFrame(encFresh, { mediaKind: 'video', frameType: 'delta' })
  );

  // Audio frame (1-byte unencrypted header preserved)
  const rawAudioFrame = new Uint8Array(32).fill(0x33);
  rawAudioFrame[0] = 0x78;
  const encAudio = await senderCipher.encryptFrame(rawAudioFrame, { mediaKind: 'audio' });
  assert.equal(encAudio[0], 0x78);
  const decAudio = await receiverCipher.decryptFrame(encAudio, { mediaKind: 'audio' });
  assert.deepEqual(decAudio, rawAudioFrame);

  senderCipher.destroy();
  receiverCipher.destroy();
  wrongCipher.destroy();
  assert.equal(senderCipher.isReady(), false);
});
