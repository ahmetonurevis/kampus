---
etki: minor
---

Mezun profili ve mezun rızası (`docs/domain/kayit-ve-crm.md` DOM-KAY-049, ON-252; K-571…K-573).

- `lib/enrollment-alumni-profiles.ts` eklendi: mezun profili yalnız mezuna ve öğrenci başına bir kez açılır (`planAlumniProfileOpen`, 422 `alumni_profile_not_graduated`); iletişim ve isteğe bağlı alanlar (güncel e-posta, telefon, meslek, devam ettiği okul, şehir) yalnız geçerli mezun rızasıyla yazılır ve gösterilir (`planAlumniProfileUpdate`, `visibleAlumniValues`; 422 `alumni_consent_required`).
- Rıza güncel mezun aydınlatma sürümüyle (`ALUMNI_CONSENT_NOTICE_VERSION`) kaydedilir; reşit mezunda kendisi, 18 yaş altı ya da yaşı bilinmeyen mezunda velayetli ve iletişimi kısıtsız veli verir (`alumniConsentGiver`, `planAlumniConsent`). Geri almada dolu isteğe bağlı alanların adları döner, alanlar silinir (`planAlumniConsentWithdraw`).
- API: `alumni_profiles` tablosu (migration `0182_create_alumni_profiles`), `/api/v1/prospects/alumni-profiles` uçları (personel ve mezunun kendi `/me` uçları); mezuniyet geçişi (`POST /finance/renewals/:id/activate`) profili açar. Meslek, okul ve şehir alanları log maskesine eklendi.
