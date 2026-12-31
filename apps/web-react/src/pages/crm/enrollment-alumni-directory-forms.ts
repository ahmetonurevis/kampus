// Mezun dizini yardımcıları (DOM-KAY-050; ON-253): liste durumundan sorgu ve dizin satırından
// tablo satırı. Kim görür ve hangi alan döner sunucudadır (core `lib/enrollment-alumni-directory.ts`).
import type {
  AlumniDirectoryQuery,
  PeerAlumniDirectoryRow,
  StaffAlumniDirectoryRow,
} from '@kampus/react-shared/use-enrollment-alumni-directory.ts'
import type { FilterValues } from '@/lib/list-query.ts'

export interface AlumniDirectoryTableRow extends Record<string, unknown> {
  id: string
  profileId: string | null
  name: string
  year: number
  work: string
  city: string
  email: string
}

/** Personel satırı profil kimliğini taşır; mezunun satırında kimlik yoktur, sıra anahtar olur. */
export function alumniDirectoryRow(
  entry: PeerAlumniDirectoryRow | StaffAlumniDirectoryRow,
  index: number,
): AlumniDirectoryTableRow {
  const profileId = 'profileId' in entry ? entry.profileId : null
  return {
    id: profileId ?? `dizin-${String(index)}`,
    profileId,
    name: entry.name ?? 'Adı kayıtlı değil',
    year: entry.graduationYear,
    work: [entry.occupation, entry.currentSchool].filter(Boolean).join(' · ') || '—',
    city: entry.city ?? '—',
    email: entry.email ?? '—',
  }
}

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '')

/** Dizin sorgusu: arama ve metin süzgeçleri en az 2 karakterle gönderilir. */
export function alumniDirectoryFilters(
  query: string,
  filters: FilterValues,
): Omit<AlumniDirectoryQuery, 'page' | 'pageSize'> {
  const q = text(query)
  const year = Number(text(filters.graduationYear))
  const city = text(filters.city)
  const occupation = text(filters.occupation)
  return {
    ...(q.length >= 2 ? { q } : {}),
    ...(Number.isInteger(year) && year > 0 ? { graduationYear: year } : {}),
    ...(city.length >= 2 ? { city } : {}),
    ...(occupation.length >= 2 ? { occupation } : {}),
  }
}
