import { z } from 'zod'

import type { Role } from '../modules/navigation.ts'
import { daySchema } from './domain.ts'
import { DomainError } from './errors.ts'
import { foldName } from './finance-inventory.ts'
import {
  normalizeSchoolEvent,
  schoolEventIssues,
  SCHOOL_EVENT_LOCATION_MAX,
  type SchoolEventFields,
  type SchoolEventStatus,
} from './finance-school-calendar.ts'
import { createProspectSchema } from './prospects.ts'

/**
 * Bursluluk sınavı başvurusu (docs/domain/kayit-ve-crm.md DOM-KAY-047; ON-136; K-565…K-567).
 * Sınav (ad, burs eğitim yılı) yöneticinin tanımıdır; her oturum okul takviminin bir etkinliğidir
 * (DOM-FIN-163; tanıtım günü deseni, K-559): gün, saat, yer/salon ve durum takvim kaydındadır,
 * oturum kontenjanı, başvurulabilir sınıf düzeylerini ve son başvuru gününü tutar. Başvuruyu
 * yönetici ve ön büro mevcut aday ya da yeni başvurucu için alır; aynı öğrenci aynı sınava bir kez
 * başvurur (K-565). Başvuru numarası kurumda sıralıdır. Sonuç ON-137 sonuç girişine başvuru
 * kimliğiyle ya da CSV'de başvuru numarasıyla bağlanır (K-567). Fonksiyonlar saftır.
 */

/** Başvuru alma, oturum değiştirme ve iptal: yönetici ve ön büro (aday yetkisiyle aynı). */
export const SCHOLARSHIP_EXAM_ROLES = ['yonetici', 'onburo'] as const satisfies readonly Role[]
/** Sınav ve oturum tanımı yalnız yöneticidedir (K-566). */
export const SCHOLARSHIP_EXAM_MANAGE_ROLES = ['yonetici'] as const satisfies readonly Role[]

/** Takvimde kullanılan mevcut tür: bursluluk oturumu için ayrı takvim türü açılmaz (K-566). */
export const SCHOLARSHIP_SESSION_EVENT_KIND = 'other' as const

export const SCHOLARSHIP_SESSION_CAPACITY_MIN = 1
export const SCHOLARSHIP_SESSION_CAPACITY_MAX = 1000
export const SCHOLARSHIP_GRADE_MIN = 1
export const SCHOLARSHIP_GRADE_MAX = 12

export const SCHOLARSHIP_APPLICATION_STATUSES = ['active', 'cancelled'] as const
export type ScholarshipApplicationStatus = (typeof SCHOLARSHIP_APPLICATION_STATUSES)[number]
export const SCHOLARSHIP_APPLICATION_STATUS_LABELS = {
  active: 'Başvurdu',
  cancelled: 'İptal edildi',
} as const satisfies Record<ScholarshipApplicationStatus, string>

export const SCHOLARSHIP_APPLICATION_KINDS = ['prospect', 'applicant'] as const
export type ScholarshipApplicationKind = (typeof SCHOLARSHIP_APPLICATION_KINDS)[number]

/** Sınav giriş belgesindeki "getirilecekler" listesi (K-566). */
export const SCHOLARSHIP_EXAM_BRING_ITEMS = [
  'Bu sınav giriş belgesi (basılı ya da telefonda)',
  'Öğrencinin fotoğraflı kimlik belgesi (nüfus cüzdanı ya da öğrenci belgesi)',
  'Kurşun kalem, silgi ve kalemtıraş',
] as const

/**
 * DOM-FIN-025: burs sınavının tarihi profil penceresinde olmalıdır (bugün ocak–mart). Pencere
 * dışındaki oturum engellenmez, uyarı gösterilir (K-566; H-127).
 */
export const isInScholarshipExamWindow = (day: string) => {
  const month = Number(day.slice(5, 7))
  return month >= 1 && month <= 3
}

// --- Şemalar -------------------------------------------------------------------------------------

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/
const time = (label: string) =>
  z
    .string(`${label} saatini girin.`)
    .regex(TIME_PATTERN, `${label} saatini SS:DD biçiminde girin.`)
    .describe(`${label} saati (SS:DD, Europe/Istanbul)`)

