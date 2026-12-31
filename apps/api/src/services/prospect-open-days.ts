import { randomUUID } from 'node:crypto'

import { planSchoolEventCreate } from '@kampus/school-core/lib/finance-school-calendar.ts'
import { dayKey } from '@kampus/school-core/lib/format.ts'
import {
  assertOpenDayCapacity,
  assertOpenDayRegistrationCancellable,
  openDayAttendanceSchema,
  openDayCalendarEvent,
  openDayConversionSchema,
  openDayCreateSchema,
  openDayProspectInput,
  openDayRegistrationSchema,
  openDayUpdateSchema,
  planOpenDayAttendance,
  planOpenDayRegistration,
  type OpenDayRegistrationStatus,
} from '@kampus/school-core/lib/prospect-open-days.ts'

import type { Database } from '../db/client.ts'
import { insertSchoolEvent } from '../db/finance-school-calendar.ts'
import {
  findOpenDay,
  findRegistration,
  hasSeatedRegistration,
  insertOpenDay,
  insertRegistration,
  listOpenDays,
  loadRegistrations,
  registrationsOfProspect,
  updateOpenDayCapacity,
  updateRegistration,
  type OpenDayQuery,
  type StoredOpenDay,
  type StoredRegistration,
} from '../db/prospect-open-days.ts'
import { findRecord, loadRecordsByIds } from '../db/records.ts'
import { foldSearch } from '../db/text-search.ts'
import { ConflictError, NotFoundError } from '../errors.ts'
import type { ServiceContext } from '../plugins/authenticate.ts'
import type { CommandOptions } from './commands.ts'
import { runCommand, type CommandResponse, type IdempotencyRequest } from './operation-runner.ts'
import { createLinkedProspectCommand } from './prospects.ts'
import { auditWork } from './task-work.ts'

/**
 * Tanıtım günü ve açık kapı etkinliği (docs/domain/kayit-ve-crm.md DOM-KAY-046; ON-135;
 * K-559…K-561). Kural core `lib/prospect-open-days.ts`'tedir; servis kurum kilidi altında yükler
 * ve aynı transaction'da yazar. Tanıtım günü açılırken okul takvimine taslak etkinlik yazılır
 * (takvimin kendi kuralı ve deposuyla); yayım, iptal ve düzenleme takvim uçlarındadır. Kontenjan
 * sayımı ve tekillik kurum kilidi altında okunur; eşzamanlı iki kayıt kontenjanı aşamaz. Adaya
 * dönüşüm aday servisinin `createProspect` yolundan geçer. Denetime alan adları yazılır; ad,
 * telefon ve e-posta loglanmaz. Rol ve modül (`crm`) rotadadır.
 */

const OPEN_DAY = 'open_days'
const REGISTRATION = 'open_day_registrations'

// --- Görünüm -------------------------------------------------------------------------------------

const openDayView = (row: StoredOpenDay) => ({
  id: row.id,
  calendarEventId: row.calendarEventId,
  calendarVersion: row.calendarVersion,
  title: row.title,
  date: row.date,
  startTime: row.startTime,
  endTime: row.endTime,
  location: row.location,
  status: row.status,
  cancelReason: row.cancelReason,
  capacity: row.capacity,
  seated: row.seated,
  attended: row.attended,
  remaining: Math.max(0, row.capacity - row.seated),
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
  version: row.version,
})

async function requireOpenDay(db: Database, ctx: ServiceContext, id: string) {
  const found = await findOpenDay(db, ctx.institutionId, id)
  if (found === null) throw new NotFoundError()
  return found
}

async function requireRegistration(
  db: Database,
  ctx: ServiceContext,
  openDayId: string,
  id: string,
  expectedVersion: number,
) {
  const found = await findRegistration(db, ctx.institutionId, openDayId, id)
  if (found === null) throw new NotFoundError()
  if (found.version !== expectedVersion) throw new ConflictError()
  return found
}

