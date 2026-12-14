import assert from 'node:assert/strict';
import test from 'node:test';

if (!globalThis.window) {
  globalThis.window = globalThis;
}

const { AntiKeyloggerGuard, SecureTextBuffer } = await import('../js/security/antiKeylogger.js');
const {
  LEGAL_CONSENT_STORAGE_KEY,
  LEGAL_CONSENT_VERSION,
  hasAcceptedLegalConsent,
  recordLegalConsentAcceptance,
} = await import('../js/legalConsent.js');
const { getAllLegalDocumentIds, getLegalDocumentContent } = await import('../js/legalDocuments.js');

function createMemoryStorage() {
  const store = new Map();
  return {
    getItem(k) {
      return store.has(k) ? store.get(k) : null;
    },
    setItem(k, v) {
      store.set(k, String(v));
    },
  };
}

test('SecureTextBuffer keeps UTF-8 characters in RAM buffer and zeroizes on clear', () => {
  const buf = new SecureTextBuffer(8);
  buf.append('Ağ');
  buf.append('🔐');
  assert.equal(buf.getCharCount(), 3);
  assert.equal(buf.readPlaintext(), 'Ağ🔐');
  assert.equal(buf.getMaskedText(), '•••');

  assert.equal(buf.backspace(), true);
  assert.equal(buf.readPlaintext(), 'Ağ');

  buf.clear();
  assert.equal(buf.getCharCount(), 0);
  assert.equal(buf.getByteLength(), 0);
  assert.equal(buf.readPlaintext(), '');
  assert.equal(buf.getObfuscatedPreview(), 'BOŞ [0B]');
});

test('AntiKeyloggerGuard.setFieldValue keeps passphrase in RAM while masking DOM input value', () => {
  const listeners = new Map();
  const prevAdd = globalThis.window.addEventListener;
  const prevRem = globalThis.window.removeEventListener;
  globalThis.window.addEventListener = (evt, fn) => listeners.set(evt, fn);
  globalThis.window.removeEventListener = (evt) => listeners.delete(evt);

  const mockInput = {
    value: '',
    disabled: false,
    readOnly: false,
    dataset: {},
    setAttribute() {},
    addEventListener() {},
  };

  let changeMeta = null;
  const guard = new AntiKeyloggerGuard();
  try {
    guard.registerField(mockInput, {
      label: 'ODA PAROLASI',
      displayMode: 'mask',
      maxLength: 64,
      onChange: (meta) => {
        changeMeta = meta;
      },
    });

    const ok = guard.setFieldValue(mockInput, 'Kx9!mPq7#Rt2@Zw5');
    assert.equal(ok, true);
    assert.equal(mockInput.value, '•'.repeat(16));
    assert.equal(guard.readValue(mockInput), 'Kx9!mPq7#Rt2@Zw5');
    assert.equal(changeMeta?.charCount, 16);

    guard.clearField(mockInput);
    assert.equal(mockInput.value, '');
    assert.equal(guard.readValue(mockInput), '');

    guard.registerField(mockInput, {
      label: 'ODA PAROLASI (KATIL)',
      displayMode: 'mask',
      maxLength: 64,
      allowPaste: true,
      replaceOnPaste: true,
    });
    guard.setVirtualOnlyLock(true);
    guard.setFieldValue(mockInput, 'old-pin');
    assert.equal(guard.pasteIntoField(mockInput, 'NewStrong#Pass99'), true);
    assert.equal(guard.readValue(mockInput), 'NewStrong#Pass99');
    assert.equal(mockInput.value, '•'.repeat(16));
  } finally {
    guard.destroy();
    globalThis.window.addEventListener = prevAdd;
    globalThis.window.removeEventListener = prevRem;
  }
});

test('legalConsent stores and verifies version tag without storing user data', () => {
  const storage = createMemoryStorage();
  assert.equal(hasAcceptedLegalConsent(storage), false);

  const saved = recordLegalConsentAcceptance(storage);
  assert.equal(saved, true);
  assert.equal(storage.getItem(LEGAL_CONSENT_STORAGE_KEY), LEGAL_CONSENT_VERSION);
  assert.equal(hasAcceptedLegalConsent(storage), true);
});

test('all legal documents provide localized summaries and full sections', () => {
  const ids = getAllLegalDocumentIds();
  assert.deepEqual(ids, ['terms', 'privacy', 'risks']);

  for (const id of ids) {
    const trDoc = getLegalDocumentContent(id, 'tr');
    const enDoc = getLegalDocumentContent(id, 'en');
    assert.ok(trDoc && trDoc.title && trDoc.summary && trDoc.sections.length >= 4);
    assert.ok(enDoc && enDoc.title && enDoc.summary && enDoc.sections.length >= 4);
  }
});