export const scholarshipExamCreateSchema = z
  .strictObject({
    name: z
      .string('Sınav adını yazın.')
      .trim()
      .min(2, 'Sınav adını yazın.')
      .max(120, 'En fazla 120 karakter girebilirsiniz.')
      .describe('Sınav adı; oturumların takvim başlığıdır (2–120)'),
    academicYear: z
      .number('Burs eğitim yılını seçin.')
      .int()
      .min(2000)
      .max(2100)
      .describe('Bursun geçerli olacağı eğitim yılının başladığı yıl'),
  })
  .describe('Yeni bursluluk sınavı; oturumlar ayrıca eklenir')
export type ScholarshipExamCreateInput = z.input<typeof scholarshipExamCreateSchema>

const capacity = z
  .number('Kontenjanı girin.')
  .int('Kontenjan tam sayı olmalı.')
  .min(SCHOLARSHIP_SESSION_CAPACITY_MIN, 'Kontenjan en az 1 olmalı.')
  .max(
    SCHOLARSHIP_SESSION_CAPACITY_MAX,
    `Kontenjan en çok ${String(SCHOLARSHIP_SESSION_CAPACITY_MAX)} olabilir.`,
  )
  .describe(`Oturumun kişi kontenjanı (1–${String(SCHOLARSHIP_SESSION_CAPACITY_MAX)})`)

const gradeLevels = z
  .array(
    z
      .number('Sınıf düzeyini seçin.')
      .int()
      .min(SCHOLARSHIP_GRADE_MIN, 'Sınıf düzeyi 1–12 arasında olmalı.')
      .max(SCHOLARSHIP_GRADE_MAX, 'Sınıf düzeyi 1–12 arasında olmalı.'),
    'Sınıf düzeylerini seçin.',
  )
  .min(1, 'En az bir sınıf düzeyi seçin.')
  .max(SCHOLARSHIP_GRADE_MAX)
  .transform((values) => [...new Set(values)].sort((a, b) => a - b))
  .describe('Başvurulabilir sınıf düzeyleri (öğrencinin başvurudaki sınıfı, 1–12)')

const sessionRules = {
  capacity,
  gradeLevels,
  applicationDeadline: daySchema.describe('Son başvuru günü (dahil); oturum gününden sonra olamaz'),
}

export const scholarshipSessionCreateSchema = z
  .strictObject({
    date: daySchema.describe('Oturum günü (YYYY-MM-DD, Europe/Istanbul)'),
    startTime: time('Başlangıç'),
    endTime: time('Bitiş'),
    location: z
      .string('Yeri ya da salonu yazın.')
      .trim()
      .min(2, 'Yeri ya da salonu yazın.')
      .max(
        SCHOOL_EVENT_LOCATION_MAX,
        `En çok ${String(SCHOOL_EVENT_LOCATION_MAX)} karakter girebilirsiniz.`,
      )
      .describe('Yer ve salon (2–160)'),
    ...sessionRules,
  })
  .superRefine((value, context) => {
    // Takvimin bütün kuralları (bitiş saati başlangıçtan sonra) aynen uygulanır.
    for (const issue of schoolEventIssues(scholarshipSessionCalendarEvent('Oturum', value)))
      context.addIssue({
        code: 'custom',
        path: [issue.path === 'startDate' || issue.path === 'endDate' ? 'date' : issue.path],
        message: issue.message,
      })
    if (value.applicationDeadline > value.date)
      context.addIssue({
        code: 'custom',
        path: ['applicationDeadline'],
        message: 'Son başvuru günü oturum gününden sonra olamaz.',
      })
  })
  .describe('Yeni oturum; takvimde taslak etkinlik olarak açılır')
export type ScholarshipSessionCreateInput = z.input<typeof scholarshipSessionCreateSchema>
export type ScholarshipSessionCreateFields = z.output<typeof scholarshipSessionCreateSchema>

export const scholarshipSessionUpdateSchema = z
  .strictObject(sessionRules)
  .describe(
    'Kontenjan, sınıf düzeyleri ve son başvuru günü; gün, saat ve yer takvim etkinliğinden düzenlenir',
  )
