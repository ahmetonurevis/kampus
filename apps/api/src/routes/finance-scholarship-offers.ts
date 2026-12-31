import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { ZodTypeProvider } from 'fastify-type-provider-zod'

import { WRITE_ACTION_ROLES } from '@kampus/school-core/lib/authorize.ts'
import {
  createScholarshipOfferSchema,
  decideScholarshipOfferSchema,
  importScholarshipResultsSchema,
  recordScholarshipResultSchema,
} from '@kampus/school-core/lib/finance-scholarship-offers.ts'

import { contextOf } from '../plugins/authenticate.ts'
import {
  archiveScholarshipOfferCommand,
  archiveScholarshipResultCommand,
  createScholarshipOfferCommand,
  decideScholarshipOfferCommand,
  importScholarshipResultsCommand,
  listScholarshipResultsFor,
  recordScholarshipResultCommand,
  sendScholarshipOfferCommand,
} from '../services/finance-scholarship-offers.ts'
import type { CommandResponse } from '../services/operation-runner.ts'
import { captureInput, options, rejectIfMatch, requireIfMatch } from './commands.ts'
import { commandErrors, commandHeadersSchema } from './commands.schemas.ts'
import {
  scholarshipOfferParams,
  scholarshipResultArchivedResponse,
  scholarshipResultImportResponse,
  scholarshipResultListQuery,
  scholarshipResultListResponse,
  scholarshipResultParams,
  scholarshipResultResponse,
} from './finance-scholarship-offers.schemas.ts'

/**
 * Bursluluk sınavı sonucu ve burs teklifi uçları (docs/domain/finans.md DOM-FIN-168; ON-137;
 * K-562…K-564). Modül `finance`. Okuma yönetici ve ön büro, yazma yalnız yönetici
 * (`scholarship.manage`). Oluşturma ve CSV aktarımı `Idempotency-Key`; gönderim, karar ve silme
 * `If-Match` ister. Kabul bursu atamaz; atama kesin kayıtta ya da yenilemede yapılır (DOM-FIN-025).
 */

const RESULTS = '/api/v1/finance/scholarship-exam-results'
const OFFERS = '/api/v1/finance/scholarship-offers'
const ROLES = 'Okuma: `yonetici`, `onburo`; yazma: `yonetici`. Modül `finance` (kapalıysa 403).'

function sendBody(reply: FastifyReply, result: CommandResponse): unknown {
  if (result.replayed) reply.header('idempotent-replayed', 'true')
  reply.status(result.statusCode)
  return result.body
}

function versionOf(request: FastifyRequest) {
  const opts = options(request, 'optional')
  if (opts.expectedVersion === null) throw new Error('If-Match guard did not run')
  return { expectedVersion: opts.expectedVersion, idempotency: opts.idempotency }
}

