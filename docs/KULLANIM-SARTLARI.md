# PairWire P2P — Kullanım Şartları

**Sürüm:** `2026-12-12-v1`

1. **Amaç ve Mimari:** PairWire P2P, herhangi bir uygulama sunucusu barındırmadan iki tarayıcı arasında doğrudan WebRTC P2P iletişim kurmak amacıyla sunulmaktadır. El sıkışma sinyalleşmesi için üçüncü taraf genel MQTT röleleri (EMQX ve HiveMQ) kullanılır; bağlandıktan sonra sohbet ve dosyalar şifreli DataChannel üzerinden doğrudan aktarılır.
2. **İki Kişi Sınırı:** Bir oturumda en fazla iki katılımcı bulunabilir. Üçüncü bir tarafın aynı oda kodu ve parolayı kullanarak bağlanma girişimleri uygulama düzeyinde engellenir ve katılımcılara uyarı bildirilir.
3. **Kullanıcı Sorumluluğu:** Paylaşılan oda kodu, parola, dosya ve mesaj içeriklerinden yalnızca kullanıcılar sorumludur. Yasa dışı amaçlarla kullanım yasaktır.
4. **Sıfır Kurtarma:** Parola, oda kodu veya geçici oturum anahtarları herhangi bir sunucuda tutulmadığı için kaybedilen veriler veya kesilen oturumlar geri getirilemez.
5. **Güvenlik ve Hizmet Garantisi Verilmez:** Yazılım "olduğu gibi" sunulmaktadır; mutlak güvenlik, gizlilik, iz bırakmama veya her ağ ortamında kesintisiz bağlantı garantisi verilmez.