export type ScholarshipSessionUpdateFields = z.output<typeof scholarshipSessionUpdateSchema>

/**
 * Oturumun takvim etkinliği (K-566): mevcut `other` türü, tüm kurum hedefli, tek günlük ve saatli;
 * başlık sınavın adıdır. Takvim taslağı, yayımı, düzenlemesi ve iptali takvimin kurallarıyla yürür.
 */
export function scholarshipSessionCalendarEvent(
  examName: string,
  input: Pick<ScholarshipSessionCreateFields, 'date' | 'startTime' | 'endTime' | 'location'>,
): SchoolEventFields {
  return normalizeSchoolEvent({
    title: examName,
    kind: SCHOLARSHIP_SESSION_EVENT_KIND,
    allDay: false,
    startDate: input.date,
    endDate: input.date,
    startTime: input.startTime,
    endTime: input.endTime,
    location: input.location,
    description: 'Bursluluk sınavı oturumu',
    audienceKind: 'institution',
    audienceIds: [],
  })
}

const prospectFields = createProspectSchema.shape
const gradeLevel = z
  .number('Sınıf düzeyini seçin.')
  .int()
  .min(SCHOLARSHIP_GRADE_MIN, 'Sınıf düzeyi 1–12 arasında olmalı.')
  .max(SCHOLARSHIP_GRADE_MAX, 'Sınıf düzeyi 1–12 arasında olmalı.')
  .describe('Öğrencinin başvurudaki sınıf düzeyi (1–12)')
const sessionId = z.uuid('Oturumu seçin.').describe('Seçilen oturum (aynı sınavın)')

export const scholarshipApplicationSchema = z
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
          .describe('Mevcut aday kaydı; ad ve iletişim aday kartından okunur'),
        gradeLevel,
        sessionId,
      }),
      z.strictObject({
        kind: z.literal('applicant'),
        // kvkk: K — sınava girecek öğrencinin adı.
        studentName: prospectFields.name.describe('Öğrencinin adı soyadı (2–80)'),
        gradeLevel,
        // kvkk: K — velinin adı.
        guardianName: prospectFields.name.describe('Velinin adı soyadı (2–80)'),
        // kvkk: K — velinin telefonu; öğrenci adıyla birlikte sınavda tekildir.
        guardianPhone: prospectFields.phone.describe('Veli telefonu (05XXXXXXXXX)'),
        // kvkk: K — isteğe bağlı e-posta.
        guardianEmail: prospectFields.email.describe(
          'İsteğe bağlı veli e-postası; boş metin "yok"',
        ),
        privacyNoticeVersion: prospectFields.privacyNoticeVersion.describe(
          'Veliye gösterilen aydınlatma metninin sürümü (DOM-KAY-003)',
        ),
        marketingConsent: prospectFields.marketingConsent.describe(
          'Kanal bazında ticari ileti izni; verilmeyen kanal kapalı (DOM-KAY-004)',
        ),
        sessionId,
      }),
    ],
    'Başvuru türünü seçin.',
  )
  .describe('Mevcut aday (`prospect`) ya da yeni başvurucu (`applicant`) için başvuru')
export type ScholarshipApplicationInput = z.input<typeof scholarshipApplicationSchema>
export type ScholarshipApplicationFields = z.output<typeof scholarshipApplicationSchema>

export const scholarshipApplicationMoveSchema = z
  .strictObject({ sessionId })
  .describe('Başvurunun yeni oturumu')

// --- Kurallar ------------------------------------------------------------------------------------

const rule = (code: string, message: string, path: string[] = []) =>
  new DomainError(code, message, { kind: 'rule', path })

/** Kural girdisi olarak oturum: takvim durumu ve günüyle, yer tutan başvuru sayısıyla. */
export interface ScholarshipSessionState {
  examId: string
  status: SchoolEventStatus
  date: string
  capacity: number
  gradeLevels: readonly number[]
  applicationDeadline: string
  /** Kontenjandan yer tutan (iptal edilmemiş) başvuru sayısı. */
  seated: number
}

