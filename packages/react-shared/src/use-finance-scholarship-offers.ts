import type { operations } from '@kampus/api-client/schema.d.ts'

import { requireIfMatch, type CommandHeaders } from './commands.ts'
import { useApiCommand } from './use-api-command.ts'
import { useFinanceListQuery } from './use-finance-list-query.ts'

// Bursluluk sınavı sonucu ve burs teklifi kancaları (`/finance/scholarship-exam-results`,
// `/finance/scholarship-offers`; DOM-FIN-168). Yazmalar burs sorgularını (`['scholarships']`)
// tazeler: teklif program listesini, sonuç önerisini etkiler.

type JsonBody<TOperation extends keyof operations> =
  NonNullable<operations[TOperation]['requestBody']> extends {
    content: { 'application/json': infer TBody }
  }
    ? TBody
    : never

export type RecordScholarshipResultBody = JsonBody<'recordScholarshipExamResult'>
export type ImportScholarshipResultsBody = JsonBody<'importScholarshipExamResults'>
export type CreateScholarshipOfferBody = JsonBody<'createScholarshipOffer'>
export type DecideScholarshipOfferBody = JsonBody<'decideScholarshipOffer'>
export type ScholarshipResultRow =
  operations['listScholarshipExamResults']['responses'][200]['content']['application/json']['data'][number]
export type ScholarshipOfferRow = NonNullable<ScholarshipResultRow['offer']>

const INVALIDATES = [['scholarships']]
const created = (headers: CommandHeaders) => ({ 'idempotency-key': headers['idempotency-key'] })
const versioned = (headers: CommandHeaders) => ({
  'idempotency-key': headers['idempotency-key'],
  'if-match': requireIfMatch(headers),
})

export function useScholarshipResults(
  query: { academicYear?: number; q?: string; page?: number; pageSize?: number } = {},
) {
  return useFinanceListQuery({
    key: ['scholarships', 'results', query],
    request: (client, signal) =>
      client.GET('/api/v1/finance/scholarship-exam-results', { params: { query }, signal }),
  })
}

export function useRecordScholarshipResult() {
  return useApiCommand({
    request: (client, body: RecordScholarshipResultBody, headers: CommandHeaders) =>
      client.POST('/api/v1/finance/scholarship-exam-results', {
        params: { header: created(headers) },
        body,
      }),
    invalidates: INVALIDATES,
    exclusive: true,
  })
}

export function useImportScholarshipResults() {
  return useApiCommand({
    request: (client, body: ImportScholarshipResultsBody, headers: CommandHeaders) =>
      client.POST('/api/v1/finance/scholarship-exam-results/import', {
        params: { header: created(headers) },
        body,
      }),
    invalidates: INVALIDATES,
    exclusive: true,
  })
}

export function useArchiveScholarshipResult() {
  return useApiCommand({
    request: (client, input: { resultId: string; version: number }, headers: CommandHeaders) =>
      client.DELETE('/api/v1/finance/scholarship-exam-results/{resultId}', {
        params: { path: { resultId: input.resultId }, header: versioned(headers) },
      }),
    version: (input) => input.version,
    invalidates: INVALIDATES,
    exclusive: true,
  })
}

export function useCreateScholarshipOffer() {
  return useApiCommand({
    request: (client, body: CreateScholarshipOfferBody, headers: CommandHeaders) =>
      client.POST('/api/v1/finance/scholarship-offers', {
        params: { header: created(headers) },
        body,
      }),
    invalidates: INVALIDATES,
    exclusive: true,
  })
}

type OfferInput = { offerId: string; version: number }

export function useSendScholarshipOffer() {
  return useApiCommand({
    request: (client, input: OfferInput, headers: CommandHeaders) =>
      client.POST('/api/v1/finance/scholarship-offers/{offerId}/send', {
        params: { path: { offerId: input.offerId }, header: versioned(headers) },
      }),
    version: (input) => input.version,
    invalidates: INVALIDATES,
    exclusive: true,
  })
}

export function useDecideScholarshipOffer() {
  return useApiCommand({
    request: (
      client,
      input: OfferInput & { body: DecideScholarshipOfferBody },
      headers: CommandHeaders,
    ) =>
      client.POST('/api/v1/finance/scholarship-offers/{offerId}/decide', {
        params: { path: { offerId: input.offerId }, header: versioned(headers) },
        body: input.body,
      }),
    version: (input) => input.version,
    invalidates: INVALIDATES,
    exclusive: true,
  })
}

export function useArchiveScholarshipOffer() {
  return useApiCommand({
    request: (client, input: OfferInput, headers: CommandHeaders) =>
      client.DELETE('/api/v1/finance/scholarship-offers/{offerId}', {
        params: { path: { offerId: input.offerId }, header: versioned(headers) },
      }),
    version: (input) => input.version,
    invalidates: INVALIDATES,
    exclusive: true,
  })
}
