<a id="top"></a>

<div align="center">
  <img src="./icons/pwa-192x192.png" alt="PairWire P2P Logo" width="128" height="128" />
  <h1>PairWire P2P (KriptoHat P2P)</h1>
  <p><strong>Serverless, zero-storage WebRTC P2P encrypted chat, file transfer, voice/video call, and OPSEC PWA.</strong></p>

  <p>
    <a href="#en">English</a> |
    <a href="#tr">Türkçe</a> |
    <a href="#es">Español</a> |
    <a href="#fr">Français</a> |
    <a href="#ru">Русский</a> |
    <a href="#de">Deutsch</a> |
    <a href="#ja">日本語</a>
  </p>

  <p>
    <img src="./src/assets/images/pairwire_architecture_card_1797348421064.jpg" alt="PairWire P2P — Architecture Summary, Key Highlights, Verification &amp; Known Limits" width="540" />
  </p>
</div>

---

<a id="en"></a>

## English

### Overview

**PairWire P2P (KriptoHat P2P)** is a browser-based Progressive Web App (PWA) for end-to-end encrypted peer-to-peer communication without a central application backend or database.

- **Zero Central Storage:** No accounts, no message history database, and no server-side logs. Session keys and cryptographic state live strictly in volatile RAM.
- **Split Ephemeral Signaling:** Session discovery uses a 4-character Room Code and a shared PIN/passphrase. Encrypted signaling payloads (SDP/ICE) are XOR-split and relayed ephemerally across two public MQTT-over-WebSocket brokers.
- **Direct P2P Transport:** Once connected, chat messages, files, audio, video, and screen shares flow directly between peers over WebRTC (`RTCDataChannel` and `RTCPeerConnection`), with optional RAM-only TURN relay configuration for strict 4G/5G CGNAT or symmetric NAT networks.

### Core Features

- **Encrypted Text Chat:** End-to-end encrypted messaging with fixed 512-byte traffic padding, disappearing messages (TTL: 10s, 30s, 1m), delivery acknowledgments (`✓`), and typing indicators.
- **P2P Encrypted File Transfer:** Direct chunked transfer (up to 100 MB) with automatic EXIF/GPS metadata stripping for image files before transmission and SHA-256 end-to-end integrity verification.
- **Encrypted Voice & Video Calls:** WebRTC audio/video calling with optional real-time voice scrambler (AudioWorklet / Web Audio modulation), front/back camera switching, and low-data mode.
- **Screen Sharing:** Native display/tab capture (including optional system/tab audio) with a built-in interactive virtual whiteboard fallback when display capture is blocked by browser or iframe policies.
- **PNG LSB Steganography:** Hide encrypted payloads inside carrier PNG images and extract them on the receiving peer.
- **OPSEC & Privacy Toolkit:**
  - Built-in anti-keylogger virtual keyboard (QWERTY, numeric, and randomized key layouts)
  - Privacy curtain & inactivity auto-lock on tab/focus loss (intelligently paused during active screen sharing)
  - Discreet decoy calculator mode
  - Instant **Burn Session** action for immediate disconnect and RAM zeroization
  - Strictly enforces Content Security Policy (`script-src 'self'`), with zero `eval()`, `innerHTML`, `Math.random()`, or `indexedDB`

### Security Architecture

- **Hybrid Key Exchange & Cipher:** ECDH P-384 combined with X25519 (when supported by the browser) and a 256-bit CSPRNG nonce via HKDF-SHA256, driving AES-256-GCM payload encryption.
- **Forward-Secret Key Ratcheting:** Directional send/receive HMAC-SHA256 symmetric chain ratchets with role-bound AES-GCM AAD, periodic/triggered ECDH key rotation, and bounded out-of-order replay protection (`MAX_SKIP = 100`).
- **Authentication & Intrusion Detection:** 4-emoji Short Authentication String (SAS) fingerprint verification to detect MitM attacks, strict 2-peer seat locking, and automatic 3rd-party intrusion detection that accelerates key rotation.
- **Optional Frame-Level Media E2EE:** Supports end-to-end encrypted media frames (`RTCRtpScriptTransform` / `createEncodedStreams`) layered on top of WebRTC's mandatory DTLS-SRTP transport encryption.
- **Notice:** PairWire P2P is an open hobby/research project. While it collects zero personal data, browser-based WebRTC and public MQTT relays cannot hide network-level metadata (such as IP addresses without an external VPN/Tor) and cannot guarantee absolute security on compromised endpoints. Always verify your 4-emoji SAS fingerprint out-of-band.

### Local Development & Verification

