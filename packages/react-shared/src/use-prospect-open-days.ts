import type { operations } from '@kampus/api-client/schema.d.ts'

import { collectionKeyPrefix } from './collections.ts'
import { requireIfMatch, type CommandHeaders } from './commands.ts'
import { useApiCommand } from './use-api-command.ts'
import { useApiQuery } from './use-api-query.ts'
import { SCHOOL_CALENDAR_KEY } from './use-finance-school-calendar.ts'
import { useFinanceListQuery } from './use-finance-list-query.ts'

// Tanıtım günü kancaları (`/prospects/open-days*`; DOM-KAY-046, ON-135). Tanıtım günü bir takvim
// etkinliğidir: anahtar takvim anahtarının altındadır, takvimden yayım ve iptal (K-559) listeyi de
// tazeler; tanıtım günü yazması takvimi tazeler. Dönüşüm aday koleksiyonunu da tazeler.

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

export type CreateOpenDayBody = JsonBody<'createOpenDay'>
export type OpenDayRegistrationBody = JsonBody<'registerForOpenDay'>
export type OpenDayConversionBody = JsonBody<'convertOpenDayRegistration'>
export type OpenDayQuery = Query<'listOpenDays'>
export type OpenDayRegistrationQuery = Query<'listOpenDayRegistrations'>
export type OpenDayRow = Ok<'listOpenDays'>['data'][number]
export type OpenDayRegistrationRow = Ok<'listOpenDayRegistrations'>['data'][number]
export type ProspectOpenDay = Ok<'listProspectOpenDays'>['data'][number]

export const OPEN_DAYS_KEY = [...SCHOOL_CALENDAR_KEY, 'open-days'] as const
const INVALIDATES = [SCHOOL_CALENDAR_KEY] as const
const MESSAGES = {
  version_conflict: 'Kayıt başka biri tarafından değiştirildi. Liste güncellendi.',
}
const keyOnly = (headers: CommandHeaders) => ({ 'idempotency-key': headers['idempotency-key'] })
const versioned = (headers: CommandHeaders) => ({
  'idempotency-key': headers['idempotency-key'],
  'if-match': requireIfMatch(headers),
})

export function useOpenDays(query: OpenDayQuery) {
  return useFinanceListQuery({
    key: [...OPEN_DAYS_KEY, 'list', query],
    request: (client, signal) =>
      client.GET('/api/v1/prospects/open-days', { params: { query }, signal }),
  })
}

export function useOpenDayRegistrations(openDayId: string | null, query: OpenDayRegistrationQuery) {
  return useFinanceListQuery(
    {
      key: [...OPEN_DAYS_KEY, 'registrations', openDayId, query],
      request: (client, signal) =>
        client.GET('/api/v1/prospects/open-days/{openDayId}/registrations', {
          params: { path: { openDayId: openDayId ?? '' }, query },
          signal,
        }),
    },
    { enabled: openDayId !== null },
  )
}

/** Aday kartındaki tanıtım günü katılımı. */
export function useProspectOpenDays(prospectId: string) {
  return useApiQuery({
    key: [...OPEN_DAYS_KEY, 'prospect', prospectId],
    request: (client, signal) =>
      client.GET('/api/v1/prospects/{prospectId}/open-days', {
        params: { path: { prospectId } },
        signal,
      }),
  })
}

export function useCreateOpenDay() {
  return useApiCommand({
    request: (client, body: CreateOpenDayBody, headers: CommandHeaders) =>
      client.POST('/api/v1/prospects/open-days', { params: { header: keyOnly(headers) }, body }),
    invalidates: INVALIDATES,
    exclusive: true,
  })
}

export function useUpdateOpenDayCapacity() {
  return useApiCommand({
    request: (
      client,
      input: { openDayId: string; version: number; capacity: number },
      headers: CommandHeaders,
    ) =>
      client.PATCH('/api/v1/prospects/open-days/{openDayId}', {
        params: { path: { openDayId: input.openDayId }, header: versioned(headers) },
        body: { capacity: input.capacity },
      }),
    invalidates: INVALIDATES,
    version: (input) => input.version,
    messages: MESSAGES,
    exclusive: true,
  })
}

export function useRegisterForOpenDay() {
  return useApiCommand({
    request: (
      client,
      input: { openDayId: string; body: OpenDayRegistrationBody },
      headers: CommandHeaders,
    ) =>
      client.POST('/api/v1/prospects/open-days/{openDayId}/registrations', {
        params: { path: { openDayId: input.openDayId }, header: keyOnly(headers) },
        body: input.body,
      }),
    invalidates: INVALIDATES,
    exclusive: true,
  })
}

type RegistrationInput = { openDayId: string; registrationId: string; version: number }
const registrationPath = (input: RegistrationInput) => ({
  openDayId: input.openDayId,
  registrationId: input.registrationId,
})

export function useMarkOpenDayAttendance() {
  return useApiCommand({
    request: (client, input: RegistrationInput & { attended: boolean }, headers: CommandHeaders) =>
      client.POST(
        '/api/v1/prospects/open-days/{openDayId}/registrations/{registrationId}/attendance',
        {
          params: { path: registrationPath(input), header: versioned(headers) },
          body: { attended: input.attended },
        },
      ),
    invalidates: INVALIDATES,
    version: (input) => input.version,
    messages: MESSAGES,
  })
}

export function useCancelOpenDayRegistration() {
  return useApiCommand({
    request: (client, input: RegistrationInput, headers: CommandHeaders) =>
      client.POST('/api/v1/prospects/open-days/{openDayId}/registrations/{registrationId}/cancel', {
        params: { path: registrationPath(input), header: versioned(headers) },
      }),
    invalidates: INVALIDATES,
    version: (input) => input.version,
    messages: MESSAGES,
  })
}

/** Katılımcıyı aday kaydına dönüştürür; aday listesi de tazelenir. */
export function useConvertOpenDayRegistration() {
  return useApiCommand({
    request: (
      client,
      input: RegistrationInput & { body: OpenDayConversionBody },
      headers: CommandHeaders,
    ) =>
      client.POST(
        '/api/v1/prospects/open-days/{openDayId}/registrations/{registrationId}/convert',
        {
          params: { path: registrationPath(input), header: versioned(headers) },
          body: input.body,
        },
      ),
    invalidates: [SCHOOL_CALENDAR_KEY, collectionKeyPrefix('prospects')],
    version: (input) => input.version,
    messages: MESSAGES,
    exclusive: true,
  })
}
