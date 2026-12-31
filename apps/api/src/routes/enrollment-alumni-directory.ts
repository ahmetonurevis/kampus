import type {
  FastifyInstance,
  FastifyReply,
  FastifyRequest,
  preValidationAsyncHookHandler,
} from 'fastify'
import type { ZodTypeProvider } from 'fastify-type-provider-zod'

import {
  ALUMNI_DIRECTORY_STAFF_ROLES,
  alumniDirectoryPreferenceSchema,
} from '@kampus/school-core/lib/enrollment-alumni-directory.ts'
import { ALUMNI_PROFILE_SELF_ROLES } from '@kampus/school-core/lib/enrollment-alumni-profiles.ts'

import type { Role } from '../auth.ts'
import { contextOf } from '../plugins/authenticate.ts'
import {
  alumniDirectoryCsvFor,
  listAlumniDirectoryFor,
  listOwnAlumniDirectoryFor,
} from '../services/enrollment-alumni-directory.ts'
import { updateOwnAlumniDirectoryCommand } from '../services/enrollment-alumni-profiles.ts'
import type { CommandResponse } from '../services/operation-runner.ts'
import { captureInput, options, requireIfMatch } from './commands.ts'
import { commandErrors, commandHeadersSchema } from './commands.schemas.ts'
import {
  alumniDirectoryQuery,
  ownAlumniProfileCommandResponse,
  peerAlumniDirectoryResponse,
  staffAlumniDirectoryResponse,
} from './enrollment-alumni-profiles.schemas.ts'

/**
 * Mezun dizini uçları (docs/domain/kayit-ve-crm.md DOM-KAY-050; ON-253, K-574…K-576). Modül `crm`.
 * Personel dizini (`/alumni-directory`) yönetici ve ön büronun, mezunun dizini ve tercihi
 * (`/alumni-profiles/me/...`) öğrenci bağlantılı mezun hesabınındır. Alan kapsamı uç başına yanıt
 * şemasıdır: mezun dizininde kimlik ve okul numarası dönmez. Dışa aktarım yalnız yöneticide ve taze
 * oturumla; mezunun dizininde toplu dışa aktarım yoktur (K-576).
 */

const DIRECTORY = '/api/v1/prospects/alumni-directory'
const ME = '/api/v1/prospects/alumni-profiles/me'
const STAFF = 'Roller: `yonetici`, `onburo` (diğerleri 403). Modül `crm`.'
const SELF = 'Rol: `ogrenci` (öğrenci bağlantılı mezun hesabı; diğerleri 403). Modül `crm`.'
const VISIBILITY =
  'Yalnız dizinde görünmeyi seçmiş, geçerli rızası olan reşit mezunlar; her satırda yalnız mezunun açtığı alanlar (meslek ve okul, şehir, e-posta) dolu, telefon hiç dönmez. Şehir ve meslek süzgeci yalnız o alanı açan mezunlarda arar. Okuma denetime yazılmaz.'
const CSV_PER_MINUTE = 10
const READS_PER_MINUTE = 300

const wantsCsv = (request: FastifyRequest) => (request.headers.accept ?? '').includes('text/csv')

function sendBody(reply: FastifyReply, result: CommandResponse): unknown {
  if (result.replayed) reply.header('idempotent-replayed', 'true')
  reply.status(result.statusCode)
  return result.body
}

function expected(version: number | null): number {
  if (version === null) throw new Error('If-Match guard did not run')
  return version
}

