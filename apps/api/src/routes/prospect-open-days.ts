import type { FastifyInstance, FastifyReply, preValidationAsyncHookHandler } from 'fastify'
import type { ZodTypeProvider } from 'fastify-type-provider-zod'

import {
  OPEN_DAY_ROLES,
  openDayAttendanceSchema,
  openDayConversionSchema,
  openDayCreateSchema,
  openDayRegistrationSchema,
  openDayUpdateSchema,
} from '@kampus/school-core/lib/prospect-open-days.ts'

import { contextOf } from '../plugins/authenticate.ts'
import type { CommandResponse } from '../services/operation-runner.ts'
import {
  cancelOpenDayRegistrationCommand,
  convertOpenDayRegistrationCommand,
  createOpenDayCommand,
  getOpenDayFor,
  listOpenDaysFor,
  listRegistrationsFor,
  markOpenDayAttendanceCommand,
  prospectOpenDaysFor,
  registerForOpenDayCommand,
  updateOpenDayCommand,
} from '../services/prospect-open-days.ts'
import { sendCommand } from './command-support.ts'
import { captureInput, options, rejectIfMatch, requireIfMatch } from './commands.ts'
import { commandErrors, commandHeadersSchema, commandResponseSchema } from './commands.schemas.ts'
import {
  openDayListQuery,
  openDayListResponse,
  openDayParams,
  openDayResponse,
  prospectOpenDaysResponse,
  registrationListQuery,
  registrationListResponse,
  registrationParams,
  registrationResponse,
} from './prospect-open-days.schemas.ts'
import { prospectParamsSchema } from './prospects.schemas.ts'

/**
 * Tanıtım günü ve açık kapı etkinliği uçları (docs/domain/kayit-ve-crm.md DOM-KAY-046; ON-135;
 * K-559…K-561). Modül `crm`; roller yönetici ve ön büro. Tanıtım günü okul takviminde taslak
 * etkinlik olarak açılır; yayım, iptal ve başlık/gün/saat/yer düzenlemesi takvim uçlarıyladır
 * (`/api/v1/finance/school-calendar/events/:eventId/…`, `calendarEventId` ve `calendarVersion`).
 * Oluşturma, kayıt ve dönüşüm `Idempotency-Key`; kontenjan, katılım, iptal ve dönüşüm `If-Match`
 * ister. Sıra: 401 → 403 modül → 403 rol → `If-Match` → 400 → işlem.
 */

const ROLES =
  'Roller: `yonetici`, `onburo` (diğerleri 403); `crm` modülü kapalıysa 403 `module_disabled`.'
const BASE = '/api/v1/prospects/open-days'
const OPEN_DAY = `${BASE}/:openDayId`
const REGISTRATIONS = `${OPEN_DAY}/registrations`
const REGISTRATION = `${REGISTRATIONS}/:registrationId`
const IF_MATCH =
  '`If-Match` (kaydın sürümü) zorunlu: tutmazsa 409 `version_conflict`. Olmayan ya da başka kurumun kaydı 404.'

function sendBody(reply: FastifyReply, result: CommandResponse): unknown {
  if (result.replayed) reply.header('idempotent-replayed', 'true')
  reply.status(result.statusCode)
  return result.body
}

function expected(version: number | null): number {
  if (version === null) throw new Error('If-Match guard did not run')
  return version
}

