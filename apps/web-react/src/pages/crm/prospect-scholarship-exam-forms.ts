// Bursluluk sınavı başvurusu ekranının saf mantığı (DOM-KAY-047; ON-136): form şemaları, API
// gövdeleri, satırlar ve satır işlemlerinin görünürlüğü. Kurallar core
// `lib/prospect-scholarship-exams.ts`'tedir; burada yalnız aynı alan şemalarıyla kullanıcıya
// geçersiz seçeneği göstermeyiz. Karar sunucudadır.
import { z } from 'zod'
import type {
  CreateScholarshipExamBody,
  CreateScholarshipSessionBody,
  ScholarshipApplicationBody,
  ScholarshipApplicationRow,
  ScholarshipSessionRow,
  UpdateScholarshipSessionBody,
} from '@kampus/react-shared/use-prospect-scholarship-exams.ts'
import { SCHOOL_EVENT_STATUS_LABELS } from '@kampus/school-core/lib/finance-school-calendar.ts'
import { dateLabel } from '@kampus/school-core/lib/format.ts'
import {
  SCHOLARSHIP_APPLICATION_STATUS_LABELS,
  SCHOLARSHIP_GRADE_MAX,
  SCHOLARSHIP_GRADE_MIN,
  SCHOLARSHIP_SESSION_CAPACITY_MAX,
  scholarshipExamCreateSchema,
  scholarshipSessionCreateSchema,
  type ScholarshipApplicationStatus,
} from '@kampus/school-core/lib/prospect-scholarship-exams.ts'
import { createProspectSchema } from '@kampus/school-core/lib/prospects.ts'
import type { BadgeTone } from '@/lib/badge-tone.ts'
import { PRIVACY_NOTICE_VERSION } from './prospect-forms.ts'

const text = (value: string | undefined) => value?.trim() ?? ''
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/

export const GRADE_OPTIONS = Array.from(
  { length: SCHOLARSHIP_GRADE_MAX - SCHOLARSHIP_GRADE_MIN + 1 },
  (_, index) => SCHOLARSHIP_GRADE_MIN + index,
)
export const gradeLabel = (grade: number) => `${String(grade)}. sınıf`
export const gradesText = (grades: readonly number[]) =>
  grades.map((grade) => String(grade)).join(', ') + '. sınıf'

const dayText = (day: string) =>
  dateLabel(`${day}T09:00:00.000Z`, { day: 'numeric', month: 'long', year: 'numeric' })
export const yearLabel = (year: number) => `${String(year)}–${String(year + 1)}`

// --- Sınav ---------------------------------------------------------------------------------------

export const examFormSchema = z.object({
  name: scholarshipExamCreateSchema.shape.name,
  academicYear: z.string(),
})
export type ExamFormValues = z.input<typeof examFormSchema>
export const examDefaults = (year: number): ExamFormValues => ({
  name: `Bursluluk Sınavı ${String(year)}`,
  academicYear: String(year),
})
export const examBody = (values: ExamFormValues): CreateScholarshipExamBody => ({
  name: values.name.trim(),
  academicYear: Number(values.academicYear),
})

// --- Oturum --------------------------------------------------------------------------------------

const capacityField = z
  .string()
  .refine(
    (value) =>
      /^\d+$/.test(value.trim()) &&
      Number(value) >= 1 &&
      Number(value) <= SCHOLARSHIP_SESSION_CAPACITY_MAX,
    `Kontenjanı 1–${String(SCHOLARSHIP_SESSION_CAPACITY_MAX)} arasında girin.`,
  )
const sessionRuleFields = {
  capacity: capacityField,
  gradeLevels: z.array(z.number()).min(1, 'En az bir sınıf düzeyi seçin.'),
  applicationDeadline: z.string().min(1, 'Son başvuru gününü seçin.'),
}

/** Yeni oturum formu: takvim alanları ve oturum kuralları; düzenlemede yalnız kurallar açıktır. */
export const sessionFormSchema = z
  .object({
    date: z.string().min(1, 'Günü seçin.'),
    startTime: z.string().regex(TIME, 'Başlangıç saatini seçin.'),
    endTime: z.string().regex(TIME, 'Bitiş saatini seçin.'),
    location: scholarshipSessionCreateSchema.shape.location,
    ...sessionRuleFields,
  })
  .superRefine((value, context) => {
    if (TIME.test(value.startTime) && TIME.test(value.endTime) && value.endTime <= value.startTime)
      context.addIssue({
        code: 'custom',
        path: ['endTime'],
        message: 'Bitiş saati başlangıç saatinden sonra olmalı.',
      })
    if (value.date && value.applicationDeadline > value.date)
      context.addIssue({
        code: 'custom',
        path: ['applicationDeadline'],
        message: 'Son başvuru günü oturum gününden sonra olamaz.',
      })
  })