/**
 * Oturum değişikliği (K-566): kontenjan yer tutan başvuru sayısının altına inemez; başvurusu olan
 * sınıf düzeyi listeden çıkarılamaz; son başvuru günü oturum gününden sonra olamaz.
 */
export function planScholarshipSessionUpdate(
  session: Pick<ScholarshipSessionState, 'date' | 'seated'> & { seatedGrades: readonly number[] },
  input: ScholarshipSessionUpdateFields,
): ScholarshipSessionUpdateFields {
  if (input.capacity < session.seated)
    throw rule(
      'scholarship_session_capacity_below_applications',
      `Kontenjan başvuru sayısından (${String(session.seated)}) az olamaz.`,
      ['capacity'],
    )
  const dropped = session.seatedGrades.filter((grade) => !input.gradeLevels.includes(grade))
  if (dropped.length > 0)
    throw rule(
      'scholarship_session_grade_has_applications',
      `Başvurusu olan sınıf düzeyi çıkarılamaz: ${dropped.map((grade) => `${String(grade)}. sınıf`).join(', ')}.`,
      ['gradeLevels'],
    )
  if (input.applicationDeadline > session.date)
    throw rule(
      'scholarship_session_deadline_after_date',
      'Son başvuru günü oturum gününden sonra olamaz.',
      ['applicationDeadline'],
    )
  return input
}

/**
 * Oturumun başvuruya açıklığı (K-565): yayımlanmış, son başvuru günü ve oturum günü geçmemiş,
 * öğrencinin sınıf düzeyi oturumda, boş yer var. Bekleme listesi yoktur.
 */
function assertSessionOpen(session: ScholarshipSessionState, grade: number, today: string) {
  if (session.status === 'cancelled')
    throw rule('scholarship_session_cancelled', 'İptal edilmiş oturuma başvuru alınmaz.', [
      'sessionId',
    ])
  if (session.status !== 'published')
    throw rule('scholarship_session_not_published', 'Oturum yayımlanmadan başvuru alınmaz.', [
      'sessionId',
    ])
  if (today > session.applicationDeadline || today > session.date)
    throw rule('scholarship_session_deadline_passed', 'Oturumun son başvuru günü geçti.', [
      'sessionId',
    ])
  if (!session.gradeLevels.includes(grade))
    throw rule(
      'scholarship_session_grade_not_allowed',
      `Bu oturuma ${String(grade)}. sınıf öğrencisi başvuramaz.`,
      ['gradeLevel'],
    )
  if (session.seated >= session.capacity)
    throw rule('scholarship_session_full', 'Oturumun kontenjanı dolu.', ['sessionId'])
}

/**
 * Tekillik anahtarı (K-565): mevcut adayda aday kimliği, yeni başvurucuda veli telefonu ve
 * öğrencinin Türkçe harf duyarsız adı (kardeşler aynı telefonu paylaşır).
 */
export const scholarshipApplicantKey = (
  input:
    | { kind: 'prospect'; prospectId: string }
    | { kind: 'applicant'; guardianPhone: string; studentName: string },
) =>
  input.kind === 'prospect'
    ? `prospect:${input.prospectId}`
    : `applicant:${input.guardianPhone}:${foldName(input.studentName)}`

export interface ApplicationCheck {
  /** Aynı tekillik anahtarıyla bu sınavda iptal edilmemiş başvuru var mı. */
  duplicate: boolean
  /** `prospect` başvurusunda aday kurumda var mı. */
  prospectFound: boolean
}

/** Saklanan başvuru alanları: yeni başvurucuda kişi verisi ve izinler, adayda yalnız kimlik. */
export type PlannedScholarshipApplication = {
  applicantKey: string
  gradeLevel: number
  sessionId: string
} & (
  | { kind: 'prospect'; prospectId: string }
  | {
      kind: 'applicant'
      studentName: string
      guardianName: string
      guardianPhone: string
      guardianEmail: string | null
      privacyNoticeVersion: string
      marketingSms: boolean
      marketingEmail: boolean
      marketingCall: boolean
    }
)

