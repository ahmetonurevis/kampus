import { sql } from 'drizzle-orm'
import {
  check,
  date,
  foreignKey,
  index,
  integer,
  numeric,
  pgTable,
  primaryKey,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'

import {
  SCHOLARSHIP_DECISION_CHANNELS,
  SCHOLARSHIP_OFFER_STATUSES,
  SCHOLARSHIP_RESULT_SOURCES,
  SCHOLARSHIP_RESULT_SUBJECT_KINDS,
  type ScholarshipDecisionChannel,
  type ScholarshipOfferStoredStatus,
  type ScholarshipResultSource,
  type ScholarshipResultSubjectKind,
} from '@kampus/school-core/lib/finance-scholarship-offers.ts'

import { institutions } from './auth.ts'
import { oneOf, requiredColumns } from './columns.ts'
import { scholarshipPrograms } from './finance-scholarships.ts'
import { scholarshipExamApplications } from './prospect-scholarship-exams.ts'

/**
 * Bursluluk sınavı sonucu ve burs teklifi (DOM-FIN-168; ON-137; K-562…K-564). Sonuç elle ya da
 * CSV'den girilir; `subject_*` kurumdaki aday ya da öğrenci kaydıdır (`records` kimliği, yabancı
 * anahtar değil). `application_id` ON-136 bursluluk başvurusudur (DOM-KAY-047, K-567): başvuru başına
 * tek sonuç; başvurusuz sonuç girişi aynen sürer. Teklifin
 * "süresi doldu" durumu saklanmaz, `valid_until_date` ve bugünden hesaplanır.
 */
export const scholarshipExamResults = pgTable(
  'scholarship_exam_results',
  {
    institutionId: text('institution_id')
      .notNull()
      .references(() => institutions.id),
    id: uuid('id').notNull(),
    academicYear: integer('academic_year').notNull(),
    examName: text('exam_name').notNull(),
    examDate: date('exam_date').notNull(),
    // kvkk: K
    candidateName: text('candidate_name').notNull(),
    score: numeric('score', { precision: 7, scale: 2, mode: 'number' }).notNull(),
    rank: integer('rank'),
    subjectKind: text('subject_kind').$type<ScholarshipResultSubjectKind>(),
    // kvkk: K
    subjectId: text('subject_id'),
    source: text('source').$type<ScholarshipResultSource>().notNull(),
    applicationId: uuid('application_id'),
    // kvkk: K
    recordedByUserId: text('recorded_by_user_id').notNull(),
    ...requiredColumns(),
  },
  (table) => [
    primaryKey({ name: 'scholarship_exam_results_pkey', columns: [table.institutionId, table.id] }),
    check(
      'scholarship_exam_results_subject_kind_check',
      sql`${table.subjectKind} is null or ${oneOf(table.subjectKind, SCHOLARSHIP_RESULT_SUBJECT_KINDS)}`,
    ),
    check(
      'scholarship_exam_results_subject_check',
      sql`(${table.subjectKind} is null) = (${table.subjectId} is null)`,
    ),
    check('scholarship_exam_results_source_check', oneOf(table.source, SCHOLARSHIP_RESULT_SOURCES)),
    check('scholarship_exam_results_score_check', sql`${table.score} >= 0`),
    check('scholarship_exam_results_rank_check', sql`${table.rank} is null or ${table.rank} >= 1`),
    index('scholarship_exam_results_year_idx').on(table.institutionId, table.academicYear),
    foreignKey({
      name: 'scholarship_exam_results_application_fkey',
      columns: [table.institutionId, table.applicationId],
      foreignColumns: [scholarshipExamApplications.institutionId, scholarshipExamApplications.id],
    }).onDelete('restrict'),
    // Başvuru başına tek sonuç; yabancı anahtarın indeksi de budur.
    uniqueIndex('scholarship_exam_results_application_key')
      .on(table.institutionId, table.applicationId)
      .where(sql`${table.applicationId} is not null and ${table.archivedAt} is null`),
  ],
)

export const scholarshipOffers = pgTable(
  'scholarship_offers',
  {
    institutionId: text('institution_id')
      .notNull()
      .references(() => institutions.id),
    id: uuid('id').notNull(),
    resultId: uuid('result_id').notNull(),
    programId: uuid('program_id').notNull(),
    suggestedProgramId: uuid('suggested_program_id'),
    // kvkk: K
    overrideReason: text('override_reason'),
    validUntilDate: date('valid_until_date').notNull(),
    status: text('status').$type<ScholarshipOfferStoredStatus>().notNull(),
    sentDate: date('sent_date'),
    decidedDate: date('decided_date'),
    decisionChannel: text('decision_channel').$type<ScholarshipDecisionChannel>(),
    // kvkk: K
    decidedByUserId: text('decided_by_user_id'),
    // kvkk: K
    createdByUserId: text('created_by_user_id').notNull(),
    ...requiredColumns(),
  },
  (table) => [
    primaryKey({ name: 'scholarship_offers_pkey', columns: [table.institutionId, table.id] }),
    foreignKey({
      name: 'scholarship_offers_result_fkey',
      columns: [table.institutionId, table.resultId],
      foreignColumns: [scholarshipExamResults.institutionId, scholarshipExamResults.id],
    }),
    foreignKey({
      name: 'scholarship_offers_program_fkey',
      columns: [table.institutionId, table.programId],
      foreignColumns: [scholarshipPrograms.institutionId, scholarshipPrograms.id],
    }),
    foreignKey({
      name: 'scholarship_offers_suggested_program_fkey',
      columns: [table.institutionId, table.suggestedProgramId],
      foreignColumns: [scholarshipPrograms.institutionId, scholarshipPrograms.id],
    }),
    check('scholarship_offers_status_check', oneOf(table.status, SCHOLARSHIP_OFFER_STATUSES)),
    check(
      'scholarship_offers_channel_check',
      sql`${table.decisionChannel} is null or ${oneOf(table.decisionChannel, SCHOLARSHIP_DECISION_CHANNELS)}`,
    ),
    check(
      'scholarship_offers_sent_check',
      sql`(${table.status} = 'draft') = (${table.sentDate} is null)`,
    ),
    check(
      'scholarship_offers_decision_check',
      sql`(${table.status} in ('accepted', 'rejected')) = (${table.decidedDate} is not null and ${table.decisionChannel} is not null and ${table.decidedByUserId} is not null)`,
    ),
    index('scholarship_offers_result_idx').on(table.institutionId, table.resultId),
    index('scholarship_offers_program_idx').on(table.institutionId, table.programId),
    index('scholarship_offers_suggested_program_idx').on(
      table.institutionId,
      table.suggestedProgramId,
    ),
  ],
)
