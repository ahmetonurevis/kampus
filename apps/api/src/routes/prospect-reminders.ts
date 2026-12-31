import type { FastifyInstance, FastifyReply, preValidationAsyncHookHandler } from 'fastify'
import type { ZodTypeProvider } from 'fastify-type-provider-zod'

import {
  REMINDER_ROLES,
  createReminderSequenceSchema,
  updateReminderSequenceSchema,
} from '@kampus/school-core/lib/prospect-reminders.ts'

import { contextOf } from '../plugins/authenticate.ts'
import type { CommandResponse } from '../services/operation-runner.ts'
import {
  cancelProspectReminderCommand,
  createReminderSequenceCommand,
  listReminderSequencesFor,
  prospectRemindersFor,
  updateReminderSequenceCommand,
} from '../services/prospect-reminders.ts'
import { captureInput, options, rejectIfMatch, requireIfMatch } from './commands.ts'
import { commandErrors, commandHeadersSchema } from './commands.schemas.ts'
import {
  prospectRemindersResponse,
  reminderCancelResponse,
  reminderParams,
  sequenceListQuery,
  sequenceListResponse,
  sequenceParams,
  sequenceResponse,
} from './prospect-reminders.schemas.ts'
import { prospectParamsSchema } from './prospects.schemas.ts'

/**
 * Aday iletişim otomasyonu uçları (docs/domain/kayit-ve-crm.md DOM-KAY-048; ON-138; K-568…K-570).
 * Modül `crm`; roller yönetici ve ön büro (aday yetkisiyle aynı, K-568). Sıra: 401 → 403 modül →
 * 403 rol → `If-Match` → 400 → işlem. Dizi silinmez, kapatılır.
 */

const ROLES =
  'Roller: `yonetici`, `onburo` (diğerleri 403); `crm` modülü kapalıysa 403 `module_disabled`.'
const BASE = '/api/v1/prospects/reminder-sequences'

function sendBody(reply: FastifyReply, result: CommandResponse): unknown {
  if (result.replayed) reply.header('idempotent-replayed', 'true')
  reply.status(result.statusCode)
  return result.body
}

function expected(version: number | null): number {
  if (version === null) throw new Error('If-Match guard did not run')
  return version
}

