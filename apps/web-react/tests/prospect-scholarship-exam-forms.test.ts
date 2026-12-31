import assert from 'node:assert/strict'
import { test } from 'node:test'
import type {
  ScholarshipApplicationRow,
  ScholarshipExamRow,
  ScholarshipSessionRow,
} from '@kampus/react-shared/use-prospect-scholarship-exams.ts'
import {
  scholarshipTicketDocument,
  scholarshipTicketFilename,
} from '../src/lib/pdf/templates/prospect-scholarship-exam-ticket.ts'
import {
  resultBody,
  resultDefaults,
  resultFormSchema,
} from '../src/pages/finance/finance-scholarship-offer-forms.ts'
import {
  applicationActions,
  applicationBody,
  applicationDefaults,
  applicationFormField,
  applicationFormSchema,
  applicationListRow,
  applicationOptionLabel,
  createSessionBody,
  examBody,
  examDefaults,
  sessionDefaults,
  sessionFormSchema,
  sessionListRow,
  sessionOpen,
  sessionRulesBody,
} from '../src/pages/crm/prospect-scholarship-exam-forms.ts'
import { PRIVACY_NOTICE_VERSION } from '../src/pages/crm/prospect-forms.ts'
import { allTexts, measurer } from './support/pdf-measurer.ts'

// Bursluluk sınavı ekranının form, satır ve giriş belgesi mantığı (DOM-KAY-047; ON-136).

const SESSION: ScholarshipSessionRow = {
  id: 'ss-1',
  calendarEventId: 'ev-1',
  calendarVersion: 2,
  date: '2027-02-14',
  startTime: '10:00',
  endTime: '11:30',
  location: 'A salonu',
  status: 'published',
  cancelReason: null,
  capacity: 40,
  gradeLevels: [5, 6],
  applicationDeadline: '2027-02-10',
  seated: 12,
  remaining: 28,
  outsideExamWindow: false,
  version: 1,
}
const EXAM: ScholarshipExamRow = {
  id: 'ex-1',
  name: 'Bursluluk Sınavı 2027',
  academicYear: 2027,
  applicationCount: 12,
  createdAt: '2026-10-06T09:00:00.000Z',
  version: 1,
  sessions: [SESSION],
}
const APPLICATION: ScholarshipApplicationRow = {
  id: 'ap-1',
  applicationNo: 12,
  examId: 'ex-1',
  sessionId: 'ss-1',
  kind: 'applicant',
  prospectId: null,
  studentName: 'Ada Şahin',
  gradeLevel: 5,
  guardianName: 'Elif Şahin',
  guardianPhone: '05551112233',
  guardianEmail: null,
  marketingConsent: { sms: false, email: false, call: false },
  privacyNoticeVersion: PRIVACY_NOTICE_VERSION,
  status: 'active',
  cancelledAt: null,
  createdAt: '2026-10-06T09:00:00.000Z',
  resultId: null,
  version: 1,
  session: {
    date: '2027-02-14',
    startTime: '10:00',
    endTime: '11:30',
    location: 'A salonu',
    status: 'published',
  },
}

test('DOM-KAY-047: sınav ve oturum formu gövdesi; son başvuru oturumdan sonra olamaz (K-566)', () => {
  assert.deepEqual(examBody(examDefaults(2027)), {
    name: 'Bursluluk Sınavı 2027',
    academicYear: 2027,
  })
  const values = {
    ...sessionDefaults(),
    date: '2027-02-14',
    location: ' A salonu ',
    capacity: '40',
    gradeLevels: [6, 5],
    applicationDeadline: '2027-02-10',
  }
  assert.equal(sessionFormSchema.safeParse(values).success, true)
  assert.deepEqual(createSessionBody(values), {
    date: '2027-02-14',
    startTime: '10:00',
    endTime: '11:30',
    location: 'A salonu',
    capacity: 40,
    gradeLevels: [5, 6],
    applicationDeadline: '2027-02-10',
  })
  for (const bad of [
    { ...values, applicationDeadline: '2027-02-15' },
    { ...values, gradeLevels: [] },
    { ...values, capacity: '0' },
    { ...values, endTime: '09:00' },
  ])
    assert.equal(sessionFormSchema.safeParse(bad).success, false, JSON.stringify(bad))
  assert.deepEqual(sessionRulesBody(sessionDefaults(SESSION)), {
    capacity: 40,
    gradeLevels: [5, 6],
    applicationDeadline: '2027-02-10',
  })
  const row = sessionListRow({ ...SESSION, outsideExamWindow: true })
  assert.equal(row.seats, '12 / 40')
  assert.equal(row.grades, '5, 6. sınıf')
  assert.match(row.warning ?? '', /Ocak–mart/)
})

