import assert from 'node:assert/strict'
import { test } from 'node:test'
import type {
  OpenDayRegistrationRow,
  OpenDayRow,
} from '@kampus/react-shared/use-prospect-open-days.ts'
import {
  conversionBody,
  conversionDefaults,
  conversionFormSchema,
  createOpenDayBody,
  openDayDefaults,
  openDayFormSchema,
  openDayListRow,
  registrationActions,
  registrationBody,
  registrationDefaults,
  registrationFormField,
  registrationFormSchema,
  registrationListRow,
} from '../src/pages/crm/prospect-open-day-forms.ts'
import { PRIVACY_NOTICE_VERSION } from '../src/pages/crm/prospect-forms.ts'

// Tanıtım günü ekranının form ve satır mantığı (DOM-KAY-046; ON-135).

const OPEN_DAY: OpenDayRow = {
  id: 'od-1',
  calendarEventId: 'ev-1',
  calendarVersion: 2,
  title: 'Bahar tanıtım günü',
  date: '2027-01-10',
  startTime: '10:00',
  endTime: '12:00',
  location: 'Konferans salonu',
  status: 'published',
  cancelReason: null,
  capacity: 30,
  seated: 12,
  attended: 0,
  remaining: 18,
  createdAt: '2026-12-01T09:00:00.000Z',
  updatedAt: '2026-12-01T09:00:00.000Z',
  version: 1,
}

const REGISTRATION: OpenDayRegistrationRow = {
  id: 'reg-1',
  kind: 'visitor',
  prospectId: null,
  name: 'Test Ziyaretçi',
  phone: '05321112233',
  email: null,
  interest: '5. sınıf',
  marketingConsent: { sms: false, email: false, call: false },
  privacyNoticeVersion: PRIVACY_NOTICE_VERSION,
  status: 'registered',
  registeredAt: '2026-12-02T09:00:00.000Z',
  attendanceMarkedAt: null,
  convertedAt: null,
  version: 1,
}

test('DOM-KAY-046: tanıtım günü formu bitişi başlangıçtan sonra ve kontenjanı sınırlı ister', () => {
  const values = openDayDefaults('2027-01-10')
  assert.equal(openDayFormSchema.safeParse({ ...values, location: 'Salon' }).success, true)
  const reversed = openDayFormSchema.safeParse({ ...values, location: 'Salon', endTime: '09:00' })
  assert.equal(reversed.success, false)
  assert.deepEqual(reversed.error?.issues[0]?.path, ['endTime'])
  for (const capacity of ['0', '501', '2,5', ''])
    assert.equal(
      openDayFormSchema.safeParse({ ...values, location: 'Salon', capacity }).success,
      false,
      capacity,
    )
  assert.deepEqual(createOpenDayBody({ ...values, title: ' Açık kapı ', location: ' Salon ' }), {
    title: 'Açık kapı',
    date: '2027-01-10',
    startTime: '10:00',
    endTime: '12:00',
    location: 'Salon',
    capacity: 30,
  })
})

test('DOM-KAY-046: liste satırı takvim durumunu ve doluluğu gösterir', () => {
  const row = openDayListRow(OPEN_DAY)
  assert.equal(row.statusLabel, 'Yayımlandı')
  assert.equal(row.seats, '12 / 30')
  assert.match(row.when, /10:00–12:00$/)
})

