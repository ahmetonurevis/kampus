import test from 'node:test'
import assert from 'node:assert/strict'
import { DomainError } from '../packages/school-core/src/lib/errors.ts'
import {
  parseScholarshipResultsCsv,
  recordScholarshipResultSchema,
} from '../packages/school-core/src/lib/finance-scholarship-offers.ts'
import {
  assertScholarshipApplicationCancellable,
  isInScholarshipExamWindow,
  linkScholarshipResultRows,
  planResultApplication,
  planScholarshipApplication,
  planScholarshipApplicationMove,
  planScholarshipSessionUpdate,
  scholarshipApplicantKey,
  scholarshipApplicationSchema,
  scholarshipSessionCalendarEvent,
  scholarshipSessionCreateSchema,
  scholarshipSessionUpdateSchema,
  type ResultApplication,
  type ScholarshipApplicationState,
  type ScholarshipSessionState,
} from '../packages/school-core/src/lib/prospect-scholarship-exams.ts'

// Bursluluk sınavı başvurusu (DOM-KAY-047; ON-136; K-565…K-567). Oturum 2027-02-14, son başvuru
// 2027-02-10; bugün 2027-02-01 (Europe/Istanbul).
const today = '2027-02-01'
const EXAM = 'exam-1'
const SESSION_ID = '11111111-1111-4111-8111-111111111111'
const OTHER_SESSION_ID = '22222222-2222-4222-8222-222222222222'
const session = (overrides: Partial<ScholarshipSessionState> = {}): ScholarshipSessionState => ({
  examId: EXAM,
  status: 'published',
  date: '2027-02-14',
  capacity: 2,
  gradeLevels: [4, 5],
  applicationDeadline: '2027-02-10',
  seated: 0,
  ...overrides,
})
const APPLICANT = {
  kind: 'applicant' as const,
  studentName: 'Ada Şahin',
  gradeLevel: 5,
  guardianName: 'Elif Şahin',
  guardianPhone: '05551112233',
  guardianEmail: 'elif@example.com',
  privacyNoticeVersion: 'aydinlatma-2026-1',
  sessionId: SESSION_ID,
}
const NO_CHECK = { duplicate: false, prospectFound: false }
const code = (expected: string) => (error: unknown) =>
  error instanceof DomainError && error.code === expected

test('DOM-KAY-047: oturum takvimde "Diğer" türünde, tüm kurum hedefli saatli etkinliktir', () => {
  const fields = scholarshipSessionCreateSchema.parse({
    date: '2027-02-14',
    startTime: '10:00',
    endTime: '11:30',
    location: 'A blok konferans salonu',
    capacity: 120,
    gradeLevels: [5, 4, 5],
    applicationDeadline: '2027-02-10',
  })
  assert.deepEqual(fields.gradeLevels, [4, 5])
  const event = scholarshipSessionCalendarEvent('Bursluluk Sınavı 2027', fields)
  assert.equal(event.kind, 'other')
  assert.equal(event.audienceKind, 'institution')
  assert.equal(event.title, 'Bursluluk Sınavı 2027')
  assert.equal(event.location, 'A blok konferans salonu')
  const late = scholarshipSessionCreateSchema.safeParse({
    ...fields,
    applicationDeadline: '2027-02-15',
  })
  assert.equal(late.success, false)
  assert.deepEqual(late.error?.issues[0]?.path, ['applicationDeadline'])
  assert.equal(
    scholarshipSessionCreateSchema.safeParse({ ...fields, endTime: '09:00' }).success,
    false,
  )
  assert.equal(
    scholarshipSessionCreateSchema.safeParse({ ...fields, gradeLevels: [] }).success,
    false,
  )
  assert.equal(
    scholarshipSessionCreateSchema.safeParse({ ...fields, gradeLevels: [13] }).success,
    false,
  )
})

test('DOM-KAY-047: sınav penceresi ocak–mart; dışı yalnız uyarıdır (DOM-FIN-025)', () => {
  assert.equal(isInScholarshipExamWindow('2027-01-01'), true)
  assert.equal(isInScholarshipExamWindow('2027-03-31'), true)
  assert.equal(isInScholarshipExamWindow('2027-04-01'), false)
  assert.equal(isInScholarshipExamWindow('2026-12-31'), false)
})

test('DOM-KAY-047: oturum değişikliği başvuru sayısının ve başvurulu sınıfın altına inmez', () => {
  const update = scholarshipSessionUpdateSchema.parse({
    capacity: 3,
    gradeLevels: [5],
    applicationDeadline: '2027-02-12',
  })
  const current = { date: '2027-02-14', seated: 2, seatedGrades: [5] }
  assert.deepEqual(planScholarshipSessionUpdate(current, update), update)
  assert.throws(
    () => planScholarshipSessionUpdate({ ...current, seated: 4 }, update),
    code('scholarship_session_capacity_below_applications'),
  )
  assert.throws(
    () => planScholarshipSessionUpdate({ ...current, seatedGrades: [4, 5] }, update),
    (error: unknown) =>
      code('scholarship_session_grade_has_applications')(error) &&
      error instanceof Error &&
      error.message.includes('4. sınıf'),
  )
  assert.throws(
    () => planScholarshipSessionUpdate({ ...current, date: '2027-02-11' }, update),
    code('scholarship_session_deadline_after_date'),
  )
})

