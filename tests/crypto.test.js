import assert from 'node:assert/strict';
import test from 'node:test';

if (!globalThis.window) {
  globalThis.window = globalThis;
}

const { EcdhRatchet, zeroizeBuffer } = await import('../js/crypto/ecdhRatchet.js');
const {
  createHybridHandshakeContribution,
  deriveHybridSharedSecret,
  detectHybridCapabilities,
} = await import('../js/crypto/hybridKeyExchange.js');
const {
  decryptHandshakePacket,
  deriveCompositeTopic,
  deriveSplitTopics,
  encryptHandshakePacket,
  generateRandomPassphrase,
  generateRoomCode,
  parseInviteOrPassphrase,
  parseSplitPart,
  reconstructPacketXor,
  splitPacketXor,
} = await import('../js/crypto/keyCrypto.js');
const { MAX_SKIP, SessionCipher } = await import('../js/crypto/sessionCipher.js');
const { generateSasFingerprint } = await import('../js/security/sasVerifier.js');

test('generateRoomCode generates valid 4-char ambiguous-free codes', () => {
  for (let i = 0; i < 20; i += 1) {
    const code = generateRoomCode();
    assert.equal(code.length, 4);
    assert.match(code, /^[2-9A-HJ-NP-Z]{4}$/);
  }
});

