import type { operations } from '@kampus/api-client/schema.d.ts'

import { requireIfMatch, type CommandHeaders } from './commands.ts'
import { useApiCommand } from './use-api-command.ts'
import { ALUMNI_PROFILES_KEY } from './use-enrollment-alumni-profiles.ts'
import { useFinanceListQuery } from './use-finance-list-query.ts'

// Mezun dizini kancaları (DOM-KAY-050, ON-253). Personel `/prospects/alumni-directory`, mezun
// `/alumni-profiles/me/directory` ile okur; mezun tercihini `/me/directory-visibility` ile kaydeder.
// Anahtarlar mezun profili anahtarının altındadır: rıza ya da profil komutu dizini de tazeler.

type Query<TOperation extends keyof operations> = operations[TOperation]['parameters'] extends {
  query?: infer TQuery
}
  ? NonNullable<TQuery>
  : never

export type AlumniDirectoryQuery = Query<'listAlumniDirectory'>
export type StaffAlumniDirectoryRow =
  operations['listAlumniDirectory']['responses'][200]['content']['application/json']['data'][number]
export type PeerAlumniDirectoryRow =
  operations['listOwnAlumniDirectory']['responses'][200]['content']['application/json']['data'][number]
export type AlumniDirectoryVisibilityBody = NonNullable<
  operations['updateOwnAlumniDirectoryVisibility']['requestBody']
>['content']['application/json']

const DIRECTORY_KEY = [...ALUMNI_PROFILES_KEY, 'directory'] as const
const MESSAGES = {
  version_conflict: 'Mezun profili başka biri tarafından değiştirildi. Bilgiler güncellendi.',
}

/** Personel (yönetici, ön büro): dizindeki bütün görünen kayıtlar. */
export function useAlumniDirectory(query: AlumniDirectoryQuery, enabled = true) {
  return useFinanceListQuery(
    {
      key: [...DIRECTORY_KEY, 'staff', query],
      request: (client, signal) =>
        client.GET('/api/v1/prospects/alumni-directory', { params: { query }, signal }),
    },
    { enabled },
  )
}

/** Mezun: kendisi dizindeyse diğer görünen mezunlar (değilse 403 `alumni_directory_not_listed`). */
export function useOwnAlumniDirectory(query: AlumniDirectoryQuery, enabled = true) {
  return useFinanceListQuery(
    {
      key: [...DIRECTORY_KEY, 'own', query],
      request: (client, signal) =>
        client.GET('/api/v1/prospects/alumni-profiles/me/directory', { params: { query }, signal }),
    },
    { enabled },
  )
}

/** Yöneticinin dizin dökümü (`Accept: text/csv`); taze oturum ister, denetime düşer. */
export function useAlumniDirectoryExport() {
  return useApiCommand({
    request: (client, query: Omit<AlumniDirectoryQuery, 'page' | 'pageSize'>) =>
      client.GET('/api/v1/prospects/alumni-directory', {
        params: { query },
        headers: { accept: 'text/csv' },
        parseAs: 'text',
      }),
    invalidates: [],
  })
}

/** Mezunun dizin tercihi (`If-Match` zorunlu). */
export function useOwnAlumniDirectoryVisibility() {
  return useApiCommand({
    request: (
      client,
      input: { version: number; body: AlumniDirectoryVisibilityBody },
      headers: CommandHeaders,
    ) =>
      client.PATCH('/api/v1/prospects/alumni-profiles/me/directory-visibility', {
        params: {
          header: {
            'idempotency-key': headers['idempotency-key'],
            'if-match': requireIfMatch(headers),
          },
        },
        body: input.body,
      }),
    invalidates: [ALUMNI_PROFILES_KEY],
    version: (input) => input.version,
    messages: MESSAGES,
    exclusive: true,
  })
}
