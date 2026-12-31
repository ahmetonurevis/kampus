import { sql } from 'drizzle-orm'
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'

import {
  SCHOLARSHIP_APPLICATION_STATUSES,
  SCHOLARSHIP_GRADE_MAX,
  SCHOLARSHIP_GRADE_MIN,
  SCHOLARSHIP_SESSION_CAPACITY_MAX,
  SCHOLARSHIP_SESSION_CAPACITY_MIN,
  type ScholarshipApplicationStatus,
} from '@kampus/school-core/lib/prospect-scholarship-exams.ts'

import { institutions } from './auth.ts'
import { oneOf, requiredColumns } from './columns.ts'
import { schoolCalendarEvents } from './finance-school-calendar.ts'

const n = (value: number) => sql.raw(String(value))

/**
 * Bursluluk sınavı (docs/domain/kayit-ve-crm.md DOM-KAY-047; ON-136; K-565…K-567): ad ve burs
 * eğitim yılı. Oturumlar `scholarship_exam_sessions`'tadır. Silme yoktur.
 */
export const scholarshipExams = pgTable(
  'scholarship_exams',
  {
    institutionId: text('institution_id')
      .notNull()
      .references(() => institutions.id),
    id: uuid('id').notNull(),
    name: text('name').notNull(),
    academicYear: integer('academic_year').notNull(),
    // kvkk: K
    createdByUserId: text('created_by_user_id').notNull(),
    ...requiredColumns(),
  },
  (table) => [
    primaryKey({ name: 'scholarship_exams_pkey', columns: [table.institutionId, table.id] }),
    index('scholarship_exams_year_idx').on(table.institutionId, table.academicYear),
  ],
)

/**
 * Sınav oturumu: gün, saat, yer/salon ve durum bağlı okul takvimi etkinliğindedir (DOM-FIN-163;
 * K-566); bu tablo kontenjanı, başvurulabilir sınıf düzeylerini ve son başvuru gününü ekler.
 */