test('DOM-KAY-047: yeni başvurucu aydınlatmayla, ticari ileti izni varsayılan kapalı alınır', () => {
  const input = scholarshipApplicationSchema.parse(APPLICANT)
  const planned = planScholarshipApplication(EXAM, session(), input, NO_CHECK, today)
  assert.equal(planned.kind, 'applicant')
  if (planned.kind !== 'applicant') return
  assert.equal(planned.guardianEmail, 'elif@example.com')
  assert.deepEqual(
    [planned.marketingSms, planned.marketingEmail, planned.marketingCall],
    [false, false, false],
  )
  assert.equal(planned.applicantKey, 'applicant:05551112233:ada sahin')
  assert.equal(
    scholarshipApplicationSchema.safeParse({ ...APPLICANT, privacyNoticeVersion: '' }).success,
    false,
  )
  const noEmail = scholarshipApplicationSchema.parse({
    ...APPLICANT,
    guardianEmail: '',
    marketingConsent: { email: true },
  })
  assert.throws(
    () => planScholarshipApplication(EXAM, session(), noEmail, NO_CHECK, today),
    code('consent_contact_missing'),
  )
})

test('DOM-KAY-047: mevcut aday yalnız kimliğiyle bağlanır; kurumda yoksa 422', () => {
  const input = scholarshipApplicationSchema.parse({
    kind: 'prospect',
    prospectId: 'pr-1',
    gradeLevel: 4,
    sessionId: SESSION_ID,
  })
  const planned = planScholarshipApplication(
    EXAM,
    session(),
    input,
    { duplicate: false, prospectFound: true },
    today,
  )
  assert.deepEqual(planned, {
    applicantKey: 'prospect:pr-1',
    gradeLevel: 4,
    sessionId: SESSION_ID,
    kind: 'prospect',
    prospectId: 'pr-1',
  })
  assert.throws(
    () => planScholarshipApplication(EXAM, session(), input, NO_CHECK, today),
    code('scholarship_application_prospect_not_found'),
  )
})

test('DOM-KAY-047: aynı öğrenci aynı sınava bir kez; anahtar Türkçe harf duyarsızdır', () => {
  assert.equal(
    scholarshipApplicantKey({
      kind: 'applicant',
      guardianPhone: '05551112233',
      studentName: 'ADA ŞAHİN',
    }),
    scholarshipApplicantKey({
      kind: 'applicant',
      guardianPhone: '05551112233',
      studentName: ' ada  şahin',
    }),
  )
  const input = scholarshipApplicationSchema.parse(APPLICANT)
  assert.throws(
    () =>
      planScholarshipApplication(
        EXAM,
        session(),
        input,
        { duplicate: true, prospectFound: false },
        today,
      ),
    (error: unknown) =>
      code('scholarship_application_duplicate')(error) &&
      error instanceof DomainError &&
      error.kind === 'conflict',
  )
})

test('DOM-KAY-047: kontenjan, son gün, sınıf düzeyi, yayım ve sınav kuralları', () => {
  const input = scholarshipApplicationSchema.parse(APPLICANT)
  const plan = (state: ScholarshipSessionState | null, day = today) =>
    planScholarshipApplication(EXAM, state, input, NO_CHECK, day)
  assert.throws(() => plan(null), code('scholarship_session_not_found'))
  assert.throws(() => plan(session({ examId: 'other' })), code('scholarship_session_not_found'))
  assert.throws(() => plan(session({ status: 'draft' })), code('scholarship_session_not_published'))
  assert.throws(() => plan(session({ status: 'cancelled' })), code('scholarship_session_cancelled'))
  assert.throws(() => plan(session(), '2027-02-11'), code('scholarship_session_deadline_passed'))
  // Takvimden öne alınan oturum gününden sonra da başvuru alınmaz.
  assert.throws(
    () => plan(session({ date: '2027-01-31', applicationDeadline: '2027-02-10' })),
    code('scholarship_session_deadline_passed'),
  )
  assert.doesNotThrow(() => plan(session(), '2027-02-10'))
  assert.throws(
    () => plan(session({ gradeLevels: [6] })),
    code('scholarship_session_grade_not_allowed'),
  )
  assert.throws(() => plan(session({ seated: 2 })), code('scholarship_session_full'))
})

