import { randomUUID } from 'node:crypto'

import { planSchoolEventCreate } from '@kampus/school-core/lib/finance-school-calendar.ts'
import { dayKey } from '@kampus/school-core/lib/format.ts'
import {
  assertScholarshipApplicationCancellable,
  isInScholarshipExamWindow,
  planScholarshipApplication,
  planScholarshipApplicationMove,
  planScholarshipSessionUpdate,
  scholarshipApplicantKey,
  scholarshipApplicationMoveSchema,
  scholarshipApplicationSchema,
  scholarshipExamCreateSchema,
  scholarshipSessionCalendarEvent,
  scholarshipSessionCreateSchema,
  scholarshipSessionUpdateSchema,
  type ScholarshipApplicationStatus,
} from '@kampus/school-core/lib/prospect-scholarship-exams.ts'

import type { Database } from '../db/client.ts'
import { insertSchoolEvent } from '../db/finance-school-calendar.ts'
import {
  findScholarshipApplication,
  findScholarshipExam,
  findScholarshipSession,
  hasActiveApplication,
  insertScholarshipApplication,
  insertScholarshipExam,
  insertScholarshipSession,
  listScholarshipApplications,
  listScholarshipExams,
  loadScholarshipSessions,
  seatedGradeLevels,
  updateScholarshipApplication,
  updateScholarshipSession,
  type StoredScholarshipApplication,
  type StoredScholarshipExam,
  type StoredScholarshipSession,
} from '../db/prospect-scholarship-exams.ts'
import { findRecord } from '../db/records.ts'
import { foldSearch } from '../db/text-search.ts'
import { ConflictError, NotFoundError } from '../errors.ts'
import type { ServiceContext } from '../plugins/authenticate.ts'
import { runCommand, type CommandResponse, type IdempotencyRequest } from './operation-runner.ts'
import { auditWork } from './task-work.ts'

/**
 * Bursluluk sınavı başvurusu (docs/domain/kayit-ve-crm.md DOM-KAY-047; ON-136; K-565…K-567). Kural
 * core `lib/prospect-scholarship-exams.ts`'tedir; servis kurum kilidi altında yükler ve aynı
 * transaction'da yazar. Oturum açılırken okul takvimine taslak etkinlik yazılır (tanıtım günü
 * deseni); yayım, iptal ve gün/saat/yer düzenlemesi takvim uçlarındadır. Kontenjan, tekillik ve
 * başvuru numarası kurum kilidi altında okunur. Denetime alan adları yazılır; ad, telefon ve
 * e-posta loglanmaz. Rol ve modül (`crm`) rotadadır.
 */

const EXAM = 'scholarship_exams'
const SESSION = 'scholarship_exam_sessions'
const APPLICATION = 'scholarship_exam_applications'

// --- Görünüm -------------------------------------------------------------------------------------

const sessionView = (row: StoredScholarshipSession) => ({
  id: row.id,
  calendarEventId: row.calendarEventId,
  calendarVersion: row.calendarVersion,
  date: row.date,
  startTime: row.startTime,
  endTime: row.endTime,
  location: row.location,
  status: row.status,
  cancelReason: row.cancelReason,
  capacity: row.capacity,
  gradeLevels: row.gradeLevels,
  applicationDeadline: row.applicationDeadline,
  seated: row.seated,
  remaining: Math.max(0, row.capacity - row.seated),
  outsideExamWindow: !isInScholarshipExamWindow(row.date),
  version: row.version,
})

async function examViews(
  db: Database,
  ctx: ServiceContext,
  exams: readonly StoredScholarshipExam[],
) {
  const sessions = await loadScholarshipSessions(
    db,
    ctx.institutionId,
    exams.map((exam) => exam.id),
  )
  return exams.map((exam) => ({
    id: exam.id,
    name: exam.name,
    academicYear: exam.academicYear,
    applicationCount: exam.applicationCount,
    createdAt: exam.createdAt.toISOString(),
    version: exam.version,
    sessions: sessions.filter((session) => session.examId === exam.id).map(sessionView),
  }))
}

const applicationView = (
  row: StoredScholarshipApplication,
  session: StoredScholarshipSession | undefined,
) => ({
  id: row.id,
  applicationNo: row.applicationNo,
  examId: row.examId,
  sessionId: row.sessionId,
  kind: row.prospectId === null ? ('applicant' as const) : ('prospect' as const),
  prospectId: row.prospectId,
  studentName: row.studentName,
  gradeLevel: row.gradeLevel,
  guardianName: row.guardianName,
  guardianPhone: row.guardianPhone,
  guardianEmail: row.guardianEmail,
  marketingConsent:
    row.prospectId === null
      ? { sms: row.marketingSms, email: row.marketingEmail, call: row.marketingCall }
      : null,
  privacyNoticeVersion: row.privacyNoticeVersion,
  status: row.status,
  cancelledAt: row.cancelledAt?.toISOString() ?? null,
  createdAt: row.createdAt.toISOString(),
  resultId: row.resultId,
  version: row.version,
  session:
    session === undefined
      ? null
      : {
          date: session.date,
          startTime: session.startTime,
          endTime: session.endTime,
          location: session.location,
          status: session.status,
        },
})

