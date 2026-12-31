import { randomUUID } from 'node:crypto'

import type { FastifyBaseLogger } from 'fastify'

import {
  DEFAULT_QUIET_END,
  DEFAULT_QUIET_START,
  isQuietNow,
} from '@kampus/school-core/lib/notification-preferences.ts'
import {
  assertReminderCancellable,
  createReminderSequenceSchema,
  planProspectReminders,
  reminderDateText,
  reminderSendDecision,
  renderReminderTemplate,
  updateReminderSequenceSchema,
} from '@kampus/school-core/lib/prospect-reminders.ts'

import type { Database } from '../db/client.ts'
import { findInstitutionName } from '../db/finance-payroll-payslips.ts'
import {
  cancelReminders,
  cancelSequenceReminders,
  dueReminderProspects,
  findReminder,
  findSequence,
  insertReminders,
  insertSequence,
  listSequences,
  loadProspectOffers,
  loadProspectReminders,
  loadSequences,
  markReminder,
  resultProspectId,
  updateSequence,
  type SequenceQuery,
  type StoredSequence,
} from '../db/prospect-reminders.ts'
import { findRecord, lockInstitution } from '../db/records.ts'
import { ConflictError, NotFoundError } from '../errors.ts'
import type { ServiceContext } from '../plugins/authenticate.ts'
import { getInstitutionModules } from './modules.ts'
import { runCommand, type CommandResponse, type IdempotencyRequest } from './operation-runner.ts'
import { auditWork } from './task-work.ts'

/**
 * Aday iletişim otomasyonu (docs/domain/kayit-ve-crm.md DOM-KAY-048; ON-138; K-568…K-570). Kural
 * core `lib/prospect-reminders.ts`'tedir. Plan aday ve burs teklifi işlemleriyle aynı transaction'da
 * ve kurum kilidi altında güncellenir (`syncProspectReminders`); zamanı gelen adımı saatlik iş
 * gönderir (`sendDueProspectReminders`, `jobs/prospect-reminders.ts`). Aday adı, telefon, e-posta ve
 * ileti metni loglanmaz; denetime alan adları yazılır. Rol ve modül (`crm`) rotadadır.
 */

const SEQUENCE = 'prospect_reminder_sequences'
const REMINDER = 'prospect_reminders'
/** Bir iş çalıştırmasında işlenen en çok adım: kurum kilidi uzun tutulmaz, kalan sonraki saate. */
const DUE_BATCH = 500

const sequenceView = (sequence: StoredSequence) => ({
  id: sequence.id,
  name: sequence.name,
  trigger: sequence.trigger,
  steps: sequence.steps,
  isActive: sequence.isActive,
  version: sequence.version,
  createdAt: sequence.createdAt,
  updatedAt: sequence.updatedAt,
})

async function requireSequence(db: Database, ctx: ServiceContext, id: string) {
  const found = await findSequence(db, ctx.institutionId, id)
  if (found === null) throw new NotFoundError()
  return found
}

// --- Plan ---------------------------------------------------------------------------------

/**
 * Adayın planını günceller: geçersiz kalan bekleyen adımlar iptal, yeni olayların adımları eklenir.
 * Çağıran işlemin transaction'ında ve kurum kilidi altında çalışır. `stageEntered` bu işlemde
 * adayın yeni bir aşamaya girdiğini bildirir. Değişen satır sayılarını döner.
 */
export async function syncProspectReminders(
  tx: Database,
  institutionId: string,
  prospectId: string,
  now: Date,
  stageEntered: boolean,
): Promise<{ inserted: number; cancelled: number }> {
  const [record, sequences, existing] = await Promise.all([
    findRecord(tx, institutionId, 'prospects', prospectId),
    loadSequences(tx, institutionId),
    loadProspectReminders(tx, institutionId, prospectId),
  ])
  // Dizi ve plan yoksa okunacak teklif de yoktur; aday işlemleri ek sorgu ödemez.
  if (sequences.length === 0 && existing.length === 0) return { inserted: 0, cancelled: 0 }
  const plan = planProspectReminders({
    prospect: record?.data ?? null,
    sequences,
    offers: await loadProspectOffers(tx, institutionId, prospectId),
    existing,
    stageEnteredAt: stageEntered ? now.toISOString() : null,
    now,
  })
  let cancelled = 0
  for (const reason of new Set(plan.cancel.map((item) => item.reason)))
    cancelled += await cancelReminders(tx, institutionId, {
      ids: plan.cancel.filter((item) => item.reason === reason).map((item) => item.id),
      reason,
      now,
    })
  const inserted = await insertReminders(
    tx,
    institutionId,
    prospectId,
    plan.insert.map((row) => ({ ...row, id: randomUUID() })),
    now,
  )
  return { inserted, cancelled }
}