test('AntiKeyloggerGuard stays optional (non-readonly) by default and syncs native input into RAM', () => {
  const listeners = new Map();
  const prevAdd = globalThis.window.addEventListener;
  const prevRem = globalThis.window.removeEventListener;
  const prevDoc = globalThis.document;
  globalThis.window.addEventListener = (evt, fn) => listeners.set(evt, fn);
  globalThis.window.removeEventListener = (evt) => listeners.delete(evt);

  function createMockInput() {
    const evMap = new Map();
    const attrs = new Map();
    return {
      value: '',
      disabled: false,
      readOnly: false,
      selectionStart: 0,
      dataset: {},
      classList: {
        items: new Set(),
        add(c) {
          this.items.add(c);
        },
        remove(c) {
          this.items.delete(c);
        },
        contains(c) {
          return this.items.has(c);
        },
      },
      setAttribute(k, v) {
        attrs.set(k, v);
      },
      removeAttribute(k) {
        attrs.delete(k);
      },
      getAttribute(k) {
        return attrs.get(k);
      },
      setSelectionRange(pos) {
        this.selectionStart = pos;
      },
      addEventListener(evt, fn) {
        evMap.set(evt, fn);
      },
      trigger(evt, payload = {}) {
        const fn = evMap.get(evt);
        if (fn) fn(payload);
      },
      focus() {
        this.trigger('focus');
      },
      blur() {},
    };
  }

  const activations = [];
  const guard = new AntiKeyloggerGuard({
    onFieldActivate: (el, _meta, info) => activations.push({ el, info }),
  });

  try {
    const maskedPinInput = createMockInput();
    const visibleChatInput = createMockInput();
    globalThis.document = { activeElement: maskedPinInput };

    guard.registerField(maskedPinInput, {
      label: 'ODA PAROLASI',
      displayMode: 'mask',
      maxLength: 64,
    });
    guard.registerField(visibleChatInput, {
      label: 'SOHBET',
      displayMode: 'mask',
      revealInNativeMode: true,
      maxLength: 100,
    });

    // Varsayılan durumda sanal klavye kilitli değil, alanlar yazılabilir olmalı
    assert.equal(guard.isStrictVirtualMode(), false);
    assert.equal(maskedPinInput.readOnly, false);
    assert.equal(maskedPinInput.getAttribute('inputmode'), 'text');

    // Focus/pointer olayları userTriggered: false vermeli (otomatik açılmamalı)
    maskedPinInput.trigger('pointerdown', { cancelable: true, preventDefault() {} });
    assert.equal(activations.length, 1);
    assert.equal(activations[0].info.userTriggered, false);

    // Fiziksel/doğal yazma RAM tamponuna eşitlenip maskelenmeli
    maskedPinInput.value = 'A';
    maskedPinInput.selectionStart = 1;
    maskedPinInput.trigger('input');
    maskedPinInput.value = '•b';
    maskedPinInput.selectionStart = 2;
    maskedPinInput.trigger('input');
    assert.equal(guard.readValue(maskedPinInput), 'Ab');
    assert.equal(maskedPinInput.value, '••');

    // revealInNativeMode alanı açık kalmalı, sanal klavye açılınca maskelenip readonly olmalı
    visibleChatInput.value = 'selam';
    visibleChatInput.selectionStart = 5;
    visibleChatInput.trigger('input');
    assert.equal(guard.readValue(visibleChatInput), 'selam');
    assert.equal(visibleChatInput.value, 'selam');

    guard.setVirtualKeyboardOpen(true);
    assert.equal(guard.isStrictVirtualMode(), true);
    assert.equal(maskedPinInput.readOnly, true);
    assert.equal(visibleChatInput.readOnly, true);
    assert.equal(visibleChatInput.value, '•••••');

    guard.setVirtualKeyboardOpen(false);
    assert.equal(guard.isStrictVirtualMode(), false);
    assert.equal(visibleChatInput.readOnly, false);
    assert.equal(visibleChatInput.value, 'selam');
  } finally {
    guard.destroy();
    globalThis.window.addEventListener = prevAdd;
    globalThis.window.removeEventListener = prevRem;
    globalThis.document = prevDoc;
  }
});

