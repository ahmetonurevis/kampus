import { z } from 'zod'

import {
  REMINDER_CANCEL_REASONS,
  REMINDER_CATEGORIES,
  REMINDER_CHANNELS,
  REMINDER_SKIP_REASONS,
  REMINDER_STATUSES,
  REMINDER_TRIGGER_KINDS,
  reminderStepSchema,
  reminderTriggerSchema,
} from '@kampus/school-core/lib/prospect-reminders.ts'

import { dataResponse, pageResponse, pageQuerySchema } from './common.schemas.ts'

/** Aday hatırlatma dizisi şemaları (DOM-KAY-048; ON-138). Dizi yanıtı kişi verisi taşımaz. */

const sequenceSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    trigger: reminderTriggerSchema,
    steps: z.array(reminderStepSchema),
    isActive: z.boolean(),
    version: z.number().int().describe('`If-Match` için kayıt sürümü'),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .meta({ id: 'ProspectReminderSequence' })

export const sequenceResponse = dataResponse(sequenceSchema)
export const sequenceListResponse = pageResponse(sequenceSchema)
export const sequenceParams = z.object({ sequenceId: z.uuid('Dizi geçersiz.') })
export const sequenceListQuery = z.strictObject({
  ...pageQuerySchema.shape,
  q: z.string().trim().min(1).max(100).optional().describe('Adda arama, Türkçe harf duyarsız'),
  trigger: z.enum(REMINDER_TRIGGER_KINDS).optional(),
  status: z.enum(['active', 'inactive']).optional().describe('Dizinin açık/kapalı bayrağı'),
})

const reminderSchema = z
  .object({
    id: z.string(),
    sequenceId: z.string(),
    sequenceName: z.string(),
    triggerKind: z.enum(REMINDER_TRIGGER_KINDS),
    stepIndex: z.number().int(),
    channel: z.enum(REMINDER_CHANNELS),
    category: z.enum(REMINDER_CATEGORIES),
    message: z
      .string()
      .describe(
        'Planlanan şablonun bu adayla doldurulmuş metni (`{aday}` ilk ad, `{kurum}`, `{tarih}`)',
      ),
    scheduledAt: z.string().describe('Gönderim anı (UTC); sessiz saat sonrasına kaydırılmış'),
    status: z.enum(REMINDER_STATUSES),
    skipReason: z.enum(REMINDER_SKIP_REASONS).nullable(),
    cancelReason: z.enum(REMINDER_CANCEL_REASONS).nullable(),
    sentAt: z.string().nullable(),
    cancelledAt: z.string().nullable(),
    version: z.number().int().describe('`If-Match` için kayıt sürümü'),
  })
  .meta({ id: 'ProspectReminder' })

export const prospectRemindersResponse = dataResponse(z.array(reminderSchema))
export const reminderParams = z.object({
  prospectId: z.string().min(1).max(200),
  reminderId: z.uuid('Hatırlatma geçersiz.'),
})
export const reminderCancelResponse = dataResponse(z.object({ id: z.string() }))
