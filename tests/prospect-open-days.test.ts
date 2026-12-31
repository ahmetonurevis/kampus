import test from 'node:test'
import assert from 'node:assert/strict'
import { createSeed } from '../packages/school-core/src/data/seed.ts'
import type { Participant } from '../packages/school-core/src/lib/communication.ts'
import { DomainError } from '../packages/school-core/src/lib/errors.ts'
import {
  assertOpenDayCapacity,
  assertOpenDayRegistrationCancellable,
  openDayCalendarEvent,
  openDayConversionSchema,
  openDayCreateSchema,
  openDayProspectInput,
  openDayRegistrationSchema,
  planOpenDayAttendance,
  planOpenDayRegistration,
  type ConvertibleRegistration,
  type OpenDayState,
} from '../packages/school-core/src/lib/prospect-open-days.ts'
import { createProspect } from '../packages/school-core/src/lib/prospects.ts'

// Tanıtım günü (DOM-KAY-046; ON-135; K-559…K-561). Etkinlik günü 2026-10-10 (Europe/Istanbul).
const today = '2026-10-06'
const openDay = (overrides: Partial<OpenDayState> = {}): OpenDayState => ({
  status: 'published',
  date: '2026-10-10',
  capacity: 2,
  ...overrides,
})
const CREATE = {
  title: 'Ortaokul tanıtım günü',
  date: '2026-10-10',
  startTime: '10:00',
  endTime: '12:00',
  location: 'Konferans salonu',
  capacity: 40,
}
const VISITOR = {
  kind: 'visitor' as const,
  fullName: 'Tanıtım Veli',
  phone: '05551112233',
  interest: '7. sınıf',
  privacyNoticeVersion: 'aydinlatma-2026-1',
}
const CHECK = { seated: 0, duplicate: false, prospectFound: true }

function rejects(run: () => unknown, code: string) {
  assert.throws(run, (error: unknown) => error instanceof DomainError && error.code === code)
}

test('DOM-KAY-046: tanıtım günü takvimde mevcut tür, tüm kurum ve saatli etkinlik olur', () => {
  const parsed = openDayCreateSchema.parse(CREATE)
  assert.deepEqual(openDayCalendarEvent(parsed), {
    title: 'Ortaokul tanıtım günü',
    kind: 'other',
    allDay: false,
    startDate: '2026-10-10',
    endDate: '2026-10-10',
    startTime: '10:00',
    endTime: '12:00',
    location: 'Konferans salonu',
    description: null,
    audienceKind: 'institution',
    audienceIds: [],
  })
})

test('DOM-KAY-046: takvim kuralı (bitiş saati) gün alanına göre hata verir; kontenjan 1–500', () => {
  const result = openDayCreateSchema.safeParse({ ...CREATE, endTime: '09:00' })
  assert.equal(result.success, false)
  assert.deepEqual(
    result.error?.issues.map((issue) => issue.path.join('.')),
    ['endTime'],
  )
  for (const capacity of [0, 501, 2.5])
    assert.equal(openDayCreateSchema.safeParse({ ...CREATE, capacity }).success, false)
  assert.equal(openDayCreateSchema.safeParse({ ...CREATE, kind: 'holiday' }).success, false)
})

test('K-559: kontenjan kayıtlı kişi sayısının altına inemez', () => {
  assert.doesNotThrow(() => assertOpenDayCapacity(3, 3))
  rejects(() => assertOpenDayCapacity(2, 3), 'open_day_capacity_below_registrations')
})

test('DOM-KAY-046: ziyaretçi kaydı ticari ileti izni varsayılan kapalı, e-posta boşsa yok', () => {
  const parsed = openDayRegistrationSchema.parse({ ...VISITOR, email: '' })
  assert.deepEqual(planOpenDayRegistration(openDay(), parsed, CHECK, today), {
    kind: 'visitor',
    fullName: 'Tanıtım Veli',
    phone: '05551112233',
    email: null,
    interest: '7. sınıf',
    privacyNoticeVersion: 'aydinlatma-2026-1',
    marketingSms: false,
    marketingEmail: false,
    marketingCall: false,
  })
  rejects(
    () =>
      planOpenDayRegistration(
        openDay(),
        openDayRegistrationSchema.parse({ ...VISITOR, marketingConsent: { email: true } }),
        CHECK,
        today,
      ),
    'consent_contact_missing',
  )
})

test('DOM-KAY-003: aydınlatma sürümü olmadan ve bilinmeyen alanla ziyaretçi kaydı yok', () => {
  assert.equal(
    openDayRegistrationSchema.safeParse({ ...VISITOR, privacyNoticeVersion: undefined }).success,
    false,
  )
  assert.equal(openDayRegistrationSchema.safeParse({ ...VISITOR, tcNo: '1' }).success, false)
  assert.equal(openDayRegistrationSchema.safeParse({ kind: 'prospect' }).success, false)
})

test('DOM-KAY-046: kayıt yalnız yayımlanmış ve günü geçmemiş etkinliğe, etkinlik günü dahil', () => {
  const prospect = openDayRegistrationSchema.parse({ kind: 'prospect', prospectId: 'pr1' })
  assert.deepEqual(planOpenDayRegistration(openDay(), prospect, CHECK, '2026-10-10'), {
    kind: 'prospect',
    prospectId: 'pr1',
  })
  rejects(
    () => planOpenDayRegistration(openDay({ status: 'draft' }), prospect, CHECK, today),
    'open_day_not_published',
  )
  rejects(
    () => planOpenDayRegistration(openDay({ status: 'cancelled' }), prospect, CHECK, today),
    'open_day_cancelled',
  )
  rejects(() => planOpenDayRegistration(openDay(), prospect, CHECK, '2026-10-11'), 'open_day_ended')
  rejects(
    () => planOpenDayRegistration(openDay(), prospect, { ...CHECK, prospectFound: false }, today),
    'open_day_prospect_not_found',
  )
})

