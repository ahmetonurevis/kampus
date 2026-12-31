import { and, asc, count, desc, eq, inArray, isNull, lte, sql } from 'drizzle-orm'

import {
  reminderTriggerSchema,
  type NewReminder,
  type ReminderCancelReason,
  type ReminderCategory,
  type ReminderChannel,
  type ReminderOffer,
  type ReminderSequenceDef,
  type ReminderSkipReason,
  type ReminderStatus,
  type ReminderStep,
  type ReminderTrigger,
  type ReminderTriggerKind,
} from '@kampus/school-core/lib/prospect-reminders.ts'

import type { Database } from './client.ts'
import { scholarshipExamResults, scholarshipOffers } from './schema/finance-scholarship-offers.ts'
import { prospectReminderSequences, prospectReminders } from './schema/prospect-reminders.ts'
import { foldSearch, foldSql } from './text-search.ts'

/**
 * Aday hatırlatma dizisi ve adım deposu (DOM-KAY-048; ON-138). Kurum kapsamlıdır: ilk parametre
 * `institutionId`. Kural core `lib/prospect-reminders.ts`'tedir; depo yalnız okur ve yazar.
 */

export type StoredSequence = ReminderSequenceDef & {
  name: string
  version: number
  updatedAt: string
}

const SEQUENCE_COLUMNS = {
  id: prospectReminderSequences.id,
  name: prospectReminderSequences.name,
  triggerKind: prospectReminderSequences.triggerKind,
  triggerStage: prospectReminderSequences.triggerStage,
  triggerDaysBefore: prospectReminderSequences.triggerDaysBefore,
  steps: prospectReminderSequences.steps,
  isActive: prospectReminderSequences.isActive,
  version: prospectReminderSequences.version,
  createdAt: prospectReminderSequences.createdAt,
  updatedAt: prospectReminderSequences.updatedAt,
}
type SequenceRow = {
  id: string
  name: string
  triggerKind: ReminderTriggerKind
  triggerStage: string | null
  triggerDaysBefore: number | null
  steps: ReminderStep[]
  isActive: boolean
  version: number
  createdAt: Date
  updatedAt: Date
}

/** Kolonlardaki tetikleyici, core şemasıyla doğrulanır (şema kısıtı alanları türle eşler). */
function triggerOf(row: SequenceRow): ReminderTrigger {
  return reminderTriggerSchema.parse(
    row.triggerKind === 'stage_entered'
      ? { kind: row.triggerKind, stage: row.triggerStage }
      : row.triggerKind === 'offer_deadline'
        ? { kind: row.triggerKind, daysBefore: row.triggerDaysBefore }
        : { kind: row.triggerKind },
  )
}
const toSequence = (row: SequenceRow): StoredSequence => ({
  id: row.id,
  name: row.name,
  trigger: triggerOf(row),
  steps: row.steps,
  isActive: row.isActive,
  version: row.version,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
})
const triggerColumns = (trigger: ReminderTrigger) => ({
  triggerKind: trigger.kind,
  triggerStage: trigger.kind === 'stage_entered' ? trigger.stage : null,
  triggerDaysBefore: trigger.kind === 'offer_deadline' ? trigger.daysBefore : null,
})

const liveSequence = (institutionId: string) =>
  and(
    eq(prospectReminderSequences.institutionId, institutionId),
    isNull(prospectReminderSequences.archivedAt),
  )

export interface SequenceQuery {
  page: number
  pageSize: number
  q?: string | undefined
  trigger?: ReminderTriggerKind | undefined
  status?: 'active' | 'inactive' | undefined
}

/** Diziler, en yeni önce; arama adda (Türkçe harf duyarsız). */
export async function listSequences(
  db: Database,
  institutionId: string,
  query: SequenceQuery,
): Promise<{ items: StoredSequence[]; total: number }> {
  const search = query.q === undefined ? undefined : foldSearch(query.q)
  const where = and(
    liveSequence(institutionId),
    search === undefined
      ? undefined
      : sql`strpos(${foldSql(prospectReminderSequences.name)}, ${search}) > 0`,
    query.trigger === undefined
      ? undefined
      : eq(prospectReminderSequences.triggerKind, query.trigger),
    query.status === undefined
      ? undefined
      : eq(prospectReminderSequences.isActive, query.status === 'active'),
  )
  const [totalRow] = await db
    .select({ total: count() })
    .from(prospectReminderSequences)
    .where(where)
  const rows = await db
    .select(SEQUENCE_COLUMNS)
    .from(prospectReminderSequences)
    .where(where)
    .orderBy(desc(prospectReminderSequences.createdAt), asc(prospectReminderSequences.id))
    .limit(query.pageSize)
    .offset((query.page - 1) * query.pageSize)
  return { items: rows.map(toSequence), total: totalRow?.total ?? 0 }
}

