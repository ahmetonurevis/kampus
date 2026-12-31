import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, describe, test } from 'node:test'

import { and, eq } from 'drizzle-orm'

import { createSeed } from '@kampus/school-core/data/seed.ts'

import type { App } from '../src/app.ts'
import type { Role } from '../src/auth.ts'
import type { Database } from '../src/db/client.ts'
import { insertMissingRecords } from '../src/db/records.ts'
import { auditLog } from '../src/db/schema/audit-log.ts'
import {
  prospectReminderSequences,
  prospectReminders,
} from '../src/db/schema/prospect-reminders.ts'
import { prospectRemindersJob } from '../src/jobs/prospect-reminders.ts'
import type { JobDeps } from '../src/jobs/types.ts'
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
import { tempStorage } from './support/files-sample.ts'

/**
 * Aday iletişim otomasyonu uçları ve gönderim işi (DOM-KAY-048, DOM-ILT-022; ON-138;
 * K-568…K-570). Her test kendi kurumunu kurar. FIXED_NOW 2026-10-06 Europe/Istanbul 12:00.
 */

const BASE = '/api/v1/prospects/reminder-sequences'
const SEED = createSeed(FIXED_NOW)
const TEMPLATE = 'Merhaba {aday}, {kurum} olarak {tarih} görüşmemizi hatırlatırız.'
const CONTACTED = {
  name: 'İletişim dizisi',
  trigger: { kind: 'stage_entered', stage: 'İletişime geçildi' },
  steps: [
    { delayDays: 1, delayHours: 0, channel: 'sms', category: 'service', template: TEMPLATE },
    { delayDays: 2, delayHours: 0, channel: 'sms', category: 'commercial', template: TEMPLATE },
  ],
}
const AFTER_MEETING = {
  name: 'Görüşme sonrası',
  trigger: { kind: 'meeting_held' },
  steps: [{ delayDays: 0, delayHours: 2, channel: 'sms', category: 'service', template: TEMPLATE }],
}
const PROSPECT = {
  name: 'Otomasyon Aday',
  phone: '05559990202',
  branchId: 'b1',
  interest: '8. Sınıf',
  source: 'Telefon',
  guardianName: 'Otomasyon Veli',
  privacyNoticeVersion: 'aydinlatma-2026-1',
}
const DAY = 86_400_000

type Json = Record<string, unknown>
type Response = Awaited<ReturnType<App['inject']>>
type Reminder = {
  id: string
  stepIndex: number
  status: string
  skipReason: string | null
  cancelReason: string | null
  scheduledAt: string
  message: string
  category: string
  version: number
}