const text = (value: unknown) => (typeof value === 'string' && value !== '' ? value : null)

/**
 * Kayıt satırları: ziyaretçide kendi alanları, adayda aday kartından ad, telefon, e-posta ve ilgi
 * (kopyalanmaz). Arşivlenmiş ya da anonimleştirilmiş adayın alanları boş döner.
 */
async function registrationViews(
  db: Database,
  ctx: ServiceContext,
  rows: readonly StoredRegistration[],
) {
  const prospectIds = [
    ...new Set(rows.flatMap((row) => (row.prospectId === null ? [] : [row.prospectId]))),
  ]
  const prospects = new Map(
    (
      await loadRecordsByIds(db, ctx.institutionId, 'prospects', prospectIds, {
        includeArchived: true,
      })
    ).map((record) => [record.id, record.data]),
  )
  return rows.map((row) => {
    const prospect = row.prospectId === null ? undefined : prospects.get(row.prospectId)
    const visitor = row.prospectId === null
    return {
      id: row.id,
      kind: row.convertedAt !== null || visitor ? ('visitor' as const) : ('prospect' as const),
      prospectId: row.prospectId,
      name: visitor ? row.fullName : text(prospect?.name),
      phone: visitor ? row.phone : text(prospect?.phone),
      email: visitor ? row.email : text(prospect?.email),
      interest: visitor ? row.interest : text(prospect?.interest),
      marketingConsent: visitor
        ? { sms: row.marketingSms, email: row.marketingEmail, call: row.marketingCall }
        : null,
      privacyNoticeVersion: row.privacyNoticeVersion,
      status: row.status,
      registeredAt: row.createdAt.toISOString(),
      attendanceMarkedAt: row.attendanceMarkedAt?.toISOString() ?? null,
      convertedAt: row.convertedAt?.toISOString() ?? null,
      version: row.version,
    }
  })
}

// --- Okuma ---------------------------------------------------------------------------------------

export async function listOpenDaysFor(ctx: ServiceContext, query: Omit<OpenDayQuery, 'today'>) {
  const { items, total } = await listOpenDays(ctx.db, ctx.institutionId, {
    ...query,
    today: dayKey(ctx.now),
  })
  return { items: items.map(openDayView), total }
}

export async function getOpenDayFor(ctx: ServiceContext, id: string) {
  return openDayView(await requireOpenDay(ctx.db, ctx, id))
}

/** Etkinliğin kayıtları; arama ad, telefon ve e-postada (Türkçe harf duyarsız), sayfalı. */
export async function listRegistrationsFor(
  ctx: ServiceContext,
  openDayId: string,
  query: {
    page: number
    pageSize: number
    q?: string | undefined
    status?: OpenDayRegistrationStatus | undefined
  },
) {
  await requireOpenDay(ctx.db, ctx, openDayId)
  const views = await registrationViews(
    ctx.db,
    ctx,
    await loadRegistrations(ctx.db, ctx.institutionId, openDayId),
  )
  const search = query.q === undefined ? null : foldSearch(query.q)
  const filtered = views.filter(
    (view) =>
      (query.status === undefined || view.status === query.status) &&
      (search === null ||
        [view.name, view.phone, view.email].some(
          (value) => value !== null && foldSearch(value).includes(search),
        )),
  )
  const start = (query.page - 1) * query.pageSize
  return { items: filtered.slice(start, start + query.pageSize), total: filtered.length }
}

/** Aday kartındaki tanıtım günü katılımı (DOM-KAY-046). Olmayan ya da başka kurumun adayı 404. */
export async function prospectOpenDaysFor(ctx: ServiceContext, prospectId: string) {
  if ((await findRecord(ctx.db, ctx.institutionId, 'prospects', prospectId)) === null)
    throw new NotFoundError()
  const rows = await registrationsOfProspect(ctx.db, ctx.institutionId, prospectId)
  return rows.map((row) => ({
    ...row,
    registeredAt: row.registeredAt.toISOString(),
    convertedAt: row.convertedAt?.toISOString() ?? null,
  }))
}