test('DOM-KAY-046: ziyaretçi kaydı aydınlatma onayı ister, ticari izin varsayılan kapalı gider', () => {
  const base = {
    ...registrationDefaults(),
    fullName: 'Test Ziyaretçi',
    phone: '0532 111 22 33',
    interest: '5. sınıf',
  }
  const missingNotice = registrationFormSchema.safeParse(base)
  assert.equal(missingNotice.success, false)
  assert.deepEqual(missingNotice.error?.issues[0]?.path, ['noticeShown'])
  const emailWithoutAddress = registrationFormSchema.safeParse({
    ...base,
    noticeShown: true,
    emailConsent: true,
  })
  assert.deepEqual(emailWithoutAddress.error?.issues[0]?.path, ['emailConsent'])
  const values = { ...base, noticeShown: true }
  assert.equal(registrationFormSchema.safeParse(values).success, true)
  assert.deepEqual(registrationBody(values), {
    kind: 'visitor',
    fullName: 'Test Ziyaretçi',
    phone: '05321112233',
    interest: '5. sınıf',
    privacyNoticeVersion: PRIVACY_NOTICE_VERSION,
    marketingConsent: { sms: false, email: false, call: false },
  })
})

test('DOM-KAY-046: mevcut aday kaydı yalnız aday kimliğini gönderir', () => {
  const values = { ...registrationDefaults(), mode: 'prospect' as const }
  assert.deepEqual(registrationFormSchema.safeParse(values).error?.issues[0]?.path, ['prospectId'])
  assert.deepEqual(registrationBody({ ...values, prospectId: 'pr-1' }), {
    kind: 'prospect',
    prospectId: 'pr-1',
  })
  assert.equal(registrationFormField('marketingConsent.email'), 'emailConsent')
  assert.equal(registrationFormField('phone'), 'phone')
  assert.equal(registrationFormField('kind'), null)
})

test('DOM-KAY-046: satır işlemleri etkinlik günü ve kayıt durumuna göre açılır', () => {
  const before = registrationActions(OPEN_DAY, REGISTRATION, '2027-01-09')
  assert.deepEqual(before, { attended: false, noShow: false, cancel: true, convert: false })
  const onDay = registrationActions(OPEN_DAY, REGISTRATION, '2027-01-10')
  assert.deepEqual(onDay, { attended: true, noShow: true, cancel: true, convert: false })
  const attended = { ...REGISTRATION, status: 'attended' as const }
  assert.deepEqual(registrationActions(OPEN_DAY, attended, '2027-01-10'), {
    attended: false,
    noShow: true,
    cancel: false,
    convert: true,
  })
  const converted = { ...attended, prospectId: 'pr-1', convertedAt: '2027-01-10T12:00:00.000Z' }
  assert.deepEqual(registrationActions(OPEN_DAY, converted, '2027-01-10'), {
    attended: false,
    noShow: false,
    cancel: false,
    convert: false,
  })
  const draft = { ...OPEN_DAY, status: 'draft' as const }
  assert.equal(registrationActions(draft, REGISTRATION, '2027-01-10').attended, false)
  assert.equal(registrationListRow(converted).kindLabel, 'Adaya dönüştü')
  assert.equal(registrationListRow({ ...REGISTRATION, name: null }).name, 'Aday kaydı yok')
})

test('DOM-KAY-046: dönüşüm formu dil okulunda yaş grubunu ister, okulda göndermez', () => {
  const school = conversionFormSchema('school')
  const schoolValues = {
    ...conversionDefaults(REGISTRATION, 'school', 'br-1'),
    name: 'Aday Öğrenci',
  }
  assert.equal(schoolValues.name, 'Aday Öğrenci')
  assert.equal(conversionDefaults(REGISTRATION, 'school', 'br-1').name, '')
  assert.equal(school.safeParse(schoolValues).success, true)
  assert.deepEqual(conversionBody(schoolValues, 'school'), {
    name: 'Aday Öğrenci',
    branchId: 'br-1',
  })

  const language = conversionFormSchema('language_school')
  const languageValues = conversionDefaults(REGISTRATION, 'language_school', 'br-1')
  assert.equal(languageValues.name, 'Test Ziyaretçi')
  assert.deepEqual(language.safeParse(languageValues).error?.issues[0]?.path, ['minor'])
  assert.deepEqual(conversionBody({ ...languageValues, minor: 'no' }, 'language_school'), {
    name: 'Test Ziyaretçi',
    branchId: 'br-1',
    minor: false,
  })
})