/** Planlamanın okuduğu bütün diziler (kurumda birkaç satır); kapalılar bekleyen adımı iptal ettirir. */
export async function loadSequences(
  db: Database,
  institutionId: string,
): Promise<StoredSequence[]> {
  const rows = await db
    .select(SEQUENCE_COLUMNS)
    .from(prospectReminderSequences)
    .where(liveSequence(institutionId))
  return rows.map(toSequence)
}

export async function findSequence(
  db: Database,
  institutionId: string,
  id: string,
): Promise<StoredSequence | null> {
  const [row] = await db
    .select(SEQUENCE_COLUMNS)
    .from(prospectReminderSequences)
    .where(and(liveSequence(institutionId), eq(prospectReminderSequences.id, id)))
    .limit(1)
  return row === undefined ? null : toSequence(row)
}

export async function insertSequence(
  tx: Database,
  institutionId: string,
  input: {
    id: string
    name: string
    trigger: ReminderTrigger
    steps: ReminderStep[]
    isActive: boolean
    createdByUserId: string
    now: Date
  },
): Promise<void> {
  await tx.insert(prospectReminderSequences).values({
    institutionId,
    id: input.id,
    name: input.name,
    ...triggerColumns(input.trigger),
    steps: input.steps,
    isActive: input.isActive,
    createdByUserId: input.createdByUserId,
    createdAt: input.now,
    updatedAt: input.now,
  })
}

/** Kısmi düzeltme; sürüm tutmazsa `false` (409). */
export async function updateSequence(
  tx: Database,
  institutionId: string,
  input: {
    id: string
    expectedVersion: number
    now: Date
    changes: {
      name?: string | undefined
      trigger?: ReminderTrigger | undefined
      steps?: ReminderStep[] | undefined
      isActive?: boolean | undefined
    }
  },
): Promise<boolean> {
  const { name, trigger, steps, isActive } = input.changes
  const rows = await tx
    .update(prospectReminderSequences)
    .set({
      ...(name === undefined ? {} : { name }),
      ...(trigger === undefined ? {} : triggerColumns(trigger)),
      ...(steps === undefined ? {} : { steps }),
      ...(isActive === undefined ? {} : { isActive }),
      updatedAt: input.now,
      version: sql`${prospectReminderSequences.version} + 1`,
    })
    .where(
      and(
        liveSequence(institutionId),
        eq(prospectReminderSequences.id, input.id),
        eq(prospectReminderSequences.version, input.expectedVersion),
      ),
    )
    .returning({ id: prospectReminderSequences.id })
  return rows.length === 1
}

// --- Adımlar ------------------------------------------------------------------------------

export type StoredReminder = {
  id: string
  sequenceId: string
  sequenceName: string
  prospectId: string
  triggerKind: ReminderTriggerKind
  triggerKey: string
  stepIndex: number
  channel: ReminderChannel
  category: ReminderCategory
  template: string
  referenceAt: string
  scheduledAt: string
  status: ReminderStatus
  skipReason: ReminderSkipReason | null
  cancelReason: ReminderCancelReason | null
  sentAt: string | null
  cancelledAt: string | null
  version: number
}

const iso = (value: Date | null) => value?.toISOString() ?? null
const REMINDER_COLUMNS = {
  id: prospectReminders.id,
  sequenceId: prospectReminders.sequenceId,
  sequenceName: prospectReminderSequences.name,
  prospectId: prospectReminders.prospectId,
  triggerKind: prospectReminders.triggerKind,
  triggerKey: prospectReminders.triggerKey,
  stepIndex: prospectReminders.stepIndex,
  channel: prospectReminders.channel,
  category: prospectReminders.category,
  template: prospectReminders.template,
  referenceAt: prospectReminders.referenceAt,
  scheduledAt: prospectReminders.scheduledAt,
  status: prospectReminders.status,
  skipReason: prospectReminders.skipReason,
  cancelReason: prospectReminders.cancelReason,
  sentAt: prospectReminders.sentAt,
  cancelledAt: prospectReminders.cancelledAt,
  version: prospectReminders.version,
}
type ReminderRow = Omit<
  StoredReminder,
  'referenceAt' | 'scheduledAt' | 'sentAt' | 'cancelledAt'