// --- Tanıtım günü --------------------------------------------------------------------------------

const NO_AUDIENCE = { classIds: new Set<string>(), groupIds: new Set<string>() }

/**
 * Yeni tanıtım günü (K-559): takvimde `other` türünde, tüm kurum hedefli taslak etkinlik ve
 * kontenjan aynı transaction'da yazılır. `Idempotency-Key` rotada zorunlu. 201.
 */
export function createOpenDayCommand(
  ctx: ServiceContext,
  input: unknown,
  idempotency: IdempotencyRequest | null,
): Promise<CommandResponse> {
  const id = randomUUID()
  const calendarEventId = randomUUID()
  const entity = { type: OPEN_DAY, id }
  let body: unknown
  return runCommand(
    ctx,
    {
      action: 'prospect.open_day.create',
      collections: [],
      entity,
      load: async () => {
        const parsed = openDayCreateSchema.parse(input)
        return {
          run: () => ({
            event: planSchoolEventCreate(openDayCalendarEvent(parsed), NO_AUDIENCE),
            capacity: parsed.capacity,
          }),
        }
      },
      after: async (tx, plan) => {
        await insertSchoolEvent(tx, ctx.institutionId, {
          id: calendarEventId,
          values: plan.event,
          createdByUserId: ctx.actor.userId,
          now: ctx.now,
        })
        await insertOpenDay(tx, ctx.institutionId, {
          id,
          calendarEventId,
          capacity: plan.capacity,
          createdByUserId: ctx.actor.userId,
          now: ctx.now,
        })
        await auditWork(
          tx,
          ctx,
          'finance.school_calendar.create',
          { type: 'school_calendar_events', id: calendarEventId },
          ['title', 'kind', 'startDate', 'endDate', 'audienceKind'],
        )
        await auditWork(tx, ctx, 'prospect.open_day.create', entity, [
          'calendarEventId',
          'capacity',
        ])
        body = { data: openDayView(await requireOpenDay(tx, ctx, id)) }
      },
    },
    () => ({ statusCode: 201, body }),
    idempotency,
  )
}

/** Kontenjan değişikliği; kayıtlı kişi sayısının altına inemez (K-559). `If-Match`. */
export function updateOpenDayCommand(
  ctx: ServiceContext,
  id: string,
  input: unknown,
  expectedVersion: number,
  idempotency: IdempotencyRequest | null,
): Promise<CommandResponse> {
  const entity = { type: OPEN_DAY, id }
  let body: unknown
  return runCommand(
    ctx,
    {
      action: 'prospect.open_day.update',
      collections: [],
      entity,
      load: async (tx) => {
        const parsed = openDayUpdateSchema.parse(input)
        const current = await requireOpenDay(tx, ctx, id)
        if (current.version !== expectedVersion) throw new ConflictError()
        return {
          run: () => {
            assertOpenDayCapacity(parsed.capacity, current.seated)
            return parsed
          },
        }
      },
      after: async (tx, parsed) => {
        const saved = await updateOpenDayCapacity(tx, ctx.institutionId, {
          id,
          expectedVersion,
          capacity: parsed.capacity,
          now: ctx.now,
        })
        if (!saved) throw new ConflictError()
        await auditWork(tx, ctx, 'prospect.open_day.update', entity, ['capacity'])
        body = { data: openDayView(await requireOpenDay(tx, ctx, id)) }
      },
    },
    () => ({ statusCode: 200, body }),
    idempotency,
  )
}

// --- Kayıt ---------------------------------------------------------------------------------------

async function registrationBody(tx: Database, ctx: ServiceContext, openDayId: string, id: string) {
  const row = await findRegistration(tx, ctx.institutionId, openDayId, id)
  if (row === null) throw new NotFoundError()
  const [view] = await registrationViews(tx, ctx, [row])
  return { data: view }
}

