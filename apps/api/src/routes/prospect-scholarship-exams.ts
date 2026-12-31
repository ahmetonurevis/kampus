import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { ZodTypeProvider } from 'fastify-type-provider-zod'

import {
  SCHOLARSHIP_EXAM_MANAGE_ROLES,
  SCHOLARSHIP_EXAM_ROLES,
  scholarshipApplicationMoveSchema,
  scholarshipApplicationSchema,
  scholarshipExamCreateSchema,
  scholarshipSessionCreateSchema,
  scholarshipSessionUpdateSchema,
} from '@kampus/school-core/lib/prospect-scholarship-exams.ts'

import { contextOf } from '../plugins/authenticate.ts'
import type { CommandResponse } from '../services/operation-runner.ts'
import {
  cancelScholarshipApplicationCommand,
  createScholarshipApplicationCommand,
  createScholarshipExamCommand,
  createScholarshipSessionCommand,
  getScholarshipExamFor,
  listScholarshipApplicationsFor,
  listScholarshipExamsFor,
  moveScholarshipApplicationCommand,
  updateScholarshipSessionCommand,
} from '../services/prospect-scholarship-exams.ts'
import { captureInput, options, rejectIfMatch, requireIfMatch } from './commands.ts'
import { commandErrors, commandHeadersSchema } from './commands.schemas.ts'
import {
  applicationListQuery,
  applicationListResponse,
  applicationParams,
  applicationResponse,
  examListQuery,
  examListResponse,
  examParams,
  examResponse,
  sessionParams,
} from './prospect-scholarship-exams.schemas.ts'

/**
 * Bursluluk sınavı başvurusu uçları (docs/domain/kayit-ve-crm.md DOM-KAY-047; ON-136;
 * K-565…K-567). Modül `crm`. Okuma ve başvuru işlemleri yönetici ve ön büro; sınav ve oturum
 * tanımı yalnız yönetici. Oturum okul takviminde taslak etkinlik olarak açılır; yayım, iptal ve
 * gün/saat/yer düzenlemesi takvim uçlarıyladır (`calendarEventId`, `calendarVersion`). Herkese açık
 * (kimliksiz) başvuru formu yoktur (K-565). Oluşturma uçları `Idempotency-Key`; oturum değişikliği,
 * oturum değiştirme ve iptal `If-Match` ister. Sıra: 401 → 403 modül → 403 rol → `If-Match` → 400.
 */

const ROLES =
  'Roller: `yonetici`, `onburo` (diğerleri 403); `crm` modülü kapalıysa 403 `module_disabled`.'
const MANAGE = 'Yalnız `yonetici` (ön büro 403); `crm` modülü kapalıysa 403 `module_disabled`.'
const BASE = '/api/v1/prospects/scholarship-exams'
const EXAM = `${BASE}/:examId`
const APPLICATIONS = `${EXAM}/applications`
const APPLICATION = `${APPLICATIONS}/:applicationId`
const IF_MATCH =
  '`If-Match` (kaydın sürümü) zorunlu: tutmazsa 409 `version_conflict`. Olmayan ya da başka kurumun kaydı 404.'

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