test('DOM-KAY-047: oturum değiştirme ve iptal; sonucu girilmiş başvuru değişmez', () => {
  const application: ScholarshipApplicationState = {
    status: 'active',
    sessionId: SESSION_ID,
    gradeLevel: 5,
    hasResult: false,
  }
  const target = { ...session(), id: OTHER_SESSION_ID }
  assert.doesNotThrow(() => planScholarshipApplicationMove(EXAM, application, target, today))
  assert.throws(
    () => planScholarshipApplicationMove(EXAM, application, { ...target, id: SESSION_ID }, today),
    code('scholarship_application_same_session'),
  )
  assert.throws(
    () => planScholarshipApplicationMove(EXAM, application, { ...target, seated: 2 }, today),
    code('scholarship_session_full'),
  )
  assert.throws(
    () => planScholarshipApplicationMove(EXAM, application, { ...target, examId: 'x' }, today),
    code('scholarship_session_not_found'),
  )
  assert.throws(
    () => planScholarshipApplicationMove(EXAM, { ...application, hasResult: true }, target, today),
    code('scholarship_application_has_result'),
  )
  assert.doesNotThrow(() => assertScholarshipApplicationCancellable(application))
  assert.throws(
    () => assertScholarshipApplicationCancellable({ ...application, status: 'cancelled' }),
    code('scholarship_application_cancelled'),
  )
  assert.throws(
    () => assertScholarshipApplicationCancellable({ ...application, hasResult: true }),
    code('scholarship_application_has_result'),
  )
})

const APPLICATION: ResultApplication = {
  id: '33333333-3333-4333-8333-333333333333',
  applicationNo: 12,
  academicYear: 2027,
  status: 'active',
  prospectId: null,
  studentName: 'Ada Şahin',
  hasResult: false,
}

test('DOM-KAY-047: sonuç başvuruya bağlanır; iptal, yıl ve ikinci sonuç reddedilir (K-567)', () => {
  assert.deepEqual(planResultApplication(APPLICATION, 2027), {
    applicationId: APPLICATION.id,
    candidateName: 'Ada Şahin',
    subjectKind: null,
    subjectId: null,
  })
  assert.deepEqual(
    planResultApplication({ ...APPLICATION, prospectId: 'pr-1' }, 2027).subjectId,
    'pr-1',
  )
  assert.throws(
    () => planResultApplication({ ...APPLICATION, status: 'cancelled' }, 2027),
    code('scholarship_result_application_cancelled'),
  )
  assert.throws(
    () => planResultApplication(APPLICATION, 2026),
    code('scholarship_result_application_year'),
  )
  assert.throws(
    () => planResultApplication({ ...APPLICATION, hasResult: true }, 2027),
    code('scholarship_result_application_exists'),
  )
  assert.throws(
    () => planResultApplication({ ...APPLICATION, studentName: null }, 2027),
    code('scholarship_result_application_incomplete'),
  )
  const base = { academicYear: 2027, examName: 'Bursluluk', examDate: '2027-02-14', score: 90 }
  assert.equal(
    recordScholarshipResultSchema.safeParse({ ...base, applicationId: APPLICATION.id }).success,
    true,
  )
  assert.equal(
    recordScholarshipResultSchema.safeParse({
      ...base,
      applicationId: APPLICATION.id,
      candidateName: 'Ada',
    }).success,
    false,
  )
})

test('DOM-KAY-047: CSV başvuru no ile eşlenir; ad boş olabilir, yazılıysa aynı olmalı (K-567)', () => {
  const rows = parseScholarshipResultsCsv(
    'ad soyad;puan;sıra;başvuru no\n;92,5;1;12\nCan Demir;80;;\nada şahin;70;;13\n',
  )
  assert.deepEqual(
    rows.map((row) => [row.candidateName, row.applicationNo]),
    [
      [null, 12],
      ['Can Demir', null],
      ['ada şahin', 13],
    ],
  )
  const applications = new Map([
    [12, APPLICATION],
    [13, { ...APPLICATION, id: '44444444-4444-4444-8444-444444444444', applicationNo: 13 }],
  ])
  const linked = linkScholarshipResultRows(rows, applications, 2027)
  assert.deepEqual(
    linked.map((row) => [row.candidateName, row.link?.applicationId ?? null]),
    [
      ['Ada Şahin', APPLICATION.id],
      ['Can Demir', null],
      ['Ada Şahin', '44444444-4444-4444-8444-444444444444'],
    ],
  )
  const failsAt = (raw: string, line: number, map = applications) =>
    assert.throws(
      () => linkScholarshipResultRows(parseScholarshipResultsCsv(raw), map, 2027),
      (error: unknown) =>
        code('scholarship_result_csv_invalid')(error) &&
        error instanceof Error &&
        error.message.startsWith(`CSV ${String(line)}. satır`),
    )
  failsAt('ad soyad;puan;başvuru no\n;90;99\n', 2)
  failsAt('ad soyad;puan;başvuru no\n;90;12\n;80;12\n', 3)
  failsAt('ad soyad;puan;başvuru no\nCan Demir;90;12\n', 2)
  failsAt(
    'ad soyad;puan;başvuru no\n;90;12\n',
    2,
    new Map([[12, { ...APPLICATION, hasResult: true }]]),
  )
  assert.throws(
    () => parseScholarshipResultsCsv('ad soyad;puan;başvuru no\n;90;\n'),
    code('scholarship_result_csv_invalid'),
  )
  assert.throws(
    () => parseScholarshipResultsCsv('ad soyad;puan;başvuru no\nAda;90;1a\n'),
    code('scholarship_result_csv_invalid'),
  )
})
