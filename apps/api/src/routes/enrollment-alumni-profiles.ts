import type { FastifyInstance, FastifyReply, preValidationAsyncHookHandler } from 'fastify'
import type { ZodTypeProvider } from 'fastify-type-provider-zod'
import { z } from 'zod'

import {
  ALUMNI_PROFILE_ROLES,
  ALUMNI_PROFILE_SELF_ROLES,
  alumniProfileFieldsSchema,
  openAlumniProfilesSchema,
  recordAlumniConsentSchema,
} from '@kampus/school-core/lib/enrollment-alumni-profiles.ts'

import type { Role } from '../auth.ts'
import { contextOf } from '../plugins/authenticate.ts'
import {
  getAlumniProfileFor,
  getOwnAlumniProfileFor,
  listAlumniProfilesFor,
  openAlumniProfilesCommand,
  recordAlumniConsentCommand,
  updateAlumniProfileCommand,
  withdrawAlumniConsentCommand,
  type AlumniProfileTarget,
} from '../services/enrollment-alumni-profiles.ts'
import type { CommandResponse } from '../services/operation-runner.ts'
import { captureInput, options, rejectIfMatch, requireIfMatch } from './commands.ts'
import { commandErrors, commandHeadersSchema } from './commands.schemas.ts'
import {
  alumniProfileListQuery,
  alumniProfileListResponse,
  alumniProfileParams,
  alumniProfileResponse,
  openAlumniProfilesResponse,
  ownAlumniProfileCommandResponse,
  ownAlumniProfileResponse,
} from './enrollment-alumni-profiles.schemas.ts'

/**
 * Mezun profili uçları (docs/domain/kayit-ve-crm.md DOM-KAY-049; ON-252). Mezun belge talebi gibi
 * `/prospects` önekinde, modül `crm`. Profili, rızayı ve alanları yönetici ve ön büro yürütür;
 * öğrenci bağlantılı mezun hesabı (`ogrenci`) `/me` uçlarıyla kendi profilini görür, isteğe bağlı
 * alanlarını düzenler ve rızasını geri alır. Sıra: 401 → 403 modül → 403 rol → `If-Match` → 400.
 */

const STAFF = 'Roller: `yonetici`, `onburo` (diğerleri 403). Modül `crm`.'
const SELF = 'Rol: `ogrenci` (öğrenci bağlantılı mezun hesabı; diğerleri 403). Modül `crm`.'
const IF_MATCH = '`If-Match` zorunlu; sürüm tutmazsa 409 `version_conflict`.'
const BASE = '/api/v1/prospects/alumni-profiles'
const ME = `${BASE}/me`
const CONSENT_RULE =
  'Yalnız geçerli rızayla yazılır, yoksa 422 `alumni_consent_required`; `null` alanı boşaltır.'

function sendBody(reply: FastifyReply, result: CommandResponse): unknown {
  if (result.replayed) reply.header('idempotent-replayed', 'true')
  reply.status(result.statusCode)
  return result.body
}

function expected(version: number | null): number {
  if (version === null) throw new Error('If-Match guard did not run')
  return version
}

