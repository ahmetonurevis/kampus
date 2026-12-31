import { randomUUID } from 'node:crypto'

import {
  createScholarshipOfferSchema,
  importScholarshipResultsSchema,
  isOpenScholarshipOffer,
  parseScholarshipResultsCsv,
  planScholarshipOfferArchive,
  planScholarshipOfferCreate,
  planScholarshipOfferDecision,
  planScholarshipOfferSend,
  planScholarshipResultArchive,
  recordScholarshipResultSchema,
  scholarshipOfferStatus,
  suggestScholarshipProgram,
} from '@kampus/school-core/lib/finance-scholarship-offers.ts'
import { dayKey } from '@kampus/school-core/lib/format.ts'
import {
  linkScholarshipResultRows,
  planResultApplication,
} from '@kampus/school-core/lib/prospect-scholarship-exams.ts'

import type { Database } from '../db/client.ts'
import {
  archiveScholarshipResult,
  findResultSubjectName,
  findScholarshipOffer,
  findScholarshipResult,
  insertScholarshipOffer,
  insertScholarshipResults,
  listOfferPrograms,
  listResultOffers,
  listScholarshipResults,
  updateScholarshipOffer,
  type StoredScholarshipOffer,
  type StoredScholarshipResult,
} from '../db/finance-scholarship-offers.ts'
import { findResultApplications } from '../db/prospect-scholarship-exams.ts'
import { foldSearch } from '../db/text-search.ts'
import { ConflictError, NotFoundError } from '../errors.ts'
import type { ServiceContext } from '../plugins/authenticate.ts'
import {
  mapOperationError,
  runCommand,
  type CommandResponse,
  type IdempotencyRequest,
} from './operation-runner.ts'
import { syncOfferProspectReminders } from './prospect-reminders.ts'
import { auditWork } from './task-work.ts'

/**
 * Bursluluk sınavı sonucu ve burs teklifi servisi (DOM-FIN-168; ON-137; K-562…K-564). Kural core
 * `lib/finance-scholarship-offers.ts`'tedir. Öneri ve "süresi doldu" okumada hesaplanır. Kabul bursu
 * atamaz; atama kesin kayıtta ya da yenilemede aynı programla yapılır (DOM-FIN-025). Denetime alan
 * adları düşer; gerekçe metni yazılmaz. Bursluluk başvurusu (ON-136, K-567) elle girişte
 * `applicationId`, CSV'de başvuru numarasıyla bağlanır; ad ve aday bağı başvurudan gelir.
 */

const RESULT = 'scholarship_exam_results'
const OFFER = 'scholarship_offers'

/** Sonuç satırlarına öneriyi ve son teklifi (programıyla) ekler. */
async function present(
  db: Database,
  ctx: ServiceContext,
  results: readonly StoredScholarshipResult[],
) {
  const today = dayKey(ctx.now)
  const programs = await listOfferPrograms(
    db,
    ctx.institutionId,
    results.map((row) => row.academicYear),
  )
  const offers = await listResultOffers(
    db,
    ctx.institutionId,
    results.map((row) => row.id),
  )
  const programById = new Map(programs.map((program) => [program.id, program]))
  // Teklifler yeni önce gelir; sonucun ilk teklifi son tekliftir.
  const latestByResult = new Map<string, StoredScholarshipOffer>()
  for (const offer of offers)
    if (!latestByResult.has(offer.resultId)) latestByResult.set(offer.resultId, offer)
  return results.map((result) => {
    const suggestion = suggestScholarshipProgram(result, programs)
    const latest = latestByResult.get(result.id)
    const program = latest === undefined ? undefined : programById.get(latest.programId)
    return {
      ...result,
      suggestion:
        suggestion === null
          ? null
          : {
              programId: suggestion.id,
              programName: suggestion.name,
              percentBasisPoints: suggestion.percentBasisPoints ?? 0,
            },
      hasOffers: latest !== undefined,
      offer:
        latest === undefined || program === undefined
          ? null
          : {
              id: latest.id,
              status: scholarshipOfferStatus(latest, today),
              validUntilDate: latest.validUntilDate,
              sentDate: latest.sentDate,
              decidedDate: latest.decidedDate,
              decisionChannel: latest.decisionChannel,
              suggestedProgramId: latest.suggestedProgramId,
              overrideReason: latest.overrideReason,
              version: latest.version,
              program: {
                id: program.id,
                name: program.name,
                percentBasisPoints: program.percentBasisPoints,
                amountCents: program.amountCents,
                conditions: program.conditions,
                terminationConditions: program.terminationConditions,
                durationNote: program.durationNote,
              },
            },
    }
  })
}