export const scholarshipExamSessions = pgTable(
  'scholarship_exam_sessions',
  {
    institutionId: text('institution_id')
      .notNull()
      .references(() => institutions.id),
    id: uuid('id').notNull(),
    examId: uuid('exam_id').notNull(),
    calendarEventId: uuid('calendar_event_id').notNull(),
    capacity: integer('capacity').notNull(),
    gradeLevels: integer('grade_levels').array().notNull(),
    applicationDeadline: date('application_deadline').notNull(),
    // kvkk: K
    createdByUserId: text('created_by_user_id').notNull(),
    ...requiredColumns(),
  },
  (table) => [
    primaryKey({
      name: 'scholarship_exam_sessions_pkey',
      columns: [table.institutionId, table.id],
    }),
    foreignKey({
      name: 'scholarship_exam_sessions_exam_fkey',
      columns: [table.institutionId, table.examId],
      foreignColumns: [scholarshipExams.institutionId, scholarshipExams.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'scholarship_exam_sessions_calendar_event_fkey',
      columns: [table.institutionId, table.calendarEventId],
      foreignColumns: [schoolCalendarEvents.institutionId, schoolCalendarEvents.id],
    }).onDelete('restrict'),
    uniqueIndex('scholarship_exam_sessions_calendar_event_key').on(
      table.institutionId,
      table.calendarEventId,
    ),
    index('scholarship_exam_sessions_exam_idx').on(table.institutionId, table.examId),
    check(
      'scholarship_exam_sessions_capacity_check',
      sql`${table.capacity} between ${n(SCHOLARSHIP_SESSION_CAPACITY_MIN)} and ${n(SCHOLARSHIP_SESSION_CAPACITY_MAX)}`,
    ),
    check(
      'scholarship_exam_sessions_grades_check',
      sql`cardinality(${table.gradeLevels}) between 1 and ${n(SCHOLARSHIP_GRADE_MAX)}
        and ${n(SCHOLARSHIP_GRADE_MIN)} <= all(${table.gradeLevels})
        and ${n(SCHOLARSHIP_GRADE_MAX)} >= all(${table.gradeLevels})`,
    ),
  ],
)

/**
 * Bursluluk sınavı başvurusu (DOM-KAY-047). Mevcut aday yalnız kimliğiyle (`prospect_id`, `records`
 * adayı; yabancı anahtar yok) bağlanır, iletişim verisi kopyalanmaz; yeni başvurucuda öğrenci ve
 * veli adı, veli telefonu, isteğe bağlı e-posta, gösterilen aydınlatma sürümü ve kanal bazında
 * ticari ileti izni (varsayılan kapalı) burada tutulur. Başvuru numarası kurumda sıralı ve
 * tekildir; aynı öğrenci (`applicant_key`) bir sınavda iptal edilmemiş tek başvuru taşır (K-565).
 */
export const scholarshipExamApplications = pgTable(
  'scholarship_exam_applications',
  {
    institutionId: text('institution_id')
      .notNull()
      .references(() => institutions.id),
    id: uuid('id').notNull(),
    examId: uuid('exam_id').notNull(),
    sessionId: uuid('session_id').notNull(),
    applicationNo: integer('application_no').notNull(),
    prospectId: text('prospect_id'),
    // kvkk: K
    applicantKey: text('applicant_key').notNull(),
    gradeLevel: integer('grade_level').notNull(),
    // kvkk: K
    studentName: text('student_name'),
    // kvkk: K
    guardianName: text('guardian_name'),
    // kvkk: K
    guardianPhone: text('guardian_phone'),
    // kvkk: K
    guardianEmail: text('guardian_email'),
    privacyNoticeVersion: text('privacy_notice_version'),
    privacyNoticeShownAt: timestamp('privacy_notice_shown_at', { withTimezone: true }),
    marketingSms: boolean('marketing_sms').notNull().default(false),
    marketingEmail: boolean('marketing_email').notNull().default(false),
    marketingCall: boolean('marketing_call').notNull().default(false),
    status: text('status').$type<ScholarshipApplicationStatus>().notNull().default('active'),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    // kvkk: K
    createdByUserId: text('created_by_user_id').notNull(),
    ...requiredColumns(),
  },
  (table) => [
    primaryKey({
      name: 'scholarship_exam_applications_pkey',
      columns: [table.institutionId, table.id],
    }),
    // Oturumun aynı sınavdan olması servis kuralıdır (core `planScholarshipApplication`).
    foreignKey({
      name: 'scholarship_exam_applications_exam_fkey',
      columns: [table.institutionId, table.examId],
      foreignColumns: [scholarshipExams.institutionId, scholarshipExams.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'scholarship_exam_applications_session_fkey',
      columns: [table.institutionId, table.sessionId],
      foreignColumns: [scholarshipExamSessions.institutionId, scholarshipExamSessions.id],
    }).onDelete('restrict'),
    check(
      'scholarship_exam_applications_status_check',
      oneOf(table.status, SCHOLARSHIP_APPLICATION_STATUSES),
    ),
    check(
      'scholarship_exam_applications_grade_check',
      sql`${table.gradeLevel} between ${n(SCHOLARSHIP_GRADE_MIN)} and ${n(SCHOLARSHIP_GRADE_MAX)}`,
    ),
    check('scholarship_exam_applications_no_check', sql`${table.applicationNo} >= 1`),
    // Yeni başvurucu kişi verisini ve aydınlatmayı taşır; mevcut adayın başvurusunda kişi verisi yok.
    check(
      'scholarship_exam_applications_person_check',
      sql`case when ${table.prospectId} is null
        then ${table.studentName} is not null and ${table.guardianName} is not null
          and ${table.guardianPhone} is not null and ${table.privacyNoticeVersion} is not null
        else ${table.studentName} is null and ${table.guardianName} is null
          and ${table.guardianPhone} is null and ${table.guardianEmail} is null
          and ${table.privacyNoticeVersion} is null
          and not (${table.marketingSms} or ${table.marketingEmail} or ${table.marketingCall})
        end`,
    ),
    check(
      'scholarship_exam_applications_notice_check',
      sql`(${table.privacyNoticeVersion} is null) = (${table.privacyNoticeShownAt} is null)`,
    ),
    check(
      'scholarship_exam_applications_cancelled_check',
      sql`(${table.status} = 'cancelled') = (${table.cancelledAt} is not null)`,
    ),
    uniqueIndex('scholarship_exam_applications_no_key').on(
      table.institutionId,
      table.applicationNo,
    ),
    uniqueIndex('scholarship_exam_applications_applicant_key')
      .on(table.institutionId, table.examId, table.applicantKey)
      .where(sql`${table.status} = 'active' and ${table.archivedAt} is null`),
    // Sınavın yabancı anahtarı ve başvuru numarası sıralı listesi.
    index('scholarship_exam_applications_exam_idx').on(
      table.institutionId,
      table.examId,
      table.applicationNo,
    ),
    // Oturumun yabancı anahtarı ve başvuru sayımı.
    index('scholarship_exam_applications_session_idx').on(table.institutionId, table.sessionId),
  ],
)
