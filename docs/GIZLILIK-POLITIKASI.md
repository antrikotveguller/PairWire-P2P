# PairWire P2P — Gizlilik Politikası

**Sürüm:** `2026-12-12-v1`

1. **Uygulama Sunucusu & Hesap Yok:** PairWire P2P kendi uygulama sunucusuna, veritabanına veya kullanıcı hesabına sahip değildir; sohbet mesajları, aktarılan dosyalar, medya akışları veya analitikler geliştirici sunucularına gönderilmez.
2. **Üçüncü Taraf Genel MQTT Sinyalleşme Röleleri:** WebRTC el sıkışması (Offer/Answer/Probe) sırasında şifrelenip iki parçaya bölünen sinyalleşme paketleri harici halka açık MQTT WebSocket röleleri (EMQX ve HiveMQ) üzerinden taşınır. Oda sahibi tarafı oturum bitene dek 3. kişi girişimlerini izlemek için salt-okunur nöbetçi aboneliğini açık tutar; katılımcı tarafı ise bağlanınca röleleri kapatır.
3. **Şifreli DataChannel & RAM İşleme:** Kurulan WebRTC bağlantısında sohbet mesajları (ECDH P-384 + yönlü AES-256-GCM) ve dosyalar (DTLS şifreli DataChannel üzerinden 16 KB parçalarla ve SHA-256 bütünlük doğrulamasıyla) yalnızca oturum süresince cihazın geçici belleğinde (RAM) işlenir ve oturum sonlandırıldığında sıfırlanır.
4. **Yerel Depolama (`localStorage`) Kapsamı:** Tarayıcıdaki `localStorage` yalnızca seçili dil tercihini (`pairwire_lang`), onaylanan yasal sürüm etiketini (`pairwire_legal_consent_version`) ve tekrar kullanımını engellemek üzere yakılmış tek kullanımlık özet etiketlerini tutar.
5. **Görsel EXIF / Metadata Temizliği:** Normal dosya aktarımıyla gönderilen görseller (steganografi PNG paketleri hariç) gönderim öncesinde canvas üzerinden yeniden çizilerek EXIF/GPS metaverilerinden arındırılır.
