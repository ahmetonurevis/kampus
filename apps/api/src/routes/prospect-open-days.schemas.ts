import { z } from 'zod'

import { SCHOOL_EVENT_STATUSES } from '@kampus/school-core/lib/finance-school-calendar.ts'
import {
  OPEN_DAY_REGISTRATION_KINDS,
  OPEN_DAY_REGISTRATION_STATUSES,
} from '@kampus/school-core/lib/prospect-open-days.ts'

import { dataResponse, pageMetaSchema, pageQuerySchema } from './common.schemas.ts'

/** Tanıtım günü şemaları (DOM-KAY-046; ON-135). Gövde şemaları core'dadır. */

const search = z.string().trim().min(1).max(100).optional().describe('Arama, Türkçe harf duyarsız')

const openDaySchema = z
  .object({
    id: z.string(),
    calendarEventId: z.string().describe('Bağlı okul takvimi etkinliği; yayım ve iptal oradadır'),
    calendarVersion: z
      .number()
      .int()
      .describe('Takvim etkinliğinin sürümü; takvim yayım ve iptal uçlarının `If-Match` değeri'),
    title: z.string(),
    date: z.string().describe('Etkinlik günü (`YYYY-MM-DD`, Europe/Istanbul)'),
    startTime: z.string().nullable().describe('Başlangıç saati (SS:DD, Europe/Istanbul)'),
    endTime: z.string().nullable(),
    location: z.string().nullable(),
    status: z.enum(SCHOOL_EVENT_STATUSES).describe('Takvim etkinliğinin durumu'),
    cancelReason: z.string().nullable(),
    capacity: z.number().int(),
    seated: z.number().int().describe('Kontenjandan yer tutan (iptal edilmemiş) kayıt'),
    attended: z.number().int().describe('Katılan'),
    remaining: z.number().int().describe('Boş yer'),
    createdAt: z.string(),
    updatedAt: z.string(),
    version: z.number().int().describe('Kontenjan değişikliğinin `If-Match` değeri'),
  })
  .meta({ id: 'OpenDay' })

export const openDayResponse = dataResponse(openDaySchema)
export const openDayListResponse = z.object({ data: z.array(openDaySchema), meta: pageMetaSchema })

export const openDayParams = z.object({ openDayId: z.uuid('Tanıtım günü geçersiz.') })
export const openDayListQuery = z.strictObject({
  ...pageQuerySchema.shape,
  q: search.describe('Başlıkta arama, Türkçe harf duyarsız'),
  status: z.enum(SCHOOL_EVENT_STATUSES).optional().describe('Takvim durumu'),
  when: z
    .enum(['upcoming', 'past'])
    .optional()
    .describe('`upcoming`: bugün ve sonrası (en yakın önce); `past`: geçmiş (en yeni önce)'),
})

// --- Kayıtlar ------------------------------------------------------------------------------------

const registrationSchema = z
  .object({
    id: z.string(),
    kind: z
      .enum(OPEN_DAY_REGISTRATION_KINDS)
      .describe('Kaydın açılış biçimi: mevcut aday ya da ziyaretçi (adaya dönüşse de)'),
    prospectId: z.string().nullable().describe('Aday kaydı; ziyaretçide dönüşünce dolar'),
    name: z.string().nullable().describe('Ziyaretçide kendi adı, adayda aday kartındaki ad'),
    phone: z.string().nullable(),
    email: z.string().nullable(),
    interest: z.string().nullable(),
    marketingConsent: z
      .object({ sms: z.boolean(), email: z.boolean(), call: z.boolean() })
      .nullable()
      .describe('Ziyaretçinin ticari ileti izni; aday kaydında aday kartındadır (`null`)'),
    privacyNoticeVersion: z.string().nullable().describe('Ziyaretçiye gösterilen aydınlatma'),
    status: z.enum(OPEN_DAY_REGISTRATION_STATUSES),
    registeredAt: z.string(),
    attendanceMarkedAt: z.string().nullable(),
    convertedAt: z.string().nullable().describe('Ziyaretçinin adaya dönüştüğü an'),
    version: z.number().int().describe('Katılım, iptal ve dönüşümün `If-Match` değeri'),
  })
  .meta({ id: 'OpenDayRegistration' })

export const registrationResponse = dataResponse(registrationSchema)
export const registrationListResponse = z.object({
  data: z.array(registrationSchema),
  meta: pageMetaSchema,
})
export const registrationParams = z.object({
  openDayId: z.uuid('Tanıtım günü geçersiz.'),
  registrationId: z.uuid('Kayıt geçersiz.'),
})
export const registrationListQuery = z.strictObject({
  ...pageQuerySchema.shape,
  q: search.describe('Ad, telefon ve e-postada arama'),
  status: z.enum(OPEN_DAY_REGISTRATION_STATUSES).optional(),
})

export const prospectOpenDaysResponse = dataResponse(
  z.array(
    z
      .object({
        registrationId: z.string(),
        openDayId: z.string(),
        title: z.string(),
        date: z.string(),
        startTime: z.string().nullable(),
        eventStatus: z.enum(SCHOOL_EVENT_STATUSES),
        status: z.enum(OPEN_DAY_REGISTRATION_STATUSES),
        registeredAt: z.string(),
        convertedAt: z.string().nullable().describe('Bu katılımdan aday açıldıysa an'),
      })
      .meta({ id: 'ProspectOpenDay' }),
  ),
)
