import {
  and,
  asc,
  count,
  desc,
  eq,
  getTableColumns,
  inArray,
  isNotNull,
  isNull,
  sql,
  type SQL,
} from 'drizzle-orm'

import type { AlumniConsentStatus } from '@kampus/school-core/lib/enrollment-alumni-profiles.ts'

import type { Database } from './client.ts'
import { alumniProfiles } from './schema/enrollment-alumni-profiles.ts'
import { records } from './schema/records.ts'
import { foldSearch, foldSql } from './text-search.ts'

/**
 * Mezun profili deposu (DOM-KAY-049; ON-252). Kurum kapsamlıdır: ilk parametre `institutionId`.
 * Kural core `lib/enrollment-alumni-profiles.ts`'tedir. Öğrencinin adı ve okul numarası profilde
 * tutulmaz, `records` öğrenci kaydından okunur (profil öğrenci kaydının kopyası değildir).
 */

const t = alumniProfiles
const ofInstitution = (institutionId: string) => eq(t.institutionId, institutionId)
const studentJoin = and(
  eq(records.institutionId, t.institutionId),
  eq(records.collection, 'students'),
  eq(records.id, t.studentId),
)
const studentName = sql<string | null>`${records.data} ->> 'name'`
const schoolNumber = sql<string | null>`nullif(trim(${records.data} ->> 'number'), '')`

export type StoredAlumniProfile = typeof alumniProfiles.$inferSelect & {
  studentName: string | null
  schoolNumber: string | null
}

const selectProfiles = (db: Database) =>
  db
    .select({
      ...getTableColumns(alumniProfiles),
      studentName,
      schoolNumber,
    })
    .from(t)
    .leftJoin(records, studentJoin)

export async function findAlumniProfile(
  db: Database,
  institutionId: string,
  id: string,
): Promise<StoredAlumniProfile | null> {
  const [row] = await selectProfiles(db)
    .where(and(ofInstitution(institutionId), eq(t.id, id), isNull(t.archivedAt)))
    .limit(1)
  return row ?? null
}

/** Öğrencilerin arşivlenmemiş profilleri (tekillik ve mezunun kendi profili). */
export async function findAlumniProfilesByStudents(
  db: Database,
  institutionId: string,
  studentIds: readonly string[],
): Promise<StoredAlumniProfile[]> {
  if (studentIds.length === 0) return []
  const rows = await selectProfiles(db)
    .where(
      and(
        ofInstitution(institutionId),
        inArray(t.studentId, [...new Set(studentIds)]),
        isNull(t.archivedAt),
      ),
    )
    .orderBy(asc(t.studentId))
  return rows
}

export interface AlumniProfileQuery {
  page: number
  pageSize: number
  q?: string | undefined
  graduationYear?: number | undefined
  consent?: AlumniConsentStatus | undefined
}

const consentFilter = (consent: AlumniConsentStatus): SQL | undefined => {
  switch (consent) {
    case 'none':
      return isNull(t.consentGivenAt)
    case 'given':
      return and(isNotNull(t.consentGivenAt), isNull(t.consentWithdrawnAt))
    case 'withdrawn':
      return isNotNull(t.consentWithdrawnAt)
    default:
      return consent satisfies never
  }
}

/** Profiller, en yeni mezuniyet önce, sonra ada göre. `q` adda ya da okul numarasında arar. */
export async function listAlumniProfiles(
  db: Database,
  institutionId: string,
  query: AlumniProfileQuery,
): Promise<{ items: StoredAlumniProfile[]; total: number }> {
  const filters: (SQL | undefined)[] = [ofInstitution(institutionId), isNull(t.archivedAt)]
  if (query.q !== undefined && query.q.trim() !== '') {
    const search = foldSearch(query.q.trim())
    filters.push(
      sql`(strpos(${foldSql(sql`coalesce(${studentName}, '')`)}, ${search}) > 0
        or strpos(${foldSql(sql`coalesce(${schoolNumber}, '')`)}, ${search}) > 0)`,
    )
  }
  if (query.graduationYear !== undefined) filters.push(eq(t.graduationYear, query.graduationYear))
  if (query.consent !== undefined) filters.push(consentFilter(query.consent))
  const where = and(...filters)
  const [totalRow] = await db
    .select({ total: count() })
    .from(t)
    .leftJoin(records, studentJoin)
    .where(where)
  const rows = await selectProfiles(db)
    .where(where)
    .orderBy(desc(t.graduationYear), asc(studentName), asc(t.id))
    .limit(query.pageSize)
    .offset((query.page - 1) * query.pageSize)
  return { items: rows, total: totalRow?.total ?? 0 }
}

/**
 * Profili olmayan pasif öğrenciler (toplu açmanın adayları; mezun mu ayrılmış mı servis ayırır).
 * Kurum kilidi altında okunur.
 */
