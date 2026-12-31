import { z } from 'zod'

import type { Role } from '../modules/navigation.ts'
import { daySchema } from './domain.ts'
import { DomainError } from './errors.ts'
import {
  normalizeSchoolEvent,
  schoolEventIssues,
  SCHOOL_EVENT_LOCATION_MAX,
  SCHOOL_EVENT_TITLE_MAX,
  SCHOOL_EVENT_TITLE_MIN,
  type SchoolEventFields,
  type SchoolEventStatus,
} from './finance-school-calendar.ts'
import { createProspectSchema, type CreateProspectInput, type ProspectSource } from './prospects.ts'

/**
 * Tanıtım günü ve açık kapı etkinliği (docs/domain/kayit-ve-crm.md DOM-KAY-046; ON-135;
 * K-559…K-561). Tanıtım günü okul takviminin bir etkinliğidir (DOM-FIN-163): başlık, gün, saat,
 * yer ve durum (taslak, yayımlandı, iptal) takvim kaydındadır ve takvimin kurallarıyla yazılır;
 * burada yalnız kontenjan, kayıt, katılım ve adaya dönüşüm kuralları vardır. Kontenjan dolunca
 * kayıt reddedilir, bekleme listesi yoktur (K-559). Ziyaretçinin iletişim verisi adaya dönüşünce
 * kayıttan silinir, aydınlatma kanıtı kalır (K-560). Fonksiyonlar saftır.
 */

/** Tanıtım günü, kayıt, katılım ve dönüşüm: yönetici ve ön büro (aday yetkisiyle aynı). */
export const OPEN_DAY_ROLES = ['yonetici', 'onburo'] as const satisfies readonly Role[]

/** Takvimde kullanılan mevcut tür (K-559): tanıtım günü için ayrı takvim türü açılmaz. */
export const OPEN_DAY_EVENT_KIND = 'other' as const
/** Dönüşen adayın kaynağı (DOM-KAY-007). */
export const OPEN_DAY_PROSPECT_SOURCE = 'Tanıtım günü' satisfies ProspectSource

export const OPEN_DAY_CAPACITY_MIN = 1
export const OPEN_DAY_CAPACITY_MAX = 500

export const OPEN_DAY_REGISTRATION_STATUSES = [
  'registered',
  'attended',
  'no_show',
  'cancelled',
] as const
export type OpenDayRegistrationStatus = (typeof OPEN_DAY_REGISTRATION_STATUSES)[number]
export const OPEN_DAY_REGISTRATION_STATUS_LABELS = {
  registered: 'Kayıtlı',
  attended: 'Katıldı',
  no_show: 'Gelmedi',
  cancelled: 'Kaydı iptal',
} as const satisfies Record<OpenDayRegistrationStatus, string>
/** Kontenjandan yer tutan durumlar: iptal edilen kayıt yerini boşaltır. */
export const SEATED_REGISTRATION_STATUSES: readonly OpenDayRegistrationStatus[] = [
  'registered',
  'attended',
  'no_show',
]

export const OPEN_DAY_REGISTRATION_KINDS = ['prospect', 'visitor'] as const
export type OpenDayRegistrationKind = (typeof OPEN_DAY_REGISTRATION_KINDS)[number]

// --- Şemalar -------------------------------------------------------------------------------------

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/
const time = (label: string) =>
  z
    .string(`${label} saatini girin.`)
    .regex(TIME_PATTERN, `${label} saatini SS:DD biçiminde girin.`)
    .describe(`${label} saati (SS:DD, Europe/Istanbul)`)

const capacity = z
  .number('Kontenjanı girin.')
  .int('Kontenjan tam sayı olmalı.')
  .min(OPEN_DAY_CAPACITY_MIN, 'Kontenjan en az 1 olmalı.')
  .max(OPEN_DAY_CAPACITY_MAX, `Kontenjan en çok ${String(OPEN_DAY_CAPACITY_MAX)} olabilir.`)
  .describe(`Kişi kontenjanı (${String(OPEN_DAY_CAPACITY_MIN)}–${String(OPEN_DAY_CAPACITY_MAX)})`)