export type SessionFormValues = z.input<typeof sessionFormSchema>

export const sessionDefaults = (session?: ScholarshipSessionRow): SessionFormValues => ({
  date: session?.date ?? '',
  startTime: session?.startTime ?? '10:00',
  endTime: session?.endTime ?? '11:30',
  location: session?.location ?? '',
  capacity: session === undefined ? '100' : String(session.capacity),
  gradeLevels: session?.gradeLevels ?? [],
  applicationDeadline: session?.applicationDeadline ?? '',
})

export const sessionRulesBody = (values: SessionFormValues): UpdateScholarshipSessionBody => ({
  capacity: Number(values.capacity),
  gradeLevels: [...values.gradeLevels].sort((a, b) => a - b),
  applicationDeadline: values.applicationDeadline,
})
export const createSessionBody = (values: SessionFormValues): CreateScholarshipSessionBody => ({
  date: values.date,
  startTime: values.startTime,
  endTime: values.endTime,
  location: values.location.trim(),
  ...sessionRulesBody(values),
})

const SESSION_FIELDS = [
  'date',
  'startTime',
  'endTime',
  'location',
  'capacity',
  'gradeLevels',
  'applicationDeadline',
] as const
export type SessionFormField = (typeof SESSION_FIELDS)[number]
export const sessionFormField = (path: string): SessionFormField | null =>
  (SESSION_FIELDS as readonly string[]).includes(path) ? (path as SessionFormField) : null

export const SESSION_STATUS_TONES = {
  draft: 'gray',
  published: 'green',
  cancelled: 'red',
} as const satisfies Record<ScholarshipSessionRow['status'], BadgeTone>

/** Oturumun kısa adı: gün, saat ve yer ("14 Şubat 2027 · 10:00–11:30 · A salonu"). */
export const sessionLabel = (
  session: Pick<ScholarshipSessionRow, 'date' | 'startTime' | 'endTime' | 'location'>,
) =>
  [
    dayText(session.date),
    `${session.startTime ?? ''}–${session.endTime ?? ''}`,
    session.location ?? null,
  ]
    .filter(Boolean)
    .join(' · ')

export type SessionListRow = {
  id: string
  when: string
  location: string
  grades: string
  deadline: string
  seats: string
  status: ScholarshipSessionRow['status']
  statusLabel: string
  warning: string | null
}

export const sessionListRow = (row: ScholarshipSessionRow): SessionListRow => ({
  id: row.id,
  when: `${dayText(row.date)} · ${row.startTime ?? ''}–${row.endTime ?? ''}`,
  location: row.location ?? '—',
  grades: gradesText(row.gradeLevels),
  deadline: dayText(row.applicationDeadline),
  seats: `${String(row.seated)} / ${String(row.capacity)}`,
  status: row.status,
  statusLabel: SCHOOL_EVENT_STATUS_LABELS[row.status],
  warning: row.outsideExamWindow ? 'Ocak–mart sınav penceresi dışında' : null,
})

/** Başvuruya açık oturum: sunucu kuralının ekrandaki karşılığı (karar yine sunucuda). */
export const sessionOpen = (
  session: Pick<
    ScholarshipSessionRow,
    'status' | 'date' | 'applicationDeadline' | 'remaining' | 'gradeLevels'
  >,
  today: string,
  grade?: number,
) =>
  session.status === 'published' &&
  today <= session.applicationDeadline &&
  today <= session.date &&
  session.remaining > 0 &&
  (grade === undefined || session.gradeLevels.includes(grade))

// --- Başvuru -------------------------------------------------------------------------------------

const phoneField = z
  .string()
  .transform((value) => value.replace(/[\s()-]/g, ''))
  .pipe(createProspectSchema.shape.phone)

