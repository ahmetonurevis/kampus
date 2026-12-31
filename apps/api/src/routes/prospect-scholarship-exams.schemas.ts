import { z } from 'zod'

import { SCHOOL_EVENT_STATUSES } from '@kampus/school-core/lib/finance-school-calendar.ts'
import {
  SCHOLARSHIP_APPLICATION_KINDS,
  SCHOLARSHIP_APPLICATION_STATUSES,
} from '@kampus/school-core/lib/prospect-scholarship-exams.ts'

import { dataResponse, pageMetaSchema, pageQuerySchema } from './common.schemas.ts'

/** Bursluluk sınavı başvurusu şemaları (DOM-KAY-047; ON-136). Gövde şemaları core'dadır. */

const search = z.string().trim().min(1).max(100).optional()

const sessionSchema = z
  .object({
    id: z.string(),
    calendarEventId: z.string().describe('Bağlı okul takvimi etkinliği; yayım ve iptal oradadır'),
    calendarVersion: z
      .number()
      .int()
      .describe('Takvim etkinliğinin sürümü; takvim yayım ve iptal uçlarının `If-Match` değeri'),
    date: z.string().describe('Oturum günü (`YYYY-MM-DD`, Europe/Istanbul)'),
    startTime: z.string().nullable().describe('Başlangıç saati (SS:DD, Europe/Istanbul)'),
    endTime: z.string().nullable(),
    location: z.string().nullable().describe('Yer ve salon'),
    status: z.enum(SCHOOL_EVENT_STATUSES).describe('Takvim etkinliğinin durumu'),
    cancelReason: z.string().nullable(),
    capacity: z.number().int(),
    gradeLevels: z.array(z.number().int()).describe('Başvurulabilir sınıf düzeyleri'),
    applicationDeadline: z.string().describe('Son başvuru günü (dahil)'),
    seated: z.number().int().describe('Etkin başvuru sayısı'),
    remaining: z.number().int().describe('Boş yer'),
    outsideExamWindow: z
      .boolean()
      .describe('Oturum günü ocak–mart penceresinin dışında (DOM-FIN-025; yalnız uyarı)'),
    version: z.number().int().describe('Oturum değişikliğinin `If-Match` değeri'),
  })
  .meta({ id: 'ScholarshipExamSession' })

const examSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    academicYear: z.number().int().describe('Burs eğitim yılının başladığı yıl'),
    applicationCount: z.number().int().describe('Etkin başvuru sayısı'),
    createdAt: z.string(),
    version: z.number().int(),
    sessions: z.array(sessionSchema).describe('Oturumlar, gün ve saat sırasıyla'),
  })
  .meta({ id: 'ScholarshipExam' })

export const examResponse = dataResponse(examSchema)
export const examListResponse = z.object({ data: z.array(examSchema), meta: pageMetaSchema })
export const examParams = z.object({ examId: z.uuid('Sınav geçersiz.') })
export const sessionParams = z.object({
  examId: z.uuid('Sınav geçersiz.'),
  sessionId: z.uuid('Oturum geçersiz.'),
})
export const examListQuery = z.strictObject({
  ...pageQuerySchema.shape,
  q: search.describe('Sınav adında arama, Türkçe harf duyarsız'),
  academicYear: z.coerce.number().int().min(2000).max(2100).optional(),
})

const applicationSchema = z
  .object({
    id: z.string(),
    applicationNo: z.number().int().describe('Kurumda sıralı ve tekil başvuru numarası'),
    examId: z.string(),
    sessionId: z.string(),
    kind: z.enum(SCHOLARSHIP_APPLICATION_KINDS).describe('Mevcut aday ya da yeni başvurucu'),
    prospectId: z.string().nullable(),
    // kvkk: K
    studentName: z.string().nullable().describe('Adayda aday kartındaki ad'),
    gradeLevel: z.number().int(),
    // kvkk: K
    guardianName: z.string().nullable(),
    // kvkk: K
    guardianPhone: z.string().nullable(),
    // kvkk: K
    guardianEmail: z.string().nullable(),
    marketingConsent: z
      .object({ sms: z.boolean(), email: z.boolean(), call: z.boolean() })
      .nullable()
      .describe('Yeni başvurucunun ticari ileti izni; adayda aday kartındadır (`null`)'),
    privacyNoticeVersion: z.string().nullable(),
    status: z.enum(SCHOLARSHIP_APPLICATION_STATUSES),
    cancelledAt: z.string().nullable(),
    createdAt: z.string(),
    resultId: z
      .string()
      .nullable()
      .describe('Bağlı sınav sonucu (ON-137); doluysa başvuru değişmez'),
    version: z.number().int().describe('Oturum değiştirme ve iptalin `If-Match` değeri'),
    session: z
      .object({
        date: z.string(),
        startTime: z.string().nullable(),
        endTime: z.string().nullable(),
        location: z.string().nullable(),
        status: z.enum(SCHOOL_EVENT_STATUSES),
      })
      .nullable()
      .describe('Seçilen oturum (sınav giriş belgesi)'),
  })
  .meta({ id: 'ScholarshipExamApplication' })

export const applicationResponse = dataResponse(applicationSchema)
export const applicationListResponse = z.object({
  data: z.array(applicationSchema),
  meta: pageMetaSchema,
})
export const applicationParams = z.object({
  examId: z.uuid('Sınav geçersiz.'),
  applicationId: z.uuid('Başvuru geçersiz.'),
})
export const applicationListQuery = z.strictObject({
  ...pageQuerySchema.shape,
  q: search.describe('Öğrenci ya da veli adı, telefon ya da başvuru numarası'),
  status: z.enum(SCHOLARSHIP_APPLICATION_STATUSES).optional(),
  sessionId: z.uuid().optional(),
  withoutResult: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional()
    .describe('`true`: yalnız sonucu girilmemiş başvurular (sonuç girişi seçicisi)'),
})
