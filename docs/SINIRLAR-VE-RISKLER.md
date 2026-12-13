# PairWire P2P — Sınırlar ve Riskler

**Sürüm:** `2026-12-12-v1`

1. **Doğrudan P2P IP Görünürlüğü:** WebRTC P2P bağlantısı kurulduğunda katılımcılar ağ düzeyinde birbirinin genel IP adresini ICE adayları üzerinden görebilir; uygulama bir VPN veya anonimleştirme ağı değildir.
2. **Üçüncü Taraf Röle ve STUN Meta Verileri:** El sıkışma sırasında kullanılan üçüncü taraf genel MQTT röleleri (EMQX/HiveMQ) ile Google STUN sunucuları şifreli/bölünmüş sinyalleşme trafiğinin IP adresini ve bağlantı zamanlamasını görebilir.
3. **Ağ ve NAT Kısıtlamaları:** Uygulama yalnızca STUN ile doğrudan bağlantı kurar; TURN aktarım sunucusu olmadığından simetrik NAT veya katı güvenlik duvarları arkasında bağlantı kurulamayabilir.
4. **Cihaz, Tarayıcı ve Ortam Sınırları:** Uçtan uca şifreleme yalnızca tarayıcılar arasındaki WebRTC veri akışını korur. İşletim sistemi zararlıları, donanımsal tuş/ekran kaydediciler, tarayıcı eklentileri veya tarayıcı önbellek artıkları uygulama dışındadır; mutlak güvenlik veya iz bırakmama iddiası yoktur.
5. **Platform Uyumluluğu:** Gizlilik Kalkanı, ses maskeleme (AudioWorklet), kare düzeyinde medya şifreleme ve WebAuthn biyometrik kilit özellikleri tarayıcı ve cihaz desteğine bağlı olarak çalışır.