/**
 * Kayıt (DOM-KAY-046, K-559): kontenjan ve tekillik kurum kilidi altında sayılır; dolu etkinlik
 * 422 `open_day_full`, aynı kişi 409 `open_day_registration_duplicate`. `Idempotency-Key`. 201.
 */
export function registerForOpenDayCommand(
  ctx: ServiceContext,
  openDayId: string,
  input: unknown,
  idempotency: IdempotencyRequest | null,
): Promise<CommandResponse> {
  const id = randomUUID()
  const entity = { type: REGISTRATION, id }
  let body: unknown
  return runCommand(
    ctx,
    {
      action: 'prospect.open_day_registration.create',
      collections: [],
      entity,
      load: async (tx) => {
        const openDay = await requireOpenDay(tx, ctx, openDayId)
        const parsed = openDayRegistrationSchema.parse(input)
        const person =
          parsed.kind === 'prospect' ? { prospectId: parsed.prospectId } : { phone: parsed.phone }
        const [duplicate, prospect] = await Promise.all([
          hasSeatedRegistration(tx, ctx.institutionId, openDayId, person),
          parsed.kind === 'prospect'
            ? findRecord(tx, ctx.institutionId, 'prospects', parsed.prospectId)
            : Promise.resolve(null),
        ])
        return {
          run: () =>
            planOpenDayRegistration(
              openDay,
              parsed,
              { seated: openDay.seated, duplicate, prospectFound: prospect !== null },
              dayKey(ctx.now),
            ),
        }
      },
      after: async (tx, values) => {
        await insertRegistration(tx, ctx.institutionId, {
          id,
          openDayId,
          values,
          userId: ctx.actor.userId,
          now: ctx.now,
        })
        await auditWork(
          tx,
          ctx,
          'prospect.open_day_registration.create',
          entity,
          values.kind === 'prospect'
            ? ['openDayId', 'prospectId']
            : [
                'openDayId',
                'fullName',
                'phone',
                ...(values.email === null ? [] : ['email']),
                'interest',
                'privacyNoticeVersion',
                'marketingConsent',
              ],
        )
        body = await registrationBody(tx, ctx, openDayId, id)
      },
    },
    () => ({ statusCode: 201, body }),
    idempotency,
  )
}

/** Katılım işareti (DOM-KAY-046): etkinlik günü ve sonrasında; düzeltilebilir. `If-Match`. */
export function markOpenDayAttendanceCommand(
  ctx: ServiceContext,
  openDayId: string,
  registrationId: string,
  input: unknown,
  expectedVersion: number,
  idempotency: IdempotencyRequest | null,
): Promise<CommandResponse> {
  const entity = { type: REGISTRATION, id: registrationId }
  let body: unknown
  return runCommand(
    ctx,
    {
      action: 'prospect.open_day_registration.attendance',
      collections: [],
      entity,
      load: async (tx) => {
        const openDay = await requireOpenDay(tx, ctx, openDayId)
        const registration = await requireRegistration(
          tx,
          ctx,
          openDayId,
          registrationId,
          expectedVersion,
        )
        const { attended } = openDayAttendanceSchema.parse(input)
        return {
          run: () =>
            planOpenDayAttendance(
              openDay,
              { status: registration.status, converted: registration.convertedAt !== null },
              attended,
              dayKey(ctx.now),
            ),
        }
      },
      after: async (tx, status) => {
        const saved = await updateRegistration(tx, ctx.institutionId, {
          openDayId,
          id: registrationId,
          expectedVersion,
          changes: {
            status,
            attendanceMarkedAt: ctx.now,
            attendanceMarkedByUserId: ctx.actor.userId,
          },
          now: ctx.now,
        })
        if (!saved) throw new ConflictError()
        await auditWork(tx, ctx, 'prospect.open_day_registration.attendance', entity, ['status'])
        body = await registrationBody(tx, ctx, openDayId, registrationId)
      },
    },
    () => ({ statusCode: 200, body }),
    idempotency,
  )
}