export function registerProspectReminderRoutes(app: FastifyInstance) {
  const typed = app.withTypeProvider<ZodTypeProvider>()
  const guarded: preValidationAsyncHookHandler[] = [
    app.authenticate,
    app.requireModule('crm'),
    app.requireRole(REMINDER_ROLES),
  ]
  const tags = ['prospects']

  typed.get(
    BASE,
    {
      preValidation: guarded,
      schema: {
        operationId: 'listProspectReminderSequences',
        tags,
        summary: 'Aday hatırlatma dizilerini listele',
        description: `Kurumun hatırlatma dizileri, en yeni önce (DOM-KAY-048). \`q\` adda arar; \`trigger\` tetikleyici türü, \`status\` açık/kapalı bayrağıyla süzer. Bilinmeyen parametre 400. ${ROLES}`,
        querystring: sequenceListQuery,
        response: { 200: sequenceListResponse, ...commandErrors },
      },
    },
    async (request) => {
      const { page, pageSize, ...filters } = request.query
      const { items, total } = await listReminderSequencesFor(contextOf(request), {
        page,
        pageSize,
        ...filters,
      })
      return { data: items, meta: { page, pageSize, total } }
    },
  )

  typed.post(
    BASE,
    {
      preValidation: [...guarded, rejectIfMatch(), captureInput()],
      schema: {
        operationId: 'createProspectReminderSequence',
        tags,
        summary: 'Aday hatırlatma dizisi ekle',
        description: `Ad, tetikleyici (\`stage_entered\` + açık aşama, \`meeting_held\`, \`offer_deadline\` + son güne kalan gün 1–30) ve 1–5 adım: gecikme (gün 0–60, saat 0–23), kanal (\`sms\`, \`email\`), tür (\`service\` hizmet iletisi, \`commercial\` ticari ileti) ve şablon (10–480 karakter; yalnız \`{aday}\`, \`{kurum}\`, \`{tarih}\` değişkenleri). Dizi yalnız tanımdan sonra gerçekleşen olaylara uygulanır; ticari adım yalnız kanalda ticari ileti izni olan adaya planlanır, izinsizse "atlandı" yazılır (DOM-ILT-022, K-569). Çift gönderim ikinci dizi açmaz (\`Idempotency-Key\` zorunlu). ${ROLES}`,
        headers: commandHeadersSchema('required', { ifMatch: false }),
        body: createReminderSequenceSchema,
        response: { 201: sequenceResponse, ...commandErrors },
      },
    },
    async (request, reply) => {
      const result = await createReminderSequenceCommand(
        contextOf(request),
        request.commandInput,
        options(request, 'required').idempotency,
      )
      return sequenceResponse.parse(sendBody(reply, result))
    },
  )

  typed.patch(
    `${BASE}/:sequenceId`,
    {
      preValidation: [...guarded, requireIfMatch(), captureInput()],
      schema: {
        operationId: 'updateProspectReminderSequence',
        tags,
        summary: 'Hatırlatma dizisini düzelt, aç ya da kapat',
        description: `Kısmi düzeltme: ad, tetikleyici, adımlar, \`isActive\`. Kapatma dizinin planlanmış adımlarını \`sequence_inactive\`, tetikleyici değişikliği \`sequence_changed\` ile iptal eder; adım düzeltmesi yalnız sonraki planlara uygulanır (planlanmış adım kendi metnini taşır). Boş gövde 400. Olmayan ya da başka kurumun dizisi 404, sürüm tutmazsa 409 \`version_conflict\`; \`If-Match\` zorunlu. ${ROLES}`,
        headers: commandHeadersSchema('optional', { ifMatch: 'required' }),
        params: sequenceParams,
        body: updateReminderSequenceSchema,
        response: { 200: sequenceResponse, ...commandErrors },
      },
    },
    async (request, reply) => {
      const opts = options(request, 'optional')
      const result = await updateReminderSequenceCommand(
        contextOf(request),
        request.params.sequenceId,
        request.commandInput,
        expected(opts.expectedVersion),
        opts.idempotency,
      )
      return sequenceResponse.parse(sendBody(reply, result))
    },
  )

  typed.get(
    '/api/v1/prospects/:prospectId/reminders',
    {
      preValidation: guarded,
      schema: {
        operationId: 'listProspectReminders',
        tags,
        summary: 'Adayın hatırlatma zaman çizelgesi',
        description: `Adayın planlanmış, gönderilmiş, atlanmış ve iptal edilmiş hatırlatma adımları, gönderim anına göre eskiden yeniye; atlanan adımın nedeni (\`no_marketing_consent\`, \`contact_missing\`, \`after_deadline\`) ve iptalin nedeni yazılır. \`message\` şablonun bu adayla doldurulmuş metnidir. Dış SMS/e-posta sağlayıcısı bağlanana kadar "gönderildi" adım yalnız teslim kaydıdır. Olmayan ya da başka kurumun adayı 404. ${ROLES}`,
        params: prospectParamsSchema,
        response: { 200: prospectRemindersResponse, ...commandErrors },
      },
    },
    async (request) => ({
      data: await prospectRemindersFor(contextOf(request), request.params.prospectId),
    }),
  )

  typed.post(
    '/api/v1/prospects/:prospectId/reminders/:reminderId/cancel',
    {
      preValidation: [...guarded, requireIfMatch()],
      schema: {
        operationId: 'cancelProspectReminder',
        tags,
        summary: 'Planlanmış hatırlatma adımını iptal et',
        description: `Yalnız planlanmış adım iptal edilir (\`manual\`); gönderilmiş, atlanmış ya da iptal edilmiş adım 409 \`prospect_reminder_not_scheduled\`. Dizinin diğer adımları değişmez. Olmayan ya da başka kurumun adayı veya adımı 404, sürüm tutmazsa 409 \`version_conflict\`; \`If-Match\` zorunlu. ${ROLES}`,
        headers: commandHeadersSchema('optional', { ifMatch: 'required' }),
        params: reminderParams,
        response: { 200: reminderCancelResponse, ...commandErrors },
      },
    },
    async (request, reply) => {
      const opts = options(request, 'optional')
      const result = await cancelProspectReminderCommand(
        contextOf(request),
        request.params.prospectId,
        request.params.reminderId,
        expected(opts.expectedVersion),
        opts.idempotency,
      )
      return reminderCancelResponse.parse(sendBody(reply, result))
    },
  )
}