> & { referenceAt: Date; scheduledAt: Date; sentAt: Date | null; cancelledAt: Date | null }
const toReminder = (row: ReminderRow): StoredReminder => ({
  ...row,
  referenceAt: row.referenceAt.toISOString(),
  scheduledAt: row.scheduledAt.toISOString(),
  sentAt: iso(row.sentAt),
  cancelledAt: iso(row.cancelledAt),
})

const ofReminders = (institutionId: string) =>
  and(eq(prospectReminders.institutionId, institutionId), isNull(prospectReminders.archivedAt))

function selectReminders(db: Database) {
  return db
    .select(REMINDER_COLUMNS)
    .from(prospectReminders)
    .innerJoin(
      prospectReminderSequences,
      and(
        eq(prospectReminderSequences.institutionId, prospectReminders.institutionId),
        eq(prospectReminderSequences.id, prospectReminders.sequenceId),
      ),
    )
}

/** Adayın bütün adımları, plan anına göre eskiden yeniye. */
export async function loadProspectReminders(
  db: Database,
  institutionId: string,
  prospectId: string,
): Promise<StoredReminder[]> {
  const rows = await selectReminders(db)
    .where(and(ofReminders(institutionId), eq(prospectReminders.prospectId, prospectId)))
    .orderBy(asc(prospectReminders.scheduledAt), asc(prospectReminders.stepIndex))
  return rows.map(toReminder)
}

export async function findReminder(
  db: Database,
  institutionId: string,
  prospectId: string,
  id: string,
): Promise<StoredReminder | null> {
  const [row] = await selectReminders(db)
    .where(
      and(
        ofReminders(institutionId),
        eq(prospectReminders.prospectId, prospectId),
        eq(prospectReminders.id, id),
      ),
    )
    .limit(1)
  return row === undefined ? null : toReminder(row)
}

/** Yeni adımlar; aynı (dizi, aday, olay, adım) varsa sessizce atlanır (eşzamanlı ikinci plan). */
export async function insertReminders(
  tx: Database,
  institutionId: string,
  prospectId: string,
  rows: readonly (NewReminder & { id: string })[],
  now: Date,
): Promise<number> {
  if (rows.length === 0) return 0
  const inserted = await tx
    .insert(prospectReminders)
    .values(
      rows.map((row) => ({
        institutionId,
        prospectId,
        id: row.id,
        sequenceId: row.sequenceId,
        triggerKind: row.triggerKind,
        triggerKey: row.triggerKey,
        stepIndex: row.stepIndex,
        channel: row.channel,
        category: row.category,
        template: row.template,
        referenceAt: new Date(row.referenceAt),
        scheduledAt: new Date(row.scheduledAt),
        status: row.status,
        skipReason: row.skipReason,
        createdAt: now,
        updatedAt: now,
      })),
    )
    .onConflictDoNothing()
    .returning({ id: prospectReminders.id })
  return inserted.length
}

/**
 * Planlanmış adımları iptal eder; yalnız hâlâ `scheduled` olanlar değişir. `expectedVersion`
 * verilirse (elle iptal) tek satır o sürümde olmalıdır. Değişen satır sayısını döner.
 */
export async function cancelReminders(
  tx: Database,
  institutionId: string,
  input: {
    ids: readonly string[]
    reason: ReminderCancelReason
    now: Date
    byUserId?: string
    expectedVersion?: number
  },
): Promise<number> {
  if (input.ids.length === 0) return 0
  const rows = await tx
    .update(prospectReminders)
    .set({
      status: 'cancelled',
      cancelReason: input.reason,
      cancelledAt: input.now,
      cancelledByUserId: input.byUserId ?? null,
      updatedAt: input.now,
      version: sql`${prospectReminders.version} + 1`,
    })
    .where(
      and(
        ofReminders(institutionId),
        inArray(prospectReminders.id, [...input.ids]),
        eq(prospectReminders.status, 'scheduled'),
        input.expectedVersion === undefined
          ? undefined
          : eq(prospectReminders.version, input.expectedVersion),
      ),
    )
    .returning({ id: prospectReminders.id })
  return rows.length
}

