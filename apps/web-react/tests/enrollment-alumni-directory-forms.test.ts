import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  alumniDirectoryFilters,
  alumniDirectoryRow,
} from '../src/pages/crm/enrollment-alumni-directory-forms.ts'

// Mezun dizini yardımcıları (DOM-KAY-050; ON-253).

const peer = {
  name: 'Deniz Yılmaz',
  graduationYear: 2026,
  occupation: 'Mühendis',
  currentSchool: 'Ege Üniversitesi',
  city: null,
  email: null,
}

test('DOM-KAY-050: mezunun dizin satırı kimliksizdir; kapalı alan tire gösterir', () => {
  assert.deepEqual(alumniDirectoryRow(peer, 3), {
    id: 'dizin-3',
    profileId: null,
    name: 'Deniz Yılmaz',
    year: 2026,
    work: 'Mühendis · Ege Üniversitesi',
    city: '—',
    email: '—',
  })
  assert.equal(alumniDirectoryRow({ ...peer, occupation: null, currentSchool: null }, 0).work, '—')
})

test('DOM-KAY-050: personel dizin satırı profil kimliğini anahtar yapar', () => {
  const row = alumniDirectoryRow(
    { ...peer, name: null, profileId: 'ap-1', studentId: 's1', schoolNumber: null },
    0,
  )
  assert.deepEqual([row.id, row.profileId, row.name], ['ap-1', 'ap-1', 'Adı kayıtlı değil'])
})

test('DOM-KAY-050: dizin sorgusu yalnız geçerli süzgeçleri gönderir', () => {
  assert.deepEqual(
    alumniDirectoryFilters(' de ', {
      graduationYear: '2026',
      city: ' İzmir ',
      occupation: 'h',
    }),
    { q: 'de', graduationYear: 2026, city: 'İzmir' },
  )
  assert.deepEqual(alumniDirectoryFilters('d', { graduationYear: '', city: null }), {})
})
