import { and, asc, count, desc, eq, inArray, isNull, sql } from 'drizzle-orm'

import type { Database } from './client.ts'
import {
  scholarshipAwards,
  scholarshipPrograms,
  scholarshipTerminations,
} from './schema/finance-scholarships.ts'

/** Burs programı ve ataması deposu (DOM-FIN-025); her sorgu kurum kapsamlıdır. */

const PROGRAM_COLUMNS = {
  id: scholarshipPrograms.id,
  academicYear: scholarshipPrograms.academicYear,
  name: scholarshipPrograms.name,
  conditions: scholarshipPrograms.conditions,
  terminationConditions: scholarshipPrograms.terminationConditions,
  durationNote: scholarshipPrograms.durationNote,
  percentBasisPoints: scholarshipPrograms.percentBasisPoints,
  amountCents: scholarshipPrograms.amountCents,
  capacity: scholarshipPrograms.capacity,
  notifiedDate: scholarshipPrograms.notifiedDate,
  examMinScore: scholarshipPrograms.examMinScore,
  examMaxRank: scholarshipPrograms.examMaxRank,
  version: scholarshipPrograms.version,
}
const AWARD_COLUMNS = {
  id: scholarshipAwards.id,
  programId: scholarshipAwards.programId,
  studentId: scholarshipAwards.studentId,
  academicYear: scholarshipAwards.academicYear,
  amountCents: scholarshipAwards.amountCents,
  mebbisRecordedDate: scholarshipAwards.mebbisRecordedDate,
  version: scholarshipAwards.version,
}

export type StoredScholarshipProgram = {
  id: string
  academicYear: number
  name: string
  conditions: string
  terminationConditions: string
  durationNote: string
  percentBasisPoints: number | null
  amountCents: number | null
  capacity: number
  notifiedDate: string | null
  examMinScore: number | null
  examMaxRank: number | null
  version: number
}
export type StoredScholarshipAward = {
  id: string
  programId: string
  studentId: string
  academicYear: number
  amountCents: number
  mebbisRecordedDate: string | null
  version: number
}

const activeProgram = (institutionId: string) =>
  and(eq(scholarshipPrograms.institutionId, institutionId), isNull(scholarshipPrograms.archivedAt))
const activeAward = (institutionId: string) =>
  and(eq(scholarshipAwards.institutionId, institutionId), isNull(scholarshipAwards.archivedAt))

export async function findScholarshipProgram(
  db: Database,
  institutionId: string,
  id: string,
): Promise<StoredScholarshipProgram | null> {
  const [row] = await db
    .select(PROGRAM_COLUMNS)
    .from(scholarshipPrograms)
    .where(and(activeProgram(institutionId), eq(scholarshipPrograms.id, id)))
    .limit(1)
  return row ?? null
}

export async function scholarshipProgramNames(
  db: Database,
  institutionId: string,
  academicYear: number,
): Promise<string[]> {
  const rows = await db
    .select({ name: scholarshipPrograms.name })
    .from(scholarshipPrograms)
    .where(and(activeProgram(institutionId), eq(scholarshipPrograms.academicYear, academicYear)))
  return rows.map((row) => row.name)
}

export async function listScholarshipPrograms(
  db: Database,
  institutionId: string,
  query: { academicYear?: number | undefined; page: number; pageSize: number },
): Promise<{ items: (StoredScholarshipProgram & { awardedCount: number })[]; total: number }> {
  const where = and(
    activeProgram(institutionId),
    query.academicYear === undefined
      ? undefined
      : eq(scholarshipPrograms.academicYear, query.academicYear),
  )
  const [totalRow] = await db.select({ total: count() }).from(scholarshipPrograms).where(where)
  const rows = await db
    .select(PROGRAM_COLUMNS)
    .from(scholarshipPrograms)
    .where(where)
    .orderBy(desc(scholarshipPrograms.academicYear), asc(scholarshipPrograms.name))
    .limit(query.pageSize)
    .offset((query.page - 1) * query.pageSize)
  const counts = await db
    .select({ programId: scholarshipAwards.programId, total: count() })
    .from(scholarshipAwards)
    .where(activeAward(institutionId))
    .groupBy(scholarshipAwards.programId)
  const byProgram = new Map(counts.map((row) => [row.programId, row.total]))
  return {
    items: rows.map((row) => ({ ...row, awardedCount: byProgram.get(row.id) ?? 0 })),
    total: totalRow?.total ?? 0,
  }
}

export async function insertScholarshipProgram(
  tx: Database,
  institutionId: string,
  input: Omit<
    StoredScholarshipProgram,
    'version' | 'notifiedDate' | 'examMinScore' | 'examMaxRank'
  > &
    Partial<Pick<StoredScholarshipProgram, 'examMinScore' | 'examMaxRank'>> & { now: Date },
): Promise<void> {
  const { now, ...program } = input
  await tx
    .insert(scholarshipPrograms)
    .values({ institutionId, ...program, createdAt: now, updatedAt: now })
}

