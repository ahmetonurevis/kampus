import { sql } from 'drizzle-orm'
import {
  boolean,
  check,
  date,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'

import {
  ALUMNI_CONSENT_GIVERS,
  ALUMNI_EMAIL_MAX,
  ALUMNI_NOTICE_VERSION_MAX,
  ALUMNI_TEXT_MAX,
  type AlumniConsentGiver,
} from '@kampus/school-core/lib/enrollment-alumni-profiles.ts'

import { institutions } from './auth.ts'
import { oneOf, requiredColumns } from './columns.ts'

const n = (value: number) => sql.raw(String(value))

/**
 * Mezun profili (DOM-KAY-049; ON-252, K-571…K-573). Mezun olan öğrencinin kurumdaki tek profili:
 * mezuniyet bilgisi (yıl, gün, son sınıf/şube) mezuniyet anının özetidir ve rızadan bağımsızdır.
 * Güncel iletişim ve isteğe bağlı alanlar yalnız geçerli rızayla (verilmiş, geri alınmamış) dolu
 * olabilir; rıza geri alınınca boşaltılır (`alumni_profiles_consent_fields_check`). Rızanın son
 * verilişi (kim, hangi aydınlatma sürümü, kaydeden personel) satırdadır; geçmişi denetim
 * kaydındadır. `student_id` ve `consent_guardian_parent_id` `records` kimlikleridir.
 * Mezun dizini tercihi (DOM-KAY-050; ON-253, K-574…K-576) rızaya bağımlıdır: dizinde görünme yalnız
 * geçerli rızayla açık olabilir, kapalıyken alan seçimleri de kapalıdır
 * (`alumni_profiles_directory_check`); rıza geri alınınca tercih sıfırlanır.
 */
export const alumniProfiles = pgTable(
  'alumni_profiles',
  {
    institutionId: text('institution_id')
      .notNull()
      .references(() => institutions.id),
    id: uuid('id').notNull(),
    // kvkk: K
    studentId: text('student_id').notNull(),
    graduationYear: integer('graduation_year').notNull(),
    graduationDate: date('graduation_date', { mode: 'string' }),
    // kvkk: K — mezuniyet anındaki son sınıf/şube adı
    lastClassName: text('last_class_name'),
    // kvkk: K
    openedByUserId: text('opened_by_user_id').notNull(),
    consentGivenAt: timestamp('consent_given_at', { withTimezone: true }),
    consentGivenBy: text('consent_given_by').$type<AlumniConsentGiver>(),
    // kvkk: K — rızayı veren veli kaydı
    consentGuardianParentId: text('consent_guardian_parent_id'),
    consentNoticeVersion: text('consent_notice_version'),
    // kvkk: K
    consentRecordedByUserId: text('consent_recorded_by_user_id'),
    consentWithdrawnAt: timestamp('consent_withdrawn_at', { withTimezone: true }),
    // kvkk: K
    contactEmail: text('contact_email'),
    // kvkk: K
    contactPhone: text('contact_phone'),
    // kvkk: K
    occupation: text('occupation'),
    // kvkk: K
    currentSchool: text('current_school'),
    // kvkk: K
    city: text('city'),
    directoryListedAt: timestamp('directory_listed_at', { withTimezone: true }),
    directoryShowOccupation: boolean('directory_show_occupation').notNull().default(false),
    directoryShowCity: boolean('directory_show_city').notNull().default(false),
    directoryShowEmail: boolean('directory_show_email').notNull().default(false),
    ...requiredColumns(),
  },
  (table) => [
    primaryKey({ name: 'alumni_profiles_pkey', columns: [table.institutionId, table.id] }),
    uniqueIndex('alumni_profiles_student_key')
      .on(table.institutionId, table.studentId)
      .where(sql`${table.archivedAt} is null`),
    index('alumni_profiles_graduation_year_idx').on(table.institutionId, table.graduationYear),
    // Dizin sorgusu yalnız görünen kayıtları tarar (DOM-KAY-050).
    index('alumni_profiles_directory_idx')
      .on(table.institutionId, table.graduationYear)
      .where(sql`${table.directoryListedAt} is not null and ${table.archivedAt} is null`),
    check(
      'alumni_profiles_graduation_year_check',
      sql`${table.graduationYear} between 1900 and 2200`,
    ),
    check(
      'alumni_profiles_consent_given_by_check',
      sql`${table.consentGivenBy} is null or ${oneOf(table.consentGivenBy, ALUMNI_CONSENT_GIVERS)}`,
    ),
    // Rıza kaydı bütün olarak tutulur; veli rızası veli kaydını taşır; geri alma verilmiş rızayadır.
    check(
      'alumni_profiles_consent_check',
      sql`(${table.consentGivenAt} is null) = (${table.consentGivenBy} is null)
        and (${table.consentGivenAt} is null) = (${table.consentNoticeVersion} is null)
        and (${table.consentGivenAt} is null) = (${table.consentRecordedByUserId} is null)
        and (${table.consentGivenBy} is distinct from 'guardian') = (${table.consentGuardianParentId} is null)
        and (${table.consentWithdrawnAt} is null or ${table.consentGivenAt} is not null)
        and (${table.consentNoticeVersion} is null or char_length(${table.consentNoticeVersion}) between 1 and ${n(ALUMNI_NOTICE_VERSION_MAX)})`,
    ),
    // Rıza yoksa ya da geri alınmışsa isteğe bağlı alanlar boştur.
    check(
      'alumni_profiles_consent_fields_check',
      sql`(${table.consentGivenAt} is not null and ${table.consentWithdrawnAt} is null)
        or (${table.contactEmail} is null and ${table.contactPhone} is null and ${table.occupation} is null
          and ${table.currentSchool} is null and ${table.city} is null)`,
    ),
    // Dizinde görünme yalnız geçerli rızayla; dizin dışında alan seçimi yok.
    check(
      'alumni_profiles_directory_check',
      sql`(${table.directoryListedAt} is null and not ${table.directoryShowOccupation}
          and not ${table.directoryShowCity} and not ${table.directoryShowEmail})
        or (${table.directoryListedAt} is not null and ${table.consentGivenAt} is not null
          and ${table.consentWithdrawnAt} is null)`,
    ),
    check(
      'alumni_profiles_text_check',
      sql`(${table.contactEmail} is null or char_length(${table.contactEmail}) <= ${n(ALUMNI_EMAIL_MAX)})
        and (${table.contactPhone} is null or ${table.contactPhone} ~ '^0[0-9]{10}$')
        and (${table.occupation} is null or char_length(${table.occupation}) between 2 and ${n(ALUMNI_TEXT_MAX)})
        and (${table.currentSchool} is null or char_length(${table.currentSchool}) between 2 and ${n(ALUMNI_TEXT_MAX)})
        and (${table.city} is null or char_length(${table.city}) between 2 and ${n(ALUMNI_TEXT_MAX)})`,
    ),
  ],
)
