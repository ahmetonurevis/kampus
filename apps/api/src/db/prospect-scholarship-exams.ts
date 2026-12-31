import { and, asc, count, desc, eq, inArray, isNull, max, sql, type SQL } from 'drizzle-orm'

import type { SchoolEventStatus } from '@kampus/school-core/lib/finance-school-calendar.ts'
import type {
  PlannedScholarshipApplication,
  ResultApplication,
  ScholarshipApplicationStatus,
} from '@kampus/school-core/lib/prospect-scholarship-exams.ts'

import type { Database } from './client.ts'
import { scholarshipExamResults } from './schema/finance-scholarship-offers.ts'
import { schoolCalendarEvents } from './schema/finance-school-calendar.ts'
import {
  scholarshipExamApplications,
  scholarshipExamSessions,
  scholarshipExams,
} from './schema/prospect-scholarship-exams.ts'
import { records } from './schema/records.ts'
import { foldSql } from './text-search.ts'

/**
 * Bursluluk sınavı başvurusu deposu (DOM-KAY-047; ON-136). Kurum kapsamlıdır: ilk parametre
 * `institutionId`. Oturumun gün, saat, yer ve durumu bağlı takvim etkinliğinden okunur (K-566);
 * kural core `lib/prospect-scholarship-exams.ts`'tedir, depo yalnız okur ve yazar.
 */

const applicationsTable = scholarshipExamApplications
const sessions = scholarshipExamSessions

// --- Sınav ---------------------------------------------------------------------------------------

export interface StoredScholarshipExam {
  id: string
  name: string
  academicYear: number
  applicationCount: number
  createdAt: Date
  version: number
}

const EXAM_COLUMNS = {
  id: scholarshipExams.id,
  name: scholarshipExams.name,
  academicYear: scholarshipExams.academicYear,
  createdAt: scholarshipExams.createdAt,
  version: scholarshipExams.version,
  applicationCount: sql<number>`(select count(*)::int from ${applicationsTable} a
    where a.institution_id = ${scholarshipExams.institutionId} and a.exam_id = ${scholarshipExams.id}
      and a.archived_at is null and a.status = 'active')`,
}

const liveExam = (institutionId: string) =>
  and(eq(scholarshipExams.institutionId, institutionId), isNull(scholarshipExams.archivedAt))

export async function findScholarshipExam(
  db: Database,
  institutionId: string,
  id: string,
): Promise<StoredScholarshipExam | null> {
  const [row] = await db
    .select(EXAM_COLUMNS)
    .from(scholarshipExams)
    .where(and(liveExam(institutionId), eq(scholarshipExams.id, id)))
    .limit(1)
  return row ?? null
}

/** Sınavlar yeni eğitim yılı önce, sonra ada göre; `search` katlanmış sınav adında arar. */
export async function listScholarshipExams(
  db: Database,
  institutionId: string,
  query: {
    page: number
    pageSize: number
    search?: string | undefined
    academicYear?: number | undefined
  },
): Promise<{ items: StoredScholarshipExam[]; total: number }> {
  const where = and(
    liveExam(institutionId),
    query.academicYear === undefined
      ? undefined
      : eq(scholarshipExams.academicYear, query.academicYear),
    query.search === undefined
      ? undefined
      : sql`strpos(${foldSql(scholarshipExams.name)}, ${query.search}) > 0`,
  )
  const [totalRow] = await db.select({ total: count() }).from(scholarshipExams).where(where)
  const items = await db
    .select(EXAM_COLUMNS)
    .from(scholarshipExams)
    .where(where)
    .orderBy(
      desc(scholarshipExams.academicYear),
      asc(scholarshipExams.name),
      asc(scholarshipExams.id),
    )
    .limit(query.pageSize)
    .offset((query.page - 1) * query.pageSize)
  return { items, total: totalRow?.total ?? 0 }
}

export async function insertScholarshipExam(
  tx: Database,
  institutionId: string,
  input: { id: string; name: string; academicYear: number; createdByUserId: string; now: Date },
): Promise<void> {
  const { now, ...fields } = input
  await tx
    .insert(scholarshipExams)
    .values({ ...fields, institutionId, createdAt: now, updatedAt: now })
}

// --- Oturum --------------------------------------------------------------------------------------

export interface StoredScholarshipSession {
  id: string
  examId: string
  calendarEventId: string
  calendarVersion: number
  date: string
  startTime: string | null
  endTime: string | null
  location: string | null
  status: SchoolEventStatus
  cancelReason: string | null
  capacity: number
  gradeLevels: number[]
  applicationDeadline: string
  seated: number
  version: number
}

