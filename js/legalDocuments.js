export const LEGAL_DOCUMENTS = {
  terms: {
    id: 'terms',
    docPath: './docs/KULLANIM-SARTLARI.md',
    tr: {
      title: 'Kullanım Şartları',
      summary:
        'Uygulama sunucusu olmadan WebRTC P2P iletişim kurar; sinyalleşmede üçüncü taraf genel MQTT röleleri, aktarımda şifreli DataChannel kullanılır. Garanti verilmez.',
      sections: [
        '1. Amaç ve Mimari: PairWire P2P, herhangi bir uygulama sunucusu barındırmadan iki tarayıcı arasında doğrudan WebRTC P2P iletişim kurmak amacıyla sunulmaktadır. El sıkışma sinyalleşmesi için üçüncü taraf genel MQTT röleleri (EMQX ve HiveMQ) kullanılır; sohbet ve dosyalar şifreli DataChannel üzerinden doğrudan aktarılır.',
        '2. İki Kişi Sınırı: Bir oturumda en fazla iki katılımcı bulunabilir. Üçüncü bir tarafın aynı oda kodu ve parolayı kullanarak bağlanma girişimleri uygulama düzeyinde engellenir ve katılımcılara uyarı bildirilir.',
        '3. Kullanıcı Sorumluluğu: Paylaşılan oda kodu, parola, dosya ve mesaj içeriklerinden yalnızca kullanıcılar sorumludur. Yasa dışı amaçlarla kullanım yasaktır.',
        '4. Sıfır Kurtarma: Parola, oda kodu veya geçici oturum anahtarları herhangi bir sunucuda tutulmadığı için kaybedilen veriler veya kesilen oturumlar geri getirilemez.',
        '5. Güvenlik ve Hizmet Garantisi Verilmez: Yazılım "olduğu gibi" sunulmaktadır; mutlak güvenlik, iz bırakmama veya her ağ ortamında kesintisiz bağlantı garantisi verilmez.',
      ],
    },
    en: {
      title: 'Terms of Use',
      summary:
        'Runs WebRTC P2P with no application server; third-party public MQTT relays handle handshake signaling and an encrypted DataChannel carries chat and files. Provided as-is.',
      sections: [
        '1. Purpose & Architecture: PairWire P2P provides direct browser-to-browser WebRTC P2P communication with no application server. Third-party public MQTT relays (EMQX and HiveMQ) are used for handshake signaling, while chat and files travel directly over an encrypted DataChannel.',
        '2. Strict Two-Person Limit: A session allows at most two participants. Attempts by a third party to join with the same room code and passphrase are blocked and trigger alerts to active peers.',
        '3. User Responsibility: Users are solely responsible for the room codes, passphrases, files, and messages they exchange. Unlawful use is prohibited.',
        '4. Zero Recovery: Because passphrases, room codes, and ephemeral session keys are never stored on any server, lost data or disconnected sessions cannot be recovered.',
        '5. No Security or Service Guarantee: The software is provided "as is" without warranties of absolute security, untraceability, or connectivity under restrictive network environments.',
      ],
    },
  },
  privacy: {
    id: 'privacy',
    docPath: './docs/GIZLILIK-POLITIKASI.md',
    tr: {
      title: 'Gizlilik Politikası',
      summary:
        'Uygulama sunucusu ve hesap tutmaz; el sıkışma için üçüncü taraf genel MQTT röleleri (EMQX/HiveMQ), sohbet ve dosyalar için şifreli DataChannel ve RAM işleme kullanır.',
      sections: [
        '1. Uygulama Sunucusu & Hesap Yok: PairWire P2P kendi uygulama sunucusuna, veritabanına veya kullanıcı hesabına sahip değildir; sohbet mesajları, aktarılan dosyalar, medya akışları veya analitikler geliştirici sunucularına gönderilmez.',
        '2. Üçüncü Taraf Genel MQTT Sinyalleşme Röleleri: WebRTC el sıkışması (Offer/Answer/Probe) sırasında şifrelenip iki parçaya bölünen sinyalleşme paketleri harici halka açık MQTT WebSocket röleleri (EMQX ve HiveMQ) üzerinden taşınır. Oda sahibi oturum bitene dek 3. kişi girişimlerini izlemek için salt-okunur nöbetçi aboneliğini açık tutar; katılımcı bağlanınca röleleri kapatır.',
        '3. Şifreli DataChannel & RAM İşleme: Kurulan WebRTC bağlantısında sohbet mesajları (ECDH P-384 + yönlü AES-256-GCM) ve dosyalar (DTLS şifreli DataChannel üzerinden 16 KB parçalarla ve SHA-256 bütünlük doğrulamasıyla) yalnızca oturum süresince cihazın geçici belleğinde (RAM) işlenir ve oturum sonlandırıldığında sıfırlanır.',
        '4. Yerel Depolama (localStorage) Kapsamı: Tarayıcıdaki localStorage yalnızca seçili dil tercihini (pairwire_lang), onaylanan yasal sürüm etiketini (pairwire_legal_consent_version) ve tekrar kullanımını engellemek üzere yakılmış tek kullanımlık özet etiketlerini tutar.',
        '5. Görsel EXIF / Metadata Temizliği: Normal dosya aktarımıyla gönderilen görseller (steganografi PNG paketleri hariç) gönderim öncesi canvas üzerinden yeniden işlenerek EXIF/GPS metaverilerinden arındırılır.',
      ],
    },
    en: {
      title: 'Privacy Policy',
      summary:
        'No application server or user accounts; uses third-party public MQTT relays (EMQX/HiveMQ) for signaling, encrypted DataChannels for chat/files, and in-RAM processing.',
      sections: [
        '1. No Application Server & No Accounts: PairWire P2P operates no application backend, database, or user accounts; messages, files, media streams, and analytics are never uploaded to developer servers.',
        '2. Third-Party Public MQTT Signaling Relays: During WebRTC handshake, Offer/Answer/Probe payloads are encrypted and XOR-split across external public MQTT WebSocket relays (EMQX and HiveMQ). The host keeps a read-only intrusion watchdog active during the session, while the peer closes relays once connected.',
        '3. Encrypted DataChannel & In-RAM Processing: Chat messages (ECDH P-384 + directional AES-256-GCM) and file transfers (16 KB chunks over DTLS-encrypted DataChannel with SHA-256 integrity verification) are processed in volatile RAM during the active session and zeroized on termination.',
        '4. Local Storage Scope: Browser localStorage stores only your chosen UI language (pairwire_lang), legal consent version tag (pairwire_legal_consent_version), and burned single-use handshake hashes.',
        '5. EXIF / Metadata Stripping: Outgoing standard images (except steganography PNGs) are redrawn via canvas before transmission to strip EXIF and GPS metadata.',
      ],
    },
  },
  risks: {
    id: 'risks',
    docPath: './docs/SINIRLAR-VE-RISKLER.md',
    tr: {
      title: 'Sınırlar ve Riskler',
      summary:
        'Doğrudan WebRTC P2P nedeniyle karşı taraf IP adresinizi görebilir; genel MQTT röleleri ve STUN zamanlamayı gözlemleyebilir. Mutlak güvenlik veya iz bırakmama garantisi yoktur.',
      sections: [
        '1. Doğrudan P2P IP Görünürlüğü: WebRTC P2P bağlantısı kurulduğunda katılımcılar ağ düzeyinde birbirinin genel IP adresini ICE adayları üzerinden görebilir; uygulama bir VPN veya anonimleştirme ağı değildir.',
        '2. Üçüncü Taraf Röle ve STUN Meta Verileri: El sıkışma sırasında kullanılan üçüncü taraf genel MQTT röleleri (EMQX/HiveMQ) ile Google STUN sunucuları şifreli/bölünmüş sinyalleşme trafiğinin IP adresini ve bağlantı zamanlamasını gözlemleyebilir.',
        '3. Ağ ve NAT Kısıtlamaları: Uygulama varsayılan olarak STUN ile doğrudan bağlantı kurar; simetrik NAT veya katı kurumsal güvenlik duvarları altında doğrudan bağlantı kurulamayabilir. Kullanıcı isterse Ayarlar üzerinden yalnızca RAM’de tutulan isteğe bağlı bir TURN sunucusu tanımlayabilir.',
        '4. Cihaz, Tarayıcı ve Ortam Sınırları: Şifreleme yalnızca tarayıcılar arasındaki veri akışını korur. İşletim sistemi zararlıları, donanım keylogger’lar, tarayıcı eklentileri veya tarayıcı önbellek artıkları kapsam dışıdır; mutlak güvenlik ya da iz bırakmama iddiası yoktur.',
        '5. Platform Uyumluluğu: Gizlilik Kalkanı, AudioWorklet ses değiştirici, kare düzeyinde medya şifreleme ve WebAuthn biyometrik kilit özellikleri tarayıcı/cihaz desteğine bağlıdır.',
      ],
    },
    en: {
      title: 'Limitations & Risks',
      summary:
        'Direct WebRTC P2P exposes your public IP to your peer, and public MQTT relays / STUN can observe timing metadata. No guarantee of absolute security or untraceability.',
      sections: [
        '1. Direct P2P IP Visibility: Establishing a direct WebRTC peer connection exposes public IP addresses between the two participants via ICE candidates; this app is not a VPN or anonymization network.',
        '2. Public Relays & STUN Metadata: Third-party public EMQX/HiveMQ MQTT relays and Google STUN servers can observe IP addresses and connection timing metadata for encrypted/split signaling traffic.',
        '3. Network & NAT Constraints: WebRTC uses STUN-only direct connections by default; symmetric NATs or strict corporate firewalls may block direct connections unless an optional RAM-only TURN server is configured in Settings.',
        '4. Device, Browser & Endpoint Limits: Encryption protects data in transit between browsers only; OS malware, hardware keyloggers, malicious extensions, or local browser artifacts are outside app control, and no untraceability guarantee is made.',
        '5. Platform Compatibility: Privacy Shield, AudioWorklet voice scrambling, frame-level media encryption, and WebAuthn biometric locks depend on browser and device capabilities.',
      ],
    },
  },
};