**Prerequisites:** Node.js 20+ (no `GEMINI_API_KEY` or external API keys required).

```bash
# 1. Install dependencies
npm install

# 2. Start the local Vite development server (http://localhost:3000)
npm run dev

# 3. Validate ES modules, CSP rules, i18n keys, and Service Worker assets
npm run check

# 4. Run the cryptography, signaling, media E2EE, and OPSEC test suite
npm test

# 5. Build the static production bundle (outputs to dist/)
npm run build
```

You can also view the built-in documentation under [`./docs/`](./docs/) (`KULLANMA-KILAVUZU.md`, `GIZLILIK-POLITIKASI.md`, `KULLANIM-SARTLARI.md`, `SINIRLAR-VE-RISKLER.md`).

[↑ Back to top](#top)

---

<a id="tr"></a>

## Türkçe

### Genel Bakış

**PairWire P2P (KriptoHat P2P)**, merkezi bir uygulama sunucusu veya veritabanı olmadan çalışan, uçtan uca şifreli tarayıcı tabanlı bir Progressive Web App (PWA) iletişim aracıdır.

- **Sıfır Merkezi Depolama:** Hesap sistemi, sunucu taraflı mesaj veritabanı veya kullanıcı günlüğü yoktur. Oturum anahtarları ve kriptografik durum yalnızca geçici RAM belleğinde tutulur.
- **Bölünmüş Geçici Sinyalleşme:** Oda keşfi 4 karakterli Oda Kodu ve ortak parola/PIN ile yapılır. Şifrelenmiş el sıkışma sinyalleri (SDP/ICE) XOR ile iki parçaya bölünerek iki farklı genel MQTT (WebSocket) rölesi üzerinden geçici olarak iletilir.
- **Doğrudan P2P İletim:** Bağlantı kurulduktan sonra metin sohbeti, dosyalar, ses, video ve ekran paylaşımı doğrudan eşler arasında WebRTC (`RTCDataChannel` ve `RTCPeerConnection`) üzerinden akar. Zorlu 4G/5G CGNAT veya simetrik NAT ağları için Ayarlar'dan yalnızca RAM'de tutulan isteğe bağlı TURN sunucusu tanımlanabilir.

### Temel Özellikler

- **Şifreli Metin Sohbeti:** Sabit 512 byte trafik dolgusu, kendiliğinden silinen mesajlar (TTL: 10 sn, 30 sn, 1 dk), iletim onayları (`✓`) ve yazıyor göstergesi.
- **P2P Şifreli Dosya Transferi:** 100 MB'a kadar parçalı doğrudan dosya aktarımı, görsel dosyalar için gönderim öncesi otomatik EXIF/GPS meta veri temizliği ve alıcıda SHA-256 bütünlük doğrulaması.
- **Şifreli Sesli ve Görüntülü Görüşme:** Gerçek zamanlı ses değiştirici (AudioWorklet / Web Audio modülasyonu), ön/arka kamera geçişi ve düşük veri modu desteğiyle WebRTC görüşme.
- **Ekran Paylaşımı:** Tarayıcı ekran/sekme yakalama (isteğe bağlı sekme/sistem sesi ile) ve politika engeli durumunda yerleşik sanal beyaz tahta (Virtual Whiteboard) yedeği.
- **PNG LSB Steganografi Modu:** Şifreli verileri sıradan PNG görsellerinin içine gizleme ve karşı tarafta çözme desteği.
- **OPSEC ve Gizlilik Araçları:**
  - Tuş kaydedicilere karşı yerleşik sanal klavye (QWERTY, sayısal ve karıştırılmış düzenler)
  - Sekme/pencere değişiminde gizlilik perdesi ve hareketsizlik otomatik kilidi (aktif ekran paylaşımı sırasında kesinti olmaması için akıllıca duraklatılır)
  - Kamuﬂaj amaçlı sahte hesap makinesi modu
  - Tek tıkla **Oturumu İmha Et** ile bağlantıyı kesme ve RAM sıfırlama
  - Sıkı CSP (`script-src 'self'`) disiplini; sıfır `eval()`, `innerHTML`, `Math.random()` ve `indexedDB`

### Güvenlik Mimarisi

- **Hibrit Anahtar Değişimi ve Şifreleme:** ECDH P-384 + (tarayıcı desteklediğinde) X25519 + 256-bit CSPRNG nonce ve HKDF-SHA256 ile türetilen anahtarlar üzerinden AES-256-GCM şifrelemesi.
- **İleriye Dönük Gizlilik (Forward Secrecy) Ratchet:** Rol bağlı AES-GCM AAD ile yönlü gönderici/alıcı HMAC-SHA256 zincir ratchet'i, otomatik/tetiklemeli ECDH anahtar yenileme ve sırasız paket koruması (`MAX_SKIP = 100`).
- **Kimlik Doğrulama ve İhlal Tespiti:** Ortadaki adam (MitM) saldırılarını yakalamak için 4 emojili SAS parmak izi doğrulaması, 2 kişilik sıkı oda koltuğu kilidi ve 3. şahıs sızma girişiminde anahtar yenilemeyi hızlandıran güvenlik uyarısı.
- **Kare Bazlı Medya E2EE (Opsiyonel):** Zorunlu WebRTC DTLS-SRTP aktarım şifrelemesinin üzerine eklenen kare bazlı uçtan uca medya şifrelemesi (`RTCRtpScriptTransform` / `createEncodedStreams`).
- **Bilgilendirme:** PairWire P2P açık bir hobi ve araştırma projesidir; hiçbir kişisel veri toplamaz. Ancak tarayıcı tabanlı WebRTC ve genel MQTT röleleri ağ düzeyindeki meta verileri (ör. VPN/Tor olmadan IP adreslerini) gizleyemez ve ele geçirilmiş cihazlara karşı mutlak koruma vaat edemez. Kritik görüşmelerde 4 emojili SAS kodunu mutlaka başka bir kanaldan doğrulayın.

### Yerel Geliştirme ve Doğrulama

**Gereksinimler:** Node.js 20+ (`GEMINI_API_KEY` veya harici bir API anahtarı gerekmez).

```bash
# 1. Bağımlılıkları yükleyin
npm install

# 2. Yerel Vite geliştirme sunucusunu başlatın (http://localhost:3000)
npm run dev

# 3. ES modüllerini, CSP kurallarını, i18n anahtarlarını ve Service Worker dosyalarını doğrulayın
npm run check

# 4. Kriptografi, sinyalleşme, medya E2EE ve OPSEC test paketini çalıştırın
npm test

# 5. Statik üretim derlemesini oluşturun (dist/ klasörüne çıkar)
npm run build
```

Ayrıntılı Türkçe kullanım ve sınır belgeleri için [`./docs/`](./docs/) dizinine göz atabilirsiniz (`KULLANMA-KILAVUZU.md`, `GIZLILIK-POLITIKASI.md`, `KULLANIM-SARTLARI.md`, `SINIRLAR-VE-RISKLER.md`).

[↑ Yukarı çık](#top)

---

<a id="es"></a>

## Español

### Descripción General

**PairWire P2P (KriptoHat P2P)** es una aplicación web progresiva (PWA) sin servidor y sin almacenamiento persistente para comunicaciones cifradas de extremo a extremo mediante WebRTC P2P. Las señales de enlace se cifran, se dividen mediante XOR y se intercambian de forma efímera a través de dos brókeres MQTT públicos usando un código de sala de 4 caracteres y un PIN compartido; todo el chat, los archivos y el contenido multimedia viajan directamente entre pares.

### Características Principales

- **Chat de texto cifrado:** Mensajes con relleno fijo de 512 bytes, autodestrucción (TTL: 10 s, 30 s, 1 min), confirmaciones de entrega y estado de escritura.
- **Transferencia P2P de archivos:** Envío cifrado por fragmentos (hasta 100 MB) con eliminación automática de metadatos EXIF/GPS en imágenes.
- **Llamadas de voz y vídeo:** Videollamadas WebRTC con modulador de voz en tiempo real opcional y modo de bajo consumo de datos.
- **Compartir pantalla:** Captura nativa de pantalla/pestaña (con audio opcional) y pizarra virtual de respaldo si el navegador bloquea la captura.
- **Esteganografía PNG LSB:** Ocultación y extracción de cargas cifradas dentro de imágenes PNG.
- **Herramientas OPSEC:** Teclado virtual anti-keylogger, cortina de privacidad y bloqueo automático, modo calculadora señuelo y destrucción instantánea de sesión con borrado de RAM.

### Arquitectura de Seguridad

- Intercambio híbrido ECDH P-384 + X25519 (cuando está disponible) + HKDF-SHA256, cifrado AES-256-GCM y ratchet automático de claves con secreto hacia adelante.
- Verificación de huella SAS de 4 emojis y detección de intrusos de terceros con rotación acelerada de claves.
- Cifrado multimedia por fotogramas opcional (`RTCRtpScriptTransform` / `createEncodedStreams`) sobre DTLS-SRTP.

### Desarrollo Local y Verificación

Requiere Node.js 20+ (no necesita `GEMINI_API_KEY`).

```bash
npm install
npm run dev
npm run check
npm test
npm run build
```

[↑ Volver arriba](#top)

---

<a id="fr"></a>

## Français

### Aperçu

**PairWire P2P (KriptoHat P2P)** est une Progressive Web App (PWA) sans serveur ni base de données dédiée aux communications WebRTC P2P chiffrées de bout en bout. La signalisation est chiffrée, scindée par XOR et relayée de manière éphémère sur deux courtiers MQTT publics via un code de salle et un PIN partagé ; les messages, fichiers et flux média circulent ensuite directement en pair-à-pair.

### Fonctionnalités Principales

- **Messagerie chiffrée :** Bourrage fixe de 512 octets, messages éphémères (TTL : 10 s, 30 s, 1 min), accusés de réception et indicateurs de saisie.
- **Transfert de fichiers P2P :** Échange chiffré par blocs (jusqu'à 100 Mo) avec suppression automatique des métadonnées EXIF/GPS des images.
- **Appels audio et vidéo :** Appels WebRTC avec brouilleur vocal en temps réel optionnel et mode faible bande passante.
- **Partage d'écran :** Capture native d'écran ou d'onglet (avec audio optionnel) et tableau blanc virtuel de secours.
- **Stéganographie PNG LSB :** Dissimulation et extraction de données chiffrées dans des images PNG.
- **Outils OPSEC :** Clavier virtuel anti-enregistreur de frappe, rideau de confidentialité et verrouillage automatique, mode calculatrice factice et destruction immédiate de session avec mise à zéro de la RAM.

### Architecture de Sécurité

- Échange hybride ECDH P-384 + X25519 (si pris en charge) + HKDF-SHA256, chiffrement AES-256-GCM et ratchet automatique à confidentialité persistante.
- Vérification d'empreinte SAS à 4 émojis et détection d'intrusion d'un tiers.
- Chiffrement média image par image optionnel (`RTCRtpScriptTransform` / `createEncodedStreams`) au-dessus de DTLS-SRTP.

### Développement Local et Vérification

Prérequis : Node.js 20+ (aucune clé `GEMINI_API_KEY` requise).

```bash
npm install
npm run dev
npm run check
npm test
npm run build
```

[↑ Haut de page](#top)

---

<a id="ru"></a>

## Русский

### Обзор

**PairWire P2P (KriptoHat P2P)** — это бессерверное браузерное PWA-приложение без постоянного хранилища для сквозного шифрованного общения по WebRTC P2P. Сигнальные данные шифруются, разделяются через XOR и временно передаются через два публичных MQTT-брокера по 4-символьному коду комнаты и общему PIN-коду; чат, файлы и медиапотоки передаются напрямую между участниками.

### Основные возможности

- **Шифрованный текстовый чат:** Фиксированное выравнивание пакетов 512 байт, исчезающие сообщения (TTL: 10 сек, 30 сек, 1 мин), подтверждения доставки и индикатор набора текста.
- **P2P-передача файлов:** Прямая передача блоками (до 100 МБ) с автоматическим удалением EXIF/GPS-метаданных из изображений.
- **Аудио- и видеозвонки:** WebRTC-звонки с опциональным скремблером голоса в реальном времени и режимом экономии трафика.
- **Демонстрация экрана:** Захват экрана или вкладки (с опциональным звуком) и встроенная виртуальная доска как резервный вариант.
- **Стеганография PNG LSB:** Встраивание и извлечение зашифрованных данных внутри PNG-изображений.
- **Инструменты OPSEC:** Виртуальная клавиатура против кейлоггеров, защитная шторка и автоблокировка, режим маскировки под калькулятор и мгновенное уничтожение сессии с очисткой RAM.

### Архитектура безопасности

- Гибридный обмен ключами ECDH P-384 + X25519 (при поддержке браузером) + HKDF-SHA256, шифрование AES-256-GCM и автоматический ratchet ключей с прямой секретностью.
- Сверка SAS-отпечатка из 4 эмодзи и обнаружение подключения третьей стороны.
- Опциональное покадровое сквозное шифрование медиа (`RTCRtpScriptTransform` / `createEncodedStreams`) поверх DTLS-SRTP.

### Локальная разработка и проверка

Требуется Node.js 20+ (ключ `GEMINI_API_KEY` не нужен).

```bash
npm install
npm run dev
npm run check
npm test
npm run build
```

[↑ Наверх](#top)

---

<a id="de"></a>

## Deutsch

### Überblick

**PairWire P2P (KriptoHat P2P)** ist eine serverlose Progressive Web App (PWA) ohne zentrale Datenspeicherung für Ende-zu-Ende-verschlüsselte WebRTC-P2P-Kommunikation. Signalisierungsdaten werden verschlüsselt, per XOR aufgeteilt und flüchtig über zwei öffentliche MQTT-Broker mittels Raumcode und gemeinsamer PIN ausgetauscht; Chat, Dateien und Medienströme fließen anschließend direkt zwischen den Peers.

### Kernfunktionen

- **Verschlüsselter Text-Chat:** Feste 512-Byte-Paketpolsterung, selbstlöschende Nachrichten (TTL: 10 s, 30 s, 1 min), Zustellbestätigungen und Tipp-Indikatoren.
- **P2P-Dateitransfer:** Direkte, blockweise Übertragung (bis 100 MB) mit automatischer Entfernung von EXIF-/GPS-Metadaten bei Bildern.
- **Audio- & Videoanrufe:** WebRTC-Anrufe mit optionalem Echtzeit-Stimmenverzerrer und Datensparmodus.
- **Bildschirmfreigabe:** Native Bildschirm-/Tab-Freigabe (optional mit System-/Tab-Audio) sowie ein virtuelles Whiteboard als Ausweichlösung.
- **PNG-LSB-Steganografie:** Verstecken und Auslesen verschlüsselter Nutzdaten innerhalb von PNG-Bildern.
- **OPSEC-Werkzeuge:** Virtuelle Anti-Keylogger-Tastatur, Sichtschutz-Vorhang & automatische Sperre, Tarn-Taschenrechnermodus und sofortige Sitzungsvernichtung mit RAM-Nullung.

### Sicherheitsarchitektur

- Hybrider Schlüsselaustausch mit ECDH P-384 + X25519 (falls unterstützt) + HKDF-SHA256, AES-256-GCM-Verschlüsselung und automatischem Forward-Secret-Key-Ratcheting.
- 4-Emoji-SAS-Fingerabdruckprüfung sowie Erkennung von Drittanbieter-Eindringversuchen.
- Optionale Frame-Level-Medien-E2EE (`RTCRtpScriptTransform` / `createEncodedStreams`) zusätzlich zu DTLS-SRTP.

### Lokale Entwicklung & Prüfung

Voraussetzung: Node.js 20+ (kein `GEMINI_API_KEY` erforderlich).

```bash
npm install
npm run dev
npm run check
npm test
npm run build
```

[↑ Nach oben](#top)

---

<a id="ja"></a>

## 日本語

### 概要

**PairWire P2P (KriptoHat P2P)** は、中央サーバーやデータベースを持たないサーバーレス構成の WebRTC P2P エンドツーエンド暗号化通信 PWA です。シグナリング情報は暗号化および XOR 分割され、4文字のルームコードと共有 PIN を使って2つの公開 MQTT ブローカー経由で一時的に交換されます。接続後のチャット、ファイル、音声・映像はピア間で直接送受信されます。

### 主な機能

- **暗号化テキストチャット:** 固定 512 バイトパディング、自動消滅メッセージ（TTL: 10秒 / 30秒 / 1分）、配信確認（`✓`）、入力中インジケーター。
- **P2P 暗号化ファイル転送:** 最大 100 MB の分割直接転送および画像ファイルの EXIF/GPS メタデータ自動削除。
- **音声・ビデオ通話:** オプションのリアルタイム音声スクランブラーおよび低データ通信モードを備えた WebRTC 通話。
- **画面共有:** ネイティブの画面・タブ共有（音声共有オプション対応）およびブラウザ制限時の仮想ホワイトボードフォールバック。
- **PNG LSB ステガノグラフィ:** PNG 画像内部への暗号化データ埋め込み・抽出機能。
- **OPSEC 保護ツール:** アンチキーロガー仮想キーボード、プライバシーカーテン＆自動ロック、カモフラージュ用電卓モード、即時セッション破棄（RAM ゼロ消去）。

### セキュリティ設計

- ECDH P-384 + X25519（対応ブラウザのみ）+ HKDF-SHA256 によるハイブリッド鍵交換、AES-256-GCM 暗号化、および Forward Secrecy を備えた自動鍵ラチェット。
- 4つの絵文字による SAS フィンガープリント検証と第三者侵入検知。
- DTLS-SRTP に加えて利用可能なフレーム単位メディア E2EE（`RTCRtpScriptTransform` / `createEncodedStreams`）。

### ローカル開発と検証

前提条件: Node.js 20+（`GEMINI_API_KEY` などの外部 API キーは不要です）。

```bash
npm install
npm run dev
npm run check
npm test
npm run build
```

[↑ 先頭へ戻る](#top)