export function registerEnrollmentAlumniDirectoryRoutes(app: FastifyInstance) {
  const typed = app.withTypeProvider<ZodTypeProvider>()
  const crm = app.requireModule('crm')
  const guarded = (roles: readonly Role[]): preValidationAsyncHookHandler[] => [
    app.authenticate,
    crm,
    app.requireRole(roles),
  ]
  // Döküm mezunların adını ve açtıkları iletişimi taşır: taze oturum ve kullanıcı başına 10/dk.
  const freshForCsv: preValidationAsyncHookHandler = async function (request, reply) {
    if (wantsCsv(request)) await app.requireFreshSession.call(app, request, reply)
  }
  const tags = ['prospects']

  typed.get(
    DIRECTORY,
    {
      config: {
        rateLimit: {
          max: (request: FastifyRequest) => (wantsCsv(request) ? CSV_PER_MINUTE : READS_PER_MINUTE),
          timeWindow: '1 minute',
          hook: 'preHandler' as const,
          keyGenerator: (request: FastifyRequest) =>
            wantsCsv(request)
              ? `alumni-directory-csv:${request.auth?.userId ?? request.ip}`
              : request.ip,
        },
      },
      preValidation: [...guarded(ALUMNI_DIRECTORY_STAFF_ROLES), freshForCsv],
      schema: {
        operationId: 'listAlumniDirectory',
        tags,
        summary: 'Mezun dizini',
        description: `En yeni mezuniyet önce, sonra ada göre; \`q\` adda arar, mezuniyet yılı, şehir ve meslekle süzülür. ${VISIBILITY} \`Accept: text/csv\` ile aynı süzgeçle döküm iner (sayfalama yok, en çok 10.000 satır, \`;\` ayırıcı, UTF-8 BOM, formül kaçışı, yalnız görünen alanlar): yalnız \`yonetici\` (diğerleri 403), taze oturum ister (eskiyse 403 \`reauthentication_required\`), kullanıcı başına 10/dk, denetim \`alumni_directory.export\`. ${STAFF}`,
        querystring: alumniDirectoryQuery,
        // CSV gövdesi `reply.serializer` ile gider; şemada yalnız JSON durur, istemci tipi tek kalsın.
        response: { 200: staffAlumniDirectoryResponse, ...commandErrors },
      },
    },
    async (request, reply) => {
      const ctx = contextOf(request)
      const { page, pageSize, ...filters } = request.query
      if (wantsCsv(request)) {
        const csv = await alumniDirectoryCsvFor(ctx, filters)
        return (reply as FastifyReply)
          .type('text/csv; charset=utf-8')
          .header('content-disposition', 'attachment; filename="mezun-dizini.csv"')
          .serializer((payload: unknown) => String(payload))
          .send(`\uFEFF${csv}`)
      }
      const { items, total } = await listAlumniDirectoryFor(ctx, { page, pageSize, ...filters })
      return { data: items, meta: { page, pageSize, total } }
    },
  )

  typed.get(
    `${ME}/directory`,
    {
      preValidation: guarded(ALUMNI_PROFILE_SELF_ROLES),
      schema: {
        operationId: 'listOwnAlumniDirectory',
        tags,
        summary: 'Mezun dizini (mezunun görünümü)',
        description: `Mezun yalnız kendisi dizinde görünüyorsa diğer görünen mezunları görür (kendisi dahil); dizinde görünmeyen mezun 403 \`alumni_directory_not_listed\`, mezun profili olmayan hesap 404. Satırlar kimlik ve okul numarası taşımaz; toplu dışa aktarım yoktur. Sıra ve süzgeçler personel diziniyle aynıdır. ${VISIBILITY} ${SELF}`,
        querystring: alumniDirectoryQuery,
        response: { 200: peerAlumniDirectoryResponse, ...commandErrors },
      },
    },
    async (request) => {
      const { page, pageSize, ...filters } = request.query
      const { items, total } = await listOwnAlumniDirectoryFor(contextOf(request), {
        page,
        pageSize,
        ...filters,
      })
      // Yanıt şeması personel alanlarını (profil kimliği, okul numarası) ayıklar.
      return peerAlumniDirectoryResponse.parse({ data: items, meta: { page, pageSize, total } })
    },
  )

  typed.patch(
    `${ME}/directory-visibility`,
    {
      preValidation: [...guarded(ALUMNI_PROFILE_SELF_ROLES), requireIfMatch(), captureInput()],
      schema: {
        operationId: 'updateOwnAlumniDirectoryVisibility',
        tags,
        summary: 'Mezun dizini tercihimi kaydet',
        description: `Dizinde görünme (\`listed\`, varsayılan kapalı) ve dizinde açılacak alanlar (\`showOccupation\` meslek ve okul, \`showCity\`, \`showEmail\`; gönderilmeyen alan kapalı). Ad-soyad ve mezuniyet yılı dizinde görünmenin asgarisidir. Görünmek geçerli rıza ister (yoksa 422 \`alumni_consent_required\`); 18 yaş altı ya da yaşı kayıtlı olmayan mezun 422 \`alumni_directory_minor\` (K-574). Dizinden çıkmak (\`listed: false\`) her zaman serbesttir ve alan seçimlerini kapatır; rıza geri alınınca tercih kendiliğinden sıfırlanır. Mezun profili yoksa 404. Denetim \`alumni_profile.directory_update\` (alan adları). \`If-Match\` zorunlu; sürüm tutmazsa 409 \`version_conflict\`. ${SELF}`,
        headers: commandHeadersSchema('optional', { ifMatch: 'required' }),
        body: alumniDirectoryPreferenceSchema,
        response: { 200: ownAlumniProfileCommandResponse, ...commandErrors },
      },
    },
    async (request, reply) => {
      const opts = options(request, 'optional')
      const result = await updateOwnAlumniDirectoryCommand(
        contextOf(request),
        request.commandInput,
        expected(opts.expectedVersion),
        opts.idempotency,
      )
      return ownAlumniProfileCommandResponse.parse(sendBody(reply, result))
    },
  )
}