export const USER_GUIDE_DOCUMENT = {
  id: 'guide',
  docPath: './docs/KULLANMA-KILAVUZU.md',
  tr: {
    title: 'Kullanma Kılavuzu',
    summary:
      'WebRTC P2P oda kurma/katılma adımları, isteğe bağlı sürüklenebilir sanal klavye, sıfır veri ilkesi ve güvenlik garantisi sınırı.',
    sections: [
      '1. Oda Kurma ve Katılma: Oturum kapsamını seçin (Metin/Dosya veya Görüntülü Görüşme). Oda kuran taraf 4 haneli Oda Kodunu ve parolayı karşı tarafa iletip Odayı Başlat’a basar; el sıkışma sinyali üçüncü taraf genel MQTT rölelerinden geçer. Katılan taraf kodu ve parolayı girip (veya [ PANODAN YAPIŞTIR ] ile doldurup) Sohbete Bağlan’a basar.',
      '2. İsteğe Bağlı Sanal Klavye: Yazı alanlarına dokununca otomatik açılmaz; fiziksel veya telefon klavyeniz doğrudan çalışır. İsterseniz [ KLAVYE ] düğmesiyle sanal klavyeyi açabilir, üst çubuktan sağa-sola/yukarı-aşağı sürükleyebilir ve Kapat × ile kapatabilirsiniz.',
      '3. Güvenlik Doğrulaması ve Araçlar: Sohbet açıldığında üst bardaki 4 Emoji (SAS) ve 60 Haneli Güvenlik Numarasını karşı tarafla karşılaştırın. Oda en fazla 2 kişiyle kilitlidir; 3. kişi girişimleri engellenir ve uyarı verilir. Görsellerdeki EXIF/GPS verileri temizlenir; Gizlilik Kalkanı, ses maskeleme, süreli imha ve [ LOW_DATA_MODE ] kullanılabilir.',
      '4. Mimari ve Sıfır Veri Politikası: Uygulama sunucusu olmadan WebRTC P2P çalışır; hiçbir sunucuda hesap, mesaj, dosya, ses/görüntü kaydı ya da sohbet geçmişi tutulmaz. Veriler yalnızca oturum boyunca RAM’de işlenir ve şifreli DataChannel üzerinden taşınır; tarayıcıda yalnızca dil seçimi, yasal onay sürümü ve yakılmış özet etiketleri tutulur.',
      '5. Güvenlik Garantisi Verilemez: Yazılım "olduğu gibi" sunulur; mutlak güvenlik, iz bırakmama veya her ağda kesin bağlantı garantisi verilemez. Cihazdaki işletim sistemi zararlıları, tarayıcı eklentileri, fiziksel ekran/klavye takibi, P2P bağlantı nedeniyle karşı tarafa IP adresi görünürlüğü, genel MQTT röle zamanlama takibi ve katı NAT/güvenlik duvarı engelleri kullanıcı sorumluluğundadır.',
    ],
  },
  en: {
    title: 'User Guide',
    summary:
      'WebRTC P2P room hosting/joining steps, optional draggable virtual keyboard, zero-data architecture, and explicit no-warranty limits.',
    sections: [
      '1. Hosting & Joining a Room: Choose session scope (Text/Files or Video Call). The host shares the 4-character Room Code and passphrase and clicks Start Room; handshake signals travel via third-party public MQTT relays. The peer enters or pastes them via [ PASTE FROM CLIPBOARD ] and clicks Connect to Chat.',
      '2. Optional Virtual Keyboard: It never opens automatically on tap/focus; physical and mobile keyboards work directly. Use [ KEYBOARD ] to toggle it on demand, drag its top bar left/right/up/down, double-click to recenter, or close with Close ×.',
      '3. Verification & Features: Compare the 4-Emoji SAS and 60-digit Safety Number with your peer to verify ECDH key agreement. Rooms strictly lock to 2 peers; 3rd-party join attempts are blocked with alerts. Standard image EXIF/GPS metadata is stripped; Privacy Shield, voice scrambling, disappearing messages, and [ LOW_DATA_MODE ] are available.',
      '4. Architecture & Zero Data Retention: Runs via WebRTC P2P with no application server; no accounts, messages, files, media streams, or chat history are stored on any server. Session data lives strictly in RAM and encrypted DataChannels during the session; localStorage keeps only UI language, consent version tag, and burned single-use hashes.',
      '5. No Security Guarantee: The software is provided "as is" without guarantees of absolute security, untraceability, or connectivity on every network. OS malware, malicious extensions, hardware surveillance, direct P2P IP visibility to your peer, public MQTT relay timing observation, and restrictive NAT/firewalls are outside the app’s control.',
    ],
  },
};

export function getLegalDocumentContent(docId, lang = 'tr') {
  const doc = LEGAL_DOCUMENTS[docId];
  if (!doc) return null;
  const localized = lang === 'tr' ? doc.tr : doc.en;
  return {
    id: doc.id,
    docPath: doc.docPath,
    title: localized.title,
    summary: localized.summary,
    sections: localized.sections.slice(),
  };
}

export function getUserGuideContent(lang = 'tr') {
  const localized = lang === 'tr' ? USER_GUIDE_DOCUMENT.tr : USER_GUIDE_DOCUMENT.en;
  return {
    id: USER_GUIDE_DOCUMENT.id,
    docPath: USER_GUIDE_DOCUMENT.docPath,
    title: localized.title,
    summary: localized.summary,
    sections: localized.sections.slice(),
  };
}

export function getAllLegalDocumentIds() {
  return Object.keys(LEGAL_DOCUMENTS);
}
