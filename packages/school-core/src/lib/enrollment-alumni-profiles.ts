import { z } from 'zod'

import { isUnderAdultAge } from './age.ts'
import { ENROLLMENT_STATUS_LABELS, type EnrollmentStatus } from './enrollment-status.ts'
import { DomainError } from './errors.ts'
import type { CustodyKind } from './guardianship.ts'
import type { LearnerAgeFacts } from './notifications.ts'

/**
 * Mezun profili ve mezun rızası (docs/domain/kayit-ve-crm.md DOM-KAY-049; ON-252, K-571…K-573).
 *
 * - Mezun olan (`graduated`, DOM-KAY-022) öğrencinin kurumda tek mezun profili olur. Profil öğrenci
 *   kaydının kopyası değildir: mezuniyet bilgisi (yıl, gün, son sınıf/şube) mezuniyet anının
 *   özetidir, öğrencinin geçmiş kayıtları salt okunur kalır.
 * - Mezuniyetle verinin işlenme amacı değişir (öğrenim → mezun ilişkisi). Mezun iletişimi ve isteğe
 *   bağlı profil alanları (güncel e-posta, telefon, meslek, devam edilen okul, şehir) ayrı ve
 *   sürümlü açık rızaya bağlıdır (KVKK md. 5/1, md. 4/2-c amaçla sınırlılık). Rıza yoksa yalnız
 *   mezuniyet bilgisi durur; rıza geri alınınca isteğe bağlı alanlar silinir (boşaltılır).
 * - Rızayı 18 yaşını doldurmuş mezun kendisi, 18 yaş altında (ya da yaşı bilinmiyorsa) velayeti olan
 *   ve iletişimi kısıtlı olmayan veli verir (K-571).
 *
 * Fonksiyonlar saftır; zaman `today` parametresiyle gelir.
 */

z.config(z.locales.tr())

/** Profili açan, rızayı kaydeden ve alanları düzenleyen roller (K-572). */
export const ALUMNI_PROFILE_ROLES = ['yonetici', 'onburo'] as const
/** Kendi profilini gören ve isteğe bağlı alanlarını düzenleyen rol (öğrenci bağlantılı hesap). */
export const ALUMNI_PROFILE_SELF_ROLES = ['ogrenci'] as const

/** Gösterilen mezun aydınlatma ve rıza metninin sürümü; metin değişince sürüm artar. */
export const ALUMNI_CONSENT_NOTICE_VERSION = 'mezun-aydinlatma-2026-1'
export const ALUMNI_CONSENT_TEXT =
  'Mezuniyetle birlikte kişisel verileriniz öğrenim amacıyla değil, mezun ilişkisi amacıyla işlenir: mezun iletişimi (etkinlik, buluşma ve kurum duyuruları) ve mezun profili (güncel e-posta, telefon, meslek ya da devam edilen okul, şehir). Bu bilgiler yalnız açık rızanızla tutulur; rızanızı istediğiniz zaman geri alabilirsiniz, geri alındığında bu bilgiler silinir. Mezuniyet yılı ve son sınıf bilgisi rızadan bağımsız olarak kurum kayıtlarında kalır.'

export const ALUMNI_CONSENT_GIVERS = ['self', 'guardian'] as const
export type AlumniConsentGiver = (typeof ALUMNI_CONSENT_GIVERS)[number]
export const ALUMNI_CONSENT_GIVER_LABELS: Readonly<Record<AlumniConsentGiver, string>> = {
  self: 'Mezunun kendisi',
  guardian: 'Velisi',
}

export const ALUMNI_CONSENT_STATUSES = ['none', 'given', 'withdrawn'] as const
export type AlumniConsentStatus = (typeof ALUMNI_CONSENT_STATUSES)[number]
export const ALUMNI_CONSENT_STATUS_LABELS: Readonly<Record<AlumniConsentStatus, string>> = {
  none: 'Rıza yok',
  given: 'Rıza verildi',
  withdrawn: 'Rıza geri alındı',
}

/** Rızaya bağlı isteğe bağlı alanlar; rıza geri alınınca hepsi boşaltılır. */
export const ALUMNI_OPTIONAL_FIELDS = [
  'contactEmail',
  'contactPhone',
  'occupation',
  'currentSchool',
  'city',
] as const
export type AlumniOptionalField = (typeof ALUMNI_OPTIONAL_FIELDS)[number]
export const ALUMNI_OPTIONAL_FIELD_LABELS: Readonly<Record<AlumniOptionalField, string>> = {
  contactEmail: 'Güncel e-posta',
  contactPhone: 'Güncel telefon',
  occupation: 'Meslek',
  currentSchool: 'Devam ettiği okul',
  city: 'Şehir',
}
export type AlumniOptionalValues = Record<AlumniOptionalField, string | null>

