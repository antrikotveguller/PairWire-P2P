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

test('MediaCallFeature.toggleScreenShare returns canceled on fast NotAllowedError without triggering virtual whiteboard', async () => {
  const { MediaCallFeature } = await import('../js/features/mediaCall.js');
  const prevNav = globalThis.navigator;
  let calls = 0;
  let virtualPrepared = false;

  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      mediaDevices: {
        getDisplayMedia: async () => {
          calls += 1;
          const err = new Error('Permission denied');
          err.name = 'NotAllowedError';
          throw err;
        },
      },
    },
  });

  try {
    const fakeSender = {
      replaceTrack: async () => {},
      getParameters: () => ({ encodings: [{}] }),
      setParameters: async () => {},
    };
    const fakeCanvas = { captureStream: () => null };

    const mediaCall = new MediaCallFeature({
      onRequestPermission: async () => true,
      onPrepareVirtualScreen: () => {
        virtualPrepared = true;
      },
    });

    const res = await mediaCall.toggleScreenShare(fakeSender, fakeCanvas);
    assert.deepEqual(res, { active: false, virtual: false, canceled: true });
    assert.equal(calls, 1);
    assert.equal(virtualPrepared, false);
    assert.equal(mediaCall.isScreenSharing, false);
  } finally {
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: prevNav,
    });
  }
});

test('MediaCallFeature._acquireNativeDisplayStream falls back to virtual screen on explicit permissions policy block', async () => {
  const { MediaCallFeature } = await import('../js/features/mediaCall.js');
  const prevNav = globalThis.navigator;

  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      mediaDevices: {
        getDisplayMedia: async () => {
          const err = new Error(
            'Access to the feature "display-capture" is disallowed by permissions policy.'
          );
          err.name = 'NotAllowedError';
          throw err;
        },
      },
    },
  });

  try {
    const mediaCall = new MediaCallFeature();
    const res = await mediaCall._acquireNativeDisplayStream();
    assert.equal(res.status, 'unsupported');
    assert.equal(res.stream, null);
  } finally {
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: prevNav,
    });
  }
});

test('MediaCallFeature tries screen audio capture first, falls back to video-only, and cleans up all tracks on stopScreenShare', async () => {
  const { MediaCallFeature } = await import('../js/features/mediaCall.js');
  const prevNav = globalThis.navigator;
  const requestedConstraints = [];

  const cameraTrack = { kind: 'video', enabled: true, readyState: 'live', stop() {} };
  const micTrack = { kind: 'audio', enabled: false, readyState: 'live', stop() {} };
  const screenVideoTrack = {
    kind: 'video',
    enabled: false,
    readyState: 'live',
    contentHint: '',
    onended: null,
    stopped: false,
    stop() {
      this.stopped = true;
      this.readyState = 'ended';
    },
  };
  const screenAudioTrack = {
    kind: 'audio',
    enabled: false,
    readyState: 'live',
    onended: null,
    stopped: false,
    stop() {
      this.stopped = true;
      this.readyState = 'ended';
    },
  };
  const screenStream = {
    getVideoTracks: () => [screenVideoTrack],
    getAudioTracks: () => [screenAudioTrack],
    getTracks: () => [screenVideoTrack, screenAudioTrack],
  };

  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      mediaDevices: {
        getDisplayMedia: async (constraints) => {
          requestedConstraints.push(constraints);
          if (requestedConstraints.length === 1) {
            const err = new Error('Audio not supported for this source');
            err.name = 'NotSupportedError';
            throw err;
          }
          if (requestedConstraints.length === 2) {
            const err = new Error('Cursor constraint rejected');
            err.name = 'OverconstrainedError';
            throw err;
          }
          return screenStream;
        },
      },
    },
  });

  try {
    const videoReplacements = [];
    const audioReplacements = [];
    const fakeVideoSender = {
      track: cameraTrack,
      replaceTrack: async (track) => {
        fakeVideoSender.track = track;
        videoReplacements.push(track);
      },
      getParameters: () => ({ encodings: [{}] }),
      setParameters: async () => {},
    };
    const fakeAudioSender = {
      track: micTrack,
      replaceTrack: async (track) => {
        fakeAudioSender.track = track;
        audioReplacements.push(track);
      },
    };

    const mediaCall = new MediaCallFeature({
      onRequestPermission: async () => true,
    });
    mediaCall.localStream = {
      getVideoTracks: () => [cameraTrack],
      getAudioTracks: () => [micTrack],
      getTracks: () => [cameraTrack, micTrack],
    };
    mediaCall.isMuted = true;
    mediaCall.isCameraOff = false;

    const startRes = await mediaCall.toggleScreenShare(fakeVideoSender, null, fakeAudioSender);
    assert.deepEqual(startRes, { active: true, virtual: false });
    assert.deepEqual(requestedConstraints, [
      { video: { cursor: 'always' }, audio: true },
      { video: { cursor: 'always' }, audio: false },
      { video: true, audio: false },
    ]);
    assert.equal(fakeVideoSender.track, screenVideoTrack);
    assert.equal(audioReplacements[0], screenAudioTrack);

    await mediaCall.stopScreenShare(fakeVideoSender, fakeAudioSender);
    assert.equal(screenVideoTrack.stopped, true);
    assert.equal(screenAudioTrack.stopped, true);
    assert.equal(fakeVideoSender.track, cameraTrack);
    assert.equal(cameraTrack.enabled, true);
    assert.equal(fakeAudioSender.track, micTrack);
    assert.equal(micTrack.enabled, false);
    assert.equal(mediaCall.isScreenSharing, false);
  } finally {
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: prevNav,
    });
  }
});