/**
 * Başvuru (DOM-KAY-047, K-565): oturum aynı sınavın olmalı (değilse 404), açık olmalı; aday kurumda
 * olmalı; aynı öğrenci sınava iptal edilmemiş ikinci başvuru açamaz (409). Ticari ileti izni
 * varsayılan kapalıdır, e-postasız e-posta izni verilmez.
 */
export function planScholarshipApplication(
  examId: string,
  session: ScholarshipSessionState | null,
  input: ScholarshipApplicationFields,
  check: ApplicationCheck,
  today: string,
): PlannedScholarshipApplication {
  if (session === null || session.examId !== examId)
    throw new DomainError('scholarship_session_not_found', 'Oturum bulunamadı.', {
      kind: 'not_found',
      path: ['sessionId'],
    })
  if (input.kind === 'prospect' && !check.prospectFound)
    throw rule('scholarship_application_prospect_not_found', 'Aday bulunamadı.', ['prospectId'])
  if (check.duplicate)
    throw new DomainError(
      'scholarship_application_duplicate',
      'Bu öğrencinin sınava başvurusu zaten var.',
      { kind: 'conflict', path: [input.kind === 'prospect' ? 'prospectId' : 'studentName'] },
    )
  assertSessionOpen(session, input.gradeLevel, today)
  const base = {
    applicantKey: scholarshipApplicantKey(input),
    gradeLevel: input.gradeLevel,
    sessionId: input.sessionId,
  }
  if (input.kind === 'prospect') return { ...base, kind: 'prospect', prospectId: input.prospectId }
  const email =
    input.guardianEmail === undefined || input.guardianEmail === '' ? null : input.guardianEmail
  const consent = input.marketingConsent ?? {}
  if (consent.email === true && email === null)
    throw rule('consent_contact_missing', 'E-posta izni için e-posta adresi girin.', [
      'marketingConsent',
      'email',
    ])
  return {
    ...base,
    kind: 'applicant',
    studentName: input.studentName,
    guardianName: input.guardianName,
    guardianPhone: input.guardianPhone,
    guardianEmail: email,
    privacyNoticeVersion: input.privacyNoticeVersion,
    marketingSms: consent.sms ?? false,
    marketingEmail: consent.email ?? false,
    marketingCall: consent.call ?? false,
  }
}

export interface ScholarshipApplicationState {
  status: ScholarshipApplicationStatus
  sessionId: string
  gradeLevel: number
  /** Başvuruya bağlı sınav sonucu girilmiş mi (ON-137). */
  hasResult: boolean
}

function assertApplicationChangeable(application: ScholarshipApplicationState) {
  if (application.status === 'cancelled')
    throw rule('scholarship_application_cancelled', 'Başvuru iptal edilmiş.', ['status'])
  if (application.hasResult)
    throw rule(
      'scholarship_application_has_result',
      'Sonucu girilmiş başvuru değiştirilemez ve iptal edilemez.',
      ['status'],
    )
}

/**
 * Oturum değiştirme (K-565): etkin ve sonucu girilmemiş başvuruda, aynı sınavın başka ve açık
 * oturumuna; eski oturumdaki yer boşalır. İptal edilen oturumdaki başvuru da taşınabilir.
 */
export function planScholarshipApplicationMove(
  examId: string,
  application: ScholarshipApplicationState,
  target: (ScholarshipSessionState & { id: string }) | null,
  today: string,
): void {
  assertApplicationChangeable(application)
  if (target === null || target.examId !== examId)
    throw new DomainError('scholarship_session_not_found', 'Oturum bulunamadı.', {
      kind: 'not_found',
      path: ['sessionId'],
    })
  if (target.id === application.sessionId)
    throw rule('scholarship_application_same_session', 'Başvuru zaten bu oturumda.', ['sessionId'])
  assertSessionOpen(target, application.gradeLevel, today)
}

/** İptal (K-565): etkin ve sonucu girilmemiş başvuru; yer boşalır, başvuru numarası kullanılmaz. */
export function assertScholarshipApplicationCancellable(
  application: ScholarshipApplicationState,
): void {
  assertApplicationChangeable(application)
}