export const openDayCreateSchema = z
  .strictObject({
    title: z
      .string('Başlığı yazın.')
      .trim()
      .min(SCHOOL_EVENT_TITLE_MIN, 'Başlığı en az 2 karakterle yazın.')
      .max(
        SCHOOL_EVENT_TITLE_MAX,
        `En çok ${String(SCHOOL_EVENT_TITLE_MAX)} karakter girebilirsiniz.`,
      )
      .describe('Takvimde görünen başlık (2–120)'),
    date: daySchema.describe('Etkinlik günü (YYYY-MM-DD, Europe/Istanbul)'),
    startTime: time('Başlangıç'),
    endTime: time('Bitiş'),
    location: z
      .string('Yeri yazın.')
      .trim()
      .min(2, 'Yeri en az 2 karakterle yazın.')
      .max(
        SCHOOL_EVENT_LOCATION_MAX,
        `En çok ${String(SCHOOL_EVENT_LOCATION_MAX)} karakter girebilirsiniz.`,
      )
      .describe('Yer (2–160)'),
    capacity,
  })
  .superRefine((value, context) => {
    // Takvimin bütün kuralları (bitiş saati başlangıçtan sonra) aynen uygulanır.
    for (const issue of schoolEventIssues(openDayCalendarEvent(value)))
      context.addIssue({
        code: 'custom',
        path: [issue.path === 'startDate' || issue.path === 'endDate' ? 'date' : issue.path],
        message: issue.message,
      })
  })
  .describe('Yeni tanıtım günü; takvimde taslak etkinlik olarak açılır')
export type OpenDayCreateInput = z.input<typeof openDayCreateSchema>
export type OpenDayCreateFields = z.output<typeof openDayCreateSchema>

/**
 * Tanıtım gününün takvim etkinliği (K-559): mevcut `other` türü, tüm kurum hedefli, tek günlük ve
 * saatli. Takvim taslağı, yayımı, düzenlemesi ve iptali takvimin kendi kurallarıyla yürür.
 */
export function openDayCalendarEvent(
  input: Pick<OpenDayCreateFields, 'title' | 'date' | 'startTime' | 'endTime' | 'location'>,
): SchoolEventFields {
  return normalizeSchoolEvent({
    title: input.title,
    kind: OPEN_DAY_EVENT_KIND,
    allDay: false,
    startDate: input.date,
    endDate: input.date,
    startTime: input.startTime,
    endTime: input.endTime,
    location: input.location,
    description: null,
    audienceKind: 'institution',
    audienceIds: [],
  })
}

export const openDayUpdateSchema = z
  .strictObject({ capacity })
  .describe('Kontenjan değişikliği; başlık, gün, saat ve yer takvim etkinliğinden düzenlenir')
export type OpenDayUpdateFields = z.output<typeof openDayUpdateSchema>

const prospectFields = createProspectSchema.shape

const visitorRegistrationSchema = z.strictObject({
  kind: z.literal('visitor'),
  // kvkk: K — ziyaretçinin (18 yaş altı aday için velinin) adı.
  fullName: prospectFields.name.describe('Ziyaretçinin adı soyadı (2–80)'),
  // kvkk: K — ziyaretçinin telefonu; aynı tanıtım gününde tekildir.
  phone: prospectFields.phone.describe('Telefon (05XXXXXXXXX); aynı etkinlikte tekil'),
  // kvkk: K — isteğe bağlı e-posta.
  email: prospectFields.email.describe('İsteğe bağlı e-posta; boş metin "yok"'),
  interest: prospectFields.interest.describe('İlgilenilen sınıf, düzey ya da seviye (2–200)'),
  privacyNoticeVersion: prospectFields.privacyNoticeVersion.describe(
    'Ziyaretçiye gösterilen aydınlatma metninin sürümü (DOM-KAY-003)',
  ),
  marketingConsent: prospectFields.marketingConsent.describe(
    'Kanal bazında ticari ileti izni; verilmeyen kanal kapalı (DOM-KAY-004)',
  ),
})

export const openDayRegistrationSchema = z
  .discriminatedUnion(
    'kind',
    [
      z.strictObject({
        kind: z.literal('prospect'),
        prospectId: z
          .string('Adayı seçin.')
          .trim()
          .min(1, 'Adayı seçin.')
          .max(200)
          .describe('Mevcut aday kaydı'),
      }),
      visitorRegistrationSchema,
    ],
    'Kayıt türünü seçin.',
  )
  .describe('Mevcut adayın (`prospect`) ya da yeni ziyaretçinin (`visitor`) kaydı')
export type OpenDayRegistrationInput = z.input<typeof openDayRegistrationSchema>
export type OpenDayRegistrationFields = z.output<typeof openDayRegistrationSchema>

export const openDayAttendanceSchema = z
  .strictObject({
    attended: z.boolean('Katılımı seçin.').describe('`true` katıldı, `false` gelmedi'),
  })
  .describe('Etkinlik günü katılım işareti')

