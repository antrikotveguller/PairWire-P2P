import assert from 'node:assert/strict';
import test from 'node:test';

if (!globalThis.window) {
  globalThis.window = globalThis;
}

const { BandwidthManager, LOW_DATA_VIDEO_PARAMS } = await import('../js/features/bandwidthManager.js');
const { ChatFeature } = await import('../js/features/chat.js');
const { evaluateRoomSeatDecision } = await import('../js/webrtc/pinBridge.js');

test('evaluateRoomSeatDecision enforces strict 2-person seat grant and blocks 3rd parties', () => {
  assert.deepEqual(
    evaluateRoomSeatDecision({
      localPid: 'guest-2',
      localEcdhPub: 'pub-2',
      packet: { type: 'room-seat-grant', grantedPid: 'guest-2', grantedEcdhPub: 'pub-2' },
    }),
    { status: 'granted' }
  );

  const thirdPartyGrant = evaluateRoomSeatDecision({
    localPid: 'guest-3',
    localEcdhPub: 'pub-3',
    packet: { type: 'room-seat-grant', grantedPid: 'guest-2', grantedEcdhPub: 'pub-2' },
  });
  assert.equal(thirdPartyGrant.status, 'rejected');

  const lockedReject = evaluateRoomSeatDecision({
    localPid: 'guest-3',
    localEcdhPub: 'pub-3',
    packet: { type: 'room-locked-reject', targetPid: 'guest-3', reason: '2/2 dolu' },
  });
  assert.equal(lockedReject.status, 'rejected');
  assert.equal(lockedReject.reason, '2/2 dolu');

  const otherRejectIgnored = evaluateRoomSeatDecision({
    localPid: 'guest-2',
    localEcdhPub: 'pub-2',
    packet: { type: 'room-locked-reject', targetPid: 'guest-3', reason: '2/2 dolu' },
  });
  assert.equal(otherRejectIgnored.status, 'ignore');
});

test('BandwidthManager modifies only video RTCRtpSender parameters', async () => {
  const bm = new BandwidthManager();
  let videoParams = { encodings: [{}] };
  let audioTouched = false;

  const fakeVideoSender = {
    track: { kind: 'video' },
    getParameters: () => videoParams,
    setParameters: async (next) => {
      videoParams = next;
    },
  };
  const fakeAudioSender = {
    track: { kind: 'audio' },
    getParameters: () => ({ encodings: [{}] }),
    setParameters: async () => {
      audioTouched = true;
    },
  };
  const fakePc = {
    getSenders: () => [fakeVideoSender, fakeAudioSender],
    getTransceivers: () => [],
  };

  const res = await bm.setLowDataMode(true, fakePc, fakeVideoSender);
  assert.equal(res.lowDataMode, true);
  assert.equal(res.appliedAny, true);
  assert.equal(videoParams.encodings[0].maxBitrate, LOW_DATA_VIDEO_PARAMS.maxBitrate);
  assert.equal(videoParams.encodings[0].scaleResolutionDownBy, LOW_DATA_VIDEO_PARAMS.scaleResolutionDownBy);
  assert.equal(videoParams.encodings[0].maxFramerate, LOW_DATA_VIDEO_PARAMS.maxFramerate);
  assert.equal(audioTouched, false);
});

test('ChatFeature detects mismatched 3rd-party participant ID, closes rogue channel, and notifies peers', async () => {
  const intrusions = [];
  const acceleratedEvents = [];
  const sentPackets = [];
  let channelClosed = false;

  const chat = new ChatFeature({
    onIntrusionDetected: (reason, meta) => {
      intrusions.push({ reason, meta });
      if (!meta?.fromPeer) {
        chat.sendIntrusionAlert(reason);
      }
    },
    onAcceleratedRatchet: (active, meta) => acceleratedEvents.push({ active, meta }),
  });

  chat.setParticipantIdentity('host-uuid', 'expected-guest-uuid');

  const fakeChannel = {
    readyState: 'open',
    send: (raw) => sentPackets.push(JSON.parse(raw)),
    close: () => {
      channelClosed = true;
    },
  };
  chat.attachChannel(fakeChannel);

  await fakeChannel.onmessage({
    data: JSON.stringify({
      type: 'peer-identity-verify',
      pid: 'rogue-third-party-uuid',
    }),
  });

  assert.equal(channelClosed, true);
  assert.equal(chat.identityMismatch, true);
  assert.equal(intrusions.length, 1);
  assert.equal(chat.isAcceleratedRatchet(), true);
  assert.equal(acceleratedEvents.length, 1);
  assert.equal(acceleratedEvents[0].meta.messageInterval, 2);
  assert.equal(acceleratedEvents[0].meta.timeIntervalSec, 15);
  assert.equal(sentPackets.some((p) => p.type === 'intrusion-alert'), true);
  await assert.rejects(() => chat.sendMessage('blocked message'));

  // Subsequent intrusion alerts from legitimate channel work cleanly when identityMatches
  chat.identityMismatch = false;
  await fakeChannel.onmessage({
    data: JSON.stringify({
      type: 'intrusion-alert',
      reason: '3rd party attempt blocked',
    }),
  });
  assert.equal(intrusions.length, 2);
  assert.equal(intrusions[1].meta?.fromPeer, true);

  chat.detach();
});

test('I18N defines identical key sets across all 7 supported languages', async () => {
  const { I18N, SUPPORTED_LANGS } = await import('../js/i18n.js');
  assert.deepEqual(SUPPORTED_LANGS, ['tr', 'en', 'es', 'fr', 'ru', 'de', 'ja']);
  const baseKeys = Object.keys(I18N.tr).sort();
  assert.ok(baseKeys.includes('btnOpenKeyboard'));
  assert.ok(baseKeys.includes('skDragHint'));

  for (const lang of SUPPORTED_LANGS) {
    assert.ok(I18N[lang], `Missing I18N dictionary for ${lang}`);
    const langKeys = Object.keys(I18N[lang]).sort();
    assert.deepEqual(langKeys, baseKeys, `I18N keys mismatch for ${lang}`);
  }
});

test('splitPacketXor + parseSplitPart + reconstructPacketXor roundtrips signaling payloads intact', async () => {
  const { splitPacketXor, parseSplitPart, reconstructPacketXor } = await import('../js/crypto/keyCrypto.js');
  const payload = JSON.stringify({
    type: 'room-seat-grant',
    grantedPid: 'guest-abc-123',
    grantedEcdhPub: 'pub-xyz',
  });
  const payloadBytes = new TextEncoder().encode(payload);
  const { partA, partB, splitIdHex } = splitPacketXor(payloadBytes);
  const parsedA = parseSplitPart(partA);
  const parsedB = parseSplitPart(partB);
  assert.ok(parsedA && parsedB);
  assert.equal(parsedA.splitIdHex, splitIdHex);
  assert.equal(parsedB.splitIdHex, splitIdHex);
  const restoredBytes = reconstructPacketXor(parsedA.body, parsedB.body);
  assert.equal(new TextDecoder().decode(restoredBytes), payload);
});