async function requireExam(db: Database, ctx: ServiceContext, id: string) {
  const exam = await findScholarshipExam(db, ctx.institutionId, id)
  if (exam === null) throw new NotFoundError()
  return exam
}

async function examBody(db: Database, ctx: ServiceContext, id: string) {
  const [view] = await examViews(db, ctx, [await requireExam(db, ctx, id)])
  if (view === undefined) throw new NotFoundError()
  return { data: view }
}

async function applicationBody(db: Database, ctx: ServiceContext, examId: string, id: string) {
  const row = await findScholarshipApplication(db, ctx.institutionId, examId, id)
  if (row === null) throw new NotFoundError()
  const session = await findScholarshipSession(db, ctx.institutionId, row.sessionId)
  return { data: applicationView(row, session ?? undefined) }
}

async function requireApplication(
  db: Database,
  ctx: ServiceContext,
  examId: string,
  id: string,
  expectedVersion: number,
) {
  const row = await findScholarshipApplication(db, ctx.institutionId, examId, id)
  if (row === null) throw new NotFoundError()
  if (row.version !== expectedVersion) throw new ConflictError()
  return row
}

// --- Okuma ---------------------------------------------------------------------------------------

export async function listScholarshipExamsFor(
  ctx: ServiceContext,
  query: {
    page: number
    pageSize: number
    q?: string | undefined
    academicYear?: number | undefined
  },
) {
  const { items, total } = await listScholarshipExams(ctx.db, ctx.institutionId, {
    page: query.page,
    pageSize: query.pageSize,
    search: query.q === undefined ? undefined : foldSearch(query.q),
    academicYear: query.academicYear,
  })
  return { items: await examViews(ctx.db, ctx, items), total }
}

export async function getScholarshipExamFor(ctx: ServiceContext, id: string) {
  return (await examBody(ctx.db, ctx, id)).data
}

export async function listScholarshipApplicationsFor(
  ctx: ServiceContext,
  examId: string,
  query: {
    page: number
    pageSize: number
    q?: string | undefined
    status?: ScholarshipApplicationStatus | undefined
    sessionId?: string | undefined
    withoutResult?: boolean | undefined
  },
) {
  await requireExam(ctx.db, ctx, examId)
  const { items, total } = await listScholarshipApplications(ctx.db, ctx.institutionId, examId, {
    ...query,
    search: query.q === undefined ? undefined : foldSearch(query.q),
  })
  const sessions = new Map(
    (await loadScholarshipSessions(ctx.db, ctx.institutionId, [examId])).map((session) => [
      session.id,
      session,
    ]),
  )
  return { items: items.map((row) => applicationView(row, sessions.get(row.sessionId))), total }
}

// --- Sınav ve oturum -----------------------------------------------------------------------------

/** Yeni sınav (K-566); yalnız yönetici. `Idempotency-Key`. 201. */
export function createScholarshipExamCommand(
  ctx: ServiceContext,
  input: unknown,
  idempotency: IdempotencyRequest | null,
): Promise<CommandResponse> {
  const id = randomUUID()
  const entity = { type: EXAM, id }
  let body: unknown
  return runCommand(
    ctx,
    {
      action: 'prospect.scholarship_exam.create',
      collections: [],
      entity,
      load: async () => {
        const parsed = scholarshipExamCreateSchema.parse(input)
        return { run: () => parsed }
      },
      after: async (tx, parsed) => {
        await insertScholarshipExam(tx, ctx.institutionId, {
          id,
          ...parsed,
          createdByUserId: ctx.actor.userId,
          now: ctx.now,
        })
        await auditWork(tx, ctx, 'prospect.scholarship_exam.create', entity, [
          'name',
          'academicYear',
        ])
        body = await examBody(tx, ctx, id)
      },
    },
    () => ({ statusCode: 201, body }),
    idempotency,
  )
}

const NO_AUDIENCE = { classIds: new Set<string>(), groupIds: new Set<string>() }

/**
 * Yeni oturum (K-566): takvimde `other` türünde, tüm kurum hedefli, sınav adıyla taslak etkinlik ve
 * oturum kuralları aynı transaction'da yazılır. `Idempotency-Key`. 201; yanıt sınavın kendisidir.
 */