export const openDayConversionSchema = z
  .strictObject({
    name: prospectFields.name.describe('Aday öğrencinin adı soyadı (2–80)'),
    branchId: prospectFields.branchId,
    minor: prospectFields.minor.describe(
      'Dil okulu ve kursta zorunlu; 18 yaş altında ziyaretçi veli olarak yazılır',
    ),
    siblingOfId: prospectFields.siblingOfId.describe(
      'İletişimi paylaşan kardeş aday (DOM-KAY-031)',
    ),
  })
  .describe('Katılımcıdan aday kaydı; iletişim, ilgi ve izinler kayıttan gelir')
export type OpenDayConversionFields = z.output<typeof openDayConversionSchema>

// --- Kurallar ------------------------------------------------------------------------------------

const rule = (code: string, message: string, path: string[] = []) =>
  new DomainError(code, message, { kind: 'rule', path })

export interface OpenDayState {
  status: SchoolEventStatus
  date: string
  capacity: number
}

/** Kontenjan kayıtlı kişi sayısının altına inemez (K-559). */
export function assertOpenDayCapacity(capacity: number, seated: number): void {
  if (capacity < seated)
    throw rule(
      'open_day_capacity_below_registrations',
      `Kontenjan kayıtlı kişi sayısından (${String(seated)}) az olamaz.`,
      ['capacity'],
    )
}

export interface RegistrationCheck {
  /** Kontenjandan yer tutan kayıt sayısı. */
  seated: number
  /** Aynı aday ya da aynı telefon bu etkinlikte iptal edilmemiş kayıtla var mı. */
  duplicate: boolean
  /** `prospect` kaydında aday kurumda var mı. */
  prospectFound: boolean
}

/** Saklanan kayıt alanları: ziyaretçide iletişim ve izinler, adayda yalnız kimlik. */
export type PlannedRegistration =
  | { kind: 'prospect'; prospectId: string }
  | {
      kind: 'visitor'
      fullName: string
      phone: string
      email: string | null
      interest: string
      privacyNoticeVersion: string
      marketingSms: boolean
      marketingEmail: boolean
      marketingCall: boolean
    }

/**
 * Kayıt (DOM-KAY-046, K-559): yalnız yayımlanmış ve günü geçmemiş etkinliğe; aday kurumda olmalı;
 * aynı aday ya da aynı telefon iptal edilmemiş ikinci kayıt açamaz (409); kontenjan doluysa ret,
 * bekleme listesi yok. E-posta izni e-postasız verilemez. Ticari ileti izni varsayılan kapalıdır.
 */
export function planOpenDayRegistration(
  openDay: OpenDayState,
  input: OpenDayRegistrationFields,
  check: RegistrationCheck,
  today: string,
): PlannedRegistration {
  if (openDay.status === 'cancelled')
    throw rule('open_day_cancelled', 'İptal edilmiş tanıtım gününe kayıt alınmaz.', ['status'])
  if (openDay.status !== 'published')
    throw rule('open_day_not_published', 'Tanıtım günü yayımlanmadan kayıt alınmaz.', ['status'])
  if (openDay.date < today)
    throw rule('open_day_ended', 'Geçmiş tanıtım gününe kayıt alınmaz.', ['status'])
  if (input.kind === 'prospect' && !check.prospectFound)
    throw rule('open_day_prospect_not_found', 'Aday bulunamadı.', ['prospectId'])
  if (check.duplicate)
    throw new DomainError(
      'open_day_registration_duplicate',
      'Bu kişi tanıtım gününe zaten kayıtlı.',
      { kind: 'conflict', path: [input.kind === 'prospect' ? 'prospectId' : 'phone'] },
    )
  if (check.seated >= openDay.capacity)
    throw rule('open_day_full', 'Tanıtım gününün kontenjanı dolu.', ['capacity'])
  if (input.kind === 'prospect') return { kind: 'prospect', prospectId: input.prospectId }
  const email = input.email === undefined || input.email === '' ? null : input.email
  const consent = input.marketingConsent ?? {}
  if (consent.email === true && email === null)
    throw rule('consent_contact_missing', 'E-posta izni için e-posta adresi girin.', [
      'marketingConsent',
      'email',
    ])
  return {
    kind: 'visitor',
    fullName: input.fullName,
    phone: input.phone,
    email,
    interest: input.interest,
    privacyNoticeVersion: input.privacyNoticeVersion,
    marketingSms: consent.sms ?? false,
    marketingEmail: consent.email ?? false,
    marketingCall: consent.call ?? false,
  }
}