test('DOM-KAY-047: başvuruya açık oturum yayımlı, son günü geçmemiş, boş yerli ve sınıfa açıktır (K-565)', () => {
  assert.equal(sessionOpen(SESSION, '2027-02-10', 5), true)
  assert.equal(sessionOpen(SESSION, '2027-02-11', 5), false, 'son gün geçti')
  assert.equal(sessionOpen(SESSION, '2027-02-01', 7), false, 'sınıf yok')
  assert.equal(sessionOpen({ ...SESSION, remaining: 0 }, '2027-02-01'), false, 'dolu')
  assert.equal(sessionOpen({ ...SESSION, status: 'draft' }, '2027-02-01'), false, 'taslak')
})

test('DOM-KAY-047: yeni başvurucu aydınlatma ister, ticari ileti izni varsayılan kapalı; aday yalnız kimlik gönderir', () => {
  const values = {
    ...applicationDefaults(),
    studentName: ' Ada Şahin ',
    guardianName: 'Elif Şahin',
    guardianPhone: '0555 111 22 33',
    gradeLevel: '5',
    sessionId: 'ss-1',
  }
  assert.equal(applicationFormSchema.safeParse(values).success, false, 'aydınlatma yok')
  const shown = { ...values, noticeShown: true }
  assert.equal(applicationFormSchema.safeParse(shown).success, true)
  assert.deepEqual(applicationBody(shown), {
    kind: 'applicant',
    studentName: 'Ada Şahin',
    guardianName: 'Elif Şahin',
    guardianPhone: '05551112233',
    privacyNoticeVersion: PRIVACY_NOTICE_VERSION,
    marketingConsent: { sms: false, email: false, call: false },
    gradeLevel: 5,
    sessionId: 'ss-1',
  })
  assert.equal(
    applicationFormSchema.safeParse({ ...shown, emailConsent: true }).success,
    false,
    'e-posta izni adres ister',
  )
  const prospect = {
    ...applicationDefaults(),
    mode: 'prospect' as const,
    gradeLevel: '6',
    sessionId: 'ss-1',
  }
  assert.equal(applicationFormSchema.safeParse(prospect).success, false, 'aday seçilmedi')
  assert.deepEqual(applicationBody({ ...prospect, prospectId: 'pr-1' }), {
    kind: 'prospect',
    prospectId: 'pr-1',
    gradeLevel: 6,
    sessionId: 'ss-1',
  })
  assert.equal(applicationFormField('marketingConsent.email'), 'emailConsent')
  assert.equal(applicationFormField('sessionId'), 'sessionId')
  assert.equal(applicationFormField('kind'), null)
})

test('DOM-KAY-047: başvuru satırı ve işlemleri; sonucu girilmiş başvuru taşınmaz ve iptal edilmez', () => {
  const row = applicationListRow(APPLICATION)
  assert.equal(row.number, '0012')
  assert.equal(row.statusLabel, 'Başvurdu')
  assert.match(row.session, /14 Şubat 2027 · 10:00–11:30 · A salonu/)
  assert.deepEqual(applicationActions(APPLICATION), { move: true, cancel: true, ticket: true })
  const scored = { ...APPLICATION, resultId: 'r-1' }
  assert.equal(applicationListRow(scored).statusLabel, 'Sonuç girildi')
  assert.deepEqual(applicationActions(scored), { move: false, cancel: false, ticket: true })
  assert.deepEqual(applicationActions({ ...APPLICATION, status: 'cancelled' }), {
    move: false,
    cancel: false,
    ticket: false,
  })
  assert.equal(applicationOptionLabel(APPLICATION), '0012 · Ada Şahin · 5. sınıf')
})

test('DOM-KAY-047: giriş belgesi başvuru no, öğrenci, oturum, salon, saat ve getirilecekleri taşır; veli iletişimi yoktur', () => {
  const text = allTexts(
    scholarshipTicketDocument(measurer, EXAM, APPLICATION, {
      institution: 'Akademi Özel Okulları',
      generatedAt: new Date('2026-10-06T09:00:00.000Z'),
    }),
  ).join(' ')
  for (const part of [
    'Bursluluk sınavı giriş belgesi',
    '0012',
    'Ada Şahin',
    '5. sınıf',
    'Bursluluk Sınavı 2027',
    '2027–2028',
    '14 Şubat 2027',
    '10:00–11:30',
    'A salonu',
    'Getirilecekler',
  ])
    assert.ok(text.includes(part), part)
  assert.ok(!text.includes('05551112233'), 'veli telefonu belgeye girmez')
  assert.equal(scholarshipTicketFilename(APPLICATION), 'sinav-giris-belgesi-0012.pdf')
})

test('DOM-KAY-047, K-567: sonuç formu başvuru seçilince yalnız applicationId gönderir', () => {
  const values = {
    ...resultDefaults(2027),
    examName: 'Bursluluk Sınavı 2027',
    examDate: '2027-02-14',
    score: '88',
    subjectKind: 'application' as const,
    scholarshipExamId: 'ex-1',
  }
  assert.equal(resultFormSchema.safeParse(values).success, false, 'başvuru seçilmedi')
  const body = resultBody({ ...values, subjectId: 'ap-1' })
  assert.equal(body.applicationId, 'ap-1')
  assert.equal(body.subject, undefined)
  assert.equal(body.candidateName, undefined)
})