/** Burs teklifi gönderildi, karar aldı ya da silindi: sonucun adayı varsa planı güncellenir. */
export async function syncOfferProspectReminders(
  tx: Database,
  institutionId: string,
  resultId: string,
  now: Date,
): Promise<void> {
  const prospectId = await resultProspectId(tx, institutionId, resultId)
  if (prospectId !== null) await syncProspectReminders(tx, institutionId, prospectId, now, false)
}

// --- Diziler ------------------------------------------------------------------------------

export async function listReminderSequencesFor(ctx: ServiceContext, query: SequenceQuery) {
  const { items, total } = await listSequences(ctx.db, ctx.institutionId, query)
  return { items: items.map(sequenceView), total }
}

const sequenceBody = async (tx: Database, ctx: ServiceContext, id: string) => ({
  data: sequenceView(await requireSequence(tx, ctx, id)),
})

/** Yeni dizi; yalnız bundan sonra gerçekleşen olaylara uygulanır (K-569). 201. */
export function createReminderSequenceCommand(
  ctx: ServiceContext,
  input: unknown,
  idempotency: IdempotencyRequest | null,
): Promise<CommandResponse> {
  const id = randomUUID()
  const entity = { type: SEQUENCE, id }
  let body: unknown
  return runCommand(
    ctx,
    {
      action: 'prospect.reminder_sequence.create',
      collections: [],
      entity,
      load: () => {
        const data = createReminderSequenceSchema.parse(input)
        return Promise.resolve({ run: () => data })
      },
      after: async (tx, data) => {
        await insertSequence(tx, ctx.institutionId, {
          id,
          ...data,
          createdByUserId: ctx.actor.userId,
          now: ctx.now,
        })
        await auditWork(tx, ctx, 'prospect.reminder_sequence.create', entity, Object.keys(data))
        body = await sequenceBody(tx, ctx, id)
      },
    },
    () => ({ statusCode: 201, body }),
    idempotency,
  )
}

/**
 * Kısmi düzeltme. Kapatma bekleyen adımları `sequence_inactive`, tetikleyici değişikliği
 * `sequence_changed` ile iptal eder; adım ve ad düzeltmesi yalnız sonraki planlara uygulanır.
 */
export function updateReminderSequenceCommand(
  ctx: ServiceContext,
  id: string,
  input: unknown,
  expectedVersion: number,
  idempotency: IdempotencyRequest | null,
): Promise<CommandResponse> {
  const entity = { type: SEQUENCE, id }
  let body: unknown
  return runCommand(
    ctx,
    {
      action: 'prospect.reminder_sequence.update',
      collections: [],
      entity,
      load: async (tx) => {
        const changes = updateReminderSequenceSchema.parse(input)
        const current = await requireSequence(tx, ctx, id)
        if (current.version !== expectedVersion) throw new ConflictError()
        return { run: () => ({ changes, current }) }
      },
      after: async (tx, { changes, current }) => {
        const saved = await updateSequence(tx, ctx.institutionId, {
          id,
          expectedVersion,
          now: ctx.now,
          changes,
        })
        if (!saved) throw new ConflictError()
        const triggerChanged =
          changes.trigger !== undefined &&
          JSON.stringify(changes.trigger) !== JSON.stringify(current.trigger)
        if (changes.isActive === false && current.isActive)
          await cancelSequenceReminders(tx, ctx.institutionId, {
            sequenceId: id,
            reason: 'sequence_inactive',
            now: ctx.now,
          })
        else if (triggerChanged)
          await cancelSequenceReminders(tx, ctx.institutionId, {
            sequenceId: id,
            reason: 'sequence_changed',
            now: ctx.now,
          })
        await auditWork(tx, ctx, 'prospect.reminder_sequence.update', entity, Object.keys(changes))
        body = await sequenceBody(tx, ctx, id)
      },
    },
    () => ({ statusCode: 200, body }),
    idempotency,
  )
}

// --- Aday zaman çizelgesi -----------------------------------------------------------------

async function requireProspect(db: Database, ctx: ServiceContext, prospectId: string) {
  const record = await findRecord(db, ctx.institutionId, 'prospects', prospectId)
  if (record === null) throw new NotFoundError()
  return record
}

/**
 * Aday kartındaki hatırlatmalar: planlanmış, gönderilmiş, atlanmış ve iptal edilmiş adımlar ve
 * şablonun bu adayla doldurulmuş metni. Olmayan ya da başka kurumun adayı 404.
 */
export async function prospectRemindersFor(ctx: ServiceContext, prospectId: string) {
  const record = await requireProspect(ctx.db, ctx, prospectId)
  const [rows, institutionName] = await Promise.all([
    loadProspectReminders(ctx.db, ctx.institutionId, prospectId),
    findInstitutionName(ctx.db, ctx.institutionId),
  ])
  const prospectName = typeof record.data.name === 'string' ? record.data.name : ''
  return rows.map((row) => ({
    id: row.id,
    sequenceId: row.sequenceId,
    sequenceName: row.sequenceName,
    triggerKind: row.triggerKind,
    stepIndex: row.stepIndex,
    channel: row.channel,
    category: row.category,
    message: renderReminderTemplate(row.template, {
      prospectName,
      institutionName,
      date: reminderDateText(row.triggerKind, row.referenceAt),
    }),
    scheduledAt: row.scheduledAt,
    status: row.status,
    skipReason: row.skipReason,
    cancelReason: row.cancelReason,
    sentAt: row.sentAt,
    cancelledAt: row.cancelledAt,
    version: row.version,
  }))
}