export function createScholarshipSessionCommand(
  ctx: ServiceContext,
  examId: string,
  input: unknown,
  idempotency: IdempotencyRequest | null,
): Promise<CommandResponse> {
  const id = randomUUID()
  const calendarEventId = randomUUID()
  const entity = { type: SESSION, id }
  let body: unknown
  return runCommand(
    ctx,
    {
      action: 'prospect.scholarship_session.create',
      collections: [],
      entity,
      load: async (tx) => {
        const exam = await requireExam(tx, ctx, examId)
        const parsed = scholarshipSessionCreateSchema.parse(input)
        return {
          run: () => ({
            event: planSchoolEventCreate(
              scholarshipSessionCalendarEvent(exam.name, parsed),
              NO_AUDIENCE,
            ),
            parsed,
          }),
        }
      },
      after: async (tx, { event, parsed }) => {
        await insertSchoolEvent(tx, ctx.institutionId, {
          id: calendarEventId,
          values: event,
          createdByUserId: ctx.actor.userId,
          now: ctx.now,
        })
        await insertScholarshipSession(tx, ctx.institutionId, {
          id,
          examId,
          calendarEventId,
          capacity: parsed.capacity,
          gradeLevels: parsed.gradeLevels,
          applicationDeadline: parsed.applicationDeadline,
          createdByUserId: ctx.actor.userId,
          now: ctx.now,
        })
        await auditWork(
          tx,
          ctx,
          'finance.school_calendar.create',
          { type: 'school_calendar_events', id: calendarEventId },
          ['title', 'kind', 'startDate', 'endDate', 'audienceKind'],
        )
        await auditWork(tx, ctx, 'prospect.scholarship_session.create', entity, [
          'examId',
          'calendarEventId',
          'capacity',
          'gradeLevels',
          'applicationDeadline',
        ])
        body = await examBody(tx, ctx, examId)
      },
    },
    () => ({ statusCode: 201, body }),
    idempotency,
  )
}

/** Kontenjan, sınıf düzeyleri ve son başvuru günü (K-566). `If-Match`. Yanıt sınavdır. */
export function updateScholarshipSessionCommand(
  ctx: ServiceContext,
  examId: string,
  sessionId: string,
  input: unknown,
  expectedVersion: number,
  idempotency: IdempotencyRequest | null,
): Promise<CommandResponse> {
  const entity = { type: SESSION, id: sessionId }
  let body: unknown
  return runCommand(
    ctx,
    {
      action: 'prospect.scholarship_session.update',
      collections: [],
      entity,
      load: async (tx) => {
        await requireExam(tx, ctx, examId)
        const session = await findScholarshipSession(tx, ctx.institutionId, sessionId)
        if (session === null || session.examId !== examId) throw new NotFoundError()
        if (session.version !== expectedVersion) throw new ConflictError()
        const parsed = scholarshipSessionUpdateSchema.parse(input)
        const seatedGrades = await seatedGradeLevels(tx, ctx.institutionId, sessionId)
        return { run: () => planScholarshipSessionUpdate({ ...session, seatedGrades }, parsed) }
      },
      after: async (tx, values) => {
        const saved = await updateScholarshipSession(tx, ctx.institutionId, {
          id: sessionId,
          expectedVersion,
          values,
          now: ctx.now,
        })
        if (!saved) throw new ConflictError()
        await auditWork(tx, ctx, 'prospect.scholarship_session.update', entity, [
          'capacity',
          'gradeLevels',
          'applicationDeadline',
        ])
        body = await examBody(tx, ctx, examId)
      },
    },
    () => ({ statusCode: 200, body }),
    idempotency,
  )
}

// --- Başvuru -------------------------------------------------------------------------------------

/**
 * Başvuru (DOM-KAY-047, K-565): kontenjan, tekillik ve başvuru numarası kurum kilidi altında;
 * dolu oturum 422 `scholarship_session_full`, aynı öğrenci 409 `scholarship_application_duplicate`.
 * `Idempotency-Key`. 201.
 */