export function registerProspectScholarshipExamRoutes(app: FastifyInstance) {
  const typed = app.withTypeProvider<ZodTypeProvider>()
  const crm = app.requireModule('crm')
  const read = [app.authenticate, crm, app.requireRole(SCHOLARSHIP_EXAM_ROLES)]
  const manage = [app.authenticate, crm, app.requireRole(SCHOLARSHIP_EXAM_MANAGE_ROLES)]
  const tags = ['prospects']
  const keyed = commandHeadersSchema('required', { ifMatch: false })
  const versioned = commandHeadersSchema('optional', { ifMatch: 'required' })

  typed.get(
    BASE,
    {
      preValidation: read,
      schema: {
        operationId: 'listScholarshipExams',
        tags,
        summary: 'Bursluluk sınavlarını listele',
        description: `Sınavlar yeni eğitim yılı önce; her sınav oturumlarıyla (gün, saat, yer/salon ve durum bağlı takvim etkinliğinden; kontenjan, boş yer, sınıf düzeyleri, son başvuru günü, ocak–mart penceresi dışı uyarısı) ve etkin başvuru sayısıyla döner. \`q\` sınav adında arar, \`academicYear\` süzer. ${ROLES}`,
        querystring: examListQuery,
        response: { 200: examListResponse, ...commandErrors },
      },
    },
    async (request) => {
      const { page, pageSize } = request.query
      const { items, total } = await listScholarshipExamsFor(contextOf(request), request.query)
      return { data: items, meta: { page, pageSize, total } }
    },
  )

  typed.post(
    BASE,
    {
      preValidation: [...manage, rejectIfMatch(), captureInput()],
      schema: {
        operationId: 'createScholarshipExam',
        tags,
        summary: 'Bursluluk sınavı ekle',
        description: `Sınav adı (2–120) ve bursun geçerli olacağı eğitim yılı. Oturumlar ayrıca eklenir. \`Idempotency-Key\` zorunlu. ${MANAGE}`,
        headers: keyed,
        body: scholarshipExamCreateSchema,
        response: { 201: examResponse, ...commandErrors },
      },
    },
    async (request, reply) => {
      const result = await createScholarshipExamCommand(
        contextOf(request),
        request.commandInput,
        options(request, 'required').idempotency,
      )
      const body = examResponse.parse(sendBody(reply, result))
      reply.header('location', `${BASE}/${body.data.id}`)
      return body
    },
  )

  typed.get(
    EXAM,
    {
      preValidation: read,
      schema: {
        operationId: 'getScholarshipExam',
        tags,
        summary: 'Bursluluk sınavı ayrıntısı',
        description: `Sınav ve oturumları. Olmayan ya da başka kurumun sınavı 404. ${ROLES}`,
        params: examParams,
        response: { 200: examResponse, ...commandErrors },
      },
    },
    async (request) => ({
      data: await getScholarshipExamFor(contextOf(request), request.params.examId),
    }),
  )

  typed.post(
    `${EXAM}/sessions`,
    {
      preValidation: [...manage, rejectIfMatch(), captureInput()],
      schema: {
        operationId: 'createScholarshipExamSession',
        tags,
        summary: 'Sınav oturumu ekle',
        description: `Gün, başlangıç ve bitiş saati (SS:DD, bitiş başlangıçtan sonra), yer/salon, kontenjan (1–1000), başvurulabilir sınıf düzeyleri (1–12) ve son başvuru günü (oturum gününden sonra olamaz). Okul takvimine mevcut \`other\` türünde, tüm kurum hedefli, sınav adıyla **taslak** etkinlik açılır (K-566); başvuru almak için etkinlik takvimden yayımlanır. Ocak–mart dışındaki gün engellenmez, yanıtta \`outsideExamWindow\` uyarısı döner (DOM-FIN-025). \`Idempotency-Key\` zorunlu. Yanıt sınavın kendisidir. ${MANAGE}`,
        headers: keyed,
        params: examParams,
        body: scholarshipSessionCreateSchema,
        response: { 201: examResponse, ...commandErrors },
      },
    },
    async (request, reply) => {
      const result = await createScholarshipSessionCommand(
        contextOf(request),
        request.params.examId,
        request.commandInput,
        options(request, 'required').idempotency,
      )
      return examResponse.parse(sendBody(reply, result))
    },
  )

  typed.patch(
    `${EXAM}/sessions/:sessionId`,
    {
      preValidation: [...manage, requireIfMatch(), captureInput()],
      schema: {
        operationId: 'updateScholarshipExamSession',
        tags,
        summary: 'Oturum kontenjanını, sınıf düzeylerini ve son gününü değiştir',
        description: `Gün, saat ve yer takvim etkinliğinden düzenlenir. Kontenjan başvuru sayısının altına inemez (422 \`scholarship_session_capacity_below_applications\`), başvurusu olan sınıf düzeyi çıkarılamaz (422 \`scholarship_session_grade_has_applications\`), son başvuru günü oturum gününden sonra olamaz (422 \`scholarship_session_deadline_after_date\`). ${IF_MATCH} Yanıt sınavdır. ${MANAGE}`,
        headers: versioned,
        params: sessionParams,
        body: scholarshipSessionUpdateSchema,
        response: { 200: examResponse, ...commandErrors },
      },
    },
    async (request, reply) => {
      const { expectedVersion, idempotency } = versionOf(request)
      const result = await updateScholarshipSessionCommand(
        contextOf(request),
        request.params.examId,
        request.params.sessionId,
        request.commandInput,
        expectedVersion,
        idempotency,
      )
      return examResponse.parse(sendBody(reply, result))
    },
  )

  typed.get(
    APPLICATIONS,
    {
      preValidation: read,
      schema: {
        operationId: 'listScholarshipExamApplications',
        tags,
        summary: 'Sınav başvuruları',
        description: `Sınavın başvuruları, başvuru numarası sırasıyla; her satırda seçilen oturum ve (girilmişse) bağlı sınav sonucu. Mevcut adayın adı ve iletişimi aday kartından okunur (kopyalanmaz). \`q\` öğrenci ya da veli adında, telefonda ve başvuru numarasında arar; \`status\`, \`sessionId\` ve \`withoutResult\` süzer. Olmayan ya da başka kurumun sınavı 404. ${ROLES}`,
        params: examParams,
        querystring: applicationListQuery,
        response: { 200: applicationListResponse, ...commandErrors },
      },
    },
    async (request) => {
      const { page, pageSize } = request.query
      const { items, total } = await listScholarshipApplicationsFor(
        contextOf(request),
        request.params.examId,
        request.query,
      )
      return { data: items, meta: { page, pageSize, total } }
    },
  )

  typed.post(
    APPLICATIONS,
    {
      preValidation: [...read, rejectIfMatch(), captureInput()],
      schema: {
        operationId: 'createScholarshipExamApplication',
        tags,
        summary: 'Bursluluk sınavı başvurusu al',
        description: `Mevcut aday (\`kind: 'prospect'\`, \`prospectId\`) ya da yeni başvurucu (\`kind: 'applicant'\`: öğrenci adı, veli adı ve telefonu, isteğe bağlı e-posta, gösterilen aydınlatma sürümü, kanal bazında ticari ileti izni; izin varsayılan kapalı, DOM-KAY-003/-004), sınıf düzeyi ve oturum. Oturum aynı sınavın olmalı (değilse 404), yayımlanmış (422 \`scholarship_session_not_published\`, iptalde \`scholarship_session_cancelled\`), son başvuru günü geçmemiş (422 \`scholarship_session_deadline_passed\`), sınıf düzeyi oturumda (422 \`scholarship_session_grade_not_allowed\`) ve boş yer olmalı (422 \`scholarship_session_full\`, bekleme listesi yok). Aynı öğrenci (aday ya da veli telefonu + öğrenci adı) sınava iptal edilmemiş ikinci başvuru açamaz: 409 \`scholarship_application_duplicate\` (K-565). Başvuru numarası kurumda sıralı verilir. Ad, telefon ve e-posta loglanmaz. \`Idempotency-Key\` zorunlu. ${ROLES}`,
        headers: keyed,
        params: examParams,
        body: scholarshipApplicationSchema,
        response: { 201: applicationResponse, ...commandErrors },
      },
    },
    async (request, reply) => {
      const result = await createScholarshipApplicationCommand(
        contextOf(request),
        request.params.examId,
        request.commandInput,
        options(request, 'required').idempotency,
      )
      return applicationResponse.parse(sendBody(reply, result))
    },
  )

  typed.post(
    `${APPLICATION}/session`,
    {
      preValidation: [...read, requireIfMatch(), captureInput()],
      schema: {
        operationId: 'moveScholarshipExamApplication',
        tags,
        summary: 'Başvurunun oturumunu değiştir',
        description: `Aynı sınavın başka ve başvuruya açık oturumuna (başvuru kuralları aynen; aynı oturum 422 \`scholarship_application_same_session\`); eski oturumda yer boşalır. İptal edilmiş başvuru 422 \`scholarship_application_cancelled\`, sonucu girilmiş başvuru 422 \`scholarship_application_has_result\`. ${IF_MATCH} ${ROLES}`,
        headers: versioned,
        params: applicationParams,
        body: scholarshipApplicationMoveSchema,
        response: { 200: applicationResponse, ...commandErrors },
      },
    },
    async (request, reply) => {
      const { expectedVersion, idempotency } = versionOf(request)
      const result = await moveScholarshipApplicationCommand(
        contextOf(request),
        request.params.examId,
        request.params.applicationId,
        request.commandInput,
        expectedVersion,
        idempotency,
      )
      return applicationResponse.parse(sendBody(reply, result))
    },
  )

  typed.post(
    `${APPLICATION}/cancel`,
    {
      preValidation: [...read, requireIfMatch()],
      schema: {
        operationId: 'cancelScholarshipExamApplication',
        tags,
        summary: 'Başvuruyu iptal et',
        description: `Oturumdaki yer boşalır; başvuru numarası yeniden kullanılmaz. İptal edilmiş başvuru 422 \`scholarship_application_cancelled\`, sonucu girilmiş başvuru 422 \`scholarship_application_has_result\`. ${IF_MATCH} ${ROLES}`,
        headers: versioned,
        params: applicationParams,
        response: { 200: applicationResponse, ...commandErrors },
      },
    },
    async (request, reply) => {
      const { expectedVersion, idempotency } = versionOf(request)
      const result = await cancelScholarshipApplicationCommand(
        contextOf(request),
        request.params.examId,
        request.params.applicationId,
        expectedVersion,
        idempotency,
      )
      return applicationResponse.parse(sendBody(reply, result))
    },
  )
}
