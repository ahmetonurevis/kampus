import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  ALUMNI_DIRECTORY_OFF,
  alumniDirectoryAccess,
  alumniDirectoryCsv,
  alumniDirectoryEntry,
  alumniDirectoryPreferenceSchema,
  canExportAlumniDirectory,
  isAlumniListed,
  planAlumniDirectoryPreference,
  type AlumniDirectorySource,
  type AlumniDirectoryValues,
} from '../packages/school-core/src/lib/enrollment-alumni-directory.ts'
import { DomainError } from '../packages/school-core/src/lib/errors.ts'

// Mezun dizini (DOM-KAY-050; ON-253, K-574…K-576).

const ZodError = { name: 'ZodError' }
const rejects = (code: string) => (error: unknown) =>
  error instanceof DomainError && error.code === code && error.kind === 'rule'

const values: AlumniDirectoryValues = {
  name: 'Deniz Yılmaz',
  graduationYear: 2026,
  occupation: 'Mühendis',
  currentSchool: 'Ege Üniversitesi',
  city: 'İzmir',
  contactEmail: 'deniz@example.com',
}
const listed = (overrides: Partial<AlumniDirectorySource> = {}): AlumniDirectorySource => ({
  consent: 'given',
  minor: false,
  directory: { listed: true, showOccupation: false, showCity: false, showEmail: false },
  ...overrides,
})

test('DOM-KAY-050: dizin tercihi varsayılan kapalıdır; alanlar ayrıca açılır', () => {
  assert.deepEqual(alumniDirectoryPreferenceSchema.parse({ listed: true }), {
    listed: true,
    showOccupation: false,
    showCity: false,
    showEmail: false,
  })
  assert.deepEqual(ALUMNI_DIRECTORY_OFF, {
    listed: false,
    showOccupation: false,
    showCity: false,
    showEmail: false,
  })
  assert.throws(() => alumniDirectoryPreferenceSchema.parse({}), ZodError)
  assert.throws(
    () => alumniDirectoryPreferenceSchema.parse({ listed: true, showPhone: true }),
    ZodError,
  )
  assert.equal(isAlumniListed(listed({ directory: { ...ALUMNI_DIRECTORY_OFF } })), false)
})

test('DOM-KAY-050 K-575: reşit ve rızalı mezun dizinde görünmeyi seçer; dizinden çıkmak alanları kapatır', () => {
  const input = { listed: true, showCity: true, showEmail: true }
  assert.deepEqual(planAlumniDirectoryPreference(input, { consent: 'given', giver: 'self' }), {
    listed: true,
    showOccupation: false,
    showCity: true,
    showEmail: true,
  })
  // Çıkış rızasız da serbesttir ve seçimleri sıfırlar.
  for (const consent of ['none', 'withdrawn', 'given'] as const)
    assert.deepEqual(
      planAlumniDirectoryPreference(
        { listed: false, showCity: true },
        { consent, giver: 'guardian' },
      ),
      ALUMNI_DIRECTORY_OFF,
    )
})

test('DOM-KAY-050: rıza yoksa ya da geri alınmışsa dizin tercihi kaydedilmez', () => {
  for (const consent of ['none', 'withdrawn'] as const)
    assert.throws(
      () => planAlumniDirectoryPreference({ listed: true }, { consent, giver: 'self' }),
      rejects('alumni_consent_required'),
    )
})

test('DOM-KAY-050 K-574: 18 yaş altı ya da yaşı bilinmeyen mezun dizinde görünmeyi seçemez ve görünmez', () => {
  assert.throws(
    () => planAlumniDirectoryPreference({ listed: true }, { consent: 'given', giver: 'guardian' }),
    rejects('alumni_directory_minor'),
  )
  // Tercih daha önce kaydedilmiş olsa bile bugün reşit değilse (doğum tarihi düzeltildi) görünmez.
  assert.equal(alumniDirectoryEntry(listed({ minor: true }), values), null)
})

test('DOM-KAY-050: rıza geri alınınca kayıt dizinden kaybolur', () => {
  assert.notEqual(alumniDirectoryEntry(listed(), values), null)
  assert.equal(alumniDirectoryEntry(listed({ consent: 'withdrawn' }), values), null)
  assert.equal(alumniDirectoryEntry(listed({ consent: 'none' }), values), null)
})

test('DOM-KAY-050: dizin satırında yalnız açılan alanlar döner; telefon hiç dönmez', () => {
  assert.deepEqual(alumniDirectoryEntry(listed(), values), {
    name: 'Deniz Yılmaz',
    graduationYear: 2026,
    occupation: null,
    currentSchool: null,
    city: null,
    email: null,
  })
  assert.deepEqual(
    alumniDirectoryEntry(
      listed({
        directory: { listed: true, showOccupation: true, showCity: true, showEmail: true },
      }),
      values,
    ),
    {
      name: 'Deniz Yılmaz',
      graduationYear: 2026,
      occupation: 'Mühendis',
      currentSchool: 'Ege Üniversitesi',
      city: 'İzmir',
      email: 'deniz@example.com',
    },
  )
})

test('DOM-KAY-050 K-576: dizini personel bütünüyle, dizinde görünen mezun diğerlerini görür; dışa aktarım yalnız yöneticide', () => {
  for (const role of ['yonetici', 'onburo'])
    assert.equal(alumniDirectoryAccess({ role, listed: false }), 'all')
  assert.equal(alumniDirectoryAccess({ role: 'ogrenci', listed: true }), 'peers')
  // Mezun olmayan ya da dizinde görünmeyen öğrenci, veli ve diğer roller görmez.
  assert.equal(alumniDirectoryAccess({ role: 'ogrenci', listed: false }), 'none')
  for (const role of ['veli', 'ogretmen', 'muhasebe'])
    assert.equal(alumniDirectoryAccess({ role, listed: true }), 'none')
  assert.equal(canExportAlumniDirectory('yonetici'), true)
  for (const role of ['onburo', 'ogrenci', 'veli'])
    assert.equal(canExportAlumniDirectory(role), false)
})

test('DOM-KAY-050 K-576: dizin CSV yalnız görünen alanları taşır ve formülü kaçar', () => {
  const entry = alumniDirectoryEntry(
    listed({
      directory: { listed: true, showOccupation: false, showCity: true, showEmail: false },
    }),
    { ...values, name: '=HYPERLINK("x")' },
  )
  assert.ok(entry)
  const lines = alumniDirectoryCsv([entry]).split('\r\n')
  assert.equal(lines.length, 2)
  assert.equal(lines[0], '"Ad soyad";"Mezuniyet yılı";"Meslek";"Okul";"Şehir";"E-posta"')
  assert.equal(lines[1], '"\'=HYPERLINK(""x"")";2026;"";"";"İzmir";""')
  assert.equal(alumniDirectoryCsv([]).split('\r\n').length, 1)
})