/** Bildirim gününü yazar; sürüm tutmazsa `false` (409). */
export async function setScholarshipProgramNotified(
  tx: Database,
  institutionId: string,
  input: { id: string; expectedVersion: number; notifiedDate: string; now: Date },
): Promise<boolean> {
  const rows = await tx
    .update(scholarshipPrograms)
    .set({
      notifiedDate: input.notifiedDate,
      version: sql`${scholarshipPrograms.version} + 1`,
      updatedAt: input.now,
    })
    .where(
      and(
        activeProgram(institutionId),
        eq(scholarshipPrograms.id, input.id),
        eq(scholarshipPrograms.version, input.expectedVersion),
      ),
    )
    .returning({ id: scholarshipPrograms.id })
  return rows.length === 1
}

export async function countScholarshipAwards(
  db: Database,
  institutionId: string,
  programId: string,
): Promise<number> {
  const [row] = await db
    .select({ total: count() })
    .from(scholarshipAwards)
    .where(and(activeAward(institutionId), eq(scholarshipAwards.programId, programId)))
  return row?.total ?? 0
}

/**
 * Öğrencinin bu eğitim yılında arşivlenmemiş ataması var mı (DOM-FIN-025). Servis kurum kilidi
 * altında sorar; `scholarship_awards_student_year_key` yalnız kilitsiz yarışta tetiklenir.
 */
export async function hasStudentScholarshipAward(
  db: Database,
  institutionId: string,
  studentId: string,
  academicYear: number,
): Promise<boolean> {
  const [row] = await db
    .select({ id: scholarshipAwards.id })
    .from(scholarshipAwards)
    .where(
      and(
        activeAward(institutionId),
        eq(scholarshipAwards.studentId, studentId),
        eq(scholarshipAwards.academicYear, academicYear),
      ),
    )
    .limit(1)
  return row !== undefined
}

/** Yılda arşivlenmemiş bursu olan öğrenciler; toplu yenileme önizlemesinde tek sorgu. */
export async function studentsWithScholarshipAward(
  db: Database,
  institutionId: string,
  studentIds: readonly string[],
  academicYear: number,
): Promise<Set<string>> {
  if (studentIds.length === 0) return new Set()
  const rows = await db
    .select({ studentId: scholarshipAwards.studentId })
    .from(scholarshipAwards)
    .where(
      and(
        activeAward(institutionId),
        inArray(scholarshipAwards.studentId, [...studentIds]),
        eq(scholarshipAwards.academicYear, academicYear),
      ),
    )
  return new Set(rows.map((row) => row.studentId))
}

export async function insertScholarshipAward(
  tx: Database,
  institutionId: string,
  input: {
    id: string
    programId: string
    studentId: string
    academicYear: number
    amountCents: number
    awardedByUserId: string
    now: Date
  },
): Promise<void> {
  const { now, ...award } = input
  await tx
    .insert(scholarshipAwards)
    .values({ institutionId, ...award, createdAt: now, updatedAt: now })
}

export async function findScholarshipAward(
  db: Database,
  institutionId: string,
  id: string,
): Promise<StoredScholarshipAward | null> {
  const [row] = await db
    .select(AWARD_COLUMNS)
    .from(scholarshipAwards)
    .where(and(activeAward(institutionId), eq(scholarshipAwards.id, id)))
    .limit(1)
  return row ?? null
}

export async function listScholarshipAwards(
  db: Database,
  institutionId: string,
  query: { programId?: string | undefined; page: number; pageSize: number },
): Promise<{ items: StoredScholarshipAward[]; total: number }> {
  const where = and(
    activeAward(institutionId),
    query.programId === undefined ? undefined : eq(scholarshipAwards.programId, query.programId),
  )
  const [totalRow] = await db.select({ total: count() }).from(scholarshipAwards).where(where)
  const items = await db
    .select(AWARD_COLUMNS)
    .from(scholarshipAwards)
    .where(where)
    .orderBy(desc(scholarshipAwards.createdAt), asc(scholarshipAwards.id))
    .limit(query.pageSize)
    .offset((query.page - 1) * query.pageSize)
  return { items, total: totalRow?.total ?? 0 }
}

/** MEBBİS gününü yazar; sürüm tutmazsa `false` (409). */
export async function setScholarshipAwardMebbis(
  tx: Database,
  institutionId: string,
  input: { id: string; expectedVersion: number; recordedDate: string; now: Date },
): Promise<boolean> {
  const rows = await tx
    .update(scholarshipAwards)
    .set({
      mebbisRecordedDate: input.recordedDate,
      version: sql`${scholarshipAwards.version} + 1`,
      updatedAt: input.now,
    })
    .where(
      and(
        activeAward(institutionId),
        eq(scholarshipAwards.id, input.id),
        eq(scholarshipAwards.version, input.expectedVersion),
      ),
    )
    .returning({ id: scholarshipAwards.id })
  return rows.length === 1
}

/**
 * Öğrencinin verilen eğitim yıllarındaki etkin burs atamalarını arşivler; arşivlenen kimlikleri
 * döndürür (K-117). Servis kurum kilidi altındadır; arşivli atama kontenjandan ve tekil yıl
 * kısıtından düşer.
 */
