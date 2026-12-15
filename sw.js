const SHELL_CACHE_NAME = 'pairwire-shell-v33';

const APP_SHELL_FILES = [
  '',
  'index.html',
  'manifest.json',
  'css/main.css',
  'css/components.css',
  'docs/KULLANMA-KILAVUZU.md',
  'docs/KULLANIM-SARTLARI.md',
  'docs/GIZLILIK-POLITIKASI.md',
  'docs/SINIRLAR-VE-RISKLER.md',
  'js/app.js',
  'js/i18n.js',
  'js/legalConsent.js',
  'js/legalDocuments.js',
  'js/crypto/ecdhRatchet.js',
  'js/crypto/hybridKeyExchange.js',
  'js/crypto/keyBurner.js',
  'js/crypto/keyCrypto.js',
  'js/crypto/mediaFrameCipher.js',
  'js/crypto/sessionCipher.js',
  'js/crypto/steganography.js',
  'js/security/antiCapture.js',
  'js/security/antiKeylogger.js',
  'js/security/biometricLock.js',
  'js/security/decoyMode.js',
  'js/security/hardwareGate.js',
  'js/security/metadataStripper.js',
  'js/security/sasVerifier.js',
  'js/features/bandwidthManager.js',
  'js/features/chat.js',
  'js/features/fileTransfer.js',
  'js/features/mediaCall.js',
  'js/features/pitchShifterWorklet.js',
  'js/features/voiceScrambler.js',
  'js/ui/bootSplash.js',
  'js/ui/secureKeyboard.js',
  'js/ui/uiController.js',
  'js/webrtc/connection.js',
  'js/webrtc/mediaTransformWorker.js',
  'js/webrtc/pinBridge.js',
  'icons/icon.svg',
  'icons/apple-touch-icon.png',
  'icons/pwa-192x192.png',
  'icons/pwa-512x512.png',
  'icons/pwa-maskable-512x512.png',
];

function getScopeBaseUrl() {
  return new URL('./', self.registration.scope).href;
}

function buildShellUrlSet() {
  const base = getScopeBaseUrl();
  return new Set(APP_SHELL_FILES.map((rel) => new URL(rel, base).href));
}

self.addEventListener('install', (event) => {
  const base = getScopeBaseUrl();
  event.waitUntil(
    caches
      .open(SHELL_CACHE_NAME)
      .then((cache) =>
        Promise.all(
          APP_SHELL_FILES.map((rel) => {
            const url = new URL(rel, base).href;
            return fetch(url, { cache: 'no-store' })
              .then((response) => {
                if (response && response.ok) {
                  return cache.put(url, response.clone());
                }
                return null;
              })
              .catch(() => null);
          })
        )
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== SHELL_CACHE_NAME && key.startsWith('pairwire-shell-'))
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;

  // Sıfır veri önbellekleme: Sadece statik uygulama kabuğu dosyaları önbelleğe alınır.
  // Mesajlar, medya akışları, blob veya sorgu parametreli dinamik istekler asla önbelleğe alınmaz.
  if (url.search) return;

  const shellUrls = buildShellUrlSet();
  const cleanUrl = `${url.origin}${url.pathname}`;
  if (!shellUrls.has(cleanUrl)) return;

  event.respondWith(
    fetch(request, { cache: 'no-store' })
      .then((networkResponse) => {
        if (networkResponse && networkResponse.ok) {
          const clone = networkResponse.clone();
          caches.open(SHELL_CACHE_NAME).then((cache) => cache.put(cleanUrl, clone)).catch(() => {});
        }
        return networkResponse;
      })
      .catch(() => caches.match(cleanUrl))
  );
});