/** Kayıt iptali: yerini boşaltır; yalnız katılımı işaretlenmemiş kayıt. `If-Match`. */
export function cancelOpenDayRegistrationCommand(
  ctx: ServiceContext,
  openDayId: string,
  registrationId: string,
  expectedVersion: number,
  idempotency: IdempotencyRequest | null,
): Promise<CommandResponse> {
  const entity = { type: REGISTRATION, id: registrationId }
  let body: unknown
  return runCommand(
    ctx,
    {
      action: 'prospect.open_day_registration.cancel',
      collections: [],
      entity,
      load: async (tx) => {
        await requireOpenDay(tx, ctx, openDayId)
        const registration = await requireRegistration(
          tx,
          ctx,
          openDayId,
          registrationId,
          expectedVersion,
        )
        return { run: () => assertOpenDayRegistrationCancellable(registration.status) }
      },
      after: async (tx) => {
        const saved = await updateRegistration(tx, ctx.institutionId, {
          openDayId,
          id: registrationId,
          expectedVersion,
          changes: { status: 'cancelled', cancelledAt: ctx.now },
          now: ctx.now,
        })
        if (!saved) throw new ConflictError()
        await auditWork(tx, ctx, 'prospect.open_day_registration.cancel', entity, [
          'status',
          'cancelledAt',
        ])
        body = await registrationBody(tx, ctx, openDayId, registrationId)
      },
    },
    () => ({ statusCode: 200, body }),
    idempotency,
  )
}

/**
 * Adaya dönüşüm (DOM-KAY-046, K-560): katılan ziyaretçiden aday kaydı tek işlemde açılır (aday
 * servisinin `createProspect` yolu; kaynak "Tanıtım günü"). Kayda aday kimliği yazılır, iletişim
 * verisi ve izinler kayıttan silinir (adaya taşındı); aydınlatma kanıtı kalır. `If-Match` (kaydın
 * sürümü) ve `Idempotency-Key` zorunlu. 201; yanıt aday kaydının komut sonucudur.
 */
export function convertOpenDayRegistrationCommand(
  ctx: ServiceContext,
  openDayId: string,
  registrationId: string,
  input: unknown,
  options: CommandOptions,
): Promise<CommandResponse> {
  const expectedVersion = options.expectedVersion
  if (expectedVersion === null) throw new Error('If-Match guard did not run')
  const entity = { type: REGISTRATION, id: registrationId }
  return createLinkedProspectCommand(
    ctx,
    {
      prepare: async (tx) => {
        await requireOpenDay(tx, ctx, openDayId)
        const registration = await requireRegistration(
          tx,
          ctx,
          openDayId,
          registrationId,
          expectedVersion,
        )
        const body = openDayConversionSchema.parse(input)
        return () => openDayProspectInput(registration, body)
      },
      link: async (tx, prospectId) => {
        const saved = await updateRegistration(tx, ctx.institutionId, {
          openDayId,
          id: registrationId,
          expectedVersion,
          changes: {
            prospectId,
            fullName: null,
            phone: null,
            email: null,
            interest: null,
            marketingSms: false,
            marketingEmail: false,
            marketingCall: false,
            convertedAt: ctx.now,
            convertedByUserId: ctx.actor.userId,
          },
          now: ctx.now,
        })
        if (!saved) throw new ConflictError()
        await auditWork(tx, ctx, 'prospect.open_day_registration.convert', entity, [
          'prospectId',
          'fullName',
          'phone',
          'email',
          'interest',
          'marketingConsent',
          'convertedAt',
        ])
      },
    },
    { idempotency: options.idempotency, expectedVersion: null },
  )
}
