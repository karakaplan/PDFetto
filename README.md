# PDFetto

Kişisel, tamamen çevrimdışı çalışan Android PDF uygulaması. Belgeler sadece telefonda saklanır, internet gerekmez, reklam ve abonelik yok.

**Özellikler**
- **Görüntüle:** kaydırma, iki parmakla / çift dokunarak yakınlaştırma, metin içinde arama, sayfaya git, şifreli PDF açma
- **Tara:** kamera veya galeriden fotoğraf → PDF (kırpma, döndürme, “Belge” / gri / siyah-beyaz görünüm, A4 ya da görsel boyutu)
- **Birleştir:** birden fazla PDF'yi istenen sırada tek PDF yap
- **Sayfalar:** sırala, döndür, sil, seçili sayfaları ayrı PDF yap, her sayfayı ayrı PDF'e böl
- **Not / İmza:** kalem, fosforlu kalem, metin (Türkçe karakterler dahil), imza çiz-kaydet-yerleştir, silgi, geri al
- **Form doldur:** PDF formlarındaki metin, onay kutusu, seçim ve açılır liste alanları
- Paylaş, İndirilenler › PDFetto klasörüne kaydet, diğer uygulamalardan “Birlikte aç → PDFetto”

## APK nasıl alınır
`main` dalına her yükleme yapıldığında GitHub Actions APK'yı otomatik derler ve **Releases** bölümüne koyar.
En yeni sürüm: **Releases → Latest → pdfetto-N.apk**

`keystore/debug.keystore`, güncellemelerin eski sürümün üzerine kurulabilmesi için sabit tutulan imza anahtarıdır.

Kullanılan açık kaynak kütüphaneler: [pdf.js](https://github.com/mozilla/pdf.js) (Apache 2.0), [pdf-lib](https://github.com/Hopding/pdf-lib) (MIT), [Capacitor](https://capacitorjs.com) (MIT).
