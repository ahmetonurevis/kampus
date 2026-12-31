import { and, asc, count, desc, eq, inArray, isNull, sql } from 'drizzle-orm'

import type {
  ScholarshipDecisionChannel,
  ScholarshipOfferProgram,
  ScholarshipOfferStoredStatus,
  ScholarshipResultSource,
  ScholarshipResultSubjectKind,
} from '@kampus/school-core/lib/finance-scholarship-offers.ts'

import type { Database } from './client.ts'
import { records } from './schema/records.ts'
import { scholarshipExamResults, scholarshipOffers } from './schema/finance-scholarship-offers.ts'
import { scholarshipAwards, scholarshipPrograms } from './schema/finance-scholarships.ts'
import { foldSql } from './text-search.ts'

/** Bursluluk sınavı sonucu ve burs teklifi deposu (DOM-FIN-168); her sorgu kurum kapsamlıdır. */

const RESULT_COLUMNS = {
  id: scholarshipExamResults.id,
  academicYear: scholarshipExamResults.academicYear,
  examName: scholarshipExamResults.examName,
  examDate: scholarshipExamResults.examDate,
  candidateName: scholarshipExamResults.candidateName,
  score: scholarshipExamResults.score,
  rank: scholarshipExamResults.rank,
  subjectKind: scholarshipExamResults.subjectKind,
  subjectId: scholarshipExamResults.subjectId,
  source: scholarshipExamResults.source,
  applicationId: scholarshipExamResults.applicationId,
  version: scholarshipExamResults.version,
}
const OFFER_COLUMNS = {
  id: scholarshipOffers.id,
  resultId: scholarshipOffers.resultId,
  programId: scholarshipOffers.programId,
  suggestedProgramId: scholarshipOffers.suggestedProgramId,
  overrideReason: scholarshipOffers.overrideReason,
  validUntilDate: scholarshipOffers.validUntilDate,
  status: scholarshipOffers.status,
  sentDate: scholarshipOffers.sentDate,
  decidedDate: scholarshipOffers.decidedDate,
  decisionChannel: scholarshipOffers.decisionChannel,
  version: scholarshipOffers.version,
}

export type StoredScholarshipResult = {
  id: string
  academicYear: number
  examName: string
  examDate: string
  candidateName: string
  score: number
  rank: number | null
  subjectKind: ScholarshipResultSubjectKind | null
  subjectId: string | null
  source: ScholarshipResultSource
  applicationId: string | null
  version: number
}
export type StoredScholarshipOffer = {
  id: string
  resultId: string
  programId: string
  suggestedProgramId: string | null
  overrideReason: string | null
  validUntilDate: string
  status: ScholarshipOfferStoredStatus
  sentDate: string | null
  decidedDate: string | null
  decisionChannel: ScholarshipDecisionChannel | null
  version: number
}

/** Öneri girdisi ve teklif mektubunun program bilgisi. */
export type OfferProgram = ScholarshipOfferProgram & {
  amountCents: number | null
  conditions: string
  terminationConditions: string
  durationNote: string
}

const liveResult = (institutionId: string) =>
  and(
    eq(scholarshipExamResults.institutionId, institutionId),
    isNull(scholarshipExamResults.archivedAt),
  )
const liveOffer = (institutionId: string) =>
  and(eq(scholarshipOffers.institutionId, institutionId), isNull(scholarshipOffers.archivedAt))

/** Arşivlenmemiş aday ya da öğrencinin adı; başka kurumun ya da olmayan kayıt `null`. */
export async function findResultSubjectName(
  db: Database,
  institutionId: string,
  subject: { kind: ScholarshipResultSubjectKind; id: string },
): Promise<string | null> {
  const [row] = await db
    .select({ name: sql<string | null>`${records.data} ->> 'name'` })
    .from(records)
    .where(
      and(
        eq(records.institutionId, institutionId),
        eq(records.collection, subject.kind === 'prospect' ? 'prospects' : 'students'),
        eq(records.id, subject.id),
        isNull(records.archivedAt),
      ),
    )
    .limit(1)
  return row === undefined ? null : (row.name ?? '')
}

export async function insertScholarshipResults(
  tx: Database,
  institutionId: string,
  rows: readonly (Omit<StoredScholarshipResult, 'version'> & { recordedByUserId: string })[],
  now: Date,
): Promise<void> {
  if (rows.length === 0) return
  await tx
    .insert(scholarshipExamResults)
    .values(rows.map((row) => ({ institutionId, ...row, createdAt: now, updatedAt: now })))
}

export async function findScholarshipResult(
  db: Database,
  institutionId: string,
  id: string,
): Promise<StoredScholarshipResult | null> {
  const [row] = await db
    .select(RESULT_COLUMNS)
    .from(scholarshipExamResults)
    .where(and(liveResult(institutionId), eq(scholarshipExamResults.id, id)))
    .limit(1)
  return row ?? null
}

/** Sonuçlar yeni yıl önce, puan yüksekten; `search` katlanmış aday ya da sınav adında arar. */
export async function listScholarshipResults(
  db: Database,
  institutionId: string,
  query: {
    academicYear?: number | undefined
    search?: string | undefined
    page: number
    pageSize: number
  },
): Promise<{ items: StoredScholarshipResult[]; total: number }> {
  const where = and(
    liveResult(institutionId),
    query.academicYear === undefined
      ? undefined
      : eq(scholarshipExamResults.academicYear, query.academicYear),
    query.search === undefined
      ? undefined
      : sql`(strpos(${foldSql(scholarshipExamResults.candidateName)}, ${query.search}) > 0 or strpos(${foldSql(scholarshipExamResults.examName)}, ${query.search}) > 0)`,
  )
  const [totalRow] = await db.select({ total: count() }).from(scholarshipExamResults).where(where)
  const items = await db
    .select(RESULT_COLUMNS)
    .from(scholarshipExamResults)
    .where(where)
    .orderBy(
      desc(scholarshipExamResults.academicYear),
      desc(scholarshipExamResults.score),
      sql`${scholarshipExamResults.rank} asc nulls last`,
      asc(scholarshipExamResults.id),
    )
    .limit(query.pageSize)
    .offset((query.page - 1) * query.pageSize)
  return { items, total: totalRow?.total ?? 0 }
}