test('MediaCallFeature avoids duplicate hardware-gate modal after pre-flight approval but keeps quarantine for external grants', async () => {
  const { MediaCallFeature } = await import('../js/features/mediaCall.js');
  const { HardwareAccessGate } = await import('../js/security/hardwareGate.js');
  const prevNav = globalThis.navigator;
  const prevDoc = globalThis.document;
  const prevRaf = globalThis.window.requestAnimationFrame;
  const prevMediaStream = globalThis.MediaStream;

  class MockMediaStream {
    constructor(tracks = []) {
      this._tracks = Array.from(tracks || []);
    }
    getTracks() { return this._tracks; }
    getVideoTracks() { return this._tracks.filter((t) => t?.kind === 'video'); }
    getAudioTracks() { return this._tracks.filter((t) => t?.kind === 'audio'); }
  }
  globalThis.MediaStream = MockMediaStream;

  const makeMockBtn = () => {
    const listeners = new Map();
    return {
      addEventListener: (evt, fn) => listeners.set(evt, fn),
      click: () => listeners.get('click')?.(),
      focus: () => {},
    };
  };
  const makeClassList = (initial = []) => {
    const set = new Set(initial);
    return {
      add: (c) => set.add(c),
      remove: (c) => set.delete(c),
      contains: (c) => set.has(c),
    };
  };

  const modalEl = { classList: makeClassList(['hidden']) };
  const approveBtn = makeMockBtn();
  const denyBtn = makeMockBtn();
  let gateModalShownCount = 0;
  const origRemove = modalEl.classList.remove.bind(modalEl.classList);
  modalEl.classList.remove = (c) => {
    if (c === 'hidden') gateModalShownCount += 1;
    origRemove(c);
  };

  let permStatus = null;
  let preFlightPrompts = 0;

  globalThis.window.requestAnimationFrame = (cb) => cb();
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      permissions: {
        query: async () => {
          permStatus = { state: 'prompt', onchange: null };
          return permStatus;
        },
      },
      mediaDevices: {
        getUserMedia: async () => {
          const v = { kind: 'video', enabled: true, readyState: 'live', stop() {} };
          const a = { kind: 'audio', enabled: true, readyState: 'live', stop() {} };
          return new MockMediaStream([v, a]);
        },
      },
    },
  });

  try {
    const gate = new HardwareAccessGate({
      modalEl,
      approveBtn,
      denyBtn,
      messageEl: { textContent: '' },
      statusEl: { textContent: '' },
    });
    await gate.startPermissionWatchers();

    const mediaCall = new MediaCallFeature({
      hardwareGate: gate,
      onRequestPermission: async () => {
        preFlightPrompts += 1;
        return true;
      },
    });

    const fakeVideoSender = { replaceTrack: async () => {}, getParameters: () => ({ encodings: [{}] }), setParameters: async () => {} };
    const fakeAudioSender = { replaceTrack: async () => {} };

    // First call: pre-flight prompt approved -> no redundant second hardware-gate modal
    await mediaCall.attachLocalMediaToTransceivers({
      videoSender: fakeVideoSender,
      audioSender: fakeAudioSender,
    });
    assert.equal(preFlightPrompts, 1);
    assert.equal(gateModalShownCount, 0);

    // Unexpected external permission grant while not acquiring media -> quarantine modal MUST trigger
    permStatus.state = 'granted';
    permStatus.onchange?.();
    assert.equal(gate.hasUnexpectedPermissionGrant(), true);

    const attachPromise = mediaCall.attachLocalMediaToTransceivers({
      videoSender: fakeVideoSender,
      audioSender: fakeAudioSender,
    });
    // Wait a tick for modal to open, then click approveBtn
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(gateModalShownCount, 1);
    approveBtn.click();
    await attachPromise;
    assert.equal(gate.hasUnexpectedPermissionGrant(), false);
  } finally {
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: prevNav,
    });
    globalThis.document = prevDoc;
    globalThis.window.requestAnimationFrame = prevRaf;
    if (prevMediaStream === undefined) {
      delete globalThis.MediaStream;
    } else {
      globalThis.MediaStream = prevMediaStream;
    }
  }
});

test('PeerConnectionManager uses STUN fallback by default and merges configurable TURN entries cleanly', async () => {
  const { PeerConnectionManager, DEFAULT_ICE_SERVERS } = await import('../js/webrtc/connection.js');

  const manager = new PeerConnectionManager();
  assert.deepEqual(
    manager.getRtcConfiguration().iceServers,
    DEFAULT_ICE_SERVERS.map((s) => ({ urls: s.urls }))
  );
  assert.equal(manager.hasTurnServer(), false);

  const turnConfig = manager.setTurnServer({
    urls: 'turn:relay.example.net:3478?transport=tcp',
    username: 'alice',
    credential: 'secret-token',
  });
  assert.equal(manager.hasTurnServer(), true);
  assert.equal(turnConfig.iceServers.length, 3);
  assert.deepEqual(turnConfig.iceServers[2], {
    urls: 'turn:relay.example.net:3478?transport=tcp',
    username: 'alice',
    credential: 'secret-token',
  });

  // Clearing TURN reverts cleanly to STUN-only default fallback
  const cleared = manager.setTurnServer(null);
  assert.equal(manager.hasTurnServer(), false);
  assert.deepEqual(
    cleared.iceServers,
    DEFAULT_ICE_SERVERS.map((s) => ({ urls: s.urls }))
  );
});


