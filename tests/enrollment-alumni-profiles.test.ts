import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  ALUMNI_CONSENT_NOTICE_VERSION,
  alumniConsentGiver,
  alumniConsentStatus,
  alumniProfileFieldsSchema,
  openAlumniProfilesSchema,
  planAlumniConsent,
  planAlumniConsentWithdraw,
  planAlumniProfileOpen,
  planAlumniProfileUpdate,
  visibleAlumniValues,
  type AlumniConsentFacts,
  type AlumniOptionalValues,
} from '../packages/school-core/src/lib/enrollment-alumni-profiles.ts'
import { DomainError } from '../packages/school-core/src/lib/errors.ts'

// Mezun profili ve mezun rızası (DOM-KAY-049; ON-252, K-571…K-573).

const ZodError = { name: 'ZodError' }

const TODAY = '2026-10-06'
const selfConsent = { givenBy: 'self', privacyNoticeVersion: ALUMNI_CONSENT_NOTICE_VERSION }
const guardianConsent = {
  givenBy: 'guardian',
  guardianParentId: 'p1',
  privacyNoticeVersion: ALUMNI_CONSENT_NOTICE_VERSION,
}
const facts = (overrides: Partial<AlumniConsentFacts> = {}): AlumniConsentFacts => ({
  consent: 'none',
  requiredGiver: 'self',
  guardianBond: null,
  ...overrides,
})
const filled: AlumniOptionalValues = {
  contactEmail: 'deniz@example.com',
  contactPhone: null,
  occupation: 'Mühendis',
  currentSchool: null,
  city: 'İzmir',
}
const rejects = (code: string) => (error: unknown) =>
  error instanceof DomainError && error.code === code && error.kind === 'rule'

test('DOM-KAY-049: rıza durumu verilmemiş, verilmiş ve geri alınmış olarak türetilir', () => {
  assert.equal(alumniConsentStatus({ givenAt: null, withdrawnAt: null }), 'none')
  assert.equal(alumniConsentStatus({ givenAt: '2026-10-01T09:00:00Z', withdrawnAt: null }), 'given')
  assert.equal(
    alumniConsentStatus({ givenAt: '2026-10-01T09:00:00Z', withdrawnAt: '2026-10-02T09:00:00Z' }),
    'withdrawn',
  )
})

test('DOM-KAY-049 K-571: rızayı reşit mezun kendisi, 18 yaş altı ya da yaşı bilinmeyen mezunda veli verir', () => {
  assert.equal(alumniConsentGiver({ birthDate: '2008-10-06' }, TODAY), 'self')
  assert.equal(alumniConsentGiver({ birthDate: '2008-10-07' }, TODAY), 'guardian')
  // Ortaokul mezunu (14 yaş).
  assert.equal(alumniConsentGiver({ birthDate: '2012-03-01' }, TODAY), 'guardian')
  // Doğum tarihi kesin kayıttaki 18 yaş seçiminden önce gelir.
  assert.equal(alumniConsentGiver({ birthDate: '2000-01-01', prospectMinor: true }, TODAY), 'self')
  assert.equal(alumniConsentGiver({ prospectMinor: false }, TODAY), 'self')
  assert.equal(alumniConsentGiver({}, TODAY), 'guardian')
})

test('DOM-KAY-049: profil yalnız mezuna açılır ve öğrenci başına tektir', () => {
  assert.equal(planAlumniProfileOpen({ status: 'graduated', hasProfile: false }), 'open')
  assert.equal(planAlumniProfileOpen({ status: 'graduated', hasProfile: true }), 'skip')
  for (const status of ['active', 'withdrawn'] as const)
    assert.throws(
      () => planAlumniProfileOpen({ status, hasProfile: false }),
      rejects('alumni_profile_not_graduated'),
    )
  assert.throws(() => openAlumniProfilesSchema.parse({ studentIds: [] }), ZodError)
  assert.deepEqual(openAlumniProfilesSchema.parse({}), {})
})

