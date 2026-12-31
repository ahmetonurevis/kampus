import type { operations } from '@kampus/api-client/schema.d.ts'

import { requireIfMatch, type CommandHeaders } from './commands.ts'
import { useApiCommand } from './use-api-command.ts'
import { useApiQuery } from './use-api-query.ts'
import { useFinanceListQuery } from './use-finance-list-query.ts'

// Mezun profili kancaları (`/prospects/alumni-profiles…`; DOM-KAY-049, ON-252). Personel Kayıt
// İşlemleri ekranında profilleri açar, rızayı kaydeder ve alanları düzenler; mezun hesabı `/me`
// uçlarıyla kendi profilini görür. Komutlar `exclusive`: alan hatası formda, yolsuz hata tek toast.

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

export type AlumniProfileRow =
  operations['listAlumniProfiles']['responses'][200]['content']['application/json']['data'][number]
export type AlumniProfileQuery = Query<'listAlumniProfiles'>
export type AlumniProfileDetail =
  operations['getAlumniProfile']['responses'][200]['content']['application/json']['data']
export type AlumniProfileFieldsBody = JsonBody<'updateAlumniProfile'>
export type AlumniConsentBody = JsonBody<'recordAlumniConsent'>
export type OpenAlumniProfilesBody = JsonBody<'openAlumniProfiles'>

export const ALUMNI_PROFILES_KEY = ['alumni-profiles'] as const
const MESSAGES = {
  version_conflict: 'Mezun profili başka biri tarafından değiştirildi. Bilgiler güncellendi.',
}
const keyOnly = (headers: CommandHeaders) => ({ 'idempotency-key': headers['idempotency-key'] })
const versioned = (headers: CommandHeaders) => ({
  'idempotency-key': headers['idempotency-key'],
  'if-match': requireIfMatch(headers),
})

export function useAlumniProfiles(query: AlumniProfileQuery, enabled = true) {
  return useFinanceListQuery(
    {
      key: [...ALUMNI_PROFILES_KEY, 'list', query],
      request: (client, signal) =>
        client.GET('/api/v1/prospects/alumni-profiles', { params: { query }, signal }),
    },
    { enabled },
  )
}

export function useAlumniProfile(profileId: string) {
  return useApiQuery({
    key: [...ALUMNI_PROFILES_KEY, 'detail', profileId],
    enabled: profileId !== '',
    request: (client, signal) =>
      client.GET('/api/v1/prospects/alumni-profiles/{profileId}', {
        params: { path: { profileId } },
        signal,
      }),
  })
}

/** Mezun hesabının kendi profili; profil yoksa `data: null`. */
export function useOwnAlumniProfile(enabled = true) {
  return useApiQuery({
    key: [...ALUMNI_PROFILES_KEY, 'own'],
    enabled,
    request: (client, signal) => client.GET('/api/v1/prospects/alumni-profiles/me', { signal }),
  })
}

/** Tekil ya da toplu profil açma; `Idempotency-Key` zorunlu. */
export function useOpenAlumniProfiles() {
  return useApiCommand({
    request: (client, body: OpenAlumniProfilesBody, headers: CommandHeaders) =>
      client.POST('/api/v1/prospects/alumni-profiles', {
        params: { header: keyOnly(headers) },
        body,
      }),
    invalidates: [ALUMNI_PROFILES_KEY],
    exclusive: true,
  })
}

export type AlumniProfileCommand =
  | { action: 'consent'; profileId: string; version: number; body: AlumniConsentBody }
  | { action: 'withdraw'; profileId: string; version: number }
  | { action: 'update'; profileId: string; version: number; body: AlumniProfileFieldsBody }

/** Personel: rıza kaydı, geri alma ve alan düzenleme (`If-Match` zorunlu). */
export function useAlumniProfileCommand() {
  return useApiCommand({
    request: (client, input: AlumniProfileCommand, headers: CommandHeaders) => {
      const params = { path: { profileId: input.profileId }, header: versioned(headers) }
      switch (input.action) {
        case 'consent':
          return client.POST('/api/v1/prospects/alumni-profiles/{profileId}/consent', {
            params,
            body: input.body,
          })
        case 'withdraw':
          return client.POST('/api/v1/prospects/alumni-profiles/{profileId}/withdraw-consent', {
            params,
            body: {},
          })
        case 'update':
          return client.PATCH('/api/v1/prospects/alumni-profiles/{profileId}', {
            params,
            body: input.body,
          })
        default:
          return input satisfies never
      }
    },
    invalidates: [ALUMNI_PROFILES_KEY],
    version: (input) => input.version,
    messages: MESSAGES,
    exclusive: true,
  })
}

export type OwnAlumniProfileCommand =
  | { action: 'withdraw'; version: number }
  | { action: 'update'; version: number; body: AlumniProfileFieldsBody }

/** Mezun hesabı: kendi alanlarını düzenler ya da rızasını geri alır. */
export function useOwnAlumniProfileCommand() {
  return useApiCommand({
    request: (client, input: OwnAlumniProfileCommand, headers: CommandHeaders) => {
      const params = { header: versioned(headers) }
      switch (input.action) {
        case 'withdraw':
          return client.POST('/api/v1/prospects/alumni-profiles/me/withdraw-consent', {
            params,
            body: {},
          })
        case 'update':
          return client.PATCH('/api/v1/prospects/alumni-profiles/me', { params, body: input.body })
        default:
          return input satisfies never
      }
    },
    invalidates: [ALUMNI_PROFILES_KEY],
    version: (input) => input.version,
    messages: MESSAGES,
    exclusive: true,
  })
}