export async function listStudentsWithoutProfile(
  db: Database,
  institutionId: string,
  limit: number,
): Promise<{ id: string; data: unknown }[]> {
  return db
    .select({ id: records.id, data: records.data })
    .from(records)
    .where(
      and(
        eq(records.institutionId, institutionId),
        eq(records.collection, 'students'),
        isNull(records.archivedAt),
        sql`${records.data} -> 'isActive' = 'false'::jsonb`,
        sql`not exists (select 1 from ${t} where ${t.institutionId} = ${records.institutionId}
          and ${t.studentId} = ${records.id} and ${t.archivedAt} is null)`,
      ),
    )
    .orderBy(asc(records.id))
    .limit(limit)
}

export interface AlumniDirectoryQuery {
  page: number
  pageSize: number
  q?: string | undefined
  graduationYear?: number | undefined
  city?: string | undefined
  occupation?: string | undefined
}

const contains = (expression: SQL, value: string) =>
  sql`strpos(${foldSql(sql`coalesce(${expression}, '')`)}, ${foldSearch(value.trim())}) > 0`

/**
 * Mezun dizini (DOM-KAY-050; ON-253): dizinde görünmeyi seçmiş ve geçerli rızası olan profiller,
 * en yeni mezuniyet önce, sonra ada göre (`alumni_profiles_directory_idx`). Şehir ve meslek
 * süzgeçleri yalnız mezunun açtığı alanda arar; kapalı alan üzerinden kayıt bulunmaz (değer sızmaz).
 * Reşitlik denetimi sayfa satırlarında serviste yapılır.
 */
export async function listAlumniDirectory(
  db: Database,
  institutionId: string,
  query: AlumniDirectoryQuery,
): Promise<{ items: StoredAlumniProfile[]; total: number }> {
  const filters: (SQL | undefined)[] = [
    ofInstitution(institutionId),
    isNull(t.archivedAt),
    isNotNull(t.directoryListedAt),
    isNotNull(t.consentGivenAt),
    isNull(t.consentWithdrawnAt),
  ]
  if (query.q !== undefined && query.q.trim() !== '') filters.push(contains(studentName, query.q))
  if (query.graduationYear !== undefined) filters.push(eq(t.graduationYear, query.graduationYear))
  if (query.city !== undefined && query.city.trim() !== '')
    filters.push(and(eq(t.directoryShowCity, true), contains(sql`${t.city}`, query.city)))
  if (query.occupation !== undefined && query.occupation.trim() !== '')
    filters.push(
      and(
        eq(t.directoryShowOccupation, true),
        sql`(${contains(sql`${t.occupation}`, query.occupation)}
          or ${contains(sql`${t.currentSchool}`, query.occupation)})`,
      ),
    )
  const where = and(...filters)
  const [totalRow] = await db
    .select({ total: count() })
    .from(t)
    .leftJoin(records, studentJoin)
    .where(where)
  const rows = await selectProfiles(db)
    .where(where)
    .orderBy(desc(t.graduationYear), asc(studentName), asc(t.id))
    .limit(query.pageSize)
    .offset((query.page - 1) * query.pageSize)
  return { items: rows, total: totalRow?.total ?? 0 }
}

export interface NewAlumniProfile {
  id: string
  studentId: string
  graduationYear: number
  graduationDate: string | null
  lastClassName: string | null
}

/** Profilleri yazar; aynı öğrencinin profili varsa satır atlanır (tekil indeks). Yazılan kimlikler. */
export async function insertAlumniProfiles(
  tx: Database,
  institutionId: string,
  input: { profiles: readonly NewAlumniProfile[]; userId: string; now: Date },
): Promise<string[]> {
  if (input.profiles.length === 0) return []
  const rows = await tx
    .insert(alumniProfiles)
    .values(
      input.profiles.map((profile) => ({
        institutionId,
        ...profile,
        openedByUserId: input.userId,
        createdAt: input.now,
        updatedAt: input.now,
      })),
    )
    .onConflictDoNothing()
    .returning({ id: t.id })
  return rows.map((row) => row.id)
}

export type AlumniProfileUpdate = Partial<
  Pick<
    typeof alumniProfiles.$inferInsert,
    | 'consentGivenAt'
    | 'consentGivenBy'
    | 'consentGuardianParentId'
    | 'consentNoticeVersion'
    | 'consentRecordedByUserId'
    | 'consentWithdrawnAt'
    | 'contactEmail'
    | 'contactPhone'
    | 'occupation'
    | 'currentSchool'
    | 'city'
    | 'directoryListedAt'
    | 'directoryShowOccupation'
    | 'directoryShowCity'
    | 'directoryShowEmail'
  >
>

export async function updateAlumniProfile(
  tx: Database,
  institutionId: string,
  input: { id: string; expectedVersion: number; changes: AlumniProfileUpdate; now: Date },
): Promise<boolean> {
  const rows = await tx
    .update(alumniProfiles)
    .set({ ...input.changes, updatedAt: input.now, version: input.expectedVersion + 1 })
    .where(
      and(
        ofInstitution(institutionId),
        eq(t.id, input.id),
        eq(t.version, input.expectedVersion),
        isNull(t.archivedAt),
      ),
    )
    .returning({ id: t.id })
  return rows.length === 1
}