export const ALUMNI_TEXT_MAX = 120
export const ALUMNI_EMAIL_MAX = 254
export const ALUMNI_NOTICE_VERSION_MAX = 40
/** Tek istekte açılabilecek profil sayısı (toplu açma bir mezuniyet dönemini kapsar). */
export const ALUMNI_OPEN_BATCH_MAX = 500

const text = (label: string) =>
  z
    .string()
    .trim()
    .min(2, `${label} en az 2 karakter olmalı.`)
    .max(ALUMNI_TEXT_MAX, `${label} en fazla ${ALUMNI_TEXT_MAX} karakter olabilir.`)
    .nullable()

/** İsteğe bağlı alanlar; `null` alanı boşaltır, gönderilmeyen alan değişmez. */
export const alumniProfileFieldsSchema = z
  .strictObject({
    // kvkk: K — mezunun güncel iletişimi
    contactEmail: z
      .email('Geçerli bir e-posta adresi girin.')
      .max(ALUMNI_EMAIL_MAX, 'Geçerli bir e-posta adresi girin.')
      .toLowerCase()
      .nullable(),
    // kvkk: K
    contactPhone: z
      .string()
      .trim()
      .regex(/^0\d{10}$/, 'Telefonu 05XXXXXXXXX biçiminde girin.')
      .nullable(),
    // kvkk: K
    occupation: text('Meslek'),
    // kvkk: K — devam ettiği okul ya da üniversite
    currentSchool: text('Okul adı'),
    // kvkk: K
    city: text('Şehir'),
  })
  .partial()
  .refine((value) => Object.keys(value).length > 0, 'Değiştirilecek en az bir alan gönderin.')
export type AlumniProfileFields = z.output<typeof alumniProfileFieldsSchema>

export const recordAlumniConsentSchema = z
  .strictObject({
    givenBy: z.enum(ALUMNI_CONSENT_GIVERS, 'Rızayı kimin verdiğini seçin.'),
    // kvkk: K — rızayı veren veli kaydı
    guardianParentId: z.string().trim().min(1).max(200).nullable().default(null),
    privacyNoticeVersion: z
      .string()
      .trim()
      .min(1, 'Aydınlatma metni gösterilmeden rıza kaydedilemez.')
      .max(ALUMNI_NOTICE_VERSION_MAX),
  })
  .superRefine((value, issues) => {
    if (value.givenBy === 'guardian' && value.guardianParentId === null)
      issues.addIssue({
        code: 'custom',
        message: 'Rızayı veren veliyi seçin.',
        path: ['guardianParentId'],
      })
    if (value.givenBy === 'self' && value.guardianParentId !== null)
      issues.addIssue({
        code: 'custom',
        message: 'Veli yalnız veli rızasında seçilir.',
        path: ['guardianParentId'],
      })
  })
export type AlumniConsentInput = z.output<typeof recordAlumniConsentSchema>

/** Profil açma: öğrenciler verilmezse profili olmayan bütün mezunlar (en çok 500). */
export const openAlumniProfilesSchema = z.strictObject({
  studentIds: z
    .array(z.string().trim().min(1).max(200))
    .min(1, 'En az bir öğrenci seçin.')
    .max(ALUMNI_OPEN_BATCH_MAX, `Tek seferde en çok ${ALUMNI_OPEN_BATCH_MAX} profil açılır.`)
    .optional(),
})

const ruleError = (code: string, message: string, path?: string) =>
  new DomainError(code, message, path === undefined ? {} : { path: [path] })

/** Rıza durumu; geri alınan rıza yeniden verilene kadar geri alınmış sayılır. */
export function alumniConsentStatus(consent: {
  givenAt: string | Date | null
  withdrawnAt: string | Date | null
}): AlumniConsentStatus {
  if (consent.withdrawnAt !== null) return 'withdrawn'
  return consent.givenAt === null ? 'none' : 'given'
}

/**
 * Rızayı kim verir (K-571): doğum tarihi biliniyorsa bugünkü yaşa, yoksa kesin kayıttaki 18 yaş
 * seçimine bakılır; ikisi de yoksa ihtiyatla veli verir (reşit olmayanın kendi rızası geçersizdir).
 */
export function alumniConsentGiver(facts: LearnerAgeFacts, today: string): AlumniConsentGiver {
  const minor =
    facts.birthDate !== undefined
      ? isUnderAdultAge(facts.birthDate, `${today}T12:00:00.000Z`)
      : (facts.prospectMinor ?? true)
  return minor ? 'guardian' : 'self'
}