/**
 * Katılım (DOM-KAY-046): etkinlik günü başlamışsa ve etkinlik iptal edilmemişse katıldı/gelmedi
 * işaretlenir; işaret düzeltilebilir. İptal edilen kayıt işaretlenmez; adaya dönüşmüş katılımcı
 * "gelmedi" yapılamaz. Aynı işaret 422.
 */
export function planOpenDayAttendance(
  openDay: Pick<OpenDayState, 'status' | 'date'>,
  registration: { status: OpenDayRegistrationStatus; converted: boolean },
  attended: boolean,
  today: string,
): OpenDayRegistrationStatus {
  if (openDay.status !== 'published')
    throw rule('open_day_not_published', 'Yalnız yayımlanmış tanıtım gününde katılım alınır.', [
      'status',
    ])
  if (today < openDay.date)
    throw rule('open_day_not_started', 'Katılım etkinlik günü işaretlenir.', ['attended'])
  if (registration.status === 'cancelled')
    throw rule('open_day_registration_cancelled', 'İptal edilen kayıt işaretlenmez.', ['status'])
  if (registration.converted && !attended)
    throw rule('open_day_registration_converted', 'Adaya dönüşen katılımcı "gelmedi" yapılamaz.', [
      'attended',
    ])
  const next: OpenDayRegistrationStatus = attended ? 'attended' : 'no_show'
  if (next === registration.status)
    throw rule('open_day_attendance_unchanged', 'Katılım zaten bu şekilde işaretli.', ['attended'])
  return next
}

/** Kayıt iptali yerini boşaltır; yalnız katılımı işaretlenmemiş kayıt iptal edilir. */
export function assertOpenDayRegistrationCancellable(status: OpenDayRegistrationStatus): void {
  if (status === 'cancelled')
    throw rule('open_day_registration_cancelled', 'Kayıt zaten iptal edilmiş.', ['status'])
  if (status !== 'registered')
    throw rule(
      'open_day_attendance_marked',
      'Katılımı işaretlenmiş kayıt iptal edilmez; işareti düzeltin.',
      ['status'],
    )
}

/** Dönüşüme giren ziyaretçi kaydı. */
export interface ConvertibleRegistration {
  status: OpenDayRegistrationStatus
  prospectId: string | null
  fullName: string | null
  phone: string | null
  email: string | null
  interest: string | null
  privacyNoticeVersion: string | null
  marketingSms: boolean
  marketingEmail: boolean
  marketingCall: boolean
}

/**
 * Adaya dönüşüm (DOM-KAY-046, K-560): yalnız katılan ve aday kaydı olmayan ziyaretçi. Aday mevcut
 * aday oluşturma kuralıyla açılır (`createProspect`; tekillik, kampüs, yaş ve veli kuralları
 * orada): kaynak "Tanıtım günü", iletişim, ilgi, aydınlatma sürümü ve ticari ileti izinleri
 * kayıttan gelir; 18 yaş altı adayda ziyaretçi veli adıdır.
 */
export function openDayProspectInput(
  registration: ConvertibleRegistration,
  input: OpenDayConversionFields,
): CreateProspectInput {
  if (registration.prospectId !== null)
    throw rule('open_day_registration_has_prospect', 'Katılımcının aday kaydı zaten var.', [
      'prospectId',
    ])
  if (registration.status !== 'attended')
    throw rule('open_day_registration_not_attended', 'Yalnız katılan ziyaretçi adaya dönüşür.', [
      'status',
    ])
  const { fullName, phone, interest, privacyNoticeVersion } = registration
  // Ziyaretçi satırı veritabanı kısıtıyla bu alanları taşır; eksikse bozuk kayıttır.
  if (fullName === null || phone === null || interest === null || privacyNoticeVersion === null)
    throw rule('open_day_registration_incomplete', 'Katılımcı bilgileri eksik.')
  return {
    name: input.name,
    phone,
    ...(registration.email === null ? {} : { email: registration.email }),
    branchId: input.branchId,
    interest,
    source: OPEN_DAY_PROSPECT_SOURCE,
    ...(input.minor === undefined ? {} : { minor: input.minor }),
    ...(input.minor === false ? {} : { guardianName: fullName }),
    ...(input.siblingOfId === undefined ? {} : { siblingOfId: input.siblingOfId }),
    privacyNoticeVersion,
    marketingConsent: {
      sms: registration.marketingSms,
      email: registration.marketingEmail,
      call: registration.marketingCall,
    },
  }
}