async function presentOne(db: Database, ctx: ServiceContext, resultId: string) {
  const result = await findScholarshipResult(db, ctx.institutionId, resultId)
  if (result === null) throw new NotFoundError()
  const [row] = await present(db, ctx, [result])
  return row
}

export async function listScholarshipResultsFor(
  ctx: ServiceContext,
  query: {
    academicYear?: number | undefined
    q?: string | undefined
    page: number
    pageSize: number
  },
) {
  const { items, total } = await listScholarshipResults(ctx.db, ctx.institutionId, {
    academicYear: query.academicYear,
    search: query.q === undefined ? undefined : foldSearch(query.q.trim()),
    page: query.page,
    pageSize: query.pageSize,
  })
  return { items: await present(ctx.db, ctx, items), total }
}

/** Sonucun kimlik alanları: aday/öğrenci kaydı, yazılı ad ya da başvuru. */
type ResultIdentity = Pick<
  StoredScholarshipResult,
  'candidateName' | 'subjectKind' | 'subjectId' | 'applicationId'
>

/**
 * Sonucu elle girer; aday ya da öğrenci seçildiyse ad kayıttan, başvuru seçildiyse ad ve aday bağı
 * başvurudan alınır (başka kurum 404; K-567). 201.
 */
export function recordScholarshipResultCommand(
  ctx: ServiceContext,
  input: unknown,
  idempotency: IdempotencyRequest | null,
): Promise<CommandResponse> {
  const id = randomUUID()
  const data = recordScholarshipResultSchema.parse(input)
  let body: unknown
  return runCommand(
    ctx,
    {
      action: 'scholarship_result.create',
      collections: [],
      entity: { type: RESULT, id },
      load: async (tx) => {
        if (data.applicationId !== undefined) {
          const [application] = await findResultApplications(tx, ctx.institutionId, {
            ids: [data.applicationId],
          })
          if (application === undefined) throw new NotFoundError()
          return {
            run: (): ResultIdentity => planResultApplication(application, data.academicYear),
          }
        }
        const subjectName =
          data.subject === undefined
            ? null
            : await findResultSubjectName(tx, ctx.institutionId, data.subject)
        if (data.subject !== undefined && subjectName === null) throw new NotFoundError()
        return {
          run: (): ResultIdentity => ({
            candidateName: subjectName ?? data.candidateName ?? '',
            subjectKind: data.subject?.kind ?? null,
            subjectId: data.subject?.id ?? null,
            applicationId: null,
          }),
        }
      },
      after: async (tx, { candidateName, subjectKind, subjectId, applicationId }) => {
        await insertScholarshipResults(
          tx,
          ctx.institutionId,
          [
            {
              id,
              academicYear: data.academicYear,
              examName: data.examName,
              examDate: data.examDate,
              candidateName,
              score: data.score,
              rank: data.rank ?? null,
              subjectKind,
              subjectId,
              source: 'manual',
              applicationId,
              recordedByUserId: ctx.actor.userId,
            },
          ],
          ctx.now,
        )
        await auditWork(tx, ctx, 'scholarship_result.create', { type: RESULT, id }, [
          'academicYear',
          'examName',
          'examDate',
          'candidateName',
          'score',
          ...(data.rank === undefined ? [] : ['rank']),
          ...(subjectKind === null ? [] : ['subjectKind', 'subjectId']),
          ...(applicationId === null ? [] : ['applicationId']),
        ])
        body = { data: await presentOne(tx, ctx, id) }
      },
    },
    () => ({ statusCode: 201, body }),
    idempotency,
  )
}

/**
 * CSV'deki bütün satırları tek işlemde yazar; hatalı satırda hiçbiri yazılmaz. Başvuru numaralı
 * satır başvuruya bağlanır (K-567); numarasız satır kayda bağlanmaz. 201.
 */