/** Profil yalnız mezuna açılır; öğrenci başına tek profil vardır, varsa yeniden açılmaz. */
export function planAlumniProfileOpen(facts: {
  status: EnrollmentStatus
  hasProfile: boolean
}): 'open' | 'skip' {
  if (facts.status !== 'graduated')
    throw ruleError(
      'alumni_profile_not_graduated',
      `Mezun profili yalnız mezun öğrenci için açılır; kayıt durumu: ${ENROLLMENT_STATUS_LABELS[facts.status]}.`,
      'studentIds',
    )
  return facts.hasProfile ? 'skip' : 'open'
}

export interface AlumniConsentFacts {
  consent: AlumniConsentStatus
  /** `alumniConsentGiver` sonucu. */
  requiredGiver: AlumniConsentGiver
  /** Seçilen velinin öğrenciyle etkin bağı; yoksa `null`. Yalnız veli rızasında okunur. */
  guardianBond: { custody: CustodyKind; contactRestricted: boolean } | null
}

/**
 * Rıza kaydı (DOM-KAY-049, K-571): yalnız güncel aydınlatma metni sürümüne; reşit mezunda kendisi,
 * reşit olmayanda velayetli ve iletişimi kısıtsız veli. Verilmiş rıza yeniden kaydedilmez.
 */
export function planAlumniConsent(input: unknown, facts: AlumniConsentFacts): AlumniConsentInput {
  const data = recordAlumniConsentSchema.parse(input)
  if (facts.consent === 'given')
    throw ruleError('alumni_consent_already_given', 'Bu mezunun geçerli bir rızası zaten var.')
  if (data.privacyNoticeVersion !== ALUMNI_CONSENT_NOTICE_VERSION)
    throw ruleError(
      'alumni_consent_notice_outdated',
      'Gösterilen aydınlatma metni güncel değil; sayfayı yenileyip güncel metni gösterin.',
      'privacyNoticeVersion',
    )
  if (facts.requiredGiver === 'guardian' && data.givenBy === 'self')
    throw ruleError(
      'alumni_consent_guardian_required',
      '18 yaşından küçük ya da yaşı kayıtlı olmayan mezunun rızasını velisi verir.',
      'givenBy',
    )
  if (facts.requiredGiver === 'self' && data.givenBy === 'guardian')
    throw ruleError(
      'alumni_consent_self_required',
      'Reşit mezunun rızasını yalnız kendisi verir.',
      'givenBy',
    )
  if (data.givenBy === 'guardian') {
    if (facts.guardianBond === null)
      throw ruleError(
        'alumni_consent_guardian_unknown',
        'Seçilen kişi bu mezunun kayıtlı velisi değil.',
        'guardianParentId',
      )
    if (facts.guardianBond.custody === 'none' || facts.guardianBond.contactRestricted)
      throw ruleError(
        'alumni_consent_guardian_not_authorized',
        'Velayeti olmayan ya da iletişimi kısıtlı veli rıza veremez.',
        'guardianParentId',
      )
  }
  return data
}

/**
 * Rızanın geri alınması: isteğe bağlı alanların hepsi boşaltılır. Denetim kaydına yalnız dolu
 * olup silinen alanların adı yazılır.
 */
export function planAlumniConsentWithdraw(profile: {
  consent: AlumniConsentStatus
  values: AlumniOptionalValues
}): { cleared: AlumniOptionalField[] } {
  if (profile.consent !== 'given')
    throw ruleError('alumni_consent_not_given', 'Geri alınacak geçerli bir rıza yok.')
  return { cleared: ALUMNI_OPTIONAL_FIELDS.filter((field) => profile.values[field] !== null) }
}

/** İsteğe bağlı alanlar yalnız geçerli rızayla yazılır. */
export function planAlumniProfileUpdate(
  input: unknown,
  consent: AlumniConsentStatus,
): AlumniProfileFields {
  const data = alumniProfileFieldsSchema.parse(input)
  if (consent !== 'given')
    throw ruleError(
      'alumni_consent_required',
      'Mezun rızası olmadan iletişim ve profil bilgileri kaydedilemez.',
    )
  return data
}

/** Rızası olmayan profilin isteğe bağlı alanları gösterilmez (depoda da boştur). */
export function visibleAlumniValues(
  consent: AlumniConsentStatus,
  values: AlumniOptionalValues,
): AlumniOptionalValues {
  if (consent === 'given') return values
  return Object.fromEntries(
    ALUMNI_OPTIONAL_FIELDS.map((field) => [field, null]),
  ) as AlumniOptionalValues
}