export function registerFinanceScholarshipOfferRoutes(app: FastifyInstance) {
  const typed = app.withTypeProvider<ZodTypeProvider>()
  const finance = app.requireModule('finance')
  const read = [app.authenticate, finance, app.requireRole(['yonetici', 'onburo'])]
  const write = [
    app.authenticate,
    finance,
    app.requireRole(WRITE_ACTION_ROLES['scholarship.manage']),
  ]
  const createHeaders = commandHeadersSchema('required', { ifMatch: false })
  const versionHeaders = commandHeadersSchema('optional', { ifMatch: 'required' })
  const tags = ['finance-scholarships']

  typed.get(
    RESULTS,
    {
      preValidation: read,
      schema: {
        operationId: 'listScholarshipExamResults',
        tags,
        summary: 'Bursluluk sınavı sonuçlarını listele',
        description: `Sonuçlar yeni eğitim yılı önce, puan yüksekten; her satırda sonuçtan önerilen program (bildirilmiş, kontenjanı dolmamış, eşiği tutan en yüksek oranlı program; K-562) ve son teklif (durum bugüne göre, \`expired\` süresi doldu). \`academicYear\` süzer, \`q\` aday ya da sınav adında arar. ${ROLES}`,
        querystring: scholarshipResultListQuery,
        response: { 200: scholarshipResultListResponse, ...commandErrors },
      },
    },
    async (request) => {
      const { page, pageSize } = request.query
      const { items, total } = await listScholarshipResultsFor(contextOf(request), request.query)
      return { data: items, meta: { page, pageSize, total } }
    },
  )

  typed.post(
    RESULTS,
    {
      preValidation: [...write, rejectIfMatch(), captureInput()],
      schema: {
        operationId: 'recordScholarshipExamResult',
        tags,
        summary: 'Bursluluk sınavı sonucunu gir',
        description: `Sınav adı, günü, eğitim yılı, puan ve isteğe bağlı sıra. Kurumdaki aday ya da öğrenci (\`subject\`) seçilirse ad kayıttan alınır (başka kurumun kaydı 404); seçilmezse \`candidateName\` yazılır. Bursluluk sınavı başvurusu (\`applicationId\`, ON-136) seçilirse ad ve mevcut aday bağı başvurudan gelir (K-567): başka kurumun başvurusu 404, iptal edilmiş 422 \`scholarship_result_application_cancelled\`, sınavı başka eğitim yılında 422 \`scholarship_result_application_year\`, sonucu zaten girilmiş 409 \`scholarship_result_application_exists\`. Üç seçenekten tam biri verilir. \`Idempotency-Key\` zorunlu. ${ROLES}`,
        headers: createHeaders,
        body: recordScholarshipResultSchema,
        response: { 201: scholarshipResultResponse, ...commandErrors },
      },
    },
    async (request, reply) => {
      const result = await recordScholarshipResultCommand(
        contextOf(request),
        request.commandInput,
        options(request, 'required').idempotency,
      )
      return scholarshipResultResponse.parse(sendBody(reply, result))
    },
  )

  typed.post(
    `${RESULTS}/import`,
    {
      preValidation: [...write, rejectIfMatch(), captureInput()],
      schema: {
        operationId: 'importScholarshipExamResults',
        tags,
        summary: "Bursluluk sınavı sonuçlarını CSV'den al",
        description: `Başlıklı CSV (\`ad soyad;puan;sıra\`; sıra isteğe bağlı, puan virgüllü olabilir), en çok 2.000 satır. Tek hatalı satırda hiçbir sonuç yazılmaz: 422 \`scholarship_result_csv_invalid\` (ileti satır numarasını verir). İsteğe bağlı \`başvuru no\` sütunu satırı bursluluk başvurusuna bağlar (K-567): ad ve mevcut aday bağı başvurudan gelir, ad hücresi boş bırakılabilir, yazılırsa başvurudaki adla aynı olmalıdır; bulunamayan, iptal edilmiş, başka yılın, sonucu zaten girilmiş ya da dosyada yinelenen numara satır hatasıdır. Numarasız satır kurum kaydına bağlanmaz. \`Idempotency-Key\` zorunlu. ${ROLES}`,
        headers: createHeaders,
        body: importScholarshipResultsSchema,
        response: { 201: scholarshipResultImportResponse, ...commandErrors },
      },
    },
    async (request, reply) => {
      const result = await importScholarshipResultsCommand(
        contextOf(request),
        request.commandInput,
        options(request, 'required').idempotency,
      )
      return scholarshipResultImportResponse.parse(sendBody(reply, result))
    },
  )

  typed.delete(
    `${RESULTS}/:resultId`,
    {
      preValidation: [...write, requireIfMatch()],
      schema: {
        operationId: 'archiveScholarshipExamResult',
        tags,
        summary: 'Bursluluk sınavı sonucunu sil',
        description: `Teklifi olmayan sonuç arşivlenir; teklifi olan 409 \`scholarship_result_has_offer\`. \`If-Match\` zorunlu. ${ROLES}`,
        headers: versionHeaders,
        params: scholarshipResultParams,
        response: { 200: scholarshipResultArchivedResponse, ...commandErrors },
      },
    },
    async (request, reply) => {
      const { expectedVersion, idempotency } = versionOf(request)
      const result = await archiveScholarshipResultCommand(
        contextOf(request),
        request.params.resultId,
        expectedVersion,
        idempotency,
      )
      return scholarshipResultArchivedResponse.parse(sendBody(reply, result))
    },
  )

  typed.post(
    OFFERS,
    {
      preValidation: [...write, rejectIfMatch(), captureInput()],
      schema: {
        operationId: 'createScholarshipOffer',
        tags,
        summary: 'Burs teklifi oluştur',
        description: `Sonuca taslak teklif: program sonucun eğitim yılının ve bildirilmiş olmalı (başka yılın ya da kurumun programı 404, bildirilmemiş 422 \`scholarship_program_not_notified\`); geçerlilik son günü bugünden en çok 90 gün sonra (422 \`scholarship_offer_valid_until_past\`, \`scholarship_offer_valid_until_far\`). Önerilen programdan farklı (ya da önerisiz sonuçta) program 5–500 karakter \`overrideReason\` ister (422 \`scholarship_offer_reason_required\`; denetimde alan adı). Sonucun açık teklifi varsa 409 \`scholarship_offer_exists\`. Kontenjan ayrılmaz. Yanıt sonuç satırıdır. \`Idempotency-Key\` zorunlu. ${ROLES}`,
        headers: createHeaders,
        body: createScholarshipOfferSchema,
        response: { 201: scholarshipResultResponse, ...commandErrors },
      },
    },
    async (request, reply) => {
      const result = await createScholarshipOfferCommand(
        contextOf(request),
        request.commandInput,
        options(request, 'required').idempotency,
      )
      return scholarshipResultResponse.parse(sendBody(reply, result))
    },
  )

  typed.post(
    `${OFFERS}/:offerId/send`,
    {
      preValidation: [...write, requireIfMatch()],
      schema: {
        operationId: 'sendScholarshipOffer',
        tags,
        summary: 'Burs teklifini gönderildi yap',
        description: `Taslak teklif bugünle gönderilir; mektup PDF'i kurumun kanalıyla iletilir. Taslak değilse 409 \`scholarship_offer_not_draft\`, son günü geçmişse 422 \`scholarship_offer_valid_until_past\`. \`If-Match\` zorunlu. ${ROLES}`,
        headers: versionHeaders,
        params: scholarshipOfferParams,
        response: { 200: scholarshipResultResponse, ...commandErrors },
      },
    },
    async (request, reply) => {
      const { expectedVersion, idempotency } = versionOf(request)
      const result = await sendScholarshipOfferCommand(
        contextOf(request),
        request.params.offerId,
        expectedVersion,
        idempotency,
      )
      return scholarshipResultResponse.parse(sendBody(reply, result))
    },
  )

  typed.post(
    `${OFFERS}/:offerId/decide`,
    {
      preValidation: [...write, requireIfMatch(), captureInput()],
      schema: {
        operationId: 'decideScholarshipOffer',
        tags,
        summary: 'Burs teklifinin kabul ya da reddini kaydet',
        description: `Yönetici veli ya da adayın kararını kanal ve günle onun adına kaydeder (K-564). Yalnız gönderilmiş ve süresi dolmamış teklifte (bugüne göre): süresi dolmuş 422 \`scholarship_offer_expired\`, gönderilmemiş ya da kararı kayıtlı 409 \`scholarship_offer_not_sent\`, karar günü gönderimden önce ya da gelecekte 422 \`scholarship_offer_decided_date_invalid\`. Kabul bursu atamaz: atama kesin kayıtta ya da yenilemede aynı programla yapılır (DOM-FIN-025, K-563). \`If-Match\` zorunlu. ${ROLES}`,
        headers: versionHeaders,
        params: scholarshipOfferParams,
        body: decideScholarshipOfferSchema,
        response: { 200: scholarshipResultResponse, ...commandErrors },
      },
    },
    async (request, reply) => {
      const { expectedVersion, idempotency } = versionOf(request)
      const result = await decideScholarshipOfferCommand(
        contextOf(request),
        request.params.offerId,
        request.commandInput,
        expectedVersion,
        idempotency,
      )
      return scholarshipResultResponse.parse(sendBody(reply, result))
    },
  )

  typed.delete(
    `${OFFERS}/:offerId`,
    {
      preValidation: [...write, requireIfMatch()],
      schema: {
        operationId: 'archiveScholarshipOffer',
        tags,
        summary: 'Taslak burs teklifini sil',
        description: `Yalnız taslak arşivlenir; gönderilmiş teklif 409 \`scholarship_offer_not_draft\`. Yanıt sonuç satırıdır. \`If-Match\` zorunlu. ${ROLES}`,
        headers: versionHeaders,
        params: scholarshipOfferParams,
        response: { 200: scholarshipResultResponse, ...commandErrors },
      },
    },
    async (request, reply) => {
      const { expectedVersion, idempotency } = versionOf(request)
      const result = await archiveScholarshipOfferCommand(
        contextOf(request),
        request.params.offerId,
        expectedVersion,
        idempotency,
      )
      return scholarshipResultResponse.parse(sendBody(reply, result))
    },
  )
}
