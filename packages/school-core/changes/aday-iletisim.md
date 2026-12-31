---
etki: minor
---

- Aday iletişim otomasyonu kuralı eklendi (`lib/prospect-reminders.ts`, DOM-KAY-048, ON-138): hatırlatma dizisi şemaları (`createReminderSequenceSchema`, `updateReminderSequenceSchema`; tetikleyici aşamaya giriş, görüşme yapıldı ya da burs teklifinin son gününe N gün; 1–5 adım: gecikme, SMS/e-posta kanalı, hizmet/ticari türü, `{aday}`/`{kurum}`/`{tarih}` değişkenli şablon), rol listesi `REMINDER_ROLES` (yönetici, ön büro).
- Planlama `planProspectReminders` (saf, `now` parametreli): yeni olayın adımlarını mükerrersiz üretir, izinsiz ticari adımı ve iletişim bilgisi olmayan adımı nedeniyle atlar (DOM-ILT-022), sessiz saati 08:00'e kaydırır (`afterQuietHours`), aşama/görüşme/teklif/dizi değişince ya da aday kapanınca bekleyen adımları iptal nedeniyle döner. Gönderim kararı `reminderSendDecision` (izin gönderim anında yeniden okunur), şablon `renderReminderTemplate`, `reminderDateText`, elle iptal `assertReminderCancellable`.
