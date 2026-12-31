// Tanıtım günü ekranının saf mantığı (DOM-KAY-046; ON-135): form şemaları, API gövdeleri, satırlar
// ve satır işlemlerinin görünürlüğü. Kurallar core `lib/prospect-open-days.ts`'tedir; burada
// yalnız aynı alan şemalarıyla kullanıcıya geçersiz seçeneği göstermeyiz. Karar sunucudadır.
import { z } from 'zod'
import type {
  CreateOpenDayBody,
  OpenDayConversionBody,
  OpenDayRegistrationBody,
  OpenDayRegistrationRow,
  OpenDayRow,
  ProspectOpenDay,
} from '@kampus/react-shared/use-prospect-open-days.ts'
import { SCHOOL_EVENT_STATUS_LABELS } from '@kampus/school-core/lib/finance-school-calendar.ts'
import { dateLabel } from '@kampus/school-core/lib/format.ts'
import {
  OPEN_DAY_CAPACITY_MAX,
  OPEN_DAY_REGISTRATION_STATUS_LABELS,
  openDayConversionSchema,
  openDayCreateSchema,
  type OpenDayRegistrationStatus,
} from '@kampus/school-core/lib/prospect-open-days.ts'
import {
  createProspectSchema,
  prospectAgeGroupRequired,
} from '@kampus/school-core/lib/prospects.ts'
import type { InstitutionType } from '@kampus/school-core/modules/collection-modules.ts'
import type { BadgeTone } from '@/lib/badge-tone.ts'
import { PRIVACY_NOTICE_VERSION } from './prospect-forms.ts'

const text = (value: string | undefined) => value?.trim() ?? ''

// --- Tanıtım günü --------------------------------------------------------------------------------

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/

/** Tanıtım günü formu; kontenjan metin alanıdır, gövdede tam sayı. */
export const openDayFormSchema = z
  .object({
    title: openDayCreateSchema.shape.title,
    date: z.string().min(1, 'Günü seçin.'),
    startTime: z.string().regex(TIME, 'Başlangıç saatini seçin.'),
    endTime: z.string().regex(TIME, 'Bitiş saatini seçin.'),
    location: openDayCreateSchema.shape.location,
    capacity: z
      .string()
      .refine(
        (value) =>
          /^\d+$/.test(value.trim()) &&
          Number(value) >= 1 &&
          Number(value) <= OPEN_DAY_CAPACITY_MAX,
        `Kontenjanı 1–${String(OPEN_DAY_CAPACITY_MAX)} arasında girin.`,
      ),
  })
  .superRefine((value, context) => {
    if (TIME.test(value.startTime) && TIME.test(value.endTime) && value.endTime <= value.startTime)
      context.addIssue({
        code: 'custom',
        path: ['endTime'],
        message: 'Bitiş saati başlangıç saatinden sonra olmalı.',
      })
  })
export type OpenDayFormValues = z.input<typeof openDayFormSchema>

export const openDayDefaults = (today: string): OpenDayFormValues => ({
  title: 'Tanıtım günü',
  date: today,
  startTime: '10:00',
  endTime: '12:00',
  location: '',
  capacity: '30',
})

export const createOpenDayBody = (values: OpenDayFormValues): CreateOpenDayBody => ({
  title: values.title.trim(),
  date: values.date,
  startTime: values.startTime,
  endTime: values.endTime,
  location: values.location.trim(),
  capacity: Number(values.capacity),
})

const OPEN_DAY_FIELDS = ['title', 'date', 'startTime', 'endTime', 'location', 'capacity'] as const
export type OpenDayFormField = (typeof OPEN_DAY_FIELDS)[number]
export const openDayFormField = (path: string): OpenDayFormField | null =>
  (OPEN_DAY_FIELDS as readonly string[]).includes(path) ? (path as OpenDayFormField) : null

export const OPEN_DAY_STATUS_TONES = {
  draft: 'gray',
  published: 'green',
  cancelled: 'red',
} as const satisfies Record<OpenDayRow['status'], BadgeTone>

const dayText = (day: string) =>
  dateLabel(`${day}T09:00:00.000Z`, { day: 'numeric', month: 'long', year: 'numeric' })

export type OpenDayListRow = {
  id: string
  title: string
  when: string
  location: string
  status: OpenDayRow['status']
  statusLabel: string
  seats: string
  attended: number
}

export const openDayListRow = (row: OpenDayRow): OpenDayListRow => ({
  id: row.id,
  title: row.title,
  when: `${dayText(row.date)} · ${row.startTime ?? ''}–${row.endTime ?? ''}`,
  location: row.location ?? '—',
  status: row.status,
  statusLabel: SCHOOL_EVENT_STATUS_LABELS[row.status],
  seats: `${String(row.seated)} / ${String(row.capacity)}`,
  attended: row.attended,
})

/** Aday kartındaki katılım satırının gün, saat ve etkinlik durumu metni. */
export const prospectOpenDayLabel = (item: ProspectOpenDay) =>
  [
    dayText(item.date),
    item.startTime,
    item.eventStatus === 'published' ? null : SCHOOL_EVENT_STATUS_LABELS[item.eventStatus],
  ]
    .filter(Boolean)
    .join(' · ')

// --- Kayıt ---------------------------------------------------------------------------------------

const phoneField = z
  .string()
  .transform((value) => value.replace(/[\s()-]/g, ''))
  .pipe(createProspectSchema.shape.phone)