test('K-559: aynı kişi ikinci kez kaydolamaz (409); kontenjan doluysa ret, bekleme listesi yok', () => {
  const parsed = openDayRegistrationSchema.parse(VISITOR)
  assert.throws(
    () =>
      planOpenDayRegistration(openDay(), parsed, { ...CHECK, duplicate: true, seated: 2 }, today),
    (error: unknown) =>
      error instanceof DomainError &&
      error.code === 'open_day_registration_duplicate' &&
      error.kind === 'conflict' &&
      error.path?.[0] === 'phone',
  )
  rejects(
    () => planOpenDayRegistration(openDay(), parsed, { ...CHECK, seated: 2 }, today),
    'open_day_full',
  )
  assert.doesNotThrow(() =>
    planOpenDayRegistration(openDay(), parsed, { ...CHECK, seated: 1 }, today),
  )
})

test('DOM-KAY-046: katılım etkinlik günü işaretlenir ve düzeltilir', () => {
  const registered = { status: 'registered' as const, converted: false }
  assert.equal(planOpenDayAttendance(openDay(), registered, true, '2026-10-10'), 'attended')
  assert.equal(
    planOpenDayAttendance(openDay(), { status: 'attended', converted: false }, false, '2026-10-12'),
    'no_show',
  )
  rejects(() => planOpenDayAttendance(openDay(), registered, true, today), 'open_day_not_started')
  rejects(
    () => planOpenDayAttendance(openDay({ status: 'cancelled' }), registered, true, '2026-10-10'),
    'open_day_not_published',
  )
  rejects(
    () =>
      planOpenDayAttendance(
        openDay(),
        { status: 'cancelled', converted: false },
        true,
        '2026-10-10',
      ),
    'open_day_registration_cancelled',
  )
  rejects(
    () =>
      planOpenDayAttendance(
        openDay(),
        { status: 'attended', converted: true },
        false,
        '2026-10-10',
      ),
    'open_day_registration_converted',
  )
  rejects(
    () =>
      planOpenDayAttendance(
        openDay(),
        { status: 'attended', converted: false },
        true,
        '2026-10-10',
      ),
    'open_day_attendance_unchanged',
  )
})

test('DOM-KAY-046: yalnız katılımı işaretlenmemiş kayıt iptal edilir', () => {
  assert.doesNotThrow(() => assertOpenDayRegistrationCancellable('registered'))
  rejects(
    () => assertOpenDayRegistrationCancellable('cancelled'),
    'open_day_registration_cancelled',
  )
  rejects(() => assertOpenDayRegistrationCancellable('attended'), 'open_day_attendance_marked')
  rejects(() => assertOpenDayRegistrationCancellable('no_show'), 'open_day_attendance_marked')
})

const attendedVisitor = (overrides: Partial<ConvertibleRegistration> = {}) => ({
  status: 'attended' as const,
  prospectId: null,
  fullName: 'Tanıtım Veli',
  phone: '05551112233',
  email: 'veli@example.com',
  interest: '7. sınıf',
  privacyNoticeVersion: 'aydinlatma-2026-1',
  marketingSms: true,
  marketingEmail: false,
  marketingCall: false,
  ...overrides,
})

test('K-560: katılan ziyaretçi "Tanıtım günü" kaynaklı adaya dönüşür, ziyaretçi veli adıdır', () => {
  const state = createSeed(new Date('2026-10-06T09:00:00.000Z'))
  const front: Participant = { role: 'onburo', links: [], userId: 'u-front' }
  const input = openDayProspectInput(
    attendedVisitor(),
    openDayConversionSchema.parse({ name: 'Tanıtım Öğrenci', branchId: 'b1' }),
  )
  const prospect = createProspect(
    state,
    front,
    input,
    (prefix) => `${prefix}-open-day`,
    '2026-10-10T09:00:00.000Z',
  )
  assert.equal(prospect.source, 'Tanıtım günü')
  assert.equal(prospect.name, 'Tanıtım Öğrenci')
  assert.equal(prospect.guardianName, 'Tanıtım Veli')
  assert.equal(prospect.phone, '05551112233')
  assert.equal(prospect.email, 'veli@example.com')
  assert.equal(prospect.privacyNotice?.version, 'aydinlatma-2026-1')
  assert.equal(prospect.marketingConsent?.sms.granted, true)
  assert.equal(prospect.marketingConsent?.email.granted, false)
})

test('K-560: yetişkin kursiyerde veli yazılmaz; katılmayan ya da adayı olan dönüşmez', () => {
  const adult = openDayProspectInput(
    attendedVisitor({ email: null }),
    openDayConversionSchema.parse({ name: 'Tanıtım Veli', branchId: 'b1', minor: false }),
  )
  assert.equal('guardianName' in adult, false)
  assert.equal('email' in adult, false)
  assert.equal(adult.minor, false)
  const body = openDayConversionSchema.parse({ name: 'Aday', branchId: 'b1' })
  rejects(
    () => openDayProspectInput(attendedVisitor({ status: 'no_show' }), body),
    'open_day_registration_not_attended',
  )
  rejects(
    () => openDayProspectInput(attendedVisitor({ prospectId: 'pr1' }), body),
    'open_day_registration_has_prospect',
  )
  rejects(
    () => openDayProspectInput(attendedVisitor({ phone: null }), body),
    'open_day_registration_incomplete',
  )
})
