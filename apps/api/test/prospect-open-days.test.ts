import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, describe, test } from 'node:test'

import { and, eq } from 'drizzle-orm'

import { createSeed } from '@kampus/school-core/data/seed.ts'

import type { App } from '../src/app.ts'
import type { Role } from '../src/auth.ts'
import type { Database } from '../src/db/client.ts'
import { insertMissingRecords, loadRecords } from '../src/db/records.ts'
import { auditLog } from '../src/db/schema/audit-log.ts'
import { schoolCalendarEvents } from '../src/db/schema/finance-school-calendar.ts'
import { openDayRegistrations, openDays } from '../src/db/schema/prospect-open-days.ts'
import {
  buildTestApp,
  createInstitution,
  createMember,
  createTestDatabase,
  FIXED_NOW,
  nextIp,
  signInAs,
  TEST_ORIGIN,
  type InstitutionOverrides,
} from './support/app.ts'

/**
 * Tanıtım günü uçları (DOM-KAY-046; ON-135; K-559…K-561). Her test kendi kurumunu kurar.
 * FIXED_NOW 2026-10-06 (Europe/Istanbul 12:00); etkinlik bugün 18:00–20:00 olduğundan aynı gün
 * hem kayıt hem katılım alınır.
 */

const BASE = '/api/v1/prospects/open-days'
const CALENDAR = '/api/v1/finance/school-calendar'
const SEED = createSeed(FIXED_NOW)
const OPEN_DAY = {
  title: 'Ortaokul tanıtım günü',
  date: '2026-10-06',
  startTime: '18:00',
  endTime: '20:00',
  location: 'Konferans salonu',
  capacity: 2,
}
const VISITOR = {
  kind: 'visitor',
  fullName: 'Tanıtım Veli',
  phone: '05551112233',
  email: 'tanitim.veli@example.com',
  interest: '7. sınıf',
  privacyNoticeVersion: 'aydinlatma-2026-1',
  marketingConsent: { sms: true },
}
const PROSPECT = {
  name: 'Mevcut Aday',
  phone: '05559990101',
  branchId: 'b1',
  interest: '8. Sınıf',
  source: 'Telefon',
  guardianName: 'Mevcut Veli',
  privacyNoticeVersion: 'aydinlatma-2026-1',
}

type Json = Record<string, unknown>
type Response = Awaited<ReturnType<App['inject']>>

