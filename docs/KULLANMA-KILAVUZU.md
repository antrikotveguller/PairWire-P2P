# PairWire P2P — Kullanma Kılavuzu

**Sürüm:** `2026-12-12-v1`

## 1. Başlangıç ve Oda Kurma / Katılma

1. **İlk Açılış:** Açılış ekranını (`ESC` veya `[ ATLA · ESC ]` ile geçebilirsiniz) tamamladıktan sonra yasal bilgilendirme metinlerini okuyup onaylayın.
2. **Oturum Kapsamını Seçin:**
   - **Sadece Metin / Dosya:** Kamera ve mikrofon izni istemeden şifreli DataChannel üzerinden mesajlaşma ve dosya aktarımı başlatır.
   - **Görüntülü Görüşme Dahil:** Bağlantı kurulduktan sonra ses ve görüntü akışını da etkinleştirir.
3. **Oda Kur (Davet Eden Taraf):**
   - Ekranda otomatik üretilen **4 haneli Oda Kodu** ve güçlü rastgele **Parola** hazır gelir.
   - Dilerseniz kendi parolanızı yazabilir, `[ RASTGELE PAROLA ]` ile yenileyip otomatik kopyalayabilir veya `[ PAYLAŞ / GÖNDER ]` ile Oda Kodu + Parolayı harici bir kanaldan karşı tarafa iletebilirsiniz.
   - **Odayı Başlat** düğmesine bastığınızda şifreli Offer paketi ikiye bölünerek üçüncü taraf genel MQTT röleleri üzerinden yayınlanır ve karşı tarafın Probe/Answer yanıtı beklenir.
4. **Odaya Katıl (Davet Edilen Taraf):**
   - Karşı taraftan aldığınız 4 haneli **Oda Kodu**nu ve ortak **Parola**yı girin (daveti panodan tek dokunuşla doldurmak için `[ PANODAN YAPIŞTIR ]` düğmesini kullanabilirsiniz).
   - **Sohbete Bağlan** düğmesine basın; WebRTC el sıkışması ve ICE denetimi tamamlandığında şifreli DataChannel açılır.

## 2. Sanal Klavye (İsteğe Bağlı)

- Sanal klavye yazı alanlarına dokunduğunuzda **otomatik açılmaz**; fiziksel veya telefon klavyenizle doğrudan yazıp yapıştırabilirsiniz.
- Anti-keylogger sanal klavyeyi kullanmak isterseniz ilgili alanın yanındaki `[ KLAVYE ]` düğmesiyle açıp `Kapat ×` ile kapatabilirsiniz.
- Açılan sanal klavyeyi **üst başlık çubuğundan tutup sağa, sola, yukarı veya aşağı sürükleyebilir**, çift tıklayarak yeniden ortalayabilirsiniz.
- Klavye üzerinden veya `[ AYARLAR ]` içinden **Varsayılan: QWERTY**, **Karıştır**, **Sanal Klavye Kilidi** ve **Her Tuştan Sonra Yer Değiştir** seçeneklerini yönetebilirsiniz.

## 3. Sohbet, Medya, Dosya Transferi ve Güvenlik Araçları

- **Güvenlik Doğrulaması (SAS):** Sohbet açıldığında üst çubuktaki **4 Emoji** ve **60 Haneli Güvenlik Numarası**nı karşı tarafla sesli veya başka bir kanaldan karşılaştırın; birebir aynıysa ECDH anahtar değişiminin eşleştiğini doğrulayabilirsiniz.
- **2 Kişi Sınırı:** Bir odaya yalnızca 2 kişi katılabilir. Üçüncü bir kişi aynı oda kodu ve parola ile erişmeye çalışırsa bağlantısı engellenir, her iki tarafa uyarı gelir ve anahtar yenileme aralığı hızlandırılır.
- **Süreli İmha & Dosya Transferi:** Mesajlar için kendini imha süresi (10 sn / 30 sn / 1 dk) seçebilir, şifreli DataChannel üzerinden 100 MB'a kadar SHA-256 bütünlük doğrulamalı dosya gönderebilirsiniz. Normal görsellerin EXIF/GPS metaverileri gönderim öncesi temizlenir; isteğe bağlı PNG LSB steganografi aracı da kullanılabilir.
- **Ses Maskeleme, Düşük Veri Modu & Gizlilik Kalkanı:** Görüşme sırasında sesi kalın/ince/robotik profile maskeleyebilir, zayıf bağlantılarda `[ LOW_DATA_MODE ]` ile video bit hızını düşürebilir ve pencere odağı kaybedildiğinde devreye giren **Gizlilik Kalkanı** ile içeriği gizleyebilirsiniz.
- **Panik İmha & Hesap Makinesi Kamuflajı:** Üst çubuktaki **Oturumu İmha Et** veya hesap makinesi simgesiyle oturumu anında sonlandırıp aktif bellek alanlarını sıfırlayabilirsiniz.

## 4. Mimari ve Sıfır Veri Politikası (Hiçbir Veri Tutulmaz)

- PairWire P2P **uygulama sunucusu olmadan** doğrudan WebRTC P2P mimarisiyle çalışır. **Hiçbir sunucuda veya veritabanında kullanıcı hesabı, mesaj, dosya, ses/görüntü kaydı ya da sohbet geçmişi tutulmaz.**
- El sıkışma sinyalleşmesi (Offer/Answer/Probe) şifrelenip iki parçaya bölünerek **üçüncü taraf genel MQTT röleleri (EMQX ve HiveMQ)** üzerinden geçici olarak iletilir. Bağlantı kurulduktan sonra sohbet ve dosyalar doğrudan tarayıcılar arası **şifreli WebRTC DataChannel** üzerinden taşınır.
- Aktif mesajlar ve anahtarlar yalnızca oturum süresince cihazınızın geçici belleğinde (**RAM**) işlenir ve oturum sonlandığında sıfırlanır. Tarayıcı `localStorage` alanında yalnızca seçtiğiniz dil, yasal onay sürüm etiketi ve yakılmış tek kullanımlık özet etiketleri tutulur.

## 5. Güvenlik Garantisi Verilememesi

- Bu yazılım **"olduğu gibi"** sunulmaktadır; **hiçbir mutlak güvenlik, iz bırakmama, tespit edilememe veya kesintisiz bağlantı garantisi verilemez**.
- Doğrudan P2P bağlantı yapısı gereği karşı taraf ağ düzeyinde genel **IP adresinizi** görebilir; üçüncü taraf genel MQTT röleleri ve Google STUN sunucuları ise şifreli trafiğin bağlantı zamanlamasını ve IP adresinizi gözlemleyebilir.
- Cihazınızdaki işletim sistemi zararlıları, donanımsal ekran/klavye kayıt araçları, zararlı tarayıcı eklentileri, fiziksel ortam dinlemeleri veya katı simetrik NAT / güvenlik duvarı engelleri uygulama kapsamı dışındadır (zorlu ağlarda Ayarlar içinden yalnızca RAM'de tutulan özel TURN sunucusu tanımlanabilir).