const SESSION_COLUMNS = {
  id: sessions.id,
  examId: sessions.examId,
  calendarEventId: sessions.calendarEventId,
  calendarVersion: schoolCalendarEvents.version,
  date: schoolCalendarEvents.startDate,
  startTime: schoolCalendarEvents.startTime,
  endTime: schoolCalendarEvents.endTime,
  location: schoolCalendarEvents.location,
  status: schoolCalendarEvents.status,
  cancelReason: schoolCalendarEvents.cancelReason,
  capacity: sessions.capacity,
  gradeLevels: sessions.gradeLevels,
  applicationDeadline: sessions.applicationDeadline,
  version: sessions.version,
  seated: sql<number>`(select count(*)::int from ${applicationsTable} a
    where a.institution_id = ${sessions.institutionId} and a.exam_id = ${sessions.examId}
      and a.session_id = ${sessions.id} and a.archived_at is null and a.status = 'active')`,
}

const sessionsJoined = (db: Database, institutionId: string, where: SQL | undefined) =>
  db
    .select(SESSION_COLUMNS)
    .from(sessions)
    .innerJoin(
      schoolCalendarEvents,
      and(
        eq(schoolCalendarEvents.institutionId, sessions.institutionId),
        eq(schoolCalendarEvents.id, sessions.calendarEventId),
      ),
    )
    .where(
      and(
        eq(sessions.institutionId, institutionId),
        isNull(sessions.archivedAt),
        isNull(schoolCalendarEvents.archivedAt),
        where,
      ),
    )

/** Sınavların oturumları; gün ve saat sırasıyla. */
export async function loadScholarshipSessions(
  db: Database,
  institutionId: string,
  examIds: readonly string[],
): Promise<StoredScholarshipSession[]> {
  if (examIds.length === 0) return []
  return sessionsJoined(db, institutionId, inArray(sessions.examId, [...new Set(examIds)])).orderBy(
    asc(schoolCalendarEvents.startDate),
    asc(schoolCalendarEvents.startTime),
    asc(sessions.id),
  )
}

export async function findScholarshipSession(
  db: Database,
  institutionId: string,
  id: string,
): Promise<StoredScholarshipSession | null> {
  const [row] = await sessionsJoined(db, institutionId, eq(sessions.id, id)).limit(1)
  return row ?? null
}

/** Oturumda etkin başvurusu olan sınıf düzeyleri (düzey çıkarma kuralı). */
export async function seatedGradeLevels(
  db: Database,
  institutionId: string,
  sessionId: string,
): Promise<number[]> {
  const rows = await db
    .selectDistinct({ grade: applicationsTable.gradeLevel })
    .from(applicationsTable)
    .where(
      and(
        eq(applicationsTable.institutionId, institutionId),
        eq(applicationsTable.sessionId, sessionId),
        eq(applicationsTable.status, 'active'),
        isNull(applicationsTable.archivedAt),
      ),
    )
  return rows.map((row) => row.grade)
}

export async function insertScholarshipSession(
  tx: Database,
  institutionId: string,
  input: {
    id: string
    examId: string
    calendarEventId: string
    capacity: number
    gradeLevels: number[]
    applicationDeadline: string
    createdByUserId: string
    now: Date
  },
): Promise<void> {
  const { now, ...fields } = input
  await tx.insert(sessions).values({ ...fields, institutionId, createdAt: now, updatedAt: now })
}

/** Oturum kurallarını sürüm koşuluyla değiştirir; tutmazsa `false` (409). */
export async function updateScholarshipSession(
  tx: Database,
  institutionId: string,
  input: {
    id: string
    expectedVersion: number
    values: { capacity: number; gradeLevels: number[]; applicationDeadline: string }
    now: Date
  },
): Promise<boolean> {
  const rows = await tx
    .update(sessions)
    .set({ ...input.values, updatedAt: input.now, version: input.expectedVersion + 1 })
    .where(
      and(
        eq(sessions.institutionId, institutionId),
        isNull(sessions.archivedAt),
        eq(sessions.id, input.id),
        eq(sessions.version, input.expectedVersion),
      ),
    )
    .returning({ id: sessions.id })
  return rows.length === 1
}

// --- Başvuru -------------------------------------------------------------------------------------

/** Adayın kartı; başvuru kişi verisini kopyalamaz, okumada çözülür. */
const prospectJoin = and(
  eq(records.institutionId, applicationsTable.institutionId),
  eq(records.collection, 'prospects'),
  eq(records.id, applicationsTable.prospectId),
)
const resultJoin = and(
  eq(scholarshipExamResults.institutionId, applicationsTable.institutionId),
  eq(scholarshipExamResults.applicationId, applicationsTable.id),
  isNull(scholarshipExamResults.archivedAt),
)
const studentName = sql<
  string | null
