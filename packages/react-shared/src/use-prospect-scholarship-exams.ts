import type { operations } from '@kampus/api-client/schema.d.ts'

import { requireIfMatch, type CommandHeaders } from './commands.ts'
import { useApiCommand } from './use-api-command.ts'
import { SCHOOL_CALENDAR_KEY } from './use-finance-school-calendar.ts'
import { useFinanceListQuery } from './use-finance-list-query.ts'

// Bursluluk sınavı başvurusu kancaları (`/prospects/scholarship-exams*`; DOM-KAY-047, ON-136).
// Oturum bir takvim etkinliğidir: anahtar takvim anahtarının altındadır, takvimden yayım ve iptal
// (K-566) listeyi de tazeler. Başvuru yazmaları burs sonuçlarını (`['scholarships']`) da tazeler:
// sonuç girişindeki başvuru seçicisi bu listeyi okur.

type JsonBody<TOperation extends keyof operations> =
  NonNullable<operations[TOperation]['requestBody']> extends {
    content: { 'application/json': infer TBody }
  }
    ? TBody
    : never
type Query<TOperation extends keyof operations> = operations[TOperation]['parameters'] extends {
  query?: infer TQuery
}
  ? NonNullable<TQuery>
  : never
type Ok<TOperation extends keyof operations> = operations[TOperation]['responses'] extends {
  200: { content: { 'application/json': infer TBody } }
}
  ? TBody
  : never

export type CreateScholarshipExamBody = JsonBody<'createScholarshipExam'>
export type CreateScholarshipSessionBody = JsonBody<'createScholarshipExamSession'>
export type UpdateScholarshipSessionBody = JsonBody<'updateScholarshipExamSession'>
export type ScholarshipApplicationBody = JsonBody<'createScholarshipExamApplication'>
export type ScholarshipExamQuery = Query<'listScholarshipExams'>
export type ScholarshipApplicationQuery = Query<'listScholarshipExamApplications'>
export type ScholarshipExamRow = Ok<'listScholarshipExams'>['data'][number]
export type ScholarshipSessionRow = ScholarshipExamRow['sessions'][number]
export type ScholarshipApplicationRow = Ok<'listScholarshipExamApplications'>['data'][number]

export const SCHOLARSHIP_EXAMS_KEY = [...SCHOOL_CALENDAR_KEY, 'scholarship-exams'] as const
const INVALIDATES = [SCHOOL_CALENDAR_KEY, ['scholarships']] as const
const MESSAGES = {
  version_conflict: 'Kayıt başka biri tarafından değiştirildi. Liste güncellendi.',
}
const keyOnly = (headers: CommandHeaders) => ({ 'idempotency-key': headers['idempotency-key'] })
const versioned = (headers: CommandHeaders) => ({
  'idempotency-key': headers['idempotency-key'],
  'if-match': requireIfMatch(headers),
})

export function useScholarshipExams(
  query: ScholarshipExamQuery,
  options: { enabled?: boolean } = {},
) {
  return useFinanceListQuery(
    {
      key: [...SCHOLARSHIP_EXAMS_KEY, 'list', query],
      request: (client, signal) =>
        client.GET('/api/v1/prospects/scholarship-exams', { params: { query }, signal }),
    },
    options,
  )
}

export function useScholarshipApplications(
  examId: string | null,
  query: ScholarshipApplicationQuery,
) {
  return useFinanceListQuery(
    {
      key: [...SCHOLARSHIP_EXAMS_KEY, 'applications', examId, query],
      request: (client, signal) =>
        client.GET('/api/v1/prospects/scholarship-exams/{examId}/applications', {
          params: { path: { examId: examId ?? '' }, query },
          signal,
        }),
    },
    { enabled: examId !== null },
  )
}

export function useCreateScholarshipExam() {
  return useApiCommand({
    request: (client, body: CreateScholarshipExamBody, headers: CommandHeaders) =>
      client.POST('/api/v1/prospects/scholarship-exams', {
        params: { header: keyOnly(headers) },
        body,
      }),
    invalidates: INVALIDATES,
    exclusive: true,
  })
}

export function useCreateScholarshipSession() {
  return useApiCommand({
    request: (
      client,
      input: { examId: string; body: CreateScholarshipSessionBody },
      headers: CommandHeaders,
    ) =>
      client.POST('/api/v1/prospects/scholarship-exams/{examId}/sessions', {
        params: { path: { examId: input.examId }, header: keyOnly(headers) },
        body: input.body,
      }),
    invalidates: INVALIDATES,
    exclusive: true,
  })
}

export function useUpdateScholarshipSession() {
  return useApiCommand({
    request: (
      client,
      input: {
        examId: string
        sessionId: string
        version: number
        body: UpdateScholarshipSessionBody
      },
      headers: CommandHeaders,
    ) =>
      client.PATCH('/api/v1/prospects/scholarship-exams/{examId}/sessions/{sessionId}', {
        params: {
          path: { examId: input.examId, sessionId: input.sessionId },
          header: versioned(headers),
        },
        body: input.body,
      }),
    invalidates: INVALIDATES,
    version: (input) => input.version,
    messages: MESSAGES,
    exclusive: true,
  })
}

export function useCreateScholarshipApplication() {
  return useApiCommand({
    request: (
      client,
      input: { examId: string; body: ScholarshipApplicationBody },
      headers: CommandHeaders,
    ) =>
      client.POST('/api/v1/prospects/scholarship-exams/{examId}/applications', {
        params: { path: { examId: input.examId }, header: keyOnly(headers) },
        body: input.body,
      }),
    invalidates: INVALIDATES,
    exclusive: true,
  })
}

type ApplicationInput = { examId: string; applicationId: string; version: number }
const applicationPath = (input: ApplicationInput) => ({
  examId: input.examId,
  applicationId: input.applicationId,
})

export function useMoveScholarshipApplication() {
  return useApiCommand({
    request: (client, input: ApplicationInput & { sessionId: string }, headers: CommandHeaders) =>
      client.POST(
        '/api/v1/prospects/scholarship-exams/{examId}/applications/{applicationId}/session',
        {
          params: { path: applicationPath(input), header: versioned(headers) },
          body: { sessionId: input.sessionId },
        },
      ),
    invalidates: INVALIDATES,
    version: (input) => input.version,
    messages: MESSAGES,
    exclusive: true,
  })
}

export function useCancelScholarshipApplication() {
  return useApiCommand({
    request: (client, input: ApplicationInput, headers: CommandHeaders) =>
      client.POST(
        '/api/v1/prospects/scholarship-exams/{examId}/applications/{applicationId}/cancel',
        { params: { path: applicationPath(input), header: versioned(headers) } },
      ),
    invalidates: INVALIDATES,
    version: (input) => input.version,
    messages: MESSAGES,
  })
}
