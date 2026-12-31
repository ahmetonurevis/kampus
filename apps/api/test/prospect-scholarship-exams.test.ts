import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, describe, test } from 'node:test'

import { and, eq } from 'drizzle-orm'

import { createSeed } from '@kampus/school-core/data/seed.ts'

import type { App } from '../src/app.ts'
import type { Role } from '../src/auth.ts'
import type { Database } from '../src/db/client.ts'
import { insertMissingRecords } from '../src/db/records.ts'
import { auditLog } from '../src/db/schema/audit-log.ts'
import { scholarshipExamResults } from '../src/db/schema/finance-scholarship-offers.ts'
import { schoolCalendarEvents } from '../src/db/schema/finance-school-calendar.ts'
import {
  scholarshipExamApplications,
  scholarshipExamSessions,
  scholarshipExams,
} from '../src/db/schema/prospect-scholarship-exams.ts'
import {
  buildTestApp,
  createInstitution,
  createMember,
  createTestDatabase,
  FIXED_NOW,
  nextIp,
  signInAs,
  TEST_ORIGIN,
  type InstitutionOverrides,
} from './support/app.ts'

/**
 * Bursluluk sınavı başvurusu uçları (DOM-KAY-047; ON-136; K-565…K-567). Her test kendi kurumunu
 * kurar. FIXED_NOW 2026-10-06 (Europe/Istanbul); oturum 2026-10-20, son başvuru 2026-10-15.
 */

const BASE = '/api/v1/prospects/scholarship-exams'
const CALENDAR = '/api/v1/finance/school-calendar'
const RESULTS = '/api/v1/finance/scholarship-exam-results'
const SEED = createSeed(FIXED_NOW)
const EXAM = { name: 'Bursluluk Sınavı 2027', academicYear: 2027 }
const SESSION = {
  date: '2026-10-20',
  startTime: '10:00',
  endTime: '11:30',
  location: 'A blok konferans salonu',
  capacity: 2,
  gradeLevels: [4, 5],
  applicationDeadline: '2026-10-15',
}
const APPLICANT = {
  kind: 'applicant',
  studentName: 'Ada Şahin',
  gradeLevel: 5,
  guardianName: 'Elif Şahin',
  guardianPhone: '05559998877',
  guardianEmail: 'elif.sahin@example.com',
  privacyNoticeVersion: 'aydinlatma-2026-1',
}
const PROSPECT = {
  name: 'Mevcut Aday',
  phone: '05559990101',
  branchId: 'b1',
  interest: '5. Sınıf',
  source: 'Telefon',
  guardianName: 'Mevcut Veli',
  privacyNoticeVersion: 'aydinlatma-2026-1',
}
const RESULT = { academicYear: 2027, examName: 'Bursluluk Sınavı 2027', examDate: '2026-10-20' }

type Json = Record<string, unknown>
type Response = Awaited<ReturnType<App['inject']>>