export function importScholarshipResultsCommand(
  ctx: ServiceContext,
  input: unknown,
  idempotency: IdempotencyRequest | null,
): Promise<CommandResponse> {
  const data = importScholarshipResultsSchema.parse(input)
  let body: unknown
  return runCommand(
    ctx,
    {
      action: 'scholarship_result.import',
      collections: [],
      entity: { type: RESULT, id: 'import' },
      load: async (tx) => {
        // Dosya hatası okuma adımında doğar; çalıştırıcı yalnız `run` hatasını çevirdiği için burada.
        let parsed: ReturnType<typeof parseScholarshipResultsCsv>
        try {
          parsed = parseScholarshipResultsCsv(data.csv)
        } catch (error) {
          throw mapOperationError(error)
        }
        const numbers = parsed.flatMap((row) =>
          row.applicationNo === null ? [] : [row.applicationNo],
        )
        const applications = await findResultApplications(tx, ctx.institutionId, { numbers })
        const byNo = new Map(
          applications.map((application) => [application.applicationNo, application]),
        )
        return { run: () => linkScholarshipResultRows(parsed, byNo, data.academicYear) }
      },
      after: async (tx, rows) => {
        await insertScholarshipResults(
          tx,
          ctx.institutionId,
          rows.map((row) => ({
            id: randomUUID(),
            academicYear: data.academicYear,
            examName: data.examName,
            examDate: data.examDate,
            candidateName: row.candidateName,
            score: row.score,
            rank: row.rank,
            subjectKind: row.link?.subjectKind ?? null,
            subjectId: row.link?.subjectId ?? null,
            source: 'csv',
            applicationId: row.link?.applicationId ?? null,
            recordedByUserId: ctx.actor.userId,
          })),
          ctx.now,
        )
        await auditWork(tx, ctx, 'scholarship_result.import', { type: RESULT, id: 'import' }, [
          'academicYear',
          'examName',
          'examDate',
          'candidateName',
          'score',
          'rank',
          ...(rows.some((row) => row.link !== null)
            ? ['applicationId', 'subjectKind', 'subjectId']
            : []),
        ])
        body = { data: { imported: rows.length } }
      },
    },
    () => ({ statusCode: 201, body }),
    idempotency,
  )
}

/** Teklifi olmayan sonucu siler (arşivler). */
export function archiveScholarshipResultCommand(
  ctx: ServiceContext,
  id: string,
  expectedVersion: number,
  idempotency: IdempotencyRequest | null,
): Promise<CommandResponse> {
  return runCommand(
    ctx,
    {
      action: 'scholarship_result.archive',
      collections: [],
      entity: { type: RESULT, id },
      load: async (tx) => {
        const row = await findScholarshipResult(tx, ctx.institutionId, id)
        if (row === null) throw new NotFoundError()
        if (row.version !== expectedVersion) throw new ConflictError()
        const offers = await listResultOffers(tx, ctx.institutionId, [id])
        return { run: () => planScholarshipResultArchive(offers.length) }
      },
      after: async (tx) => {
        const saved = await archiveScholarshipResult(tx, ctx.institutionId, {
          id,
          expectedVersion,
          now: ctx.now,
        })
        if (!saved) throw new ConflictError()
        await auditWork(tx, ctx, 'scholarship_result.archive', { type: RESULT, id }, ['archivedAt'])
      },
    },
    () => ({ statusCode: 200, body: { data: { id, archived: true } } }),
    idempotency,
  )
}

/**
 * Teklif oluşturur (taslak). Öneri kurum kilidi altında yeniden hesaplanır; öneriden farklı
 * program gerekçe ister (K-562). Sonuç başka kurumdaysa 404. 201.
 */
export function createScholarshipOfferCommand(
  ctx: ServiceContext,
  input: unknown,
  idempotency: IdempotencyRequest | null,
): Promise<CommandResponse> {
  const id = randomUUID()
  const { resultId, programId } = createScholarshipOfferSchema.parse(input)
  let body: unknown
  return runCommand(
    ctx,
    {
      action: 'scholarship_offer.create',
      collections: [],
      entity: { type: OFFER, id },
      load: async (tx) => {
        const result = await findScholarshipResult(tx, ctx.institutionId, resultId)
        if (result === null) throw new NotFoundError()
        const programs = await listOfferPrograms(tx, ctx.institutionId, [result.academicYear])
        const offers = await listResultOffers(tx, ctx.institutionId, [result.id])
        const today = dayKey(ctx.now)
        return {
          run: () =>
            planScholarshipOfferCreate(input, {
              result,
              program: programs.find((program) => program.id === programId) ?? null,
              suggestedProgramId: suggestScholarshipProgram(result, programs)?.id ?? null,
              hasOpenOffer: offers.some((offer) => isOpenScholarshipOffer(offer, today)),
              today,
            }),
        }
      },
      after: async (tx, plan) => {
        await insertScholarshipOffer(tx, ctx.institutionId, {
          id,
          resultId,
          ...plan,
          createdByUserId: ctx.actor.userId,
          now: ctx.now,
        })
        await auditWork(tx, ctx, 'scholarship_offer.create', { type: OFFER, id }, [
          'resultId',
          'programId',
          'suggestedProgramId',
          'validUntilDate',
          ...(plan.overrideReason === null ? [] : ['overrideReason']),
        ])
        body = { data: await presentOne(tx, ctx, resultId) }
      },
    },
    () => ({ statusCode: 201, body }),
    idempotency,
  )
}

