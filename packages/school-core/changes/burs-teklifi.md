---
etki: minor
---

- Bursluluk sınavı sonucu ve burs teklifi kuralı eklendi (`lib/finance-scholarship-offers.ts`, DOM-FIN-168): elle sonuç şeması (`recordScholarshipResultSchema`; aday ya da öğrenci kaydı ya da yazılı ad), başlıklı CSV aktarımı (`parseScholarshipResultsCsv`; `ad soyad;puan;sıra`, virgüllü puan, tek hatalı satırda hiçbiri), sonuçtan program önerisi (`suggestScholarshipProgram`: eğitim yılında bildirilmiş, kontenjanı dolmamış, eşiği tutan en yüksek oranlı program; K-562).
- Teklif durumları taslak, gönderildi, kabul, ret; "süresi doldu" bugüne göre hesaplanır (`scholarshipOfferStatus`, `isOpenScholarshipOffer`). Oluşturma öneriden farklı programda gerekçe ister, geçerlilik en çok 90 gündür ve sonucun tek açık teklifi olur (`planScholarshipOfferCreate`; K-563); gönderim, karar (yalnız süre içinde, bugüne göre; `planScholarshipOfferDecision`; K-564), taslak ve sonuç silme planları.
- Burs programına isteğe bağlı sınav eşikleri eklendi (`examMinScore`, `examMaxRank`; yalnız oranlı programda). Burs ataması ve indirim tavanı (DOM-FIN-021, DOM-FIN-025) değişmedi.