/** Sonucu arşivler; sürüm tutmazsa `false` (409). */
export async function archiveScholarshipResult(
  tx: Database,
  institutionId: string,
  input: { id: string; expectedVersion: number; now: Date },
): Promise<boolean> {
  const rows = await tx
    .update(scholarshipExamResults)
    .set({
      archivedAt: input.now,
      updatedAt: input.now,
      version: sql`${scholarshipExamResults.version} + 1`,
    })
    .where(
      and(
        liveResult(institutionId),
        eq(scholarshipExamResults.id, input.id),
        eq(scholarshipExamResults.version, input.expectedVersion),
      ),
    )
    .returning({ id: scholarshipExamResults.id })
  return rows.length === 1
}

/** Eğitim yıllarının programları, atanmış burslu sayısıyla (öneri ve teklif için). */
export async function listOfferPrograms(
  db: Database,
  institutionId: string,
  academicYears: readonly number[],
): Promise<OfferProgram[]> {
  if (academicYears.length === 0) return []
  const rows = await db
    .select({
      id: scholarshipPrograms.id,
      name: scholarshipPrograms.name,
      academicYear: scholarshipPrograms.academicYear,
      percentBasisPoints: scholarshipPrograms.percentBasisPoints,
      amountCents: scholarshipPrograms.amountCents,
      conditions: scholarshipPrograms.conditions,
      terminationConditions: scholarshipPrograms.terminationConditions,
      durationNote: scholarshipPrograms.durationNote,
      notifiedDate: scholarshipPrograms.notifiedDate,
      capacity: scholarshipPrograms.capacity,
      examMinScore: scholarshipPrograms.examMinScore,
      examMaxRank: scholarshipPrograms.examMaxRank,
    })
    .from(scholarshipPrograms)
    .where(
      and(
        eq(scholarshipPrograms.institutionId, institutionId),
        isNull(scholarshipPrograms.archivedAt),
        inArray(scholarshipPrograms.academicYear, [...new Set(academicYears)]),
      ),
    )
  if (rows.length === 0) return []
  const counts = await db
    .select({ programId: scholarshipAwards.programId, total: count() })
    .from(scholarshipAwards)
    .where(
      and(
        eq(scholarshipAwards.institutionId, institutionId),
        isNull(scholarshipAwards.archivedAt),
        inArray(
          scholarshipAwards.programId,
          rows.map((row) => row.id),
        ),
      ),
    )
    .groupBy(scholarshipAwards.programId)
  const byProgram = new Map(counts.map((row) => [row.programId, row.total]))
  return rows.map((row) => ({ ...row, awardedCount: byProgram.get(row.id) ?? 0 }))
}

/** Sonuçların arşivlenmemiş teklifleri, yeni önce. */
export async function listResultOffers(
  db: Database,
  institutionId: string,
  resultIds: readonly string[],
): Promise<StoredScholarshipOffer[]> {
  if (resultIds.length === 0) return []
  return db
    .select(OFFER_COLUMNS)
    .from(scholarshipOffers)
    .where(and(liveOffer(institutionId), inArray(scholarshipOffers.resultId, [...resultIds])))
    .orderBy(desc(scholarshipOffers.createdAt), desc(scholarshipOffers.id))
}

export async function findScholarshipOffer(
  db: Database,
  institutionId: string,
  id: string,
): Promise<StoredScholarshipOffer | null> {
  const [row] = await db
    .select(OFFER_COLUMNS)
    .from(scholarshipOffers)
    .where(and(liveOffer(institutionId), eq(scholarshipOffers.id, id)))
    .limit(1)
  return row ?? null
}

export async function insertScholarshipOffer(
  tx: Database,
  institutionId: string,
  input: {
    id: string
    resultId: string
    programId: string
    suggestedProgramId: string | null
    overrideReason: string | null
    validUntilDate: string
    createdByUserId: string
    now: Date
  },
): Promise<void> {
  const { now, ...offer } = input
  await tx
    .insert(scholarshipOffers)
    .values({ institutionId, ...offer, status: 'draft', createdAt: now, updatedAt: now })
}

/**
 * Teklifi gönderir, karar yazar ya da (taslağı) arşivler; sürüm tutmazsa `false` (409). Durum
 * geçişinin kuralı core'dadır, burada yalnız beklenen sürüm denetlenir.
 */
export async function updateScholarshipOffer(
  tx: Database,
  institutionId: string,
  input: {
    id: string
    expectedVersion: number
    now: Date
    set:
      | { status: 'sent'; sentDate: string }
      | {
          status: 'accepted' | 'rejected'
          decidedDate: string
          decisionChannel: ScholarshipDecisionChannel
          decidedByUserId: string
        }
      | { archive: true }
  },
): Promise<boolean> {
  const change = 'archive' in input.set ? { archivedAt: input.now } : input.set
  const rows = await tx
    .update(scholarshipOffers)
    .set({ ...change, updatedAt: input.now, version: sql`${scholarshipOffers.version} + 1` })
    .where(
      and(
        liveOffer(institutionId),
        eq(scholarshipOffers.id, input.id),
        eq(scholarshipOffers.version, input.expectedVersion),
      ),
    )
    .returning({ id: scholarshipOffers.id })
  return rows.length === 1
}