export function registerEnrollmentAlumniProfileRoutes(app: FastifyInstance) {
  const typed = app.withTypeProvider<ZodTypeProvider>()
  const crm = app.requireModule('crm')
  const guarded = (roles: readonly Role[]): preValidationAsyncHookHandler[] => [
    app.authenticate,
    crm,
    app.requireRole(roles),
  ]
  const tags = ['prospects']

  typed.get(
    BASE,
    {
      preValidation: guarded(ALUMNI_PROFILE_ROLES),
      schema: {
        operationId: 'listAlumniProfiles',
        tags,
        summary: 'Mezun profillerini listele',
        description: `En yeni mezuniyet önce, sonra ada göre; mezuniyet yılı ve rıza durumuyla (\`none\`, \`given\`, \`withdrawn\`) süzülür, \`q\` adda ya da okul numarasında arar. Rızası olmayan profilin iletişim ve isteğe bağlı alanları boştur (kişisel veri; loglanmaz). ${STAFF}`,
        querystring: alumniProfileListQuery,
        response: { 200: alumniProfileListResponse, ...commandErrors },
      },
    },
    async (request) => {
      const { page, pageSize, ...filters } = request.query
      const { items, total } = await listAlumniProfilesFor(contextOf(request), {
        page,
        pageSize,
        ...filters,
      })
      return { data: items, meta: { page, pageSize, total } }
    },
  )

  typed.post(
    BASE,
    {
      preValidation: [...guarded(ALUMNI_PROFILE_ROLES), rejectIfMatch(), captureInput()],
      schema: {
        operationId: 'openAlumniProfiles',
        tags,
        summary: 'Mezun profili aç',
        description: `Verilen öğrencilere (en çok 500) ya da \`studentIds\` verilmezse profili olmayan bütün mezunlara mezun profili açar; mezuniyet yılı, günü ve son sınıf mezuniyet geçişinden alınır. Öğrenci başına tek profil vardır: profili olan öğrenci atlanır (\`skipped\`). Mezun olmayan öğrenci 422 \`alumni_profile_not_graduated\`, olmayan ya da başka kurumun öğrencisi 404. Rıza kaydı ayrıdır; profil rızasız yalnız mezuniyet bilgisini taşır. Mezuniyet geçişi uygulanınca (\`POST /finance/renewals/{renewalId}/activate\`) profil kendiliğinden açılır. Denetim \`alumni_profile.open\` (alan adları). \`Idempotency-Key\` zorunlu. ${STAFF}`,
        headers: commandHeadersSchema('required', { ifMatch: false }),
        body: openAlumniProfilesSchema,
        response: { 200: openAlumniProfilesResponse, ...commandErrors },
      },
    },
    async (request, reply) =>
      openAlumniProfilesResponse.parse(
        sendBody(
          reply,
          await openAlumniProfilesCommand(
            contextOf(request),
            request.commandInput,
            options(request, 'required').idempotency,
          ),
        ),
      ),
  )

  typed.get(
    ME,
    {
      preValidation: guarded(ALUMNI_PROFILE_SELF_ROLES),
      schema: {
        operationId: 'getOwnAlumniProfile',
        tags,
        summary: 'Kendi mezun profilim',
        description: `Hesabın bağlı olduğu öğrencinin mezun profili ve rıza durumu; mezun profili yoksa \`data: null\`. Mezun hesabının diğer erişimi değişmez (DOM-KAY-022). ${SELF}`,
        response: { 200: ownAlumniProfileResponse, ...commandErrors },
      },
    },
    async (request) => ({ data: await getOwnAlumniProfileFor(contextOf(request)) }),
  )

  const selfTarget: AlumniProfileTarget = { kind: 'self' }

  typed.patch(
    ME,
    {
      preValidation: [...guarded(ALUMNI_PROFILE_SELF_ROLES), requireIfMatch(), captureInput()],
      schema: {
        operationId: 'updateOwnAlumniProfile',
        tags,
        summary: 'Kendi mezun profilimi düzenle',
        description: `Güncel e-posta, telefon, meslek, devam edilen okul ve şehir. ${CONSENT_RULE} Mezun profili yoksa 404. Denetim \`alumni_profile.update\` (alan adları). ${IF_MATCH} ${SELF}`,
        headers: commandHeadersSchema('optional', { ifMatch: 'required' }),
        body: alumniProfileFieldsSchema,
        response: { 200: ownAlumniProfileCommandResponse, ...commandErrors },
      },
    },
    async (request, reply) => {
      const opts = options(request, 'optional')
      const result = await updateAlumniProfileCommand(
        contextOf(request),
        selfTarget,
        request.commandInput,
        expected(opts.expectedVersion),
        opts.idempotency,
      )
      return ownAlumniProfileCommandResponse.parse(sendBody(reply, result))
    },
  )

  typed.post(
    `${ME}/withdraw-consent`,
    {
      preValidation: [...guarded(ALUMNI_PROFILE_SELF_ROLES), requireIfMatch(), captureInput()],
      schema: {
        operationId: 'withdrawOwnAlumniConsent',
        tags,
        summary: 'Mezun rızamı geri al',
        description: `Rızayı geri alır; iletişim ve isteğe bağlı alanlar silinir, mezuniyet bilgisi kalır. Geçerli rıza yoksa 422 \`alumni_consent_not_given\`. Denetim \`alumni_profile.consent_withdraw\` (yalnız silinen alanların adları). ${IF_MATCH} ${SELF}`,
        headers: commandHeadersSchema('optional', { ifMatch: 'required' }),
        body: z.strictObject({}).nullish(),
        response: { 200: ownAlumniProfileCommandResponse, ...commandErrors },
      },
    },
    async (request, reply) => {
      const opts = options(request, 'optional')
      const result = await withdrawAlumniConsentCommand(
        contextOf(request),
        selfTarget,
        expected(opts.expectedVersion),
        opts.idempotency,
      )
      return ownAlumniProfileCommandResponse.parse(sendBody(reply, result))
    },
  )

  typed.get(
    `${BASE}/:profileId`,
    {
      preValidation: guarded(ALUMNI_PROFILE_ROLES),
      schema: {
        operationId: 'getAlumniProfile',
        tags,
        summary: 'Mezun profili ayrıntısı',
        description: `Profil, rıza durumu, rızayı bugün kimin vereceği (reşit mezun kendisi, 18 yaş altı ya da yaşı bilinmeyen mezunda velisi; K-571) ve öğrenciye bağlı veliler (velayet, iletişim kısıtı). Doğum tarihi dönmez. Olmayan ya da başka kurumun profili 404. ${STAFF}`,
        params: alumniProfileParams,
        response: { 200: alumniProfileResponse, ...commandErrors },
      },
    },
    async (request) => ({
      data: await getAlumniProfileFor(contextOf(request), request.params.profileId),
    }),
  )

  typed.patch(
    `${BASE}/:profileId`,
    {
      preValidation: [...guarded(ALUMNI_PROFILE_ROLES), requireIfMatch(), captureInput()],
      schema: {
        operationId: 'updateAlumniProfile',
        tags,
        summary: 'Mezun profilini düzenle',
        description: `Güncel e-posta, telefon, meslek, devam edilen okul ve şehir. ${CONSENT_RULE} Olmayan ya da başka kurumun profili 404. Denetim \`alumni_profile.update\` (alan adları). ${IF_MATCH} ${STAFF}`,
        headers: commandHeadersSchema('optional', { ifMatch: 'required' }),
        params: alumniProfileParams,
        body: alumniProfileFieldsSchema,
        response: { 200: alumniProfileResponse, ...commandErrors },
      },
    },
    async (request, reply) => {
      const opts = options(request, 'optional')
      const result = await updateAlumniProfileCommand(
        contextOf(request),
        { kind: 'staff', profileId: request.params.profileId },
        request.commandInput,
        expected(opts.expectedVersion),
        opts.idempotency,
      )
      return alumniProfileResponse.parse(sendBody(reply, result))
    },
  )

  typed.post(
    `${BASE}/:profileId/consent`,
    {
      preValidation: [...guarded(ALUMNI_PROFILE_ROLES), requireIfMatch(), captureInput()],
      schema: {
        operationId: 'recordAlumniConsent',
        tags,
        summary: 'Mezun rızasını kaydet',
        description: `Mezun iletişimi ve profil verisi için açık rızayı gösterilen aydınlatma metni sürümüyle kaydeder (güncel olmayan sürüm 422 \`alumni_consent_notice_outdated\`). Reşit mezunda rızayı kendisi verir (\`givenBy: self\`; veli seçilirse 422 \`alumni_consent_self_required\`); 18 yaş altı ya da yaşı bilinmeyen mezunda velisi (\`givenBy: guardian\`, \`guardianParentId\`; kendisi seçilirse 422 \`alumni_consent_guardian_required\`, bağı olmayan veli 422 \`alumni_consent_guardian_unknown\`, velayetsiz ya da iletişimi kısıtlı veli 422 \`alumni_consent_guardian_not_authorized\`). Geçerli rıza varken 422 \`alumni_consent_already_given\`; geri alınmış rıza yeniden verilebilir. Denetim \`alumni_profile.consent_give\` (alan adları). ${IF_MATCH} ${STAFF}`,
        headers: commandHeadersSchema('optional', { ifMatch: 'required' }),
        params: alumniProfileParams,
        body: recordAlumniConsentSchema,
        response: { 200: alumniProfileResponse, ...commandErrors },
      },
    },
    async (request, reply) => {
      const opts = options(request, 'optional')
      const result = await recordAlumniConsentCommand(
        contextOf(request),
        request.params.profileId,
        request.commandInput,
        expected(opts.expectedVersion),
        opts.idempotency,
      )
      return alumniProfileResponse.parse(sendBody(reply, result))
    },
  )

  typed.post(
    `${BASE}/:profileId/withdraw-consent`,
    {
      preValidation: [...guarded(ALUMNI_PROFILE_ROLES), requireIfMatch(), captureInput()],
      schema: {
        operationId: 'withdrawAlumniConsent',
        tags,
        summary: 'Mezun rızasını geri al',
        description: `Mezunun ya da velisinin geri alma talebini kaydeder; iletişim ve isteğe bağlı alanlar silinir (anonimleştirilmez, boşaltılır), mezuniyet bilgisi kalır. Geçerli rıza yoksa 422 \`alumni_consent_not_given\`. Denetim \`alumni_profile.consent_withdraw\` (yalnız silinen alanların adları). ${IF_MATCH} ${STAFF}`,
        headers: commandHeadersSchema('optional', { ifMatch: 'required' }),
        params: alumniProfileParams,
        body: z.strictObject({}).nullish(),
        response: { 200: alumniProfileResponse, ...commandErrors },
      },
    },
    async (request, reply) => {
      const opts = options(request, 'optional')
      const result = await withdrawAlumniConsentCommand(
        contextOf(request),
        { kind: 'staff', profileId: request.params.profileId },
        expected(opts.expectedVersion),
        opts.idempotency,
      )
      return alumniProfileResponse.parse(sendBody(reply, result))
    },
  )
}
