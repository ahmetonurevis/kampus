import type { operations } from '@kampus/api-client/schema.d.ts'

import { collectionKeyPrefix } from './collections.ts'
import { requireIfMatch, type CommandHeaders } from './commands.ts'
import { useApiCommand } from './use-api-command.ts'
import { useApiQuery } from './use-api-query.ts'
import { useFinanceListQuery } from './use-finance-list-query.ts'

// Aday hatırlatma dizisi ve aday zaman çizelgesi kancaları (`/prospects/reminder-sequences`,
// `/prospects/:id/reminders`; DOM-KAY-048, ON-138). Zaman çizelgesi aday koleksiyonunun anahtarı
// altındadır: aşama, görüşme ve izin komutlarının tazelemesi planı da yeniler. Dizi yazması
// (kapatma bekleyen adımları iptal eder) dizi listesini ve zaman çizelgelerini tazeler.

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

export type CreateReminderSequenceBody = JsonBody<'createProspectReminderSequence'>
export type UpdateReminderSequenceBody = JsonBody<'updateProspectReminderSequence'>
export type ReminderSequenceQuery = Query<'listProspectReminderSequences'>
export type ReminderSequenceRow = Ok<'listProspectReminderSequences'>['data'][number]
export type ProspectReminderRow = Ok<'listProspectReminders'>['data'][number]

export const REMINDER_SEQUENCES_KEY = ['prospect-reminder-sequences'] as const
const TIMELINE_KEY = [...collectionKeyPrefix('prospects'), 'reminders'] as const
const INVALIDATES = [REMINDER_SEQUENCES_KEY, TIMELINE_KEY] as const
const MESSAGES = {
  version_conflict: 'Dizi başka biri tarafından değiştirildi. Liste güncellendi.',
}
const keyOnly = (headers: CommandHeaders) => ({ 'idempotency-key': headers['idempotency-key'] })
const versioned = (headers: CommandHeaders) => ({
  'idempotency-key': headers['idempotency-key'],
  'if-match': requireIfMatch(headers),
})

export function useReminderSequences(query: ReminderSequenceQuery) {
  return useFinanceListQuery({
    key: [...REMINDER_SEQUENCES_KEY, 'list', query],
    request: (client, signal) =>
      client.GET('/api/v1/prospects/reminder-sequences', { params: { query }, signal }),
  })
}

export function useCreateReminderSequence() {
  return useApiCommand({
    request: (client, body: CreateReminderSequenceBody, headers: CommandHeaders) =>
      client.POST('/api/v1/prospects/reminder-sequences', {
        params: { header: keyOnly(headers) },
        body,
      }),
    invalidates: INVALIDATES,
    exclusive: true,
  })
}

export function useUpdateReminderSequence() {
  return useApiCommand({
    request: (
      client,
      input: { sequenceId: string; version: number; body: UpdateReminderSequenceBody },
      headers: CommandHeaders,
    ) =>
      client.PATCH('/api/v1/prospects/reminder-sequences/{sequenceId}', {
        params: { path: { sequenceId: input.sequenceId }, header: versioned(headers) },
        body: input.body,
      }),
    invalidates: INVALIDATES,
    version: (input) => input.version,
    messages: MESSAGES,
    exclusive: true,
  })
}

/** Adayın planlanmış, gönderilmiş, atlanmış ve iptal edilmiş adımları. */
export function useProspectReminders(prospectId: string) {
  return useApiQuery({
    key: [...TIMELINE_KEY, prospectId],
    request: (client, signal) =>
      client.GET('/api/v1/prospects/{prospectId}/reminders', {
        params: { path: { prospectId } },
        signal,
      }),
  })
}

export function useCancelProspectReminder() {
  return useApiCommand({
    request: (
      client,
      input: { prospectId: string; reminderId: string; version: number },
      headers: CommandHeaders,
    ) =>
      client.POST('/api/v1/prospects/{prospectId}/reminders/{reminderId}/cancel', {
        params: {
          path: { prospectId: input.prospectId, reminderId: input.reminderId },
          header: versioned(headers),
        },
      }),
    invalidates: [TIMELINE_KEY],
    version: (input) => input.version,
    messages: { version_conflict: 'Adım bu arada değişti. Liste güncellendi.' },
  })
}