test('AntiCaptureShield shows temporary visual curtain on tab/focus switch and resumes cleanly', async () => {
  const { AntiCaptureShield } = await import('../js/security/antiCapture.js');
  const winListeners = new Map();
  const docListeners = new Map();

  const prevAdd = globalThis.window.addEventListener;
  const prevRem = globalThis.window.removeEventListener;
  const prevDoc = globalThis.document;
  const prevSetInterval = globalThis.window.setInterval;
  const prevClearInterval = globalThis.clearInterval;

  function makeClassList(initial = []) {
    const set = new Set(initial);
    return {
      add: (...c) => c.forEach((x) => set.add(x)),
      remove: (...c) => c.forEach((x) => set.delete(x)),
      toggle: (c, force) => (force ? set.add(c) : set.delete(c)),
      contains: (c) => set.has(c),
    };
  }

  function makeMockEl(initialClasses = []) {
    const listeners = new Map();
    return {
      classList: makeClassList(initialClasses),
      textContent: '',
      value: '',
      addEventListener: (evt, fn) => listeners.set(evt, fn),
      getContext: () => null,
      getBoundingClientRect: () => ({ width: 800, height: 600 }),
      focus() {},
    };
  }

  globalThis.window.addEventListener = (evt, fn) => winListeners.set(evt, fn);
  globalThis.window.removeEventListener = (evt) => winListeners.delete(evt);
  globalThis.window.focus = () => {};
  globalThis.window.setInterval = () => 1;
  globalThis.clearInterval = () => {};

  const mockDoc = {
    hidden: false,
    visibilityState: 'visible',
    activeElement: null,
    hasFocus: () => true,
    addEventListener: (evt, fn) => docListeners.set(evt, fn),
  };
  globalThis.document = mockDoc;

  const shellEl = makeMockEl();
  const curtainEl = makeMockEl(['hidden']);
  const curtainReasonEl = makeMockEl();
  const resumeBtn = makeMockEl();
  const autoLockEl = makeMockEl(['hidden']);
  const autoLockForm = makeMockEl();
  const autoLockInput = makeMockEl();
  const autoLockErrorEl = makeMockEl();
  const autoLockAttemptsEl = makeMockEl();
  const watermarkCanvas = makeMockEl();

  let curtainAllowed = true;
  const shield = new AntiCaptureShield({
    shellEl,
    curtainEl,
    curtainReasonEl,
    resumeBtn,
    autoLockEl,
    autoLockForm,
    autoLockInput,
    autoLockErrorEl,
    autoLockAttemptsEl,
    watermarkCanvas,
    isSessionActive: () => false,
    isCurtainEnabled: () => curtainAllowed,
    isAutoLockEligible: () => false,
  });

  try {
    // Sayfa değiştirildiğinde (visibilitychange -> hidden) örtü açılmalı
    mockDoc.hidden = true;
    mockDoc.visibilityState = 'hidden';
    docListeners.get('visibilitychange')?.();
    assert.equal(shield.curtainActive, true);
    assert.equal(curtainEl.classList.contains('hidden'), false);
    assert.equal(shellEl.classList.contains('is-privacy-blurred'), true);

    // Kullanıcı döndüğünde ve Görünümü Aç dediğinde örtü kapanmalı
    mockDoc.hidden = false;
    mockDoc.visibilityState = 'visible';
    shield.tryResumeCurtain();
    assert.equal(shield.curtainActive, false);
    assert.equal(curtainEl.classList.contains('hidden'), true);
    assert.equal(shellEl.classList.contains('is-privacy-blurred'), false);

    // Kamuflaj/yasal modal açıkken örtü devreye girmemeli
    curtainAllowed = false;
    winListeners.get('blur')?.();
    assert.equal(shield.curtainActive, false);
    assert.equal(curtainEl.classList.contains('hidden'), true);

    // Tam ekran geçişlerinde resize olayı sahte gizlilik perdesi tetiklememeli ve clearCurtain() her şeyi temizlemeli
    curtainAllowed = true;
    shield.activateCurtain('', 'privacyCurtainText');
    assert.equal(shield.curtainActive, true);
    shield.clearCurtain();
    assert.equal(shield.curtainActive, false);
    assert.equal(curtainEl.classList.contains('hidden'), true);
    assert.equal(shellEl.classList.contains('is-privacy-blurred'), false);

    const prevNavDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    try {
      Object.defineProperty(globalThis, 'navigator', {
        configurable: true,
        value: undefined,
      });
      shield.markFullscreenTransition();
      globalThis.window.innerWidth = 1920;
      globalThis.window.innerHeight = 1080;
      winListeners.get('resize')?.();
      assert.equal(shield.curtainActive, false);
    } finally {
      if (prevNavDescriptor) {
        Object.defineProperty(globalThis, 'navigator', prevNavDescriptor);
      }
    }
  } finally {
    shield.destroy();
    globalThis.window.addEventListener = prevAdd;
    globalThis.window.removeEventListener = prevRem;
    globalThis.window.setInterval = prevSetInterval;
    globalThis.clearInterval = prevClearInterval;
    globalThis.document = prevDoc;
  }
});

