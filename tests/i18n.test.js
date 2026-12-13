import assert from 'node:assert/strict';
import test from 'node:test';
import {
  I18N,
  LANG_LABELS,
  LANG_STORAGE_KEY,
  SUPPORTED_LANGS,
  getCurrentLang,
  normalizeLangCode,
  resolveInitialLang,
  setCurrentLang,
  t,
} from '../js/i18n.js';

function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      map.set(k, String(v));
    },
  };
}

test('all 7 languages exist and share identical key sets', () => {
  assert.deepEqual(SUPPORTED_LANGS, ['tr', 'en', 'es', 'fr', 'ru', 'de', 'ja']);
  const baseKeys = Object.keys(I18N.tr).sort();

  for (const lang of SUPPORTED_LANGS) {
    assert.ok(I18N[lang], `Missing dictionary for ${lang}`);
    assert.ok(LANG_LABELS[lang], `Missing label for ${lang}`);
    const keys = Object.keys(I18N[lang]).sort();
    assert.deepEqual(keys, baseKeys, `Key mismatch in language "${lang}"`);
    for (const k of keys) {
      assert.equal(typeof I18N[lang][k], 'string');
      assert.ok(I18N[lang][k].length > 0, `Empty translation for ${lang}.${k}`);
    }
  }
});

test('normalizeLangCode, resolveInitialLang, setCurrentLang, and interpolation work', () => {
  assert.equal(normalizeLangCode('en-US'), 'en');
  assert.equal(normalizeLangCode('JA-jp'), 'ja');
  assert.equal(normalizeLangCode('xx'), '');

  const prevStorage = globalThis.localStorage;
  const prev = getCurrentLang();
  try {
    globalThis.localStorage = createMemoryStorage({ [LANG_STORAGE_KEY]: 'fr' });
    assert.equal(resolveInitialLang(), 'fr');

    globalThis.localStorage = createMemoryStorage();
    setCurrentLang('de', { persist: true });
    assert.equal(globalThis.localStorage.getItem(LANG_STORAGE_KEY), 'de');
    assert.equal(resolveInitialLang(), 'de');

    setCurrentLang('es', { persist: false });
    assert.equal(getCurrentLang(), 'es');
    assert.equal(t('rttLabel', { ms: 42 }), 'RTT: 42 ms');
    assert.equal(t('statusWaitingPeer', { code: 'K7M9' }).includes('K7M9'), true);
  } finally {
    globalThis.localStorage = prevStorage;
    setCurrentLang(prev, { persist: false });
  }
});

test('all 7 languages credit Arif Kılıç & Google AI Studio and omit legacy branding or absolute security claims', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');

  for (const lang of SUPPORTED_LANGS) {
    assert.ok(
      I18N[lang].bootDeveloper.includes('Arif Kılıç & Google AI Studio'),
      `Missing developer attribution in ${lang}.bootDeveloper`
    );
    assert.ok(
      /WebRTC/i.test(I18N[lang].wizardSubtitle) && /MQTT/i.test(I18N[lang].wizardSubtitle),
      `Missing WebRTC/MQTT disclosure in ${lang}.wizardSubtitle`
    );
    assert.ok(
      /WebRTC/i.test(I18N[lang].legalIntro) && /MQTT/i.test(I18N[lang].legalIntro),
      `Missing WebRTC/MQTT disclosure in ${lang}.legalIntro`
    );
  }

  const root = process.cwd();
  const userFacingFiles = [
    'index.html',
    'manifest.json',
    'js/i18n.js',
    'js/legalDocuments.js',
    'js/ui/bootSplash.js',
    'js/security/biometricLock.js',
    'docs/KULLANIM-SARTLARI.md',
    'docs/GIZLILIK-POLITIKASI.md',
    'docs/SINIRLAR-VE-RISKLER.md',
    'docs/KULLANMA-KILAVUZU.md',
  ];

  const forbiddenPatterns = [
    /KriptoHat/i,
    /%100 güvenlidir/i,
    /100% verified/i,
    /100% segura/i,
    /100% sûr/i,
    /на 100%/i,
    /100% verifiziert/i,
    /100%安全/i,
    /iz bırakmaz/i,
    /tespit edilemez/i,
  ];

  for (const rel of userFacingFiles) {
    const content = fs.readFileSync(path.join(root, rel), 'utf8');
    for (const pattern of forbiddenPatterns) {
      assert.equal(
        pattern.test(content),
        false,
        `Forbidden pattern ${pattern} matched in ${rel}`
      );
    }
  }

  assert.equal(I18N.tr.privacyCurtainTitle, 'Ekran Geçici Olarak Gizlendi');
  assert.equal(
    I18N.tr.privacyCurtainText,
    'Pencere odağı değiştiği için sohbet görünümü örtüldü.'
  );
  assert.equal(I18N.tr.privacyResume, 'Görünümü Aç');

  const antiCaptureSrc = fs.readFileSync(
    path.join(root, 'js/security/antiCapture.js'),
    'utf8'
  );
  const appSrc = fs.readFileSync(path.join(root, 'js/app.js'), 'utf8');
  assert.equal(/onMobileBackgroundWipe/.test(antiCaptureSrc), false);
  assert.equal(/onMobileBackgroundWipe/.test(appSrc), false);
});