>`coalesce(${applicationsTable.studentName}, ${records.data} ->> 'name')`

const APPLICATION_COLUMNS = {
  id: applicationsTable.id,
  examId: applicationsTable.examId,
  sessionId: applicationsTable.sessionId,
  applicationNo: applicationsTable.applicationNo,
  prospectId: applicationsTable.prospectId,
  gradeLevel: applicationsTable.gradeLevel,
  studentName,
  guardianName: sql<
    string | null
  >`coalesce(${applicationsTable.guardianName}, ${records.data} ->> 'guardianName')`,
  guardianPhone: sql<
    string | null
  >`coalesce(${applicationsTable.guardianPhone}, ${records.data} ->> 'phone')`,
  guardianEmail: sql<
    string | null
  >`coalesce(${applicationsTable.guardianEmail}, nullif(${records.data} ->> 'email', ''))`,
  privacyNoticeVersion: applicationsTable.privacyNoticeVersion,
  marketingSms: applicationsTable.marketingSms,
  marketingEmail: applicationsTable.marketingEmail,
  marketingCall: applicationsTable.marketingCall,
  status: applicationsTable.status,
  cancelledAt: applicationsTable.cancelledAt,
  createdAt: applicationsTable.createdAt,
  version: applicationsTable.version,
  resultId: scholarshipExamResults.id,
}

export interface StoredScholarshipApplication {
  id: string
  examId: string
  sessionId: string
  applicationNo: number
  prospectId: string | null
  gradeLevel: number
  studentName: string | null
  guardianName: string | null
  guardianPhone: string | null
  guardianEmail: string | null
  privacyNoticeVersion: string | null
  marketingSms: boolean
  marketingEmail: boolean
  marketingCall: boolean
  status: ScholarshipApplicationStatus
  cancelledAt: Date | null
  createdAt: Date
  version: number
  resultId: string | null
}

const applicationsJoined = (db: Database) =>
  db
    .select(APPLICATION_COLUMNS)
    .from(applicationsTable)
    .leftJoin(records, prospectJoin)
    .leftJoin(scholarshipExamResults, resultJoin)

const liveApplication = (institutionId: string, examId: string) =>
  and(
    eq(applicationsTable.institutionId, institutionId),
    eq(applicationsTable.examId, examId),
    isNull(applicationsTable.archivedAt),
  )

export async function findScholarshipApplication(
  db: Database,
  institutionId: string,
  examId: string,
  id: string,
): Promise<StoredScholarshipApplication | null> {
  const [row] = await applicationsJoined(db)
    .where(and(liveApplication(institutionId, examId), eq(applicationsTable.id, id)))
    .limit(1)
  return row ?? null
}

export interface ScholarshipApplicationQuery {
  page: number
  pageSize: number
  /** Katlanmış arama metni: öğrenci, veli adı, telefon ya da başvuru numarası. */
  search?: string | undefined
  status?: ScholarshipApplicationStatus | undefined
  sessionId?: string | undefined
  /** Sonuç girişi seçicisi: sonucu girilmemiş başvurular. */
  withoutResult?: boolean | undefined
}

/** Sınavın başvuruları, başvuru numarası sırasıyla. */
export async function listScholarshipApplications(
  db: Database,
  institutionId: string,
  examId: string,
  query: ScholarshipApplicationQuery,
): Promise<{ items: StoredScholarshipApplication[]; total: number }> {
  const where = and(
    liveApplication(institutionId, examId),
    query.status === undefined ? undefined : eq(applicationsTable.status, query.status),
    query.sessionId === undefined ? undefined : eq(applicationsTable.sessionId, query.sessionId),
    query.withoutResult === true ? isNull(scholarshipExamResults.id) : undefined,
    query.search === undefined
      ? undefined
      : sql`(strpos(${foldSql(studentName)}, ${query.search}) > 0
          or strpos(${foldSql(sql`coalesce(${applicationsTable.guardianName}, ${records.data} ->> 'guardianName', '')`)}, ${query.search}) > 0
          or strpos(coalesce(${applicationsTable.guardianPhone}, ${records.data} ->> 'phone', ''), ${query.search}) > 0
          or ${applicationsTable.applicationNo}::text = ${query.search})`,
  )
  const [totalRow] = await db
    .select({ total: count() })
    .from(applicationsTable)
    .leftJoin(records, prospectJoin)
    .leftJoin(scholarshipExamResults, resultJoin)
    .where(where)
  const items = await applicationsJoined(db)
    .where(where)
    .orderBy(asc(applicationsTable.applicationNo))
    .limit(query.pageSize)
    .offset((query.page - 1) * query.pageSize)
  return { items, total: totalRow?.total ?? 0 }
}