export function createScholarshipApplicationCommand(
  ctx: ServiceContext,
  examId: string,
  input: unknown,
  idempotency: IdempotencyRequest | null,
): Promise<CommandResponse> {
  const id = randomUUID()
  const entity = { type: APPLICATION, id }
  let body: unknown
  return runCommand(
    ctx,
    {
      action: 'prospect.scholarship_application.create',
      collections: [],
      entity,
      load: async (tx) => {
        await requireExam(tx, ctx, examId)
        const parsed = scholarshipApplicationSchema.parse(input)
        const [session, duplicate, prospect] = await Promise.all([
          findScholarshipSession(tx, ctx.institutionId, parsed.sessionId),
          hasActiveApplication(tx, ctx.institutionId, examId, scholarshipApplicantKey(parsed)),
          parsed.kind === 'prospect'
            ? findRecord(tx, ctx.institutionId, 'prospects', parsed.prospectId)
            : Promise.resolve(null),
        ])
        return {
          run: () =>
            planScholarshipApplication(
              examId,
              session,
              parsed,
              { duplicate, prospectFound: prospect !== null },
              dayKey(ctx.now),
            ),
        }
      },
      after: async (tx, values) => {
        await insertScholarshipApplication(tx, ctx.institutionId, {
          id,
          examId,
          values,
          userId: ctx.actor.userId,
          now: ctx.now,
        })
        await auditWork(
          tx,
          ctx,
          'prospect.scholarship_application.create',
          entity,
          values.kind === 'prospect'
            ? ['examId', 'sessionId', 'applicationNo', 'prospectId', 'gradeLevel']
            : [
                'examId',
                'sessionId',
                'applicationNo',
                'studentName',
                'gradeLevel',
                'guardianName',
                'guardianPhone',
                ...(values.guardianEmail === null ? [] : ['guardianEmail']),
                'privacyNoticeVersion',
                'marketingConsent',
              ],
        )
        body = await applicationBody(tx, ctx, examId, id)
      },
    },
    () => ({ statusCode: 201, body }),
    idempotency,
  )
}

/** Oturum değiştirme (K-565): aynı sınavın açık oturumuna; eski oturumda yer boşalır. `If-Match`. */
export function moveScholarshipApplicationCommand(
  ctx: ServiceContext,
  examId: string,
  applicationId: string,
  input: unknown,
  expectedVersion: number,
  idempotency: IdempotencyRequest | null,
): Promise<CommandResponse> {
  const entity = { type: APPLICATION, id: applicationId }
  let body: unknown
  return runCommand(
    ctx,
    {
      action: 'prospect.scholarship_application.move',
      collections: [],
      entity,
      load: async (tx) => {
        await requireExam(tx, ctx, examId)
        const application = await requireApplication(
          tx,
          ctx,
          examId,
          applicationId,
          expectedVersion,
        )
        const { sessionId } = scholarshipApplicationMoveSchema.parse(input)
        const target = await findScholarshipSession(tx, ctx.institutionId, sessionId)
        return {
          run: () => {
            planScholarshipApplicationMove(
              examId,
              { ...application, hasResult: application.resultId !== null },
              target,
              dayKey(ctx.now),
            )
            return sessionId
          },
        }
      },
      after: async (tx, sessionId) => {
        const saved = await updateScholarshipApplication(tx, ctx.institutionId, {
          examId,
          id: applicationId,
          expectedVersion,
          changes: { sessionId },
          now: ctx.now,
        })
        if (!saved) throw new ConflictError()
        await auditWork(tx, ctx, 'prospect.scholarship_application.move', entity, ['sessionId'])
        body = await applicationBody(tx, ctx, examId, applicationId)
      },
    },
    () => ({ statusCode: 200, body }),
    idempotency,
  )
}

/** İptal (K-565): yer boşalır; sonucu girilmiş başvuru iptal edilmez. `If-Match`. */
export function cancelScholarshipApplicationCommand(
  ctx: ServiceContext,
  examId: string,
  applicationId: string,
  expectedVersion: number,
  idempotency: IdempotencyRequest | null,
): Promise<CommandResponse> {
  const entity = { type: APPLICATION, id: applicationId }
  let body: unknown
  return runCommand(
    ctx,
    {
      action: 'prospect.scholarship_application.cancel',
      collections: [],
      entity,
      load: async (tx) => {
        await requireExam(tx, ctx, examId)
        const application = await requireApplication(
          tx,
          ctx,
          examId,
          applicationId,
          expectedVersion,
        )
        return {
          run: () =>
            assertScholarshipApplicationCancellable({
              ...application,
              hasResult: application.resultId !== null,
            }),
        }
      },
      after: async (tx) => {
        const saved = await updateScholarshipApplication(tx, ctx.institutionId, {
          examId,
          id: applicationId,
          expectedVersion,
          changes: { status: 'cancelled', cancelledAt: ctx.now },
          now: ctx.now,
        })
        if (!saved) throw new ConflictError()
        await auditWork(tx, ctx, 'prospect.scholarship_application.cancel', entity, [
          'status',
          'cancelledAt',
        ])
        body = await applicationBody(tx, ctx, examId, applicationId)
      },
    },
    () => ({ statusCode: 200, body }),
    idempotency,
  )
}
