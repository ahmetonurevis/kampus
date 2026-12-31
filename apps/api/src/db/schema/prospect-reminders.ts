import { sql } from 'drizzle-orm'
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'

import {
  REMINDER_CANCEL_REASONS,
  REMINDER_CATEGORIES,
  REMINDER_CHANNELS,
  REMINDER_NAME_MAX,
  REMINDER_OFFER_DAYS_MAX,
  REMINDER_SKIP_REASONS,
  REMINDER_STAGES,
  REMINDER_STATUSES,
  REMINDER_STEP_LIMIT,
  REMINDER_TRIGGER_KINDS,
  type ReminderCancelReason,
  type ReminderCategory,
  type ReminderChannel,
  type ReminderSkipReason,
  type ReminderStatus,
  type ReminderStep,
  type ReminderTriggerKind,
} from '@kampus/school-core/lib/prospect-reminders.ts'

import { institutions } from './auth.ts'
import { oneOf, requiredColumns } from './columns.ts'

const n = (value: number) => sql.raw(String(value))
// Aşama adları Türkçe ve boşluklu olduğundan `oneOf` (yalnız [A-Za-z0-9_+-]) kullanılamaz; değerler
// koddaki sabit sözlüktür, kullanıcı girdisi değildir.
const stageList = sql.raw(REMINDER_STAGES.map((stage) => `'${stage}'`).join(', '))

/**
 * Aday hatırlatma dizisi (docs/domain/kayit-ve-crm.md DOM-KAY-048; ON-138; K-568…K-570).
 * Tetikleyici kolonlardadır; adımlar core `reminderStepSchema` ile doğrulanmış sıralı JSON dizisidir
 * (en çok 5). Dizi silinmez; kapatılır (`is_active`).
 */
export const prospectReminderSequences = pgTable(
  'prospect_reminder_sequences',
  {
    institutionId: text('institution_id')
      .notNull()
      .references(() => institutions.id),
    id: uuid('id').notNull(),
    name: text('name').notNull(),
    triggerKind: text('trigger_kind').$type<ReminderTriggerKind>().notNull(),
    triggerStage: text('trigger_stage'),
    triggerDaysBefore: integer('trigger_days_before'),
    steps: jsonb('steps').$type<ReminderStep[]>().notNull(),
    isActive: boolean('is_active').notNull().default(true),
    createdByUserId: text('created_by_user_id').notNull(),
    ...requiredColumns(),
  },
  (table) => [
    primaryKey({
      name: 'prospect_reminder_sequences_pkey',
      columns: [table.institutionId, table.id],
    }),
    check(
      'prospect_reminder_sequences_name_check',
      sql`char_length(${table.name}) between 2 and ${n(REMINDER_NAME_MAX)}`,
    ),
    check(
      'prospect_reminder_sequences_trigger_kind_check',
      oneOf(table.triggerKind, REMINDER_TRIGGER_KINDS),
    ),
    check(
      'prospect_reminder_sequences_trigger_stage_check',
      sql`(${table.triggerKind} = 'stage_entered') = (${table.triggerStage} is not null) and (${table.triggerStage} is null or ${table.triggerStage} in (${stageList}))`,
    ),
    check(
      'prospect_reminder_sequences_trigger_days_check',
      sql`(${table.triggerKind} = 'offer_deadline') = (${table.triggerDaysBefore} is not null) and (${table.triggerDaysBefore} is null or ${table.triggerDaysBefore} between 1 and ${n(REMINDER_OFFER_DAYS_MAX)})`,
    ),
    check(
      'prospect_reminder_sequences_steps_check',
      sql`jsonb_typeof(${table.steps}) = 'array' and jsonb_array_length(${table.steps}) between 1 and ${n(REMINDER_STEP_LIMIT)}`,
    ),
  ],
)

/**
 * Planlanmış, gönderilmiş, atlanmış ya da iptal edilmiş tek hatırlatma adımı. Aday `records`
 * koleksiyonunda olduğundan aday kimliği yabancı anahtar değildir. Aynı dizi, olay ve adım için
 * tek satır vardır (`prospect_reminders_occurrence_key`): aynı tetikleyici mükerrer plan üretmez.
 */
export const prospectReminders = pgTable(
  'prospect_reminders',
  {
    institutionId: text('institution_id')
      .notNull()
      .references(() => institutions.id),
    id: uuid('id').notNull(),
    sequenceId: uuid('sequence_id').notNull(),
    prospectId: text('prospect_id').notNull(),
    triggerKind: text('trigger_kind').$type<ReminderTriggerKind>().notNull(),
    triggerKey: text('trigger_key').notNull(),
    stepIndex: integer('step_index').notNull(),
    channel: text('channel').$type<ReminderChannel>().notNull(),
    category: text('category').$type<ReminderCategory>().notNull(),
    template: text('template').notNull(),
    referenceAt: timestamp('reference_at', { withTimezone: true }).notNull(),
    scheduledAt: timestamp('scheduled_at', { withTimezone: true }).notNull(),
    status: text('status').$type<ReminderStatus>().notNull(),
    skipReason: text('skip_reason').$type<ReminderSkipReason>(),
    cancelReason: text('cancel_reason').$type<ReminderCancelReason>(),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancelledByUserId: text('cancelled_by_user_id'),
    ...requiredColumns(),
  },
  (table) => [
    primaryKey({ name: 'prospect_reminders_pkey', columns: [table.institutionId, table.id] }),
    foreignKey({
      name: 'prospect_reminders_sequence_fkey',
      columns: [table.institutionId, table.sequenceId],
      foreignColumns: [prospectReminderSequences.institutionId, prospectReminderSequences.id],
    }),
    check(
      'prospect_reminders_trigger_kind_check',
      oneOf(table.triggerKind, REMINDER_TRIGGER_KINDS),
    ),
    check(
      'prospect_reminders_step_index_check',
      sql`${table.stepIndex} between 0 and ${n(REMINDER_STEP_LIMIT - 1)}`,
    ),
    check('prospect_reminders_channel_check', oneOf(table.channel, REMINDER_CHANNELS)),
    check('prospect_reminders_category_check', oneOf(table.category, REMINDER_CATEGORIES)),
    check('prospect_reminders_status_check', oneOf(table.status, REMINDER_STATUSES)),
    check(
      'prospect_reminders_skip_check',
      sql`(${table.status} = 'skipped') = (${table.skipReason} is not null) and (${table.skipReason} is null or ${oneOf(table.skipReason, REMINDER_SKIP_REASONS)})`,
    ),
    check(
      'prospect_reminders_cancel_check',
      sql`(${table.status} = 'cancelled') = (${table.cancelReason} is not null and ${table.cancelledAt} is not null) and (${table.cancelReason} is null or ${oneOf(table.cancelReason, REMINDER_CANCEL_REASONS)})`,
    ),
    check(
      'prospect_reminders_sent_check',
      sql`(${table.status} = 'sent') = (${table.sentAt} is not null)`,
    ),
    // Dizinin yabancı anahtarını da karşılar (ilk iki kolon).
    uniqueIndex('prospect_reminders_occurrence_key').on(
      table.institutionId,
      table.sequenceId,
      table.prospectId,
      table.triggerKey,
      table.stepIndex,
    ),
    index('prospect_reminders_prospect_idx').on(table.institutionId, table.prospectId),
    // Saatlik gönderim taraması yalnız planlanmış satırları okur.
    index('prospect_reminders_due_idx')
      .on(table.institutionId, table.scheduledAt)
      .where(sql`${table.status} = 'scheduled'`),
  ],
)