test('generateRandomPassphrase produces CSPRNG ambiguous-free passphrases across all 4 character classes', () => {
  const seen = new Set();
  for (let i = 0; i < 25; i += 1) {
    const pass = generateRandomPassphrase(16);
    assert.equal(pass.length, 16);
    assert.match(pass, /[A-Z]/);
    assert.match(pass, /[a-z]/);
    assert.match(pass, /[2-9]/);
    assert.match(pass, /[!@#$%*_\-+=]/);
    assert.equal(/[01IOl\s]/.test(pass), false);
    seen.add(pass);
  }
  assert.equal(seen.size, 25);
  assert.equal(generateRandomPassphrase(24).length, 24);
  assert.equal(generateRandomPassphrase(4).length, 8);
});

test('parseInviteOrPassphrase extracts room code and passphrase from shared invites or preserves raw passphrase', () => {
  assert.deepEqual(parseInviteOrPassphrase('Kx9!mPq7#Rt2@Zw5'), {
    roomCode: '',
    passphrase: 'Kx9!mPq7#Rt2@Zw5',
  });
  assert.deepEqual(
    parseInviteOrPassphrase('PairWire P2P Oda Kodu: k7m9\nParola: Kx9!mPq7#Rt2@Zw5'),
    {
      roomCode: 'K7M9',
      passphrase: 'Kx9!mPq7#Rt2@Zw5',
    }
  );
  assert.deepEqual(
    parseInviteOrPassphrase('PairWire P2P Room Code: Z9P2\nPassphrase: my secret pass'),
    {
      roomCode: 'Z9P2',
      passphrase: 'my secret pass',
    }
  );
});

test('deriveSplitTopics + splitPacketXor + reconstructPacketXor + handshake AES-GCM roundtrip', async () => {
  const topicA = await deriveCompositeTopic('K7M9', 'parola123', 1000);
  const split = await deriveSplitTopics('K7M9', 'parola123', 1000);
  assert.equal(topicA.topicHash, split.topicHash);
  assert.equal(topicA.compositeSecret, split.compositeSecret);
  assert.equal(split.compositeSecret.includes('parola123'), false);
  assert.match(split.topicHash, /^[0-9a-f]{64}$/);
  assert.match(split.offerTopicA, /^p2p-secure-v4\/[0-9a-f]{64}\/offer$/);
  assert.notEqual(split.topicHashA, split.topicHashB);

  const payload = { sdp: 'v=0...', role: 'offer', participantId: 'peer-1' };
  const { packet, sessionNonce } = await encryptHandshakePacket(payload, split.compositeSecret);
  assert.equal(typeof sessionNonce, 'string');
  assert.equal(sessionNonce.length, 64);

  const { partA, partB, splitIdHex } = splitPacketXor(packet);
  const parsedA = parseSplitPart(partA);
  const parsedB = parseSplitPart(partB);
  assert.equal(parsedA.partType, 1);
  assert.equal(parsedB.partType, 2);
  assert.equal(parsedA.splitIdHex, splitIdHex);
  assert.equal(parsedB.splitIdHex, splitIdHex);

  const reconstructed = reconstructPacketXor(parsedA.body, parsedB.body);
  const decrypted = await decryptHandshakePacket(reconstructed, split.compositeSecret);
  assert.equal(decrypted.sdp, payload.sdp);
  assert.equal(decrypted.participantId, 'peer-1');

  await assert.rejects(() => decryptHandshakePacket(reconstructed, 'wrong-secret'));
});

test('ECDH P-384 + hybrid KDF, Signal Safety Number symmetry, 512-byte padded Double Ratchet, and forward DH step', async () => {
  const alice = new EcdhRatchet();
  const bob = new EcdhRatchet();

  const aliceHybrid = await createHybridHandshakeContribution();
  const bobHybrid = await createHybridHandshakeContribution();
  const aliceHybridSecret = await deriveHybridSharedSecret(aliceHybrid, bobHybrid.publicBundle);
  const bobHybridSecret = await deriveHybridSharedSecret(bobHybrid, aliceHybrid.publicBundle);
  assert.deepEqual(aliceHybridSecret.hybridSecretBytes, bobHybridSecret.hybridSecretBytes);

  const alicePub = await alice.createEphemeralKeyPair();
  const bobPub = await bob.createEphemeralKeyPair();

  const aliceShared = await alice.deriveSharedAesKey(bobPub, null, {
    hybridSecretBytes: aliceHybridSecret.hybridSecretBytes,
  });
  const bobShared = await bob.deriveSharedAesKey(alicePub, null, {
    hybridSecretBytes: bobHybridSecret.hybridSecretBytes,
  });

  const sasAlice = await generateSasFingerprint(aliceShared.sharedKeyBytes, {
    localPubBase64: alicePub,
    remotePubBase64: bobPub,
  });
  const sasBob = await generateSasFingerprint(bobShared.sharedKeyBytes, {
    localPubBase64: bobPub,
    remotePubBase64: alicePub,
  });
  assert.equal(sasAlice.formatted, sasBob.formatted);
  assert.equal(sasAlice.safetyNumber, sasBob.safetyNumber);
  assert.equal(sasAlice.safetyNumber.split(' ').length, 12);
  assert.equal(sasAlice.emojis.length, 4);
  assert.equal(sasAlice.hexCode.length, 4);

  zeroizeBuffer(aliceShared.sharedKeyBytes);
  zeroizeBuffer(bobShared.sharedKeyBytes);
  assert.equal(aliceShared.sharedKeyBytes.every((b) => b === 0), true);

  const aliceCipher = new SessionCipher();
  const bobCipher = new SessionCipher();
  aliceCipher.setInitialKey(aliceShared.aesKey, aliceShared.chainKeyBytes);
  bobCipher.setInitialKey(bobShared.aesKey, bobShared.chainKeyBytes);

  const meta = { id: 'm1', timestamp: 1700000000000, ttlMs: 10000 };
  const enc = await aliceCipher.encryptMessage('Merhaba PairWire P2P!', meta);
  assert.equal(enc.n, 0);
  // 512 byte padded plaintext + 16 byte GCM tag = 528 byte ciphertext
  const ctBytes = Buffer.from(enc.ct, 'base64');
  assert.equal(ctBytes.byteLength % 512, 16);

  const plain = await bobCipher.decryptMessage(enc.iv, enc.ct, {
    ...meta,
    keyId: enc.keyId,
    n: enc.n,
    pn: enc.pn,
  });
  assert.equal(plain, 'Merhaba PairWire P2P!');

  // Single-use replay rejection: re-decrypting same message fails
  await assert.rejects(() =>
    bobCipher.decryptMessage(enc.iv, enc.ct, {
      ...meta,
      keyId: enc.keyId,
      n: enc.n,
      pn: enc.pn,
    })
  );

  // Forward DH ratchet step
  const { ratchetId, pubBase64: rInitPub } = await alice.beginRatchetStep();
  const {
    pubBase64: rAckPub,
    aesKey: bobNextKey,
    chainKeyBytes: bobNextChain,
    mediaKeyBytes: bobMediaKey,
  } = await bob.respondRatchetStep(rInitPub);
  const {
    aesKey: aliceNextKey,
    chainKeyBytes: aliceNextChain,
    mediaKeyBytes: aliceMediaKey,
  } = await alice.completeRatchetStep(ratchetId, rAckPub);
  assert.deepEqual(aliceMediaKey, bobMediaKey);

  aliceCipher.registerRatchetKey('r-1', aliceNextKey, true, aliceNextChain);
  bobCipher.registerRatchetKey('r-1', bobNextKey, true, bobNextChain);

  const enc2 = await aliceCipher.encryptMessage('Ratchet sonrası gizli mesaj', {
    id: 'm2',
    timestamp: 1700000001000,
    ttlMs: 0,
  });
  assert.equal(enc2.keyId, 'r-1');
  assert.equal(enc2.n, 0);
  const plain2 = await bobCipher.decryptMessage(enc2.iv, enc2.ct, {
    id: 'm2',
    timestamp: 1700000001000,
    ttlMs: 0,
    keyId: enc2.keyId,
    n: enc2.n,
    pn: enc2.pn,
  });
  assert.equal(plain2, 'Ratchet sonrası gizli mesaj');

  alice.zeroize();
  bob.zeroize();
  aliceCipher.destroy();
  bobCipher.destroy();
  assert.equal(aliceCipher.isReady(), false);
});

test('SessionCipher supports out-of-order delivery up to MAX_SKIP=100 and rejects replay or excessive skip', async () => {
  const alice = new EcdhRatchet();
  const bob = new EcdhRatchet();
  const alicePub = await alice.createEphemeralKeyPair();
  const bobPub = await bob.createEphemeralKeyPair();
  const aliceShared = await alice.deriveSharedAesKey(bobPub);
  const bobShared = await bob.deriveSharedAesKey(alicePub);

  const aliceCipher = new SessionCipher();
  const bobCipher = new SessionCipher();
  aliceCipher.setInitialKey(aliceShared.aesKey, aliceShared.chainKeyBytes);
  bobCipher.setInitialKey(bobShared.aesKey, bobShared.chainKeyBytes);

  const packets = [];
  for (let i = 0; i < 4; i += 1) {
    const meta = { id: `ooo-${i}`, timestamp: 1700000000000 + i, ttlMs: 0 };
    const enc = await aliceCipher.encryptMessage(`Mesaj #${i}`, meta);
    packets.push({ enc, meta });
  }

  // Deliver #2 before #0 and #1
  const out2 = await bobCipher.decryptMessage(packets[2].enc.iv, packets[2].enc.ct, {
    ...packets[2].meta,
    keyId: packets[2].enc.keyId,
    n: packets[2].enc.n,
  });
  assert.equal(out2, 'Mesaj #2');

  // Now deliver skipped #0
  const out0 = await bobCipher.decryptMessage(packets[0].enc.iv, packets[0].enc.ct, {
    ...packets[0].meta,
    keyId: packets[0].enc.keyId,
    n: packets[0].enc.n,
  });
  assert.equal(out0, 'Mesaj #0');

  // Replay #0 must fail because one-time skipped key was zeroized and deleted
  await assert.rejects(() =>
    bobCipher.decryptMessage(packets[0].enc.iv, packets[0].enc.ct, {
      ...packets[0].meta,
      keyId: packets[0].enc.keyId,
      n: packets[0].enc.n,
    })
  );

  // Excessive skip > MAX_SKIP (100) must reject immediately
  await assert.rejects(() =>
    bobCipher.decryptMessage(packets[3].enc.iv, packets[3].enc.ct, {
      ...packets[3].meta,
      keyId: packets[3].enc.keyId,
      n: 3 + MAX_SKIP + 1,
    })
  );

  // Skipped #1 must still decrypt legitimately after tampered/excessive skip attempt
  const out1 = await bobCipher.decryptMessage(packets[1].enc.iv, packets[1].enc.ct, {
    ...packets[1].meta,
    keyId: packets[1].enc.keyId,
    n: packets[1].enc.n,
    pn: packets[1].enc.pn,
  });
  assert.equal(out1, 'Mesaj #1');

  // Tampered pn metadata must reject via AES-GCM AAD verification
  const extraMeta = { id: 'ooo-extra', timestamp: 1700000009999, ttlMs: 0 };
  const encExtra = await aliceCipher.encryptMessage('AAD kontrol', extraMeta);
  await assert.rejects(() =>
    bobCipher.decryptMessage(encExtra.iv, encExtra.ct, {
      ...extraMeta,
      keyId: encExtra.keyId,
      n: encExtra.n,
      pn: encExtra.pn + 1,
    })
  );

  alice.zeroize();
  bob.zeroize();
  aliceCipher.destroy();
  bobCipher.destroy();
});

test('SessionCipher fails closed on non-extractable keys without fallback seed and detectHybridCapabilities avoids false ML-KEM claims', async () => {
  const nonExtractableKey = await globalThis.crypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
  const cipher = new SessionCipher();
  cipher.setInitialKey(nonExtractableKey);
  await assert.rejects(() => cipher.encryptMessage('Should not use fallback seed'));
  cipher.destroy();

  const caps = await detectHybridCapabilities();
  assert.equal(caps.mlKemSupported, false);
  assert.equal(caps.mode.includes('ML-KEM'), false);
});