type OfferChange = Parameters<typeof updateScholarshipOffer>[2]['set']

/** Gönderim, karar ve taslak silme için ortak komut: kural core'da, yazma sürüm koşuluyla. */
function offerCommand(
  ctx: ServiceContext,
  id: string,
  expectedVersion: number,
  idempotency: IdempotencyRequest | null,
  spec: {
    action: string
    fields: string[]
    plan: (offer: StoredScholarshipOffer, today: string) => OfferChange
  },
): Promise<CommandResponse> {
  let body: unknown
  return runCommand(
    ctx,
    {
      action: spec.action,
      collections: [],
      entity: { type: OFFER, id },
      load: async (tx) => {
        const offer = await findScholarshipOffer(tx, ctx.institutionId, id)
        if (offer === null) throw new NotFoundError()
        if (offer.version !== expectedVersion) throw new ConflictError()
        return { run: () => ({ offer, change: spec.plan(offer, dayKey(ctx.now)) }) }
      },
      after: async (tx, { offer, change }) => {
        const saved = await updateScholarshipOffer(tx, ctx.institutionId, {
          id,
          expectedVersion,
          now: ctx.now,
          set: change,
        })
        if (!saved) throw new ConflictError()
        await auditWork(tx, ctx, spec.action, { type: OFFER, id }, spec.fields)
        // Adaya bağlı teklifin son gün hatırlatması gönderimde planlanır, kararda iptal olur (DOM-KAY-048).
        await syncOfferProspectReminders(tx, ctx.institutionId, offer.resultId, ctx.now)
        body = { data: await presentOne(tx, ctx, offer.resultId) }
      },
    },
    () => ({ statusCode: 200, body }),
    idempotency,
  )
}

/** Taslağı gönderildi yapar; mektup gönderimi kurumun kanalıyla yapılır (PDF). */
export const sendScholarshipOfferCommand = (
  ctx: ServiceContext,
  id: string,
  expectedVersion: number,
  idempotency: IdempotencyRequest | null,
) =>
  offerCommand(ctx, id, expectedVersion, idempotency, {
    action: 'scholarship_offer.send',
    fields: ['status', 'sentDate'],
    plan: (offer, today) => ({ status: 'sent', ...planScholarshipOfferSend(offer, today) }),
  })

/** Veli ya da adayın kabul/ret kararını onun adına kaydeder (K-564). */
export const decideScholarshipOfferCommand = (
  ctx: ServiceContext,
  id: string,
  input: unknown,
  expectedVersion: number,
  idempotency: IdempotencyRequest | null,
) =>
  offerCommand(ctx, id, expectedVersion, idempotency, {
    action: 'scholarship_offer.decide',
    fields: ['status', 'decidedDate', 'decisionChannel'],
    plan: (offer, today) => {
      const data = planScholarshipOfferDecision(offer, input, today)
      return {
        status: data.decision,
        decidedDate: data.decidedDate,
        decisionChannel: data.channel,
        decidedByUserId: ctx.actor.userId,
      }
    },
  })

/** Yalnız taslağı siler (arşivler). */
export const archiveScholarshipOfferCommand = (
  ctx: ServiceContext,
  id: string,
  expectedVersion: number,
  idempotency: IdempotencyRequest | null,
) =>
  offerCommand(ctx, id, expectedVersion, idempotency, {
    action: 'scholarship_offer.archive',
    fields: ['archivedAt'],
    plan: (offer) => {
      planScholarshipOfferArchive(offer)
      return { archive: true }
    },
  })
