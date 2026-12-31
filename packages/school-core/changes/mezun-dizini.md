---
etki: minor
---

Mezun dizini ve görünürlük (`docs/domain/kayit-ve-crm.md` DOM-KAY-050, ON-253; K-574…K-576).

- `lib/enrollment-alumni-directory.ts` eklendi: dizinde görünme varsayılan kapalı, rızadan ayrı ama rızaya bağımlı bir tercihtir; ad-soyad ve mezuniyet yılı asgaridir, meslek ve okul, şehir ve e-posta ayrıca açılır, telefon dizinde görünmez (`alumniDirectoryPreferenceSchema`, `planAlumniDirectoryPreference`; 422 `alumni_consent_required`, `alumni_directory_minor`). 18 yaş altı ya da yaşı bilinmeyen mezun dizinde görünmez (`isAlumniListed`, `alumniDirectoryEntry`).
- Kim görür `alumniDirectoryAccess` ile çözülür (yönetici ve ön büro bütün görünen kayıtlar, dizinde görünen mezun diğer görünenler); dışa aktarım yalnız yöneticide (`canExportAlumniDirectory`, `alumniDirectoryCsv`, yalnız görünen alanlar, formül kaçışlı).
- API: `alumni_profiles` dizin kolonları (migration `0183_alumni_directory_visibility`), `GET /api/v1/prospects/alumni-directory` (CSV taze oturumla), `GET /api/v1/prospects/alumni-profiles/me/directory`, `PATCH /api/v1/prospects/alumni-profiles/me/directory-visibility`; mezun profili yanıtı `directory` tercihini taşır; rıza geri alınınca tercih sıfırlanır.