describe('DOM-KAY-047: bursluluk sınavı, oturum ve başvuru', () => {
  let db: Database
  let close: () => Promise<void>
  let app: App
  let serial = 0

  before(async () => {
    ;({ db, close } = await createTestDatabase())
    app = await buildTestApp(db, { clock: () => FIXED_NOW })
  })
  after(async () => {
    await app.close()
    await close()
  })

  function call(
    method: 'GET' | 'POST' | 'PATCH',
    url: string,
    cookie: string | null,
    payload?: unknown,
    headers: Record<string, string> = {},
  ) {
    return app.inject({
      method,
      url,
      remoteAddress: nextIp(),
      headers: {
        origin: TEST_ORIGIN,
        ...(cookie === null ? {} : { cookie }),
        ...(payload === undefined ? {} : { 'content-type': 'application/json' }),
        ...headers,
      },
      ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }),
    })
  }
  const get = (url: string, cookie: string | null) => call('GET', url, cookie)
  const ifMatch = (version: unknown) => ({ 'if-match': `"${String(version)}"` })
  const key = () => ({ 'idempotency-key': `test-bsb-${String(++serial).padStart(5, '0')}` })
  function ok(response: Response, status = 200): Json {
    assert.equal(response.statusCode, status, response.body)
    return response.json().data as Json
  }
  function assertError(response: Response, status: number, code?: string) {
    assert.equal(response.statusCode, status, response.body)
    if (code !== undefined) assert.equal(response.json().code, code)
  }

  async function institution(overrides: Partial<InstitutionOverrides> = {}) {
    const created = await createInstitution(app, overrides)
    await insertMissingRecords(
      db,
      created.id,
      SEED.branches.map((data) => ({ collection: 'branches' as const, id: data.id, data })),
      FIXED_NOW,
    )
    return { id: created.id, admin: await signInAs(app, created.admin) }
  }
  type Tenant = Awaited<ReturnType<typeof institution>>
  const member = async (institutionId: string, role: Role) =>
    signInAs(app, await createMember(app, institutionId, role))
  const sessionsOf = (exam: Json) => exam.sessions as Json[]
  const createExam = async (t: Tenant) => ok(await call('POST', BASE, t.admin, EXAM, key()), 201)
  const addSession = async (t: Tenant, examId: unknown, body: Json = SESSION) =>
    ok(await call('POST', `${BASE}/${String(examId)}/sessions`, t.admin, body, key()), 201)
  const publish = async (t: Tenant, session: Json) =>
    ok(
      await call(
        'POST',
        `${CALENDAR}/events/${String(session.calendarEventId)}/publish`,
        t.admin,
        undefined,
        ifMatch(session.calendarVersion),
      ),
    )
  /** Sınav ve yayımlanmış oturumları, güncel görünümüyle. */
  async function openExam(t: Tenant, bodies: Json[] = [SESSION]) {
    const exam = await createExam(t)
    for (const body of bodies) {
      const session = sessionsOf(await addSession(t, exam.id, body)).at(-1)
      assert.ok(session)
      await publish(t, session)
    }
    const fresh = ok(await get(`${BASE}/${String(exam.id)}`, t.admin))
    return { exam: fresh, sessions: sessionsOf(fresh) }
  }
  const apply = (t: Tenant, examId: unknown, body: Json, cookie = t.admin) =>
    call('POST', `${BASE}/${String(examId)}/applications`, cookie, body, key())
  const appUrl = (examId: unknown, applicationId: unknown, verb: string) =>
    `${BASE}/${String(examId)}/applications/${String(applicationId)}/${verb}`
  const applicationsOf = (institutionId: string) =>
    db
      .select()
      .from(scholarshipExamApplications)
      .where(eq(scholarshipExamApplications.institutionId, institutionId))
  const examsOf = (institutionId: string) =>
    db.select().from(scholarshipExams).where(eq(scholarshipExams.institutionId, institutionId))
  const sessionRowsOf = (institutionId: string) =>
    db
      .select()
      .from(scholarshipExamSessions)
      .where(eq(scholarshipExamSessions.institutionId, institutionId))

  test('kimliksiz istek 401', async () => {
    const id = randomUUID()
    assertError(await get(BASE, null), 401)
    assertError(await call('POST', BASE, null, EXAM), 401)
    assertError(await get(`${BASE}/${id}`, null), 401)
    assertError(await call('POST', `${BASE}/${id}/sessions`, null, SESSION), 401)
    assertError(await call('PATCH', `${BASE}/${id}/sessions/${id}`, null, {}), 401)
    assertError(await get(`${BASE}/${id}/applications`, null), 401)
    assertError(await call('POST', `${BASE}/${id}/applications`, null, APPLICANT), 401)
    for (const verb of ['session', 'cancel'])
      assertError(await call('POST', appUrl(id, randomUUID(), verb), null, {}), 401)
  })

  test('DOM-KAY-047, K-566: sınav ve oturumu yalnız yönetici tanımlar; ön büro başvuru alır; crm kapalıyken 403', async () => {
    const t = await institution()
    for (const role of ['ogretmen', 'veli', 'ogrenci'] as const) {
      const cookie = await member(t.id, role)
      assertError(await get(BASE, cookie), 403)
      assertError(await call('POST', BASE, cookie, EXAM, key()), 403)
    }
    const front = await member(t.id, 'onburo')
    assertError(await call('POST', BASE, front, EXAM, key()), 403)
    assert.equal((await examsOf(t.id)).length, 0)
    const { exam, sessions } = await openExam(t)
    assertError(
      await call('POST', `${BASE}/${String(exam.id)}/sessions`, front, SESSION, key()),
      403,
    )
    assertError(
      await call(
        'PATCH',
        `${BASE}/${String(exam.id)}/sessions/${String(sessions[0]?.id)}`,
        front,
        { capacity: 5, gradeLevels: [4, 5], applicationDeadline: '2026-10-15' },
        ifMatch(sessions[0]?.version),
      ),
      403,
    )
    const saved = ok(
      await apply(t, exam.id, { ...APPLICANT, sessionId: sessions[0]?.id }, front),
      201,
    )
    assert.equal(saved.applicationNo, 1)
    ok(await get(`${BASE}/${String(exam.id)}/applications`, front))

    const closed = await institution({ enabledModules: { crm: false } })
    assertError(await get(BASE, closed.admin), 403, 'module_disabled')
    assertError(await call('POST', BASE, closed.admin, EXAM, key()), 403, 'module_disabled')
    assert.equal((await examsOf(closed.id)).length, 0)
  })

  test('K-566: oturum okul takviminde sınav adıyla taslak etkinlik olarak açılır; 400 yazmaz; anahtar tekrarlanır', async () => {
    const t = await institution()
    const created = await call('POST', BASE, t.admin, EXAM, key())
    const exam = ok(created, 201)
    assert.equal(created.headers.location, `${BASE}/${String(exam.id)}`)
    assert.deepEqual(exam.sessions, [])

    const headers = key()
    const url = `${BASE}/${String(exam.id)}/sessions`
    const first = ok(await call('POST', url, t.admin, SESSION, headers), 201)
    const replay = await call('POST', url, t.admin, SESSION, headers)
    assert.equal(replay.statusCode, 201)
    assert.equal(replay.headers['idempotent-replayed'], 'true')
    const [session] = sessionsOf(first)
    assert.equal(sessionsOf(first).length, 1)
    assert.equal(session?.status, 'draft')
    assert.deepEqual(session?.gradeLevels, [4, 5])
    assert.equal(session?.remaining, 2)
    // Ekim ocak–mart penceresinin dışındadır: engellenmez, uyarılır (DOM-FIN-025).
    assert.equal(session?.outsideExamWindow, true)
    const [event] = await db
      .select()
      .from(schoolCalendarEvents)
      .where(
        and(
          eq(schoolCalendarEvents.institutionId, t.id),
          eq(schoolCalendarEvents.id, String(session?.calendarEventId)),
        ),
      )
    assert.equal(event?.title, EXAM.name)
    assert.equal(event?.kind, 'other')
    assert.equal(event?.audienceKind, 'institution')
    assert.equal(event?.location, SESSION.location)

    for (const body of [
      { ...SESSION, applicationDeadline: '2026-10-21' },
      { ...SESSION, endTime: '09:00' },
      { ...SESSION, gradeLevels: [] },
      { ...SESSION, capacity: 0 },
    ])
      assertError(await call('POST', url, t.admin, body, key()), 400, 'validation_failed')
    assertError(await call('POST', url, t.admin, SESSION), 400)
    assert.equal((await sessionRowsOf(t.id)).length, 1)
    assertError(await call('POST', BASE, t.admin, { name: 'X', academicYear: 2027 }, key()), 400)
    assert.equal((await examsOf(t.id)).length, 1)
    assertError(
      await call('POST', `${BASE}/${randomUUID()}/sessions`, t.admin, SESSION, key()),
      404,
    )
  })

  test('K-565: başvuru yayımdan sonra; numara sıralı; aynı öğrenci 409, dolu 422; iptal yer açar', async () => {
    const t = await institution()
    const exam = await createExam(t)
    const draft = sessionsOf(await addSession(t, exam.id))[0]
    const body = { ...APPLICANT, sessionId: draft?.id }
    assertError(await apply(t, exam.id, body), 422, 'scholarship_session_not_published')
    assert.equal((await applicationsOf(t.id)).length, 0)
    await publish(t, draft ?? {})

    const first = ok(await apply(t, exam.id, body), 201)
    assert.equal(first.applicationNo, 1)
    assert.equal(first.kind, 'applicant')
    assert.deepEqual(first.marketingConsent, { sms: false, email: false, call: false })
    assert.equal((first.session as Json).location, SESSION.location)
    // Aynı veli telefonu ve büyük harfle aynı ad: aynı öğrenci.
    assertError(
      await apply(t, exam.id, { ...body, studentName: 'ADA ŞAHİN' }),
      409,
      'scholarship_application_duplicate',
    )
    assertError(
      await apply(t, exam.id, { ...body, studentName: 'Can Şahin', gradeLevel: 7 }),
      422,
      'scholarship_session_grade_not_allowed',
    )
    const sibling = ok(await apply(t, exam.id, { ...body, studentName: 'Can Şahin' }), 201)
    assert.equal(sibling.applicationNo, 2)
    assertError(
      await apply(t, exam.id, { ...body, studentName: 'Ece Kaya', guardianPhone: '05550000000' }),
      422,
      'scholarship_session_full',
    )
    assert.equal((await applicationsOf(t.id)).length, 2)

    const cancelled = ok(
      await call(
        'POST',
        appUrl(exam.id, first.id, 'cancel'),
        t.admin,
        undefined,
        ifMatch(first.version),
      ),
    )
    assert.equal(cancelled.status, 'cancelled')
    assertError(
      await call(
        'POST',
        appUrl(exam.id, first.id, 'cancel'),
        t.admin,
        undefined,
        ifMatch(first.version),
      ),
      409,
    )
    assertError(
      await call(
        'POST',
        appUrl(exam.id, first.id, 'cancel'),
        t.admin,
        undefined,
        ifMatch(cancelled.version),
      ),
      422,
      'scholarship_application_cancelled',
    )
    // İptal edilen öğrenci yeniden başvurabilir; numara yeniden kullanılmaz.
    const again = ok(await apply(t, exam.id, body), 201)
    assert.equal(again.applicationNo, 3)

    const list = ok(
      await get(`${BASE}/${String(exam.id)}/applications?q=sahin&status=active`, t.admin),
    )
    assert.deepEqual(
      (list as unknown as Json[]).map((row) => row.applicationNo),
      [2, 3],
    )
    const byNo = await get(`${BASE}/${String(exam.id)}/applications?q=3`, t.admin)
    assert.deepEqual(
      (byNo.json().data as Json[]).map((row) => row.applicationNo),
      [3],
    )
    const [audit] = await db
      .select()
      .from(auditLog)
      .where(
        and(
          eq(auditLog.institutionId, t.id),
          eq(auditLog.action, 'prospect.scholarship_application.create'),
        ),
      )
      .limit(1)
    assert.ok(audit)
    assert.doesNotMatch(JSON.stringify(audit), /05559998877|Ada Şahin|elif\.sahin/)
  })

  test('K-565: mevcut aday kimliğiyle başvurur; ad karttan okunur; son gün geçince ve başka kurumun adayı reddedilir', async () => {
    const t = await institution()
    const { exam, sessions } = await openExam(t, [
      SESSION,
      { ...SESSION, date: '2026-10-21', applicationDeadline: '2026-10-05', capacity: 5 },
    ])
    const prospect = ok(await call('POST', '/api/v1/prospects', t.admin, PROSPECT, key()), 201)
    const prospectId = (prospect.entity as Json).id
    const body = { kind: 'prospect', prospectId, gradeLevel: 4, sessionId: sessions[0]?.id }
    const saved = ok(await apply(t, exam.id, body), 201)
    assert.equal(saved.kind, 'prospect')
    assert.equal(saved.studentName, 'Mevcut Aday')
    assert.equal(saved.guardianName, 'Mevcut Veli')
    assert.equal(saved.guardianPhone, PROSPECT.phone)
    assert.equal(saved.marketingConsent, null)
    const [row] = await applicationsOf(t.id)
    assert.equal(row?.studentName, null)
    assert.equal(row?.guardianPhone, null)
    assertError(await apply(t, exam.id, body), 409, 'scholarship_application_duplicate')
    assertError(
      await apply(t, exam.id, { ...body, prospectId: 'pr-yok' }),
      422,
      'scholarship_application_prospect_not_found',
    )
    assertError(
      await apply(t, exam.id, { ...APPLICANT, sessionId: sessions[1]?.id }),
      422,
      'scholarship_session_deadline_passed',
    )
    assertError(
      await apply(t, exam.id, { ...APPLICANT, sessionId: randomUUID() }),
      404,
      'not_found',
    )
    assertError(
      await apply(t, exam.id, {
        ...APPLICANT,
        sessionId: sessions[0]?.id,
        guardianEmail: '',
        marketingConsent: { email: true },
      }),
      422,
      'consent_contact_missing',
    )
  })

  test('K-565, K-566: oturum değiştirme ve oturum kuralları; başka sınavın oturumu 404', async () => {
    const t = await institution()
    const { exam, sessions } = await openExam(t, [
      SESSION,
      { ...SESSION, startTime: '14:00', endTime: '15:30' },
    ])
    const [morning, afternoon] = sessions
    const application = ok(await apply(t, exam.id, { ...APPLICANT, sessionId: morning?.id }), 201)
    const move = (sessionId: unknown, version: unknown) =>
      call(
        'POST',
        appUrl(exam.id, application.id, 'session'),
        t.admin,
        { sessionId },
        ifMatch(version),
      )
    assertError(
      await move(morning?.id, application.version),
      422,
      'scholarship_application_same_session',
    )
    const other = await openExam(t)
    assertError(await move(other.sessions[0]?.id, application.version), 404, 'not_found')
    const moved = ok(await move(afternoon?.id, application.version))
    assert.equal(moved.sessionId, afternoon?.id)
    assertError(await move(morning?.id, application.version), 409)

    const examView = ok(await get(`${BASE}/${String(exam.id)}`, t.admin))
    const [m, a] = sessionsOf(examView)
    assert.equal(m?.seated, 0)
    assert.equal(a?.seated, 1)
    const patch = (session: Json | undefined, body: Json) =>
      call(
        'PATCH',
        `${BASE}/${String(exam.id)}/sessions/${String(session?.id)}`,
        t.admin,
        body,
        ifMatch(session?.version),
      )
    const rules = { capacity: 3, gradeLevels: [4, 5], applicationDeadline: '2026-10-15' }
    assertError(
      await patch(a, { ...rules, gradeLevels: [4] }),
      422,
      'scholarship_session_grade_has_applications',
    )
    assertError(
      await patch(a, { ...rules, applicationDeadline: '2026-10-21' }),
      422,
      'scholarship_session_deadline_after_date',
    )
    const updated = ok(await patch(a, { ...rules, capacity: 1, gradeLevels: [5, 6] }))
    assert.deepEqual(sessionsOf(updated)[1]?.gradeLevels, [5, 6])
    assert.equal(sessionsOf(updated)[1]?.capacity, 1)
    assertError(await patch(a, rules), 409)
    assertError(await patch(m, { ...rules, capacity: 0 }), 400)
    assertError(
      await call(
        'PATCH',
        `${BASE}/${String(other.exam.id)}/sessions/${String(m?.id)}`,
        t.admin,
        rules,
        ifMatch(m?.version),
      ),
      404,
    )
  })

  test('K-567: sonuç başvurudan girilir; başvuru başına tek sonuç; sonuçlu başvuru değişmez; CSV başvuru no ile eşlenir', async () => {
    const t = await institution()
    const { exam, sessions } = await openExam(t, [{ ...SESSION, capacity: 10 }])
    const sessionId = sessions[0]?.id
    const ada = ok(await apply(t, exam.id, { ...APPLICANT, sessionId }), 201)
    const can = ok(
      await apply(t, exam.id, { ...APPLICANT, studentName: 'Can Şahin', sessionId }),
      201,
    )
    const ece = ok(
      await apply(t, exam.id, {
        ...APPLICANT,
        studentName: 'Ece Kaya',
        guardianPhone: '05550000001',
        sessionId,
      }),
      201,
    )

    const result = ok(
      await call('POST', RESULTS, t.admin, { ...RESULT, score: 91, applicationId: ada.id }, key()),
      201,
    )
    assert.equal(result.candidateName, 'Ada Şahin')
    assert.equal(result.applicationId, ada.id)
    assert.equal(result.subjectKind, null)
    assertError(
      await call('POST', RESULTS, t.admin, { ...RESULT, score: 80, applicationId: ada.id }, key()),
      409,
      'scholarship_result_application_exists',
    )
    assertError(
      await call(
        'POST',
        RESULTS,
        t.admin,
        { ...RESULT, academicYear: 2028, score: 80, applicationId: can.id },
        key(),
      ),
      422,
      'scholarship_result_application_year',
    )
    assertError(
      await call(
        'POST',
        RESULTS,
        t.admin,
        { ...RESULT, score: 80, applicationId: randomUUID() },
        key(),
      ),
      404,
    )
    assertError(
      await call(
        'POST',
        appUrl(exam.id, ada.id, 'cancel'),
        t.admin,
        undefined,
        ifMatch(ada.version),
      ),
      422,
      'scholarship_application_has_result',
    )
    const pending = await get(`${BASE}/${String(exam.id)}/applications?withoutResult=true`, t.admin)
    assert.deepEqual(
      (pending.json().data as Json[]).map((row) => row.applicationNo),
      [can.applicationNo, ece.applicationNo],
    )
    const listed = await get(`${BASE}/${String(exam.id)}/applications`, t.admin)
    assert.equal((listed.json().data as Json[])[0]?.resultId, result.id)

    const csv = `ad soyad;puan;sıra;başvuru no\n;85;2;${String(can.applicationNo)}\nDışarıdan Aday;70;;\n`
    const bad = `ad soyad;puan;başvuru no\nYanlış Ad;85;${String(ece.applicationNo)}\n`
    const before = await db
      .select()
      .from(scholarshipExamResults)
      .where(eq(scholarshipExamResults.institutionId, t.id))
    assertError(
      await call('POST', `${RESULTS}/import`, t.admin, { ...RESULT, csv: bad }, key()),
      422,
      'scholarship_result_csv_invalid',
    )
    assert.equal(
      (
        await db
          .select()
          .from(scholarshipExamResults)
          .where(eq(scholarshipExamResults.institutionId, t.id))
      ).length,
      before.length,
    )
    const imported = ok(
      await call('POST', `${RESULTS}/import`, t.admin, { ...RESULT, csv }, key()),
      201,
    )
    assert.equal(imported.imported, 2)
    const rows = await db
      .select()
      .from(scholarshipExamResults)
      .where(
        and(
          eq(scholarshipExamResults.institutionId, t.id),
          eq(scholarshipExamResults.source, 'csv'),
        ),
      )
    const linked = rows.find((row) => row.applicationId === can.id)
    assert.equal(linked?.candidateName, 'Can Şahin')
    assert.equal(rows.find((row) => row.applicationId === null)?.candidateName, 'Dışarıdan Aday')
    // Başvurusuz elle giriş aynen sürer.
    ok(
      await call(
        'POST',
        RESULTS,
        t.admin,
        { ...RESULT, score: 60, candidateName: 'Elle Aday' },
        key(),
      ),
      201,
    )
  })

  test('DOM-KAY-047: başka kurumun sınavı, oturumu ve başvurusu 404; listede B yok, B değişmez', async () => {
    const a = await institution()
    const b = await institution()
    const bOpen = await openExam(b)
    const bExam = bOpen.exam
    const bSession = bOpen.sessions[0]
    const bApp = ok(await apply(b, bExam.id, { ...APPLICANT, sessionId: bSession?.id }), 201)
    const before = {
      exams: await examsOf(b.id),
      sessions: await sessionRowsOf(b.id),
      apps: await applicationsOf(b.id),
    }

    const bUrl = `${BASE}/${String(bExam.id)}`
    assertError(await get(bUrl, a.admin), 404)
    assertError(await call('POST', `${bUrl}/sessions`, a.admin, SESSION, key()), 404)
    assertError(
      await call(
        'PATCH',
        `${bUrl}/sessions/${String(bSession?.id)}`,
        a.admin,
        { capacity: 9, gradeLevels: [4, 5], applicationDeadline: '2026-10-15' },
        ifMatch(bSession?.version),
      ),
      404,
    )
    assertError(await get(`${bUrl}/applications`, a.admin), 404)
    assertError(await apply(a, bExam.id, { ...APPLICANT, sessionId: bSession?.id }), 404)
    assertError(
      await call(
        'POST',
        appUrl(bExam.id, bApp.id, 'session'),
        a.admin,
        { sessionId: bSession?.id },
        ifMatch(bApp.version),
      ),
      404,
    )
    assertError(
      await call(
        'POST',
        appUrl(bExam.id, bApp.id, 'cancel'),
        a.admin,
        undefined,
        ifMatch(bApp.version),
      ),
      404,
    )
    // B'nin başvurusu A'nın sonucuna bağlanmaz; B'nin numarası A'nın CSV'sinde bulunmaz.
    assertError(
      await call('POST', RESULTS, a.admin, { ...RESULT, score: 90, applicationId: bApp.id }, key()),
      404,
    )
    assertError(
      await call(
        'POST',
        `${RESULTS}/import`,
        a.admin,
        { ...RESULT, csv: `ad soyad;puan;başvuru no\n;90;${String(bApp.applicationNo)}\n` },
        key(),
      ),
      422,
      'scholarship_result_csv_invalid',
    )

    // Gövdedeki kurum kimliği okunmaz: katı gövde 400.
    assertError(
      await call('POST', BASE, a.admin, { ...EXAM, institutionId: b.id }, key()),
      400,
      'validation_failed',
    )
    const aOpen = await openExam(a)
    // A'nın sınavıyla B'nin oturumu ve başvurusu da bulunmaz.
    assertError(
      await apply(a, aOpen.exam.id, { ...APPLICANT, sessionId: bSession?.id }),
      404,
      'not_found',
    )
    assertError(
      await call(
        'POST',
        appUrl(aOpen.exam.id, bApp.id, 'cancel'),
        a.admin,
        undefined,
        ifMatch(bApp.version),
      ),
      404,
    )
    const list = await get(BASE, a.admin)
    assert.deepEqual(
      (list.json().data as Json[]).map((row) => row.id),
      [aOpen.exam.id],
    )
    // A'nın ilk başvurusu kendi numarasını 1'den alır: numara kurum içidir.
    const mine = ok(
      await apply(a, aOpen.exam.id, { ...APPLICANT, sessionId: aOpen.sessions[0]?.id }),
      201,
    )
    assert.equal(mine.applicationNo, 1)
    assert.deepEqual(await examsOf(b.id), before.exams)
    assert.deepEqual(await sessionRowsOf(b.id), before.sessions)
    assert.deepEqual(await applicationsOf(b.id), before.apps)
  })
})