/** Başvuru formu: yeni başvurucu ya da mevcut aday; yeni başvurucuda aydınlatma gösterimi zorunlu. */
export const applicationFormSchema = z
  .object({
    mode: z.enum(['applicant', 'prospect']),
    prospectId: z.string(),
    studentName: z.string(),
    gradeLevel: z.string().min(1, 'Sınıf düzeyini seçin.'),
    guardianName: z.string(),
    guardianPhone: z.string(),
    guardianEmail: createProspectSchema.shape.email,
    sessionId: z.string().min(1, 'Oturumu seçin.'),
    sms: z.boolean(),
    emailConsent: z.boolean(),
    call: z.boolean(),
    noticeShown: z.boolean(),
  })
  .superRefine((value, context) => {
    const fail = (path: string, message: string) =>
      context.addIssue({ code: 'custom', path: [path], message })
    if (value.mode === 'prospect') {
      if (!text(value.prospectId)) fail('prospectId', 'Adayı seçin.')
      return
    }
    const name = createProspectSchema.shape.name
    const student = name.safeParse(value.studentName)
    if (!student.success)
      fail('studentName', student.error.issues[0]?.message ?? 'Öğrencinin adını yazın.')
    const guardian = name.safeParse(value.guardianName)
    if (!guardian.success)
      fail('guardianName', guardian.error.issues[0]?.message ?? 'Velinin adını yazın.')
    if (!phoneField.safeParse(value.guardianPhone).success)
      fail('guardianPhone', 'Telefonu 05XXXXXXXXX biçiminde girin.')
    if (value.emailConsent && !text(value.guardianEmail))
      fail('emailConsent', 'E-posta izni için e-posta adresi girin.')
    if (!value.noticeShown) fail('noticeShown', 'Aydınlatma metninin gösterildiğini onaylayın.')
  })
export type ApplicationFormValues = z.input<typeof applicationFormSchema>

export const applicationDefaults = (): ApplicationFormValues => ({
  mode: 'applicant',
  prospectId: '',
  studentName: '',
  gradeLevel: '',
  guardianName: '',
  guardianPhone: '',
  guardianEmail: '',
  sessionId: '',
  sms: false,
  emailConsent: false,
  call: false,
  noticeShown: false,
})

export function applicationBody(values: ApplicationFormValues): ScholarshipApplicationBody {
  const common = { gradeLevel: Number(values.gradeLevel), sessionId: values.sessionId }
  if (values.mode === 'prospect')
    return { kind: 'prospect', prospectId: values.prospectId, ...common }
  const email = text(values.guardianEmail)
  return {
    kind: 'applicant',
    studentName: values.studentName.trim(),
    guardianName: values.guardianName.trim(),
    guardianPhone: values.guardianPhone.replace(/[\s()-]/g, ''),
    ...(email ? { guardianEmail: email } : {}),
    privacyNoticeVersion: PRIVACY_NOTICE_VERSION,
    marketingConsent: { sms: values.sms, email: values.emailConsent, call: values.call },
    ...common,
  }
}

const APPLICATION_FIELDS = [
  'prospectId',
  'studentName',
  'gradeLevel',
  'guardianName',
  'guardianPhone',
  'guardianEmail',
  'sessionId',
] as const
export type ApplicationFormField = (typeof APPLICATION_FIELDS)[number] | 'emailConsent'
export function applicationFormField(path: string): ApplicationFormField | null {
  if (path === 'marketingConsent.email' || path === 'marketingConsent') return 'emailConsent'
  return (APPLICATION_FIELDS as readonly string[]).includes(path)
    ? (path as ApplicationFormField)
    : null
}

export const APPLICATION_STATUS_TONES = {
  active: 'purple',
  cancelled: 'gray',
} as const satisfies Record<ScholarshipApplicationStatus, BadgeTone>

export type ApplicationListRow = {
  id: string
  number: string
  student: string
  grade: string
  guardian: string
  session: string
  status: ScholarshipApplicationStatus
  statusLabel: string
}

export const applicationNumber = (no: number) => String(no).padStart(4, '0')

export const applicationListRow = (row: ScholarshipApplicationRow): ApplicationListRow => ({
  id: row.id,
  number: applicationNumber(row.applicationNo),
  student: row.studentName ?? 'Aday kaydı yok',
  grade: gradeLabel(row.gradeLevel),
  guardian: [row.guardianName, row.guardianPhone].filter(Boolean).join(' · ') || '—',
  session: row.session === null ? '—' : sessionLabel(row.session),
  status: row.status,
  statusLabel:
    row.resultId !== null ? 'Sonuç girildi' : SCHOLARSHIP_APPLICATION_STATUS_LABELS[row.status],
})

/** Satır işlemleri: etkin ve sonucu girilmemiş başvuru taşınır ve iptal edilir. */
export const applicationActions = (row: Pick<ScholarshipApplicationRow, 'status' | 'resultId'>) => {
  const changeable = row.status === 'active' && row.resultId === null
  return { move: changeable, cancel: changeable, ticket: row.status === 'active' }
}

/** Sonuç girişi seçicisindeki başvuru metni ("0012 · Ada Şahin · 5. sınıf"). */
export const applicationOptionLabel = (row: ScholarshipApplicationRow) =>
  [applicationNumber(row.applicationNo), row.studentName ?? '—', gradeLabel(row.gradeLevel)].join(
    ' · ',
  )