/** Kayıt formu: ziyaretçi ya da mevcut aday; ziyaretçide aydınlatma gösterimi zorunlu. */
export const registrationFormSchema = z
  .object({
    mode: z.enum(['visitor', 'prospect']),
    prospectId: z.string(),
    fullName: z.string(),
    phone: z.string(),
    email: createProspectSchema.shape.email,
    interest: z.string(),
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
    const name = createProspectSchema.shape.name.safeParse(value.fullName)
    if (!name.success) fail('fullName', name.error.issues[0]?.message ?? 'Adı yazın.')
    if (!phoneField.safeParse(value.phone).success)
      fail('phone', 'Telefonu 05XXXXXXXXX biçiminde girin.')
    const interest = createProspectSchema.shape.interest.safeParse(value.interest)
    if (!interest.success)
      fail('interest', interest.error.issues[0]?.message ?? 'İlgilendiği sınıfı yazın.')
    if (value.emailConsent && !text(value.email))
      fail('emailConsent', 'E-posta izni için e-posta adresi girin.')
    if (!value.noticeShown) fail('noticeShown', 'Aydınlatma metninin gösterildiğini onaylayın.')
  })
export type RegistrationFormValues = z.input<typeof registrationFormSchema>

export const registrationDefaults = (): RegistrationFormValues => ({
  mode: 'visitor',
  prospectId: '',
  fullName: '',
  phone: '',
  email: '',
  interest: '',
  sms: false,
  emailConsent: false,
  call: false,
  noticeShown: false,
})

export function registrationBody(values: RegistrationFormValues): OpenDayRegistrationBody {
  if (values.mode === 'prospect') return { kind: 'prospect', prospectId: values.prospectId }
  const email = text(values.email)
  return {
    kind: 'visitor',
    fullName: values.fullName.trim(),
    phone: values.phone.replace(/[\s()-]/g, ''),
    ...(email ? { email } : {}),
    interest: values.interest.trim(),
    privacyNoticeVersion: PRIVACY_NOTICE_VERSION,
    marketingConsent: { sms: values.sms, email: values.emailConsent, call: values.call },
  }
}

const REGISTRATION_FIELDS = ['prospectId', 'fullName', 'phone', 'email', 'interest'] as const
export type RegistrationFormField = (typeof REGISTRATION_FIELDS)[number] | 'emailConsent'
export function registrationFormField(path: string): RegistrationFormField | null {
  if (path === 'marketingConsent.email') return 'emailConsent'
  return (REGISTRATION_FIELDS as readonly string[]).includes(path)
    ? (path as RegistrationFormField)
    : null
}

export const REGISTRATION_STATUS_TONES = {
  registered: 'purple',
  attended: 'green',
  no_show: 'red',
  cancelled: 'gray',
} as const satisfies Record<OpenDayRegistrationStatus, BadgeTone>

export type RegistrationListRow = {
  id: string
  name: string
  phone: string
  interest: string
  kindLabel: string
  status: OpenDayRegistrationStatus
  statusLabel: string
}

export const registrationListRow = (row: OpenDayRegistrationRow): RegistrationListRow => ({
  id: row.id,
  name: row.name ?? 'Aday kaydı yok',
  phone: row.phone ?? '—',
  interest: row.interest ?? '—',
  kindLabel:
    row.convertedAt !== null ? 'Adaya dönüştü' : row.kind === 'prospect' ? 'Aday' : 'Ziyaretçi',
  status: row.status,
  statusLabel: OPEN_DAY_REGISTRATION_STATUS_LABELS[row.status],
})

/** Satır işlemleri: sunucu kuralının ekrandaki karşılığı (karar yine sunucuda). */
export function registrationActions(
  openDay: Pick<OpenDayRow, 'status' | 'date'>,
  row: Pick<OpenDayRegistrationRow, 'status' | 'prospectId' | 'convertedAt'>,
  today: string,
) {
  const markable = openDay.status === 'published' && today >= openDay.date
  return {
    attended: markable && row.status !== 'cancelled' && row.status !== 'attended',
    noShow:
      markable &&
      row.status !== 'cancelled' &&
      row.status !== 'no_show' &&
      row.convertedAt === null,
    cancel: row.status === 'registered',
    convert: row.status === 'attended' && row.prospectId === null,
  }
}

// --- Adaya dönüşüm -------------------------------------------------------------------------------

export function conversionFormSchema(type: InstitutionType) {
  return z
    .object({
      name: openDayConversionSchema.shape.name,
      branchId: z.string().min(1, 'Kampüs seçin.'),
      minor: z.enum(['', 'yes', 'no']),
    })
    .superRefine((value, context) => {
      if (prospectAgeGroupRequired(type) && !value.minor)
        context.addIssue({
          code: 'custom',
          path: ['minor'],
          message: '18 yaş altı olup olmadığını seçin.',
        })
    })
}
export type ConversionFormValues = z.input<ReturnType<typeof conversionFormSchema>>

/** Okulda aday adı boş açılır (ziyaretçi velidir); dil okulu ve kursta ziyaretçinin adı önerilir. */
export const conversionDefaults = (
  row: Pick<OpenDayRegistrationRow, 'name'>,
  type: InstitutionType,
  branchId: string,
): ConversionFormValues => ({
  name: prospectAgeGroupRequired(type) ? (row.name ?? '') : '',
  branchId,
  minor: '',
})

export function conversionBody(
  values: ConversionFormValues,
  type: InstitutionType,
): OpenDayConversionBody {
  return {
    name: values.name.trim(),
    branchId: values.branchId,
    ...(prospectAgeGroupRequired(type) ? { minor: values.minor === 'yes' } : {}),
  }
}