export function registerProspectOpenDayRoutes(app: FastifyInstance) {
  const typed = app.withTypeProvider<ZodTypeProvider>()
  const guarded: preValidationAsyncHookHandler[] = [
    app.authenticate,
    app.requireModule('crm'),
    app.requireRole(OPEN_DAY_ROLES),
  ]
  const tags = ['prospects']
  const keyed = commandHeadersSchema('required', { ifMatch: false })
  const versioned = commandHeadersSchema('optional', { ifMatch: 'required' })

  typed.get(
    BASE,
    {
      preValidation: guarded,
      schema: {
        operationId: 'listOpenDays',
        tags,
        summary: 'Tanıtım günlerini listele',
        description: `Tanıtım günleri; başlık, gün, saat, yer ve durum bağlı takvim etkinliğindendir. \`when=upcoming\` bugün ve sonrası (en yakın önce), \`past\` geçmiş, verilmezse hepsi (en yeni önce). Kontenjan, yer tutan ve katılan sayıları ile boş yer döner. ${ROLES}`,
        querystring: openDayListQuery,
        response: { 200: openDayListResponse, ...commandErrors },
      },
    },
    async (request) => {
      const { page, pageSize } = request.query
      const { items, total } = await listOpenDaysFor(contextOf(request), request.query)
      return { data: items, meta: { page, pageSize, total } }
    },
  )

  typed.post(
    BASE,
    {
      preValidation: [...guarded, rejectIfMatch(), captureInput()],
      schema: {
        operationId: 'createOpenDay',
        tags,
        summary: 'Tanıtım günü ekle',
        description: `Başlık, gün, başlangıç ve bitiş saati (SS:DD, bitiş başlangıçtan sonra), yer ve kontenjan (1–500). Okul takvimine mevcut \`other\` türünde, tüm kurum hedefli **taslak** etkinlik açılır ve tanıtım günü ona bağlanır (K-559); kayıt almak için etkinlik takvimden yayımlanır. \`Idempotency-Key\` zorunlu. ${ROLES}`,
        headers: keyed,
        body: openDayCreateSchema,
        response: { 201: openDayResponse, ...commandErrors },
      },
    },
    async (request, reply) => {
      const result = await createOpenDayCommand(
        contextOf(request),
        request.commandInput,
        options(request, 'required').idempotency,
      )
      const body = openDayResponse.parse(sendBody(reply, result))
      reply.header('location', `${BASE}/${body.data.id}`)
      return body
    },
  )

  typed.get(
    OPEN_DAY,
    {
      preValidation: guarded,
      schema: {
        operationId: 'getOpenDay',
        tags,
        summary: 'Tanıtım günü ayrıntısı',
        description: `Olmayan ya da başka kurumun tanıtım günü 404. ${ROLES}`,
        params: openDayParams,
        response: { 200: openDayResponse, ...commandErrors },
      },
    },
    async (request) => ({
      data: await getOpenDayFor(contextOf(request), request.params.openDayId),
    }),
  )

  typed.patch(
    OPEN_DAY,
    {
      preValidation: [...guarded, requireIfMatch(), captureInput()],
      schema: {
        operationId: 'updateOpenDay',
        tags,
        summary: 'Tanıtım günü kontenjanını değiştir',
        description: `Yalnız kontenjan; başlık, gün, saat ve yer takvim etkinliğinden düzenlenir. Kontenjan yer tutan kayıt sayısının altına inemez: 422 \`open_day_capacity_below_registrations\` (K-559). ${IF_MATCH} ${ROLES}`,
        headers: versioned,
        params: openDayParams,
        body: openDayUpdateSchema,
        response: { 200: openDayResponse, ...commandErrors },
      },
    },
    async (request, reply) => {
      const opts = options(request, 'optional')
      const result = await updateOpenDayCommand(
        contextOf(request),
        request.params.openDayId,
        request.commandInput,
        expected(opts.expectedVersion),
        opts.idempotency,
      )
      return openDayResponse.parse(sendBody(reply, result))
    },
  )

  typed.get(
    REGISTRATIONS,
    {
      preValidation: guarded,
      schema: {
        operationId: 'listOpenDayRegistrations',
        tags,
        summary: 'Tanıtım günü kayıtları',
        description: `Etkinliğin kayıtları, kayıt sırasıyla. Mevcut adayın adı ve iletişimi aday kartından okunur (kopyalanmaz). \`q\` ad, telefon ve e-postada arar; \`status\` süzer. Olmayan ya da başka kurumun tanıtım günü 404. ${ROLES}`,
        params: openDayParams,
        querystring: registrationListQuery,
        response: { 200: registrationListResponse, ...commandErrors },
      },
    },
    async (request) => {
      const { page, pageSize } = request.query
      const { items, total } = await listRegistrationsFor(
        contextOf(request),
        request.params.openDayId,
        request.query,
      )
      return { data: items, meta: { page, pageSize, total } }
    },
  )

  typed.post(
    REGISTRATIONS,
    {
      preValidation: [...guarded, rejectIfMatch(), captureInput()],
      schema: {
        operationId: 'registerForOpenDay',
        tags,
        summary: 'Tanıtım gününe kayıt al',
        description: `Mevcut aday (\`kind: 'prospect'\`, \`prospectId\`) ya da yeni ziyaretçi (\`kind: 'visitor'\`: ad, telefon, isteğe bağlı e-posta, ilgilenilen sınıf/seviye, gösterilen aydınlatma sürümü, kanal bazında ticari ileti izni; izin varsayılan kapalı, DOM-KAY-003/-004). Yalnız yayımlanmış etkinliğe (422 \`open_day_not_published\`, iptalde \`open_day_cancelled\`) ve günü geçmemişken (422 \`open_day_ended\`). Kurumda olmayan aday 422 \`open_day_prospect_not_found\`. Aynı aday ya da telefon iptal edilmemiş kayıtla 409 \`open_day_registration_duplicate\`; kontenjan doluysa 422 \`open_day_full\`, bekleme listesi yok (K-559). Ad, telefon ve e-posta loglanmaz. \`Idempotency-Key\` zorunlu. ${ROLES}`,
        headers: keyed,
        params: openDayParams,
        body: openDayRegistrationSchema,
        response: { 201: registrationResponse, ...commandErrors },
      },
    },
    async (request, reply) => {
      const result = await registerForOpenDayCommand(
        contextOf(request),
        request.params.openDayId,
        request.commandInput,
        options(request, 'required').idempotency,
      )
      return registrationResponse.parse(sendBody(reply, result))
    },
  )

  typed.post(
    `${REGISTRATION}/attendance`,
    {
      preValidation: [...guarded, requireIfMatch(), captureInput()],
      schema: {
        operationId: 'markOpenDayAttendance',
        tags,
        summary: 'Katıldı/gelmedi işaretle',
        description: `Etkinlik günü ve sonrasında (Europe/Istanbul; önce 422 \`open_day_not_started\`), yayımlanmış etkinlikte (422 \`open_day_not_published\`). İşaret düzeltilebilir; iptal edilen kayıt 422 \`open_day_registration_cancelled\`, adaya dönüşen katılımcı "gelmedi" yapılamaz (422 \`open_day_registration_converted\`), aynı işaret 422 \`open_day_attendance_unchanged\`. ${IF_MATCH} ${ROLES}`,
        headers: versioned,
        params: registrationParams,
        body: openDayAttendanceSchema,
        response: { 200: registrationResponse, ...commandErrors },
      },
    },
    async (request, reply) => {
      const opts = options(request, 'optional')
      const result = await markOpenDayAttendanceCommand(
        contextOf(request),
        request.params.openDayId,
        request.params.registrationId,
        request.commandInput,
        expected(opts.expectedVersion),
        opts.idempotency,
      )
      return registrationResponse.parse(sendBody(reply, result))
    },
  )

  typed.post(
    `${REGISTRATION}/cancel`,
    {
      preValidation: [...guarded, requireIfMatch()],
      schema: {
        operationId: 'cancelOpenDayRegistration',
        tags,
        summary: 'Kaydı iptal et',
        description: `Kayıt kontenjandaki yerini boşaltır. Yalnız katılımı işaretlenmemiş kayıt: işaretliyse 422 \`open_day_attendance_marked\`, iptal edilmişse 422 \`open_day_registration_cancelled\`. ${IF_MATCH} ${ROLES}`,
        headers: versioned,
        params: registrationParams,
        response: { 200: registrationResponse, ...commandErrors },
      },
    },
    async (request, reply) => {
      const opts = options(request, 'optional')
      const result = await cancelOpenDayRegistrationCommand(
        contextOf(request),
        request.params.openDayId,
        request.params.registrationId,
        expected(opts.expectedVersion),
        opts.idempotency,
      )
      return registrationResponse.parse(sendBody(reply, result))
    },
  )

  typed.post(
    `${REGISTRATION}/convert`,
    {
      preValidation: [...guarded, requireIfMatch(), captureInput()],
      schema: {
        operationId: 'convertOpenDayRegistration',
        tags,
        summary: 'Katılımcıyı aday kaydına dönüştür',
        description: `Katılan ve aday kaydı olmayan ziyaretçiden tek işlemde aday açılır (K-560): kaynak "Tanıtım günü"; telefon, e-posta, ilgi, aydınlatma sürümü ve ticari ileti izinleri kayıttan gelir; gövde aday adı, kampüs, (dil okulu ve kursta) 18 yaş altı seçimi ve isteğe bağlı kardeş adaydır. 18 yaş altında ziyaretçi veli adıdır. Aday ekleme kuralları aynen uygulanır (409 \`prospect_duplicate\`, \`prospect_contact_shared\`, 422 \`branch_unavailable\`, \`prospect_age_required\` …). Katılmayan 422 \`open_day_registration_not_attended\`, aday kaydı olan 422 \`open_day_registration_has_prospect\`. Kayıttan iletişim verisi silinir, aday kartında tanıtım günü katılımı görünür. ${IF_MATCH} \`Idempotency-Key\` zorunlu. Başarı 201; yanıt aday kaydının komut sonucudur. ${ROLES}`,
        headers: commandHeadersSchema('required', { ifMatch: 'required' }),
        params: registrationParams,
        body: openDayConversionSchema,
        response: { 201: commandResponseSchema, ...commandErrors },
      },
    },
    async (request, reply) =>
      sendCommand(
        reply,
        await convertOpenDayRegistrationCommand(
          contextOf(request),
          request.params.openDayId,
          request.params.registrationId,
          request.commandInput,
          options(request, 'required'),
        ),
      ),
  )

  typed.get(
    '/api/v1/prospects/:prospectId/open-days',
    {
      preValidation: guarded,
      schema: {
        operationId: 'listProspectOpenDays',
        tags,
        summary: 'Adayın tanıtım günü katılımı',
        description: `Adayın tanıtım günü kayıtları (en yeni etkinlik önce): etkinlik, kayıt durumu ve adayın bu katılımdan açılıp açılmadığı. Olmayan ya da başka kurumun adayı 404. ${ROLES}`,
        params: prospectParamsSchema,
        response: { 200: prospectOpenDaysResponse, ...commandErrors },
      },
    },
    async (request) => ({
      data: await prospectOpenDaysFor(contextOf(request), request.params.prospectId),
    }),
  )
}