export async function archiveStudentScholarshipAwards(
  tx: Database,
  institutionId: string,
  input: { studentId: string; academicYears: readonly number[]; now: Date },
): Promise<string[]> {
  if (input.academicYears.length === 0) return []
  const rows = await tx
    .update(scholarshipAwards)
    .set({
      archivedAt: input.now,
      version: sql`${scholarshipAwards.version} + 1`,
      updatedAt: input.now,
    })
    .where(
      and(
        activeAward(institutionId),
        eq(scholarshipAwards.studentId, input.studentId),
        inArray(scholarshipAwards.academicYear, [...input.academicYears]),
      ),
    )
    .returning({ id: scholarshipAwards.id })
  return rows.map((row) => row.id)
}

// Burs kesmesi ve iptali (ON-283; DOM-FIN-025, K-264…K-267).

export type StoredScholarshipEnd = typeof scholarshipTerminations.$inferSelect

/** Atamaların kesme ve iptal kayıtları, eskiden yeniye. */
export async function listScholarshipEnds(
  db: Database,
  institutionId: string,
  awardIds: readonly string[],
): Promise<StoredScholarshipEnd[]> {
  if (awardIds.length === 0) return []
  return db
    .select()
    .from(scholarshipTerminations)
    .where(
      and(
        eq(scholarshipTerminations.institutionId, institutionId),
        isNull(scholarshipTerminations.archivedAt),
        inArray(scholarshipTerminations.awardId, [...awardIds]),
      ),
    )
    .orderBy(asc(scholarshipTerminations.createdAt), asc(scholarshipTerminations.id))
}

export async function insertScholarshipEnd(
  tx: Database,
  institutionId: string,
  input: Omit<
    StoredScholarshipEnd,
    'institutionId' | 'createdAt' | 'updatedAt' | 'archivedAt' | 'version'
  > & { now: Date },
): Promise<void> {
  const { now, ...row } = input
  await tx
    .insert(scholarshipTerminations)
    .values({ institutionId, ...row, createdAt: now, updatedAt: now })
}

/** Kesme ya da iptal atamanın sürümünü artırır (`If-Match`); sürüm tutmazsa `false` (409). */
export async function touchScholarshipAward(
  tx: Database,
  institutionId: string,
  input: { id: string; expectedVersion: number; now: Date },
): Promise<boolean> {
  const rows = await tx
    .update(scholarshipAwards)
    .set({ version: sql`${scholarshipAwards.version} + 1`, updatedAt: input.now })
    .where(
      and(
        activeAward(institutionId),
        eq(scholarshipAwards.id, input.id),
        eq(scholarshipAwards.version, input.expectedVersion),
      ),
    )
    .returning({ id: scholarshipAwards.id })
  return rows.length === 1
}

/** Program adı; geri isteme yazısı ve bilgi metni için. */
export async function scholarshipProgramName(
  db: Database,
  institutionId: string,
  programId: string,
): Promise<string | null> {
  const [row] = await db
    .select({ name: scholarshipPrograms.name })
    .from(scholarshipPrograms)
    .where(
      and(
        eq(scholarshipPrograms.institutionId, institutionId),
        eq(scholarshipPrograms.id, programId),
      ),
    )
    .limit(1)
  return row?.name ?? null
}

/** Sözleşme sürümünün bursu kesildi ya da iptal edildi mi; ek protokol reddedilir (K-265). */
export async function hasScholarshipEndForContract(
  db: Database,
  institutionId: string,
  contractId: string,
): Promise<boolean> {
  const [row] = await db
    .select({ id: scholarshipTerminations.id })
    .from(scholarshipTerminations)
    .where(
      and(
        eq(scholarshipTerminations.institutionId, institutionId),
        isNull(scholarshipTerminations.archivedAt),
        eq(scholarshipTerminations.contractId, contractId),
      ),
    )
    .limit(1)
  return row !== undefined
}

/**
 * Öğrencinin bütün burs kesme ve iptal kayıtları, eskiden yeniye; ayrılış hesabı tabanı, burslu
 * istisnasını ve geri isteme satırını bunlardan çıkarır (ON-342, K-350, K-351).
 */
export async function listStudentScholarshipEnds(
  db: Database,
  institutionId: string,
  studentId: string,
): Promise<StoredScholarshipEnd[]> {
  const rows = await db
    .select({ end: scholarshipTerminations })
    .from(scholarshipTerminations)
    .innerJoin(
      scholarshipAwards,
      and(
        eq(scholarshipAwards.institutionId, scholarshipTerminations.institutionId),
        eq(scholarshipAwards.id, scholarshipTerminations.awardId),
      ),
    )
    .where(
      and(
        eq(scholarshipTerminations.institutionId, institutionId),
        isNull(scholarshipTerminations.archivedAt),
        eq(scholarshipAwards.studentId, studentId),
      ),
    )
    .orderBy(asc(scholarshipTerminations.createdAt), asc(scholarshipTerminations.id))
  return rows.map((row) => row.end)
}
