---
etki: minor
---

- Tanıtım günü ve açık kapı etkinliği eklendi (DOM-KAY-046; ON-135): etkinlik okul takviminde mevcut "Diğer" türünde taslak açılır, takvimden yayımlanır ve iptal edilir; kontenjan dolunca kayıt reddedilir, bekleme listesi yoktur (K-559). Kurallar `lib/prospect-open-days.ts`'tedir: `openDayCreateSchema`, `openDayCalendarEvent`, `planOpenDayRegistration`, `planOpenDayAttendance`, `assertOpenDayRegistrationCancellable`, `assertOpenDayCapacity`, `openDayProspectInput`.
- Mevcut aday ya da ziyaretçi (ad, telefon, isteğe bağlı e-posta, ilgi, aydınlatma sürümü, varsayılan kapalı ticari ileti izni) kaydedilir; aynı aday ya da telefon bir etkinlikte tek kayıt taşır. Katılım etkinlik günü işaretlenir; katılan ziyaretçi tek işlemde "Tanıtım günü" kaynaklı adaya dönüşür, iletişim verisi kayıttan silinir (K-560).
- Aday kaynaklarına (`PROSPECT_SOURCES`) "Tanıtım günü" eklendi; kayıt hunisinin kaynak kırılımı bu kaynağı da sıfırla listeler.
- API: `/api/v1/prospects/open-days` uçları (liste, ekleme, ayrıntı, kontenjan, kayıtlar, kayıt, katılım, kayıt iptali, adaya dönüşüm) ve `GET /api/v1/prospects/:prospectId/open-days`; tablolar `open_days`, `open_day_registrations`.
