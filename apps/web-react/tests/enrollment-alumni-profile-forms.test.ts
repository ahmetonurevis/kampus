import assert from 'node:assert/strict'
import { test } from 'node:test'
import type {
  AlumniProfileDetail,
  AlumniProfileRow,
} from '@kampus/react-shared/use-enrollment-alumni-profiles.ts'
import {
  alumniProfileBody,
  alumniProfileFormDefaults,
  alumniProfileFormField,
  alumniProfileFormSchema,
  alumniProfileListRow,
  consentGuardians,
  consentSummary,
  graduationYearOptions,
} from '../src/pages/crm/enrollment-alumni-profile-forms.ts'

// Mezun profili formları (DOM-KAY-049; ON-252).

const empty = {
  contactEmail: null,
  contactPhone: null,
  occupation: null,
  currentSchool: null,
  city: null,
}
const row = (overrides: Partial<AlumniProfileRow> = {}): AlumniProfileRow => ({
  id: 'ap-1',
  studentId: 's-1',
  studentName: 'Deniz Yılmaz',
  schoolNumber: '2022001',
  graduationYear: 2026,
  graduationDate: '2026-06-26',
  lastClassName: '12-A',
  consent: {
    status: 'none',
    givenAt: null,
    givenBy: null,
    guardianParentId: null,
    noticeVersion: null,
    withdrawnAt: null,
  },
  ...empty,
  directory: {
    listed: false,
    listedAt: null,
    showOccupation: false,
    showCity: false,
    showEmail: false,
  },
  openedAt: '2026-06-26T08:00:00.000Z',
  version: 1,
  ...overrides,
})

test('DOM-KAY-049: liste satırı rıza durumunu ve rızayla tutulan iletişimi gösterir', () => {
  assert.deepEqual(alumniProfileListRow(row()), {
    id: 'ap-1',
    student: 'Deniz Yılmaz',
    number: '2022001',
    year: 2026,
    lastClass: '12-A',
    consentStatus: 'none',
    consentLabel: 'Rıza yok',
    contact: '—',
  })
  const given = alumniProfileListRow(
    row({
      consent: { ...row().consent, status: 'given' },
      contactEmail: 'deniz@example.com',
      contactPhone: '05321234567',
    }),
  )
  assert.equal(given.contact, 'deniz@example.com · 05321234567')
  assert.equal(given.consentLabel, 'Rıza verildi')
})

test('DOM-KAY-049: rıza özeti vereni, sürümü ve geri almayı yazar', () => {
  assert.equal(consentSummary(row(), null), 'Rıza kaydı yok.')
  const consent = {
    status: 'withdrawn' as const,
    givenAt: '2026-07-01T09:00:00.000Z',
    givenBy: 'guardian' as const,
    guardianParentId: 'p1',
    noticeVersion: 'mezun-aydinlatma-2026-1',
    withdrawnAt: '2026-08-01T09:00:00.000Z',
  }
  const summary = consentSummary({ consent }, 'Ayşe Yılmaz')
  assert.match(summary, /^Velisi \(Ayşe Yılmaz\) · .*2026 · mezun-aydinlatma-2026-1 · geri alındı/)
})

test('DOM-KAY-049 K-571: veli rızasını yalnız velayetli ve iletişimi kısıtsız veli verir', () => {
  const guardians: AlumniProfileDetail['guardians'] = [
    { parentId: 'p1', name: 'Ayşe', custody: 'full', contactRestricted: false },
    { parentId: 'p2', name: 'Kemal', custody: 'none', contactRestricted: false },
    { parentId: 'p3', name: 'Ali', custody: 'full', contactRestricted: true },
  ]
  assert.deepEqual(
    consentGuardians(guardians).map((guardian) => guardian.parentId),
    ['p1'],
  )
})

test('DOM-KAY-049: form yalnız değişen alanları gönderir, boş alan boşaltır', () => {
  const current = { ...empty, city: 'İzmir', occupation: 'Mühendis' }
  const values = alumniProfileFormDefaults(current)
  assert.deepEqual(values, {
    contactEmail: '',
    contactPhone: '',
    occupation: 'Mühendis',
    currentSchool: '',
    city: 'İzmir',
  })
  assert.equal(alumniProfileBody(values, current), null)
  assert.deepEqual(
    alumniProfileBody({ ...values, city: '', currentSchool: ' Ege Üniversitesi ' }, current),
    { currentSchool: 'Ege Üniversitesi', city: null },
  )
  assert.equal(alumniProfileFormSchema.safeParse(values).success, true)
  assert.equal(alumniProfileFormSchema.safeParse({ ...values, contactPhone: '532' }).success, false)
  assert.equal(alumniProfileFormSchema.safeParse({ ...values, city: 'A' }).success, false)
  assert.equal(alumniProfileFormSchema.safeParse({ ...values, contactEmail: 'yok' }).success, false)
  assert.equal(alumniProfileFormField('city'), 'city')
  assert.equal(alumniProfileFormField('graduationYear'), null)
})

test('DOM-KAY-049: mezuniyet yılı süzgeci bu yıldan geriye 15 yıl sunar', () => {
  const options = graduationYearOptions('2026-10-06')
  assert.equal(options.length, 15)
  assert.deepEqual(options[0], { value: '2026', label: '2026' })
  assert.deepEqual(options.at(-1), { value: '2012', label: '2012' })
})
