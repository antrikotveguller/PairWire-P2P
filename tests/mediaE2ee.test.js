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

test('MediaFrameCipher retains previous epoch key as decrypt fallback during key rotation', async () => {
  const rootKey = globalThis.crypto.getRandomValues(new Uint8Array(32));
  const key0 = await deriveMediaFrameKeyBytes(rootKey, 'epoch-0');
  const key1 = await deriveMediaFrameKeyBytes(rootKey, 'epoch-1');

  const sender = new MediaFrameCipher();
  const receiver = new MediaFrameCipher();

  await sender.setKeyBytes(key0);
  await receiver.setKeyBytes(key0);

  const rawFrame = new Uint8Array(40).fill(0x2a);
  const inFlightFromEpoch0 = await sender.encryptFrame(rawFrame, {
    mediaKind: 'video',
    frameType: 'delta',
  });

  // Receiver rotates to epoch-1 slightly before in-flight epoch-0 packet arrives
  await receiver.setKeyBytes(key1);
  const decrypted = await receiver.decryptFrame(inFlightFromEpoch0, {
    mediaKind: 'video',
    frameType: 'delta',
  });
  assert.deepEqual(decrypted, rawFrame);

  sender.destroy();
  receiver.destroy();
});

test('PeerConnectionManager preserves pendingMediaKeyBytes across _initPeerConnection and clears on explicit close', async () => {
  const { PeerConnectionManager } = await import('../js/webrtc/connection.js');
  const manager = new PeerConnectionManager();
  const key = globalThis.crypto.getRandomValues(new Uint8Array(32));
  await manager.setMediaEncryptionKey(key);
  assert.deepEqual(manager.pendingMediaKeyBytes, key);

  // Simulate _initPeerConnection internal close preserving the newly derived media key
  manager.close({ preserveMediaKey: true });
  assert.deepEqual(manager.pendingMediaKeyBytes, key);

  // Explicit close must wipe pendingMediaKeyBytes
  manager.close();
  assert.equal(manager.pendingMediaKeyBytes, null);
});

test('MediaCallFeature.startVirtualScreenShare prepares visibility before captureStream and attaches virtual track', async () => {
  const { MediaCallFeature } = await import('../js/features/mediaCall.js');
  const events = [];
  let replacedTrack = null;
  let requestedFrame = false;

  const fakeTrack = {
    kind: 'video',
    enabled: false,
    readyState: 'live',
    contentHint: '',
    requestFrame() {
      requestedFrame = true;
    },
    stop() {},
  };
  const fakeStream = {
    getVideoTracks: () => [fakeTrack],
    getTracks: () => [fakeTrack],
  };
  const fakeCanvas = {
    captureStream: () => {
      events.push('captureStream');
      return fakeStream;
    },
  };
  const fakeSender = {
    replaceTrack: async (track) => {
      events.push('replaceTrack');
      replacedTrack = track;
    },
    getParameters: () => ({ encodings: [{ active: false }] }),
    setParameters: async () => {},
  };

  const mediaCall = new MediaCallFeature({
    onPrepareVirtualScreen: () => {
      events.push('prepareVisible');
    },
    onScreenShareChange: (sharing, virtual) => {
      events.push(`change:${sharing}:${virtual}`);
    },
  });

  const res = await mediaCall.startVirtualScreenShare(fakeSender, fakeCanvas);
  assert.deepEqual(res, { active: true, virtual: true });
  assert.equal(events[0], 'prepareVisible');
  assert.equal(events[1], 'captureStream');
  assert.equal(events[2], 'replaceTrack');
  assert.equal(replacedTrack, fakeTrack);
  assert.equal(fakeTrack.enabled, true);
  assert.equal(fakeTrack.contentHint, 'detail');
  assert.equal(requestedFrame, true);
});

test('MediaCallFeature.toggleScreenShare tracks acquiring state and attaches native display track without duplicate gate when confirmed', async () => {
  const { MediaCallFeature } = await import('../js/features/mediaCall.js');
  const prevNav = globalThis.navigator;
  const acquiringStates = [];
  let forcePromptArg = null;
  let replacedTrack = null;

  const screenTrack = {
    kind: 'video',
    enabled: false,
    readyState: 'live',
    contentHint: '',
    onended: null,
    stop() {},
  };
  const screenStream = {
    getVideoTracks: () => [screenTrack],
    getTracks: () => [screenTrack],
  };

  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      mediaDevices: {
        getDisplayMedia: async () => screenStream,
      },
    },
  });

  try {
    const fakeGate = {
      setAcquiringMedia: (val) => acquiringStates.push(val),
      isSessionConfirmed: () => true,
      quarantineAndConfirm: async (stream, opts) => {
        forcePromptArg = opts.forcePrompt;
        return { approved: true, aborted: false, stream };
      },
    };
    const fakeSender = {
      replaceTrack: async (track) => {
        replacedTrack = track;
      },
      getParameters: () => ({ encodings: [{}] }),
      setParameters: async () => {},
    };

    const mediaCall = new MediaCallFeature({
      hardwareGate: fakeGate,
      onRequestPermission: async () => true,
    });

    const res = await mediaCall.toggleScreenShare(fakeSender, null);
    assert.deepEqual(res, { active: true, virtual: false });
    assert.deepEqual(acquiringStates, [true, false]);
    assert.equal(forcePromptArg, false);
    assert.equal(replacedTrack, screenTrack);
    assert.equal(screenTrack.enabled, true);
    assert.equal(screenTrack.contentHint, 'detail');
  } finally {
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: prevNav,
    });
  }
});