/** Aynı öğrencinin bu sınavda etkin başvurusu var mı (K-565). */
export async function hasActiveApplication(
  db: Database,
  institutionId: string,
  examId: string,
  applicantKey: string,
): Promise<boolean> {
  const [row] = await db
    .select({ id: applicationsTable.id })
    .from(applicationsTable)
    .where(
      and(
        liveApplication(institutionId, examId),
        eq(applicationsTable.status, 'active'),
        eq(applicationsTable.applicantKey, applicantKey),
      ),
    )
    .limit(1)
  return row !== undefined
}

/** Kurumun sıradaki başvuru numarası; kurum kilidi altında okunur, tekil indeks ikinci güvencedir. */
async function nextApplicationNo(db: Database, institutionId: string): Promise<number> {
  const [row] = await db
    .select({ last: max(applicationsTable.applicationNo) })
    .from(applicationsTable)
    .where(eq(applicationsTable.institutionId, institutionId))
  return (row?.last ?? 0) + 1
}

export async function insertScholarshipApplication(
  tx: Database,
  institutionId: string,
  input: {
    id: string
    examId: string
    values: PlannedScholarshipApplication
    userId: string
    now: Date
  },
): Promise<void> {
  const { values } = input
  const person =
    values.kind === 'prospect'
      ? { prospectId: values.prospectId }
      : {
          studentName: values.studentName,
          guardianName: values.guardianName,
          guardianPhone: values.guardianPhone,
          guardianEmail: values.guardianEmail,
          privacyNoticeVersion: values.privacyNoticeVersion,
          privacyNoticeShownAt: input.now,
          marketingSms: values.marketingSms,
          marketingEmail: values.marketingEmail,
          marketingCall: values.marketingCall,
        }
  await tx.insert(applicationsTable).values({
    institutionId,
    id: input.id,
    examId: input.examId,
    sessionId: values.sessionId,
    applicationNo: await nextApplicationNo(tx, institutionId),
    applicantKey: values.applicantKey,
    gradeLevel: values.gradeLevel,
    ...person,
    createdByUserId: input.userId,
    createdAt: input.now,
    updatedAt: input.now,
  })
}

/** Başvurunun oturumunu ya da durumunu sürüm koşuluyla değiştirir; tutmazsa `false` (409). */
export async function updateScholarshipApplication(
  tx: Database,
  institutionId: string,
  input: {
    examId: string
    id: string
    expectedVersion: number
    changes: { sessionId: string } | { status: 'cancelled'; cancelledAt: Date }
    now: Date
  },
): Promise<boolean> {
  const rows = await tx
    .update(applicationsTable)
    .set({ ...input.changes, updatedAt: input.now, version: input.expectedVersion + 1 })
    .where(
      and(
        liveApplication(institutionId, input.examId),
        eq(applicationsTable.id, input.id),
        eq(applicationsTable.version, input.expectedVersion),
      ),
    )
    .returning({ id: applicationsTable.id })
  return rows.length === 1
}

// --- Sonuç bağı (ON-137) -------------------------------------------------------------------------

/**
 * Sonuca bağlanacak başvurular (K-567): kimlikle (elle giriş) ya da başvuru numarasıyla (CSV).
 * Ad aday kartından çözülür; arşivlenmiş adayın adı da okunur. Başka kurumun başvurusu dönmez.
 */
export async function findResultApplications(
  db: Database,
  institutionId: string,
  by: { ids: readonly string[] } | { numbers: readonly number[] },
): Promise<ResultApplication[]> {
  const keys = 'ids' in by ? by.ids : by.numbers
  if (keys.length === 0) return []
  return db
    .select({
      id: applicationsTable.id,
      applicationNo: applicationsTable.applicationNo,
      academicYear: scholarshipExams.academicYear,
      status: applicationsTable.status,
      prospectId: applicationsTable.prospectId,
      studentName,
      hasResult: sql<boolean>`${scholarshipExamResults.id} is not null`,
    })
    .from(applicationsTable)
    .innerJoin(
      scholarshipExams,
      and(
        eq(scholarshipExams.institutionId, applicationsTable.institutionId),
        eq(scholarshipExams.id, applicationsTable.examId),
      ),
    )
    .leftJoin(records, prospectJoin)
    .leftJoin(scholarshipExamResults, resultJoin)
    .where(
      and(
        eq(applicationsTable.institutionId, institutionId),
        isNull(applicationsTable.archivedAt),
        'ids' in by
          ? inArray(applicationsTable.id, [...by.ids])
          : inArray(applicationsTable.applicationNo, [...by.numbers]),
      ),
    )
}