/** Planlanmış tek adımı elle iptal eder (`manual`); planlanmamış adım 409. 200. */
export function cancelProspectReminderCommand(
  ctx: ServiceContext,
  prospectId: string,
  reminderId: string,
  expectedVersion: number,
  idempotency: IdempotencyRequest | null,
): Promise<CommandResponse> {
  const entity = { type: REMINDER, id: reminderId }
  return runCommand(
    ctx,
    {
      action: 'prospect.reminder.cancel',
      collections: [],
      entity,
      load: async (tx) => {
        await requireProspect(tx, ctx, prospectId)
        const reminder = await findReminder(tx, ctx.institutionId, prospectId, reminderId)
        if (reminder === null) throw new NotFoundError()
        if (reminder.version !== expectedVersion) throw new ConflictError()
        return { run: () => assertReminderCancellable(reminder) }
      },
      after: async (tx) => {
        const changed = await cancelReminders(tx, ctx.institutionId, {
          ids: [reminderId],
          reason: 'manual',
          now: ctx.now,
          byUserId: ctx.actor.userId,
          expectedVersion,
        })
        if (changed !== 1) throw new ConflictError()
        await auditWork(tx, ctx, 'prospect.reminder.cancel', entity, [
          'status',
          'cancelReason',
          'cancelledAt',
        ])
      },
    },
    () => ({ statusCode: 200, body: { data: { id: reminderId } } }),
    idempotency,
  )
}

// --- Gönderim -----------------------------------------------------------------------------

export type ProspectReminderSendResult = {
  prospects: number
  sent: number
  skipped: number
  cancelled: number
  /** Çalıştırma atlandıysa nedeni. */
  reason: string | null
}

const QUIET = { enabled: true, start: DEFAULT_QUIET_START, end: DEFAULT_QUIET_END }

/**
 * Zamanı gelmiş adımları gönderir. Kurum kilidi altında: önce adayın planı güncellenir (aşama,
 * görüşme, teklif ya da dizi değiştiyse adım iptal olur), sonra kalan zamanı gelmiş adımın izni ve
 * iletişim bilgisi yeniden okunur (DOM-KAY-004). Sessiz saatte ve `crm` kapalıyken hiçbir şey
 * okunmaz ya da yazılmaz. İkinci çalıştırma aynı adımı ikinci kez göndermez (yalnız `scheduled`
 * satır değişir). Log ve sonuç yalnız sayı taşır.
 */
export function sendDueProspectReminders(input: {
  db: Database
  institutionId: string
  now: Date
  log: FastifyBaseLogger
}): Promise<ProspectReminderSendResult> {
  const { institutionId, now, log } = input
  const result: ProspectReminderSendResult = {
    prospects: 0,
    sent: 0,
    skipped: 0,
    cancelled: 0,
    reason: null,
  }
  if (isQuietNow(QUIET, now)) return Promise.resolve({ ...result, reason: 'quiet_hours' })
  return input.db.transaction(async (tx) => {
    await lockInstitution(tx, institutionId)
    const institution = await getInstitutionModules(tx, institutionId)
    if (institution === null) return { ...result, reason: 'institution_missing' }
    if (!institution.modules.crm) return { ...result, reason: 'module_disabled' }
    const prospectIds = await dueReminderProspects(tx, institutionId, now, DUE_BATCH)
    result.prospects = prospectIds.length
    for (const prospectId of prospectIds) {
      result.cancelled += (
        await syncProspectReminders(tx, institutionId, prospectId, now, false)
      ).cancelled
      const record = await findRecord(tx, institutionId, 'prospects', prospectId)
      const due = (await loadProspectReminders(tx, institutionId, prospectId)).filter(
        (row) => row.status === 'scheduled' && Date.parse(row.scheduledAt) <= now.getTime(),
      )
      for (const row of due) {
        const decision = reminderSendDecision(row, record?.data ?? null)
        if (!(await markReminder(tx, institutionId, { id: row.id, now, ...decision }))) continue
        if (decision.status === 'skipped') {
          result.skipped += 1
          continue
        }
        // TODO(D2-bildirim-kanali): SMS ve e-posta sağlayıcısı bağlanınca metin burada
        // `renderReminderTemplate` ile doldurulup kanala (kuyruk + outbox) bırakılır; o zamana kadar
        // dış gönderim yoktur, teslim yalnız kimliklerle loglanır.
        log.info({
          event: 'prospect_reminder.dispatched',
          institutionId,
          reminderId: row.id,
          channel: row.channel,
          category: row.category,
        })
        result.sent += 1
      }
    }
    return result
  })
}