/** Dizinin bütün planlanmış adımları (kapatma ya da tetikleyici değişikliği). */
export async function cancelSequenceReminders(
  tx: Database,
  institutionId: string,
  input: { sequenceId: string; reason: ReminderCancelReason; now: Date },
): Promise<number> {
  const rows = await tx
    .update(prospectReminders)
    .set({
      status: 'cancelled',
      cancelReason: input.reason,
      cancelledAt: input.now,
      updatedAt: input.now,
      version: sql`${prospectReminders.version} + 1`,
    })
    .where(
      and(
        ofReminders(institutionId),
        eq(prospectReminders.sequenceId, input.sequenceId),
        eq(prospectReminders.status, 'scheduled'),
      ),
    )
    .returning({ id: prospectReminders.id })
  return rows.length
}

/** Zamanı gelmiş planlanmış adımların adayları (`due_idx`), en eski önce. */
export async function dueReminderProspects(
  db: Database,
  institutionId: string,
  now: Date,
  limit: number,
): Promise<string[]> {
  const rows = await db
    .select({ prospectId: prospectReminders.prospectId })
    .from(prospectReminders)
    .where(
      and(
        ofReminders(institutionId),
        eq(prospectReminders.status, 'scheduled'),
        lte(prospectReminders.scheduledAt, now),
      ),
    )
    .orderBy(asc(prospectReminders.scheduledAt))
    .limit(limit)
  return [...new Set(rows.map((row) => row.prospectId))]
}

/** Gönderim sonucu; yalnız hâlâ planlanmış satır değişir. */
export async function markReminder(
  tx: Database,
  institutionId: string,
  input: { id: string; now: Date } & (
    { status: 'sent' } | { status: 'skipped'; skipReason: ReminderSkipReason }
  ),
): Promise<boolean> {
  const rows = await tx
    .update(prospectReminders)
    .set({
      status: input.status,
      ...(input.status === 'sent' ? { sentAt: input.now } : { skipReason: input.skipReason }),
      updatedAt: input.now,
      version: sql`${prospectReminders.version} + 1`,
    })
    .where(
      and(
        ofReminders(institutionId),
        eq(prospectReminders.id, input.id),
        eq(prospectReminders.status, 'scheduled'),
      ),
    )
    .returning({ id: prospectReminders.id })
  return rows.length === 1
}

// --- Burs teklifi bağı --------------------------------------------------------------------

/** Adaya bağlı sınav sonuçlarının arşivlenmemiş teklifleri (DOM-FIN-168). */
export async function loadProspectOffers(
  db: Database,
  institutionId: string,
  prospectId: string,
): Promise<ReminderOffer[]> {
  return db
    .select({
      id: scholarshipOffers.id,
      status: scholarshipOffers.status,
      validUntilDate: scholarshipOffers.validUntilDate,
      sentDate: scholarshipOffers.sentDate,
    })
    .from(scholarshipOffers)
    .innerJoin(
      scholarshipExamResults,
      and(
        eq(scholarshipExamResults.institutionId, scholarshipOffers.institutionId),
        eq(scholarshipExamResults.id, scholarshipOffers.resultId),
      ),
    )
    .where(
      and(
        eq(scholarshipOffers.institutionId, institutionId),
        isNull(scholarshipOffers.archivedAt),
        isNull(scholarshipExamResults.archivedAt),
        eq(scholarshipExamResults.subjectKind, 'prospect'),
        eq(scholarshipExamResults.subjectId, prospectId),
      ),
    )
}

/** Sınav sonucu bir adaya bağlıysa adayın kimliği; değilse `null`. */
export async function resultProspectId(
  db: Database,
  institutionId: string,
  resultId: string,
): Promise<string | null> {
  const [row] = await db
    .select({ subjectId: scholarshipExamResults.subjectId })
    .from(scholarshipExamResults)
    .where(
      and(
        eq(scholarshipExamResults.institutionId, institutionId),
        eq(scholarshipExamResults.id, resultId),
        eq(scholarshipExamResults.subjectKind, 'prospect'),
      ),
    )
    .limit(1)
  return row?.subjectId ?? null
}