describe('DOM-KAY-048: aday hatırlatma dizisi, plan, iptal ve gönderim', () => {
  let db: Database
  let close: () => Promise<void>
  let app: App
  let deps: JobDeps
  let store: Awaited<ReturnType<typeof tempStorage>>
  const logs: string[] = []

  before(async () => {
    ;({ db, close } = await createTestDatabase())
    app = await buildTestApp(db, { logs, clock: () => FIXED_NOW })
    store = await tempStorage()
    deps = { db, storage: store.storage, log: app.log }
  })
  after(async () => {
    await app.close()
    await close()
    await store.remove()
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
  const ifMatch = (version: unknown) => ({ 'if-match': `"${String(version)}"` })
  const key = () => ({ 'idempotency-key': randomUUID() })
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
  const sequence = async (t: Tenant, body: Json = CONTACTED) =>
    ok(await call('POST', BASE, t.admin, body, key()), 201)
  async function prospect(t: Tenant, body: Json = PROSPECT) {
    const data = ok(await call('POST', '/api/v1/prospects', t.admin, body, key()), 201) as {
      entity: { id: string }
      records: { version: number }[]
    }
    return { id: data.entity.id, version: data.records[0]?.version ?? 0 }
  }
  async function command(
    t: Tenant,
    method: 'POST' | 'PATCH',
    url: string,
    version: number,
    body: unknown,
    status = 200,
  ) {
    const data = ok(await call(method, url, t.admin, body, ifMatch(version)), status) as {
      records: { version: number }[]
    }
    return data.records[0]?.version ?? 0
  }
  const stage = (t: Tenant, p: { id: string; version: number }, body: Json) =>
    command(t, 'PATCH', `/api/v1/prospects/${p.id}`, p.version, body)
  const timeline = async (t: Tenant, prospectId: string, cookie = t.admin) =>
    ok(
      await call('GET', `/api/v1/prospects/${prospectId}/reminders`, cookie),
    ) as unknown as Reminder[]
  const run = (institutionId: string, now: Date) =>
    prospectRemindersJob.run(deps, { institutionId }, now)
  const rowsOf = (institutionId: string) =>
    db
      .select({ id: prospectReminders.id, status: prospectReminders.status })
      .from(prospectReminders)
      .where(eq(prospectReminders.institutionId, institutionId))

  test('DOM-KAY-048: kimliksiz 401, öğretmen 403, crm kapalı 403; ön büro diziyi okur', async () => {
    const a = await institution()
    assertError(await call('GET', BASE, null), 401)
    const teacher = await member(a.id, 'ogretmen')
    assertError(await call('GET', BASE, teacher), 403)
    assertError(await call('POST', BASE, teacher, CONTACTED, key()), 403)
    const onburo = await member(a.id, 'onburo')
    ok(await call('POST', BASE, onburo, CONTACTED, key()), 201)
    const closed = await institution({
      enabledModules: { crm: false } as InstitutionOverrides['enabledModules'],
    })
    assertError(await call('GET', BASE, closed.admin), 403, 'module_disabled')
  })

  test('DOM-KAY-048: dizi eklenir, Idempotency-Key zorunlu, tekrar ikinci dizi açmaz; bozuk şablon 400', async () => {
    const a = await institution()
    assertError(await call('POST', BASE, a.admin, CONTACTED), 400, 'idempotency_key_required')
    const replayKey = key()
    const first = ok(await call('POST', BASE, a.admin, CONTACTED, replayKey), 201)
    assert.equal(first.isActive, true)
    assert.deepEqual(first.trigger, CONTACTED.trigger)
    const again = await call('POST', BASE, a.admin, CONTACTED, replayKey)
    assert.equal(again.headers['idempotent-replayed'], 'true')
    const bad = await call(
      'POST',
      BASE,
      a.admin,
      {
        ...CONTACTED,
        steps: [{ ...CONTACTED.steps[0], template: 'Merhaba {ad}, görüşelim.' }],
      },
      key(),
    )
    assertError(bad, 400)
    const rows = await db
      .select({ id: prospectReminderSequences.id })
      .from(prospectReminderSequences)
      .where(eq(prospectReminderSequences.institutionId, a.id))
    assert.equal(rows.length, 1)
    const [audit] = await db
      .select({ changes: auditLog.changes })
      .from(auditLog)
      .where(
        and(
          eq(auditLog.institutionId, a.id),
          eq(auditLog.action, 'prospect.reminder_sequence.create'),
        ),
      )
    assert.ok(audit, 'denetim satırı')
    assert.ok(!JSON.stringify(audit.changes).includes('Merhaba'), 'şablon metni denetime yazılmaz')
  })

  test('DOM-KAY-048: liste adda arar, tetikleyici ve duruma göre süzer, sayfalanır', async () => {
    const a = await institution()
    await sequence(a)
    const meeting = await sequence(a, AFTER_MEETING)
    ok(
      await call(
        'PATCH',
        `${BASE}/${String(meeting.id)}`,
        a.admin,
        { isActive: false },
        ifMatch(meeting.version),
      ),
    )
    const list = (query: string) => call('GET', `${BASE}?${query}`, a.admin).then((r) => r.json())
    assert.equal((await list('q=gorusme')).meta.total, 1)
    assert.equal((await list('trigger=stage_entered')).data[0].name, CONTACTED.name)
    assert.equal((await list('status=inactive')).data[0].id, meeting.id)
    const paged = await list('page=2&pageSize=1')
    assert.equal(paged.data.length, 1)
    assert.equal(paged.meta.total, 2)
    assertError(await call('GET', `${BASE}?siralama=ad`, a.admin), 400)
  })

  test('DOM-KAY-048, DOM-ILT-022: aşamaya girişte adımlar planlanır, izinsiz ticari adım atlanır; ikinci aşama iptal eder', async () => {
    const a = await institution()
    await sequence(a)
    const p = await prospect(a)
    assert.deepEqual(await timeline(a, p.id), [], 'Yeni aday aşamasının dizisi yok')
    const v2 = await stage(a, p, { stage: 'İletişime geçildi' })
    const planned = await timeline(a, p.id)
    assert.deepEqual(
      planned.map((row) => [row.stepIndex, row.status, row.skipReason]),
      [
        [0, 'scheduled', null],
        [1, 'skipped', 'no_marketing_consent'],
      ],
    )
    assert.equal(planned[0]?.scheduledAt, new Date(FIXED_NOW.getTime() + DAY).toISOString())
    assert.match(planned[0]?.message ?? '', /^Merhaba Otomasyon, .+ olarak 6 Ekim 2026/)
    const onburo = await member(a.id, 'onburo')
    assert.equal((await timeline(a, p.id, onburo)).length, 2)

    await stage(a, { id: p.id, version: v2 }, { stage: 'Teklif verildi' })
    const moved = await timeline(a, p.id)
    assert.deepEqual(
      moved.map((row) => [row.status, row.cancelReason]),
      [
        ['cancelled', 'stage_changed'],
        ['skipped', null],
      ],
    )
  })

  test('DOM-KAY-048: görüşme planı adımı görüşme sonrasına planlar; yeniden planlama eskisini iptal eder, aynı plan mükerrer üretmez', async () => {
    const a = await institution()
    await sequence(a, AFTER_MEETING)
    const p = await prospect(a)
    const meetingAt = '2026-10-08T07:00:00.000Z'
    const url = `/api/v1/prospects/${p.id}/meetings`
    const v2 = await command(a, 'POST', url, p.version, {
      date: meetingAt,
      duration: 30,
      room: 'Oda 1',
    })
    const [first] = await timeline(a, p.id)
    assert.equal(first?.status, 'scheduled')
    assert.equal(first?.scheduledAt, '2026-10-08T09:30:00.000Z')
    assert.match(first?.message ?? '', /8 Ekim 2026 10:00/)
    // Not eklemek planı yeniden hesaplar ama aynı görüşmeye ikinci adım yazmaz.
    const v3 = await command(
      a,
      'POST',
      `/api/v1/prospects/${p.id}/notes`,
      v2,
      { text: 'Arandı.' },
      201,
    )
    assert.equal((await timeline(a, p.id)).length, 1)
    await command(a, 'POST', url, v3, {
      date: '2026-10-09T07:00:00.000Z',
      duration: 30,
      room: 'Oda 1',
    })
    const moved = await timeline(a, p.id)
    assert.deepEqual(
      moved.map((row) => [row.status, row.cancelReason, row.scheduledAt]),
      [
        ['cancelled', 'meeting_changed', '2026-10-08T09:30:00.000Z'],
        ['scheduled', null, '2026-10-09T09:30:00.000Z'],
      ],
    )
  })

  test('DOM-KAY-048, DOM-KAY-004: iş zamanı gelen adımı gönderir, geri alınan izinli ticari adımı atlar, sessiz saatte çalışmaz', async () => {
    const a = await institution()
    await sequence(a)
    const p = await prospect(a)
    const v2 = await command(a, 'POST', `/api/v1/prospects/${p.id}/marketing-consent`, p.version, {
      channel: 'sms',
      granted: true,
    })
    const v3 = await stage(a, { id: p.id, version: v2 }, { stage: 'İletişime geçildi' })
    assert.deepEqual(
      (await timeline(a, p.id)).map((row) => row.status),
      ['scheduled', 'scheduled'],
    )
    // Gece 23:00 İstanbul: sessiz saat, hiçbir şey okunmaz ya da yazılmaz.
    const quiet = await run(a.id, new Date('2026-10-07T20:00:00.000Z'))
    assert.equal(quiet.reason, 'quiet_hours')
    // Ertesi gün 12:00: ilk adım gider; ikincinin zamanı gelmedi.
    const day1 = await run(a.id, new Date(FIXED_NOW.getTime() + DAY))
    assert.deepEqual([day1.sent, day1.skipped, day1.cancelled], [1, 0, 0])
    assert.ok(logs.some((line) => line.includes('prospect_reminder.dispatched')))
    assert.ok(!logs.some((line) => line.includes(PROSPECT.phone)), 'telefon loglanmaz')
    const again = await run(a.id, new Date(FIXED_NOW.getTime() + DAY))
    assert.equal(again.sent, 0, 'ikinci çalıştırma yeniden göndermez')
    // İzin geri alınır: bekleyen ticari adım gönderim anında atlanır.
    await command(a, 'POST', `/api/v1/prospects/${p.id}/marketing-consent`, v3, {
      channel: 'sms',
      granted: false,
    })
    const day2 = await run(a.id, new Date(FIXED_NOW.getTime() + 2 * DAY))
    assert.deepEqual([day2.sent, day2.skipped], [0, 1])
    assert.deepEqual(
      (await timeline(a, p.id)).map((row) => [row.status, row.skipReason]),
      [
        ['sent', null],
        ['skipped', 'no_marketing_consent'],
      ],
    )
  })

  test('DOM-KAY-048: kesin kayıt dışında vazgeçen adayın ve kapatılan dizinin bekleyen adımları iptal olur', async () => {
    const a = await institution()
    const seq = await sequence(a)
    const lost = await prospect(a)
    const v2 = await stage(a, lost, { stage: 'İletişime geçildi' })
    await stage(a, { id: lost.id, version: v2 }, { stage: 'Vazgeçti', lostReason: 'price' })
    assert.equal((await timeline(a, lost.id))[0]?.cancelReason, 'prospect_closed')

    const other = await prospect(a, { ...PROSPECT, name: 'Diğer Aday', phone: '05559990303' })
    await stage(a, other, { stage: 'İletişime geçildi' })
    ok(
      await call(
        'PATCH',
        `${BASE}/${String(seq.id)}`,
        a.admin,
        { isActive: false },
        ifMatch(seq.version),
      ),
    )
    assert.equal((await timeline(a, other.id))[0]?.cancelReason, 'sequence_inactive')
    assertError(
      await call(
        'PATCH',
        `${BASE}/${String(seq.id)}`,
        a.admin,
        { isActive: true },
        ifMatch(seq.version),
      ),
      409,
      'version_conflict',
    )
    assertError(await call('PATCH', `${BASE}/${String(seq.id)}`, a.admin, {}, ifMatch(2)), 400)
  })

  test('DOM-KAY-048: burs teklifi gönderilince son gün adımı planlanır, kararla iptal olur', async () => {
    const a = await institution()
    await sequence(a, {
      name: 'Teklif süresi',
      trigger: { kind: 'offer_deadline', daysBefore: 3 },
      steps: [
        { delayDays: 0, delayHours: 0, channel: 'sms', category: 'service', template: TEMPLATE },
      ],
    })
    const p = await prospect(a)
    const program = ok(
      await call(
        'POST',
        '/api/v1/finance/scholarship-programs',
        a.admin,
        {
          academicYear: 2027,
          name: 'Tam burs',
          conditions: 'Bursluluk sınavında eşiği geçmek.',
          terminationConditions: 'Disiplin cezası alan öğrencinin bursu kesilir.',
          durationNote: 'Bir eğitim yılı',
          percentBasisPoints: 10_000,
          capacity: 5,
          examMinScore: 90,
        },
        key(),
      ),
      201,
    )
    ok(
      await call(
        'POST',
        `/api/v1/finance/scholarship-programs/${String(program.id)}/notify`,
        a.admin,
        { notifiedDate: '2026-09-01' },
        ifMatch(program.version),
      ),
    )
    const result = ok(
      await call(
        'POST',
        '/api/v1/finance/scholarship-exam-results',
        a.admin,
        {
          academicYear: 2027,
          examName: '2027 Bursluluk Sınavı',
          examDate: '2026-03-14',
          subject: { kind: 'prospect', id: p.id },
          score: 95,
        },
        key(),
      ),
      201,
    )
    const draft = ok(
      await call(
        'POST',
        '/api/v1/finance/scholarship-offers',
        a.admin,
        { resultId: result.id, programId: program.id, validUntilDate: '2026-10-20' },
        key(),
      ),
      201,
    ).offer as Json
    assert.deepEqual(await timeline(a, p.id), [], 'taslak teklif planlanmaz')
    const sent = ok(
      await call(
        'POST',
        `/api/v1/finance/scholarship-offers/${String(draft.id)}/send`,
        a.admin,
        {},
        ifMatch(draft.version),
      ),
    ).offer as Json
    const [planned] = await timeline(a, p.id)
    assert.equal(planned?.scheduledAt, '2026-10-17T07:00:00.000Z')
    assert.match(planned?.message ?? '', /20 Ekim 2026/)
    ok(
      await call(
        'POST',
        `/api/v1/finance/scholarship-offers/${String(draft.id)}/decide`,
        a.admin,
        { decision: 'rejected', channel: 'phone', decidedDate: '2026-10-06' },
        ifMatch(sent.version),
      ),
    )
    assert.equal((await timeline(a, p.id))[0]?.cancelReason, 'offer_closed')
  })

  test('DOM-KAY-048: planlanmış tek adım elle iptal edilir; tekrar ve planlanmamış adım 409', async () => {
    const a = await institution()
    await sequence(a)
    const p = await prospect(a)
    await stage(a, p, { stage: 'İletişime geçildi' })
    const [scheduled, skipped] = await timeline(a, p.id)
    assert.ok(scheduled && skipped)
    const url = (id: string) => `/api/v1/prospects/${p.id}/reminders/${id}/cancel`
    assertError(await call('POST', url(scheduled.id), a.admin), 400, 'if_match_required')
    ok(await call('POST', url(scheduled.id), a.admin, undefined, ifMatch(scheduled.version)))
    assertError(
      await call('POST', url(scheduled.id), a.admin, undefined, ifMatch(scheduled.version)),
      409,
      'version_conflict',
    )
    assertError(
      await call('POST', url(skipped.id), a.admin, undefined, ifMatch(skipped.version)),
      409,
      'prospect_reminder_not_scheduled',
    )
    const after = await timeline(a, p.id)
    assert.deepEqual(
      after.map((row) => [row.status, row.cancelReason]),
      [
        ['cancelled', 'manual'],
        ['skipped', null],
      ],
    )
  })

  test('DOM-KAY-048: başka kurumun dizisi, adayı ve adımı 404; B değişmez, A listesinde B yok; gövdedeki institutionId reddedilir', async () => {
    const a = await institution()
    const b = await institution()
    const bSeq = await sequence(b)
    const bProspect = await prospect(b)
    await stage(b, bProspect, { stage: 'İletişime geçildi' })
    const [bReminder] = await timeline(b, bProspect.id)
    assert.ok(bReminder)
    const before = await rowsOf(b.id)

    assert.equal((await call('GET', BASE, a.admin)).json().meta.total, 0)
    assertError(
      await call(
        'PATCH',
        `${BASE}/${String(bSeq.id)}`,
        a.admin,
        { isActive: false },
        ifMatch(bSeq.version),
      ),
      404,
    )
    assertError(await call('GET', `/api/v1/prospects/${bProspect.id}/reminders`, a.admin), 404)
    assertError(
      await call(
        'POST',
        `/api/v1/prospects/${bProspect.id}/reminders/${bReminder.id}/cancel`,
        a.admin,
        undefined,
        ifMatch(bReminder.version),
      ),
      404,
    )
    assertError(
      await call('POST', BASE, a.admin, { ...CONTACTED, institutionId: b.id }, key()),
      400,
    )
    assert.deepEqual(await rowsOf(b.id), before)
    const [bSequenceRow] = await db
      .select({ isActive: prospectReminderSequences.isActive })
      .from(prospectReminderSequences)
      .where(eq(prospectReminderSequences.id, String(bSeq.id)))
    assert.equal(bSequenceRow?.isActive, true)
  })
})