test('DOM-KAY-049: reşit mezunun rızası güncel aydınlatma sürümüyle kaydedilir', () => {
  assert.deepEqual(planAlumniConsent(selfConsent, facts()), {
    givenBy: 'self',
    guardianParentId: null,
    privacyNoticeVersion: ALUMNI_CONSENT_NOTICE_VERSION,
  })
  // Geri alınmış rıza yeniden verilebilir.
  assert.equal(planAlumniConsent(selfConsent, facts({ consent: 'withdrawn' })).givenBy, 'self')
  assert.throws(
    () => planAlumniConsent({ ...selfConsent, privacyNoticeVersion: 'eski-1' }, facts()),
    rejects('alumni_consent_notice_outdated'),
  )
  assert.throws(
    () => planAlumniConsent(selfConsent, facts({ consent: 'given' })),
    rejects('alumni_consent_already_given'),
  )
  assert.throws(
    () => planAlumniConsent({ ...selfConsent, privacyNoticeVersion: '' }, facts()),
    ZodError,
  )
})

test('DOM-KAY-049 K-571: 18 yaş altı mezunun rızasını velayetli ve iletişimi kısıtsız veli verir', () => {
  const minor = facts({
    requiredGiver: 'guardian',
    guardianBond: { custody: 'full', contactRestricted: false },
  })
  assert.equal(planAlumniConsent(guardianConsent, minor).guardianParentId, 'p1')
  assert.throws(
    () => planAlumniConsent(selfConsent, minor),
    rejects('alumni_consent_guardian_required'),
  )
  assert.throws(
    () => planAlumniConsent(guardianConsent, facts({ guardianBond: minor.guardianBond })),
    rejects('alumni_consent_self_required'),
  )
  assert.throws(
    () => planAlumniConsent(guardianConsent, { ...minor, guardianBond: null }),
    rejects('alumni_consent_guardian_unknown'),
  )
  for (const guardianBond of [
    { custody: 'none' as const, contactRestricted: false },
    { custody: 'full' as const, contactRestricted: true },
  ])
    assert.throws(
      () => planAlumniConsent(guardianConsent, { ...minor, guardianBond }),
      rejects('alumni_consent_guardian_not_authorized'),
    )
  assert.throws(
    () => planAlumniConsent({ ...guardianConsent, guardianParentId: null }, minor),
    ZodError,
  )
  assert.throws(
    () => planAlumniConsent({ ...selfConsent, guardianParentId: 'p1' }, facts()),
    ZodError,
  )
})

test('DOM-KAY-049: rıza yokken ya da geri alınmışken isteğe bağlı alan yazılmaz ve gösterilmez', () => {
  assert.deepEqual(
    planAlumniProfileUpdate({ city: ' Ankara ', contactEmail: 'A@B.COM' }, 'given'),
    {
      city: 'Ankara',
      contactEmail: 'a@b.com',
    },
  )
  assert.deepEqual(planAlumniProfileUpdate({ occupation: null }, 'given'), { occupation: null })
  for (const consent of ['none', 'withdrawn'] as const) {
    assert.throws(
      () => planAlumniProfileUpdate({ city: 'Ankara' }, consent),
      rejects('alumni_consent_required'),
    )
    assert.deepEqual(Object.values(visibleAlumniValues(consent, filled)), [
      null,
      null,
      null,
      null,
      null,
    ])
  }
  assert.deepEqual(visibleAlumniValues('given', filled), filled)
  // Biçim hatası rızadan önce 400'dür.
  assert.throws(() => planAlumniProfileUpdate({ contactPhone: '5321234567' }, 'none'), ZodError)
  assert.throws(() => alumniProfileFieldsSchema.parse({}), ZodError)
  assert.throws(() => alumniProfileFieldsSchema.parse({ graduationYear: 2020 }), ZodError)
})

test('DOM-KAY-049: rıza geri alınınca dolu isteğe bağlı alanların yalnız adları döner', () => {
  assert.deepEqual(planAlumniConsentWithdraw({ consent: 'given', values: filled }), {
    cleared: ['contactEmail', 'occupation', 'city'],
  })
  for (const consent of ['none', 'withdrawn'] as const)
    assert.throws(
      () => planAlumniConsentWithdraw({ consent, values: filled }),
      rejects('alumni_consent_not_given'),
    )
})