describe('DOM-KAY-046: tanıtım günü, kayıt, katılım ve adaya dönüşüm', () => {
  let db: Database
  let close: () => Promise<void>
  let app: App
  let serial = 0

  before(async () => {
    ;({ db, close } = await createTestDatabase())
    app = await buildTestApp(db, { clock: () => FIXED_NOW })
  })
  after(async () => {
    await app.close()
    await close()
  })

  function call(
    method: 'GET' | 'POST' | 'PATCH',
    url: string,
    cookie: string | null,
    payload?: unknown,
    headers: Record<string, string> = {},
  ) {
    return app.inject({
      method,
      url,
      remoteAddress: nextIp(),
      headers: {
        origin: TEST_ORIGIN,
        ...(cookie === null ? {} : { cookie }),
        ...(payload === undefined ? {} : { 'content-type': 'application/json' }),
        ...headers,
      },
      ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }),
    })
  }
  const get = (url: string, cookie: string | null) => call('GET', url, cookie)
  const ifMatch = (version: unknown) => ({ 'if-match': `"${String(version)}"` })
  const key = () => ({ 'idempotency-key': `test-odn-${String(++serial).padStart(5, '0')}` })
  function ok(response: Response, status = 200): Json {
    assert.equal(response.statusCode, status, response.body)
    return response.json().data as Json
  }
  function assertError(response: Response, status: number, code?: string) {
    assert.equal(response.statusCode, status, response.body)
    if (code !== undefined) assert.equal(response.json().code, code)
  }

  async function institution(overrides: Partial<InstitutionOverrides> = {}) {
    const created = await createInstitution(app, overrides)
    await insertMissingRecords(
      db,
      created.id,
      SEED.branches.map((data) => ({ collection: 'branches' as const, id: data.id, data })),
      FIXED_NOW,
    )
    return { id: created.id, admin: await signInAs(app, created.admin) }
  }
  type Tenant = Awaited<ReturnType<typeof institution>>
  const member = async (institutionId: string, role: Role) =>
    signInAs(app, await createMember(app, institutionId, role))
  const create = async (t: Tenant, body: Json = OPEN_DAY) =>
    ok(await call('POST', BASE, t.admin, body, key()), 201)
  const publish = async (t: Tenant, openDay: Json) =>
    ok(
      await call(
        'POST',
        `${CALENDAR}/events/${String(openDay.calendarEventId)}/publish`,
        t.admin,
        undefined,
        ifMatch(openDay.calendarVersion),
      ),
    )
  const published = async (t: Tenant, body: Json = OPEN_DAY) => {
    const openDay = await create(t, body)
    await publish(t, openDay)
    return openDay
  }
  const register = (t: Tenant, openDayId: unknown, body: Json = VISITOR, cookie = t.admin) =>
    call('POST', `${BASE}/${String(openDayId)}/registrations`, cookie, body, key())
  const registrationsOf = (institutionId: string) =>
    db
      .select()
      .from(openDayRegistrations)
      .where(eq(openDayRegistrations.institutionId, institutionId))
  const openDaysOf = (institutionId: string) =>
    db.select().from(openDays).where(eq(openDays.institutionId, institutionId))
  const regUrl = (openDayId: unknown, registrationId: unknown, verb: string) =>
    `${BASE}/${String(openDayId)}/registrations/${String(registrationId)}/${verb}`
  const prospectsOf = (institutionId: string) => loadRecords(db, institutionId, ['prospects'])

  test('kimliksiz istek 401', async () => {
    const id = randomUUID()
    assertError(await get(BASE, null), 401)
    assertError(await call('POST', BASE, null, OPEN_DAY), 401)
    assertError(await get(`${BASE}/${id}`, null), 401)
    assertError(await call('PATCH', `${BASE}/${id}`, null, { capacity: 3 }), 401)
    assertError(await get(`${BASE}/${id}/registrations`, null), 401)
    assertError(await call('POST', `${BASE}/${id}/registrations`, null, VISITOR), 401)
    for (const verb of ['attendance', 'cancel', 'convert'])
      assertError(await call('POST', regUrl(id, randomUUID(), verb), null, {}), 401)
    assertError(await get('/api/v1/prospects/pr1/open-days', null), 401)
  })

  test('DOM-KAY-046: öğretmen, veli, öğrenci 403; ön büro yönetir; crm kapalıyken 403', async () => {
    const t = await institution()
    for (const role of ['ogretmen', 'veli', 'ogrenci'] as const) {
      const cookie = await member(t.id, role)
      assertError(await get(BASE, cookie), 403)
      assertError(await call('POST', BASE, cookie, OPEN_DAY, key()), 403)
    }
    assert.equal((await openDaysOf(t.id)).length, 0)
    const front = await member(t.id, 'onburo')
    const saved = ok(await call('POST', BASE, front, OPEN_DAY, key()), 201)
    ok(await get(`${BASE}/${String(saved.id)}`, front))

    const closed = await institution({ enabledModules: { crm: false } })
    assertError(await get(BASE, closed.admin), 403, 'module_disabled')
    assertError(await call('POST', BASE, closed.admin, OPEN_DAY, key()), 403, 'module_disabled')
    assert.equal((await openDaysOf(closed.id)).length, 0)
  })

  test('DOM-KAY-046, K-559: tanıtım günü okul takviminde taslak etkinlik olarak açılır', async () => {
    const t = await institution()
    const response = await call('POST', BASE, t.admin, OPEN_DAY, key())
    const saved = ok(response, 201)
    assert.equal(response.headers.location, `${BASE}/${String(saved.id)}`)
    assert.equal(saved.status, 'draft')
    assert.equal(saved.capacity, 2)
    assert.equal(saved.remaining, 2)
    const [event] = await db
      .select()
      .from(schoolCalendarEvents)
      .where(
        and(
          eq(schoolCalendarEvents.institutionId, t.id),
          eq(schoolCalendarEvents.id, String(saved.calendarEventId)),
        ),
      )
    assert.equal(event?.kind, 'other')
    assert.equal(event?.audienceKind, 'institution')
    assert.equal(event?.location, 'Konferans salonu')
    assert.equal(event?.startTime, '18:00')
    // Takvimin kendi görünümünde etkinlik olarak görünür; yayım takvimden yapılır.
    const calendar = ok(await get(`${CALENDAR}?from=2026-10-01&to=2026-10-31`, t.admin))
    assert.deepEqual(
      (calendar.events as Json[]).map((item) => [item.id, item.title, item.status]),
      [[saved.calendarEventId, 'Ortaokul tanıtım günü', 'draft']],
    )
    await publish(t, saved)
    const detail = ok(await get(`${BASE}/${String(saved.id)}`, t.admin))
    assert.equal(detail.status, 'published')
    const audits = await db
      .select({ action: auditLog.action })
      .from(auditLog)
      .where(eq(auditLog.institutionId, t.id))
    assert.ok(audits.some((row) => row.action === 'prospect.open_day.create'))
    assert.ok(audits.some((row) => row.action === 'finance.school_calendar.create'))
  })

  test('DOM-KAY-046: geçersiz gövde 400 ve kayıt yazılmaz; Idempotency-Key zorunlu ve tekrarlanır', async () => {
    const t = await institution()
    for (const body of [
      { ...OPEN_DAY, endTime: '17:00' },
      { ...OPEN_DAY, capacity: 0 },
      { ...OPEN_DAY, capacity: 501 },
      { ...OPEN_DAY, location: '' },
      { ...OPEN_DAY, institutionId: t.id },
    ])
      assertError(await call('POST', BASE, t.admin, body, key()), 400, 'validation_failed')
    assertError(await call('POST', BASE, t.admin, OPEN_DAY), 400, 'idempotency_key_required')
    assert.equal((await openDaysOf(t.id)).length, 0)
    const headers = key()
    const first = await call('POST', BASE, t.admin, OPEN_DAY, headers)
    const second = await call('POST', BASE, t.admin, OPEN_DAY, headers)
    assert.equal(ok(second, 201).id, ok(first, 201).id)
    assert.equal(second.headers['idempotent-replayed'], 'true')
    assert.equal((await openDaysOf(t.id)).length, 1)
  })

  test('K-559: kayıt yayımdan sonra; aynı kişi 409, kontenjan doluysa 422; iptal yer açar', async () => {
    const t = await institution()
    const draft = await create(t)
    assertError(await register(t, draft.id), 422, 'open_day_not_published')
    await publish(t, draft)
    const visitor = ok(await register(t, draft.id), 201)
    assert.equal(visitor.kind, 'visitor')
    assert.equal(visitor.status, 'registered')
    assert.deepEqual(visitor.marketingConsent, { sms: true, email: false, call: false })
    assertError(await register(t, draft.id), 409, 'open_day_registration_duplicate')
    // Mevcut aday kimliğiyle bağlanır; iletişim verisi kopyalanmaz.
    const prospect = ok(await call('POST', '/api/v1/prospects', t.admin, PROSPECT, key()), 201)
    const prospectId = (prospect.entity as Json).id
    const linked = ok(await register(t, draft.id, { kind: 'prospect', prospectId }), 201)
    assert.equal(linked.name, 'Mevcut Aday')
    assert.equal(linked.marketingConsent, null)
    assertError(
      await register(t, draft.id, { kind: 'prospect', prospectId }),
      409,
      'open_day_registration_duplicate',
    )
    assertError(
      await register(t, draft.id, { ...VISITOR, phone: '05551112244' }),
      422,
      'open_day_full',
    )
    assertError(
      await register(t, draft.id, { kind: 'prospect', prospectId: 'pr-yok' }),
      422,
      'open_day_prospect_not_found',
    )
    assertError(
      await register(t, draft.id, { ...VISITOR, privacyNoticeVersion: '' }),
      400,
      'validation_failed',
    )
    const rows = await registrationsOf(t.id)
    assert.equal(rows.length, 2)
    assert.equal(rows.find((row) => row.prospectId !== null)?.phone, null)

    const day = ok(await get(`${BASE}/${String(draft.id)}`, t.admin))
    assert.equal(day.seated, 2)
    assert.equal(day.remaining, 0)
    assertError(
      await call(
        'PATCH',
        `${BASE}/${String(draft.id)}`,
        t.admin,
        { capacity: 1 },
        ifMatch(day.version),
      ),
      422,
      'open_day_capacity_below_registrations',
    )
    assertError(
      await call('PATCH', `${BASE}/${String(draft.id)}`, t.admin, { capacity: 3 }),
      400,
      'if_match_required',
    )
    ok(
      await call(
        'POST',
        regUrl(draft.id, visitor.id, 'cancel'),
        t.admin,
        undefined,
        ifMatch(visitor.version),
      ),
    )
    // İptal edilen kişi yeniden kaydolabilir; yer açılmıştır.
    ok(await register(t, draft.id), 201)
    const raised = ok(
      await call(
        'PATCH',
        `${BASE}/${String(draft.id)}`,
        t.admin,
        { capacity: 3 },
        ifMatch(day.version),
      ),
    )
    assert.equal(raised.remaining, 1)
    const list = await get(`${BASE}/${String(draft.id)}/registrations?status=registered`, t.admin)
    assert.equal(list.json().meta.total, 2)
    const found = await get(`${BASE}/${String(draft.id)}/registrations?q=mevcut`, t.admin)
    assert.deepEqual(
      (found.json().data as Json[]).map((row) => row.name),
      ['Mevcut Aday'],
    )
  })

  test('DOM-KAY-046: geçmiş ya da iptal edilmiş tanıtım gününe kayıt alınmaz; katılım günü beklenir', async () => {
    const t = await institution()
    const past = await published(t, { ...OPEN_DAY, date: '2026-10-05' })
    assertError(await register(t, past.id), 422, 'open_day_ended')
    const future = await published(t, { ...OPEN_DAY, date: '2026-10-20' })
    const registration = ok(await register(t, future.id), 201)
    assertError(
      await call(
        'POST',
        regUrl(future.id, registration.id, 'attendance'),
        t.admin,
        { attended: true },
        ifMatch(registration.version),
      ),
      422,
      'open_day_not_started',
    )
    const current = ok(await get(`${BASE}/${String(future.id)}`, t.admin))
    ok(
      await call(
        'POST',
        `${CALENDAR}/events/${String(current.calendarEventId)}/cancel`,
        t.admin,
        { reason: 'Salon tadilatı nedeniyle ertelendi.' },
        ifMatch(current.calendarVersion),
      ),
    )
    assertError(
      await register(t, future.id, { ...VISITOR, phone: '05551112255' }),
      422,
      'open_day_cancelled',
    )
  })

  test('K-560: katılan ziyaretçi tek işlemde "Tanıtım günü" kaynaklı adaya dönüşür, aday kartında görünür', async () => {
    const t = await institution()
    const openDay = await published(t)
    const visitor = ok(await register(t, openDay.id), 201)
    const convert = (
      registration: Json,
      body: Json = { name: 'Tanıtım Öğrenci', branchId: 'b1' },
    ) =>
      call('POST', regUrl(openDay.id, registration.id, 'convert'), t.admin, body, {
        ...key(),
        ...ifMatch(registration.version),
      })
    assertError(await convert(visitor), 422, 'open_day_registration_not_attended')
    const attended = ok(
      await call(
        'POST',
        regUrl(openDay.id, visitor.id, 'attendance'),
        t.admin,
        { attended: true },
        ifMatch(visitor.version),
      ),
    )
    assert.equal(attended.status, 'attended')
    assertError(
      await call(
        'POST',
        regUrl(openDay.id, visitor.id, 'attendance'),
        t.admin,
        { attended: true },
        ifMatch(attended.version),
      ),
      422,
      'open_day_attendance_unchanged',
    )
    assertError(
      await call(
        'POST',
        regUrl(openDay.id, visitor.id, 'cancel'),
        t.admin,
        undefined,
        ifMatch(attended.version),
      ),
      422,
      'open_day_attendance_marked',
    )
    assertError(await convert({ ...attended, version: 99 }), 409, 'version_conflict')
    assertError(await convert(attended, { name: 'X', branchId: 'b1' }), 400, 'validation_failed')
    assert.equal((await prospectsOf(t.id)).length, 0)

    const headers = { ...key(), ...ifMatch(attended.version) }
    const body = { name: 'Tanıtım Öğrenci', branchId: 'b1' }
    const url = regUrl(openDay.id, visitor.id, 'convert')
    const converted = ok(await call('POST', url, t.admin, body, headers), 201)
    const replay = await call('POST', url, t.admin, body, headers)
    assert.equal(replay.headers['idempotent-replayed'], 'true')
    const prospectId = String((converted.entity as Json).id)
    const prospects = await prospectsOf(t.id)
    assert.equal(prospects.length, 1)
    const prospect = prospects[0]?.data as Json
    assert.equal(prospect.source, 'Tanıtım günü')
    assert.equal(prospect.guardianName, 'Tanıtım Veli')
    assert.equal(prospect.phone, '05551112233')
    assert.equal(prospect.email, 'tanitim.veli@example.com')
    assert.equal((prospect.marketingConsent as Json & { sms: Json }).sms.granted, true)
    // Ziyaretçi iletişim verisi kayıttan silinir, aydınlatma kanıtı kalır (K-560).
    const [row] = await registrationsOf(t.id)
    assert.equal(row?.prospectId, prospectId)
    assert.equal(row?.fullName, null)
    assert.equal(row?.phone, null)
    assert.equal(row?.email, null)
    assert.equal(row?.marketingSms, false)
    assert.equal(row?.privacyNoticeVersion, 'aydinlatma-2026-1')
    assert.ok(row?.convertedAt)

    const card = ok(
      await get(`/api/v1/prospects/${prospectId}/open-days`, t.admin),
    ) as unknown as Json[]
    assert.equal(card.length, 1)
    assert.equal(card[0]?.title, 'Ortaokul tanıtım günü')
    assert.equal(card[0]?.status, 'attended')
    assert.ok(card[0]?.convertedAt)
    const [view] = (await get(`${BASE}/${String(openDay.id)}/registrations`, t.admin)).json()
      .data as Json[]
    assert.equal(view?.name, 'Tanıtım Öğrenci')
    assert.equal(view?.kind, 'visitor')
    const latest = { ...attended, version: view?.version }
    assertError(await convert(latest), 422, 'open_day_registration_has_prospect')
    assertError(
      await call(
        'POST',
        regUrl(openDay.id, visitor.id, 'attendance'),
        t.admin,
        { attended: false },
        ifMatch(view?.version),
      ),
      422,
      'open_day_registration_converted',
    )
    assertError(await get('/api/v1/prospects/pr-yok/open-days', t.admin), 404)
  })

  test('DOM-KAY-046: başka kurumun tanıtım günü, kaydı ve adayı 404; listede B yok, B değişmez', async () => {
    const a = await institution()
    const b = await institution()
    const bDay = await published(b)
    const bReg = ok(await register(b, bDay.id), 201)
    const bProspect = ok(await call('POST', '/api/v1/prospects', b.admin, PROSPECT, key()), 201)
    const bProspectId = (bProspect.entity as Json).id
    const before = { days: await openDaysOf(b.id), regs: await registrationsOf(b.id) }

    const bUrl = `${BASE}/${String(bDay.id)}`
    assertError(await get(bUrl, a.admin), 404)
    assertError(await call('PATCH', bUrl, a.admin, { capacity: 9 }, ifMatch(bDay.version)), 404)
    assertError(await get(`${bUrl}/registrations`, a.admin), 404)
    assertError(await register(a, bDay.id), 404)
    assertError(
      await call(
        'POST',
        regUrl(bDay.id, bReg.id, 'attendance'),
        a.admin,
        { attended: true },
        ifMatch(bReg.version),
      ),
      404,
    )
    assertError(
      await call(
        'POST',
        regUrl(bDay.id, bReg.id, 'cancel'),
        a.admin,
        undefined,
        ifMatch(bReg.version),
      ),
      404,
    )
    assertError(
      await call(
        'POST',
        regUrl(bDay.id, bReg.id, 'convert'),
        a.admin,
        { name: 'Sızma Deneme', branchId: 'b1' },
        { ...key(), ...ifMatch(bReg.version) },
      ),
      404,
    )
    assertError(await get(`/api/v1/prospects/${String(bProspectId)}/open-days`, a.admin), 404)

    // Gövdedeki kurum kimliği okunmaz: katı gövde 400, A'da da B'de de satır açılmaz.
    assertError(
      await call('POST', BASE, a.admin, { ...OPEN_DAY, institutionId: b.id }, key()),
      400,
      'validation_failed',
    )
    assert.equal((await openDaysOf(a.id)).length, 0)
    const aDay = await published(a)
    // A'nın etkinliğiyle B'nin kaydı da bulunmaz.
    assertError(
      await call(
        'POST',
        regUrl(aDay.id, bReg.id, 'cancel'),
        a.admin,
        undefined,
        ifMatch(bReg.version),
      ),
      404,
    )
    assertError(
      await register(a, aDay.id, { kind: 'prospect', prospectId: bProspectId }),
      422,
      'open_day_prospect_not_found',
    )
    assertError(
      await register(a, aDay.id, { ...VISITOR, institutionId: b.id }),
      400,
      'validation_failed',
    )
    const list = await get(BASE, a.admin)
    assert.deepEqual(
      (list.json().data as Json[]).map((row) => row.id),
      [aDay.id],
    )
    assert.deepEqual(await openDaysOf(b.id), before.days)
    assert.deepEqual(await registrationsOf(b.id), before.regs)
    // B'deki aynı telefon A'yı etkilemez: tekillik kurum içidir.
    ok(await register(a, aDay.id), 201)
  })
})