// --- Sonuç bağı (ON-137) -------------------------------------------------------------------------

/** Sonuca bağlanacak başvuru (depodan; adayda ad aday kartından). */
export interface ResultApplication {
  id: string
  applicationNo: number
  academicYear: number
  status: ScholarshipApplicationStatus
  prospectId: string | null
  studentName: string | null
  hasResult: boolean
}

/** Başvurudan sonucun kimlik alanları: ad başvurudan, mevcut adayda sonuç aday kaydına bağlanır. */
export interface ResultApplicationLink {
  applicationId: string
  candidateName: string
  subjectKind: 'prospect' | null
  subjectId: string | null
}

/**
 * Sonucun başvuruya bağı (K-567): başvuru iptal edilmemiş, sonucun eğitim yılındaki sınavın ve
 * henüz sonucu girilmemiş olmalı. Başvurusu olmayan sonuç girişi aynen sürer.
 */
export function planResultApplication(
  application: ResultApplication,
  academicYear: number,
): ResultApplicationLink {
  if (application.status === 'cancelled')
    throw rule(
      'scholarship_result_application_cancelled',
      'İptal edilmiş başvuruya sonuç girilmez.',
      ['applicationId'],
    )
  if (application.academicYear !== academicYear)
    throw rule(
      'scholarship_result_application_year',
      'Başvurunun sınavı sonucun eğitim yılında değil.',
      ['academicYear'],
    )
  if (application.hasResult)
    throw new DomainError(
      'scholarship_result_application_exists',
      'Bu başvurunun sonucu zaten girilmiş.',
      { kind: 'conflict', path: ['applicationId'] },
    )
  if (application.studentName === null || application.studentName.trim().length < 2)
    throw rule(
      'scholarship_result_application_incomplete',
      'Başvurunun öğrenci adı okunamadı (aday kaydı silinmiş olabilir).',
      ['applicationId'],
    )
  return {
    applicationId: application.id,
    candidateName: application.studentName,
    subjectKind: application.prospectId === null ? null : 'prospect',
    subjectId: application.prospectId,
  }
}

/**
 * CSV satırlarının başvuru numarasıyla eşlenmesi (K-567): numaralı satırda ad başvurudan gelir;
 * satırda ad da yazılıysa başvurudaki adla aynı olmalıdır (Türkçe harf duyarsız), yanlış numara
 * başka öğrencinin sonucunu yazmasın. Dosyada aynı numara iki kez geçemez. Tek hatalı satırda
 * hiçbir sonuç yazılmaz.
 */
export function linkScholarshipResultRows<
  T extends { line: number; candidateName: string | null; applicationNo: number | null },
>(
  rows: readonly T[],
  applications: ReadonlyMap<number, ResultApplication>,
  academicYear: number,
): (T & { candidateName: string; link: ResultApplicationLink | null })[] {
  const seen = new Set<number>()
  return rows.map((row) => {
    const fail = (message: string) =>
      new DomainError(
        'scholarship_result_csv_invalid',
        `CSV ${String(row.line)}. satır: ${message}`,
        {
          path: ['csv'],
        },
      )
    if (row.applicationNo === null) {
      if (row.candidateName === null) throw fail('Ad soyad ya da başvuru no yazın.')
      return { ...row, candidateName: row.candidateName, link: null }
    }
    if (seen.has(row.applicationNo))
      throw fail(`${String(row.applicationNo)} numaralı başvuru dosyada birden çok kez var.`)
    seen.add(row.applicationNo)
    const application = applications.get(row.applicationNo)
    if (application === undefined)
      throw fail(`${String(row.applicationNo)} numaralı başvuru bulunamadı.`)
    let link: ResultApplicationLink
    try {
      link = planResultApplication(application, academicYear)
    } catch (error) {
      throw fail(error instanceof Error ? error.message : 'Başvuru bağlanamadı.')
    }
    if (row.candidateName !== null && foldName(row.candidateName) !== foldName(link.candidateName))
      throw fail(`Ad, ${String(row.applicationNo)} numaralı başvurudaki öğrenci adıyla aynı değil.`)
    return { ...row, candidateName: link.candidateName, link }
  })
}
