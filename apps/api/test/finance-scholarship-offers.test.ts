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
  scholarshipExamResults,
  scholarshipOffers,
} from '../src/db/schema/finance-scholarship-offers.ts'
import {
  buildTestApp,
  createInstitution,
  createMember,
  createTestDatabase,
  FIXED_NOW,
  signInAs,
  TEST_ORIGIN,
} from './support/app.ts'

/**
 * Bursluluk sınavı sonucu ve burs teklifi uçları (DOM-FIN-168; ON-137; K-562…K-564). Her test kendi
 * kurumunu kurar. FIXED_NOW 2026-10-06 (İstanbul); sonuçlar 2027 eğitim yılı içindir.
 */

const SEED = createSeed(FIXED_NOW)
const PROGRAMS = '/api/v1/finance/scholarship-programs'
const RESULTS = '/api/v1/finance/scholarship-exam-results'
const OFFERS = '/api/v1/finance/scholarship-offers'
const EXAM = { academicYear: 2027, examName: '2027 Bursluluk Sınavı', examDate: '2026-03-14' }
const programBody = (name: string, percentBasisPoints: number, extra: object) => ({
  academicYear: 2027,
  name,
  conditions: 'Bursluluk sınavında eşiği geçmek.',
  terminationConditions: 'Disiplin cezası alan öğrencinin bursu kesilir.',
  durationNote: 'Bir eğitim yılı',
  percentBasisPoints,
  capacity: 5,
  ...extra,
})

describe('burs teklifi uçları', () => {
  let db: Database
  let close: () => Promise<void>
  let app: App
  // Süre dolumu için aynı veritabanında 30 gün sonrasının saati.
  let later: App

  before(async () => {
    ;({ db, close } = await createTestDatabase())
    app = await buildTestApp(db, { clock: () => FIXED_NOW })
    later = await buildTestApp(db, {
      clock: () => new Date(FIXED_NOW.getTime() + 30 * 86_400_000),
    })
  })
  after(async () => {
    await later.close()
    await app.close()
    await close()
  })

  type Reply = Awaited<ReturnType<App['inject']>>
  const request = (
    target: App,
    method: 'GET' | 'POST' | 'DELETE',
    url: string,
    cookie: string | null,
    options: { body?: unknown; key?: string | null; version?: number } = {},
  ) =>
    target.inject({
      method,
      url,
      headers: {
        origin: TEST_ORIGIN,
        ...(options.body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(cookie === null ? {} : { cookie }),
        ...(options.key === null || method !== 'POST' || options.version !== undefined
          ? {}
          : { 'idempotency-key': options.key ?? randomUUID() }),
        ...(options.version === undefined ? {} : { 'if-match': `"${String(options.version)}"` }),
      },
      ...(options.body === undefined ? {} : { payload: JSON.stringify(options.body) }),
    })
  const get = (url: string, cookie: string | null) => request(app, 'GET', url, cookie)
  const post = (url: string, cookie: string | null, body: unknown, key?: string | null) =>
    request(app, 'POST', url, cookie, { body, ...(key === undefined ? {} : { key }) })
  const command = (url: string, cookie: string, version: number, body: unknown = {}) =>
    request(app, 'POST', url, cookie, { body, version })
  const remove = (url: string, cookie: string, version: number) =>
    request(app, 'DELETE', url, cookie, { version })
  function assertError(response: Reply, statusCode: number, code?: string) {
    assert.equal(response.statusCode, statusCode, response.body)
    if (code !== undefined) assert.equal(response.json().code, code)
  }

  /** Kurum, iki bildirilmiş sınav programı (%100 ilk 3 ve 95 puan; %50 80 puan) ve bir aday. */
  async function institution() {
    const created = await createInstitution(app)
    const cookie = await signInAs(app, created.admin)
    await insertMissingRecords(
      db,
      created.id,
      [{ collection: 'prospects', id: 'pr1', data: { ...SEED.prospects[0] } }],
      FIXED_NOW,
    )
    const programs: Record<string, string> = {}
    for (const [name, basis, extra] of [
      ['Tam burs', 10_000, { examMinScore: 95, examMaxRank: 3 }],
      ['Yarım burs', 5_000, { examMinScore: 80 }],
    ] as const) {
      const made = await post(PROGRAMS, cookie, programBody(name, basis, extra))
      assert.equal(made.statusCode, 201, made.body)
      const { id, version } = made.json().data
      const notified = await command(`${PROGRAMS}/${String(id)}/notify`, cookie, version, {
        notifiedDate: '2026-09-01',
      })
      assert.equal(notified.statusCode, 200, notified.body)
      programs[name] = String(id)
    }
    return {
      ...created,
      cookie,
      full: programs['Tam burs'] ?? '',
      half: programs['Yarım burs'] ?? '',
    }
  }
  const member = async (institutionId: string, role: Role) =>
    signInAs(app, await createMember(app, institutionId, role, []))
  const resultRow = async (institutionId: string, id: string) => {
    const [row] = await db
      .select()
      .from(scholarshipExamResults)
      .where(
        and(
          eq(scholarshipExamResults.institutionId, institutionId),
          eq(scholarshipExamResults.id, id),
        ),
      )
    return row
  }
  const offerRow = async (institutionId: string, id: string) => {
    const [row] = await db
      .select()
      .from(scholarshipOffers)
      .where(and(eq(scholarshipOffers.institutionId, institutionId), eq(scholarshipOffers.id, id)))
    return row
  }
  const offerCount = async (institutionId: string) =>
    (
      await db
        .select()
        .from(scholarshipOffers)
        .where(eq(scholarshipOffers.institutionId, institutionId))
    ).length

  test('DOM-FIN-168: oturumsuz 401; okuma ön büroda, yazma yalnız yöneticide; diğer roller ve modül kapalı 403', async () => {
    assertError(await get(RESULTS, null), 401)
    assertError(await post(RESULTS, null, { ...EXAM, candidateName: 'Can', score: 90 }), 401)
    assertError(await post(OFFERS, null, {}), 401)
    const a = await createInstitution(app)
    const desk = await member(a.id, 'onburo')
    assert.equal((await get(RESULTS, desk)).statusCode, 200)
    assertError(
      await post(RESULTS, desk, { ...EXAM, candidateName: 'Can', score: 90 }),
      403,
      'forbidden',
    )
    for (const role of ['ogretmen', 'ogrenci', 'veli'] as const) {
      const cookie = await member(a.id, role)
      assertError(await get(RESULTS, cookie), 403, 'forbidden')
      assertError(
        await post(`${RESULTS}/import`, cookie, { ...EXAM, csv: 'ad;puan\nCan;90' }),
        403,
        'forbidden',
      )
    }
    const closed = await createInstitution(app, { enabledModules: { finance: false } })
    const closedCookie = await signInAs(app, closed.admin)
    assertError(await get(RESULTS, closedCookie), 403, 'module_disabled')
    assertError(
      await post(RESULTS, closedCookie, { ...EXAM, candidateName: 'Can', score: 90 }),
      403,
      'module_disabled',
    )
  })

  test('DOM-FIN-168: sonuçtan öneri, önerilen programla teklif, gönderim ve süre içinde kabul; denetim kaydı yazılır', async () => {
    const a = await institution()
    assertError(
      await post(RESULTS, a.cookie, { ...EXAM, candidateName: 'Can', score: 90 }, null),
      400,
      'idempotency_key_required',
    )
    const made = await post(RESULTS, a.cookie, {
      ...EXAM,
      subject: { kind: 'prospect', id: 'pr1' },
      score: 96.5,
      rank: 2,
    })
    assert.equal(made.statusCode, 201, made.body)
    const result = made.json().data
    assert.equal(result.candidateName, SEED.prospects[0]?.name, 'ad aday kaydından')
    assert.equal(result.source, 'manual')
    assert.equal(result.applicationId, null)
    assert.deepEqual(result.suggestion, {
      programId: a.full,
      programName: 'Tam burs',
      percentBasisPoints: 10_000,
    })
    assert.equal(result.offer, null)

    const offered = await post(OFFERS, a.cookie, {
      resultId: result.id,
      programId: a.full,
      validUntilDate: '2026-10-20',
    })
    assert.equal(offered.statusCode, 201, offered.body)
    const draft = offered.json().data.offer
    assert.equal(draft.status, 'draft')
    assert.equal(draft.overrideReason, null)
    assert.equal(draft.program.name, 'Tam burs')
    assert.equal(draft.program.percentBasisPoints, 10_000)
    assertError(
      await post(OFFERS, a.cookie, {
        resultId: result.id,
        programId: a.full,
        validUntilDate: '2026-10-20',
      }),
      409,
      'scholarship_offer_exists',
    )
    const accept = { decision: 'accepted', channel: 'phone', decidedDate: '2026-10-06' }
    assertError(
      await command(`${OFFERS}/${String(draft.id)}/decide`, a.cookie, draft.version, accept),
      409,
      'scholarship_offer_not_sent',
    )
    const sent = await command(`${OFFERS}/${String(draft.id)}/send`, a.cookie, draft.version)
    assert.equal(sent.statusCode, 200, sent.body)
    const sentOffer = sent.json().data.offer
    assert.equal(sentOffer.status, 'sent')
    assert.equal(sentOffer.sentDate, '2026-10-06')
    assertError(await command(`${OFFERS}/${String(draft.id)}/send`, a.cookie, draft.version), 409)
    assertError(
      await remove(`${OFFERS}/${String(draft.id)}`, a.cookie, sentOffer.version),
      409,
      'scholarship_offer_not_draft',
    )
    assertError(
      await command(`${OFFERS}/${String(draft.id)}/decide`, a.cookie, sentOffer.version, {
        ...accept,
        decidedDate: '2026-10-07',
      }),
      422,
      'scholarship_offer_decided_date_invalid',
    )
    const decided = await command(
      `${OFFERS}/${String(draft.id)}/decide`,
      a.cookie,
      sentOffer.version,
      accept,
    )
    assert.equal(decided.statusCode, 200, decided.body)
    assert.equal(decided.json().data.offer.status, 'accepted')
    assert.equal(decided.json().data.offer.decisionChannel, 'phone')
    const stored = await offerRow(a.id, String(draft.id))
    assert.equal(stored?.status, 'accepted')
    assert.equal(stored?.decidedByUserId, a.admin.id)
    // Kabul bursu atamaz (K-563): atama kesin kayıtta aynı programla yapılır.
    const awards = await get('/api/v1/finance/scholarship-awards', a.cookie)
    assert.equal(awards.json().meta.total, 0)
    // Kabul edilmiş teklif sonucu bağlar; sonuç silinemez.
    assertError(
      await post(OFFERS, a.cookie, {
        resultId: result.id,
        programId: a.full,
        validUntilDate: '2026-10-20',
      }),
      409,
      'scholarship_offer_exists',
    )
    assertError(
      await remove(`${RESULTS}/${String(result.id)}`, a.cookie, result.version),
      409,
      'scholarship_result_has_offer',
    )
    const actions = await db
      .select({ action: auditLog.action, changes: auditLog.changes })
      .from(auditLog)
      .where(eq(auditLog.institutionId, a.id))
    for (const action of [
      'scholarship_result.create',
      'scholarship_offer.create',
      'scholarship_offer.send',
      'scholarship_offer.decide',
    ])
      assert.ok(
        actions.some((row) => row.action === action),
        `denetim kaydı yok: ${action}`,
      )
    // Denetim alan adlarını tutar, aday adını tutmaz.
    assert.equal(JSON.stringify(actions).includes(SEED.prospects[0]?.name ?? '-'), false)
  })

  test('DOM-FIN-168: öneriden farklı program gerekçe ister; süre dolunca teklif kabul edilemez ve yenisi açılabilir (K-562, K-563)', async () => {
    const a = await institution()
    const made = await post(RESULTS, a.cookie, { ...EXAM, candidateName: 'Ece Kaya', score: 85 })
    const result = made.json().data
    assert.equal(result.suggestion.programId, a.half)
    const body = { resultId: result.id, programId: a.full, validUntilDate: '2026-10-20' }
    assertError(await post(OFFERS, a.cookie, body), 422, 'scholarship_offer_reason_required')
    assertError(
      await post(OFFERS, a.cookie, { ...body, validUntilDate: '2027-01-05' }),
      422,
      'scholarship_offer_valid_until_far',
    )
    assert.equal(await offerCount(a.id), 0, 'reddedilen istek teklif yazmaz')
    const offered = await post(OFFERS, a.cookie, { ...body, overrideReason: 'Kurul kararı 2026/4' })
    assert.equal(offered.statusCode, 201, offered.body)
    const offer = offered.json().data.offer
    assert.equal(offer.suggestedProgramId, a.half)
    assert.equal(offer.overrideReason, 'Kurul kararı 2026/4')
    const audit = await db
      .select({ changes: auditLog.changes })
      .from(auditLog)
      .where(and(eq(auditLog.institutionId, a.id), eq(auditLog.action, 'scholarship_offer.create')))
    assert.ok(JSON.stringify(audit).includes('overrideReason'))
    assert.equal(
      JSON.stringify(audit).includes('Kurul kararı'),
      false,
      'gerekçe metni denetimde yok',
    )
    const sent = await command(`${OFFERS}/${String(offer.id)}/send`, a.cookie, offer.version)
    const version = sent.json().data.offer.version
    // 30 gün sonra: süresi doldu, kabul ve ret reddedilir.
    const listed = await request(later, 'GET', RESULTS, a.cookie)
    assert.equal(listed.json().data[0].offer.status, 'expired')
    const decide = (decision: string) =>
      request(later, 'POST', `${OFFERS}/${String(offer.id)}/decide`, a.cookie, {
        body: { decision, channel: 'in_person', decidedDate: '2026-10-10' },
        version,
      })
    assertError(await decide('accepted'), 422, 'scholarship_offer_expired')
    assertError(await decide('rejected'), 422, 'scholarship_offer_expired')
    assert.equal((await offerRow(a.id, String(offer.id)))?.status, 'sent', 'kayıt değişmedi')
    const renewed = await request(later, 'POST', OFFERS, a.cookie, {
      body: { resultId: result.id, programId: a.half, validUntilDate: '2026-11-20' },
    })
    assert.equal(renewed.statusCode, 201, renewed.body)
    assert.equal(renewed.json().data.offer.status, 'draft')
  })

  test('DOM-FIN-168: ret kaydedilir; taslak silinir; teklifsiz sonuç silinir', async () => {
    const a = await institution()
    const result = (
      await post(RESULTS, a.cookie, { ...EXAM, candidateName: 'Ali Er', score: 81 })
    ).json().data
    const draft = (
      await post(OFFERS, a.cookie, {
        resultId: result.id,
        programId: a.half,
        validUntilDate: '2026-10-06',
      })
    ).json().data.offer
    const removed = await remove(`${OFFERS}/${String(draft.id)}`, a.cookie, draft.version)
    assert.equal(removed.statusCode, 200, removed.body)
    assert.equal(removed.json().data.offer, null)
    assert.notEqual((await offerRow(a.id, String(draft.id)))?.archivedAt, null)
    const second = (
      await post(OFFERS, a.cookie, {
        resultId: result.id,
        programId: a.half,
        validUntilDate: '2026-10-06',
      })
    ).json().data.offer
    const sent = (
      await command(`${OFFERS}/${String(second.id)}/send`, a.cookie, second.version)
    ).json().data.offer
    const rejected = await command(
      `${OFFERS}/${String(second.id)}/decide`,
      a.cookie,
      sent.version,
      {
        decision: 'rejected',
        channel: 'written',
        decidedDate: '2026-10-06',
      },
    )
    assert.equal(rejected.statusCode, 200, rejected.body)
    assert.equal(rejected.json().data.offer.status, 'rejected')

    const lonely = (
      await post(RESULTS, a.cookie, { ...EXAM, candidateName: 'Su Ak', score: 50 })
    ).json().data
    assert.equal(lonely.suggestion, null)
    assertError(await remove(`${RESULTS}/${String(lonely.id)}`, a.cookie, lonely.version + 1), 409)
    const archived = await remove(`${RESULTS}/${String(lonely.id)}`, a.cookie, lonely.version)
    assert.equal(archived.statusCode, 200, archived.body)
    const listed = await get(RESULTS, a.cookie)
    assert.deepEqual(
      listed.json().data.map((row: { candidateName: string }) => row.candidateName),
      ['Ali Er'],
    )
  })

  test("DOM-FIN-168: CSV'den sonuçlar tek işlemde alınır; hatalı satırda hiçbiri yazılmaz; aynı anahtar ikinci kez yazmaz", async () => {
    const a = await institution()
    const key = randomUUID()
    const body = { ...EXAM, csv: 'ad soyad;puan;sıra\nAlara Güven;92,5;1\nCan Demir;88;2\n' }
    const first = await post(`${RESULTS}/import`, a.cookie, body, key)
    assert.equal(first.statusCode, 201, first.body)
    assert.deepEqual(first.json().data, { imported: 2 })
    const replay = await post(`${RESULTS}/import`, a.cookie, body, key)
    assert.equal(replay.headers['idempotent-replayed'], 'true')
    const bad = await post(`${RESULTS}/import`, a.cookie, {
      ...EXAM,
      csv: 'ad soyad;puan\nEce;70\nDeniz;yetmiş\n',
    })
    assertError(bad, 422, 'scholarship_result_csv_invalid')
    assert.match(bad.json().message, /CSV 3\. satır/)
    const listed = await get(`${RESULTS}?q=alara`, a.cookie)
    assert.equal(listed.json().meta.total, 1)
    assert.equal(listed.json().data[0].source, 'csv')
    assert.equal(listed.json().data[0].suggestion.programId, a.half, 'sıra 1 ama puan 95 altı')
    assert.equal((await get(`${RESULTS}?academicYear=2027`, a.cookie)).json().meta.total, 2)
    assert.equal((await get(`${RESULTS}?academicYear=2028`, a.cookie)).json().meta.total, 0)
    assertError(await get(`${RESULTS}?sort=score`, a.cookie), 400)
  })

  test('DOM-FIN-168: başka kurumun sonucu, teklifi ve aday kaydı 404, B değişmez; listede B yok; institutionId etkisiz', async () => {
    const a = await institution()
    const b = await institution()
    const theirs = (
      await post(RESULTS, b.cookie, {
        ...EXAM,
        subject: { kind: 'prospect', id: 'pr1' },
        score: 99,
        rank: 1,
      })
    ).json().data
    const theirOffer = (
      await post(OFFERS, b.cookie, {
        resultId: theirs.id,
        programId: b.full,
        validUntilDate: '2026-10-20',
      })
    ).json().data.offer
    const before = await offerRow(b.id, String(theirOffer.id))

    assert.equal((await get(RESULTS, a.cookie)).json().meta.total, 0, 'listede B yok')
    assertError(
      await post(OFFERS, a.cookie, {
        resultId: theirs.id,
        programId: a.full,
        validUntilDate: '2026-10-20',
      }),
      404,
    )
    const own = (
      await post(RESULTS, a.cookie, { ...EXAM, candidateName: 'Can', score: 99, rank: 1 })
    ).json().data
    assertError(
      await post(OFFERS, a.cookie, {
        resultId: own.id,
        programId: b.full,
        validUntilDate: '2026-10-20',
        overrideReason: 'Başka kurum programı',
      }),
      404,
    )
    const offerUrl = `${OFFERS}/${String(theirOffer.id)}`
    assertError(await command(`${offerUrl}/send`, a.cookie, theirOffer.version), 404)
    assertError(
      await command(`${offerUrl}/decide`, a.cookie, theirOffer.version, {
        decision: 'accepted',
        channel: 'phone',
        decidedDate: '2026-10-06',
      }),
      404,
    )
    assertError(await remove(offerUrl, a.cookie, theirOffer.version), 404)
    assertError(await remove(`${RESULTS}/${String(theirs.id)}`, a.cookie, theirs.version), 404)
    assert.deepEqual(await offerRow(b.id, String(theirOffer.id)), before, 'B teklifi değişmedi')
    assert.equal((await resultRow(b.id, String(theirs.id)))?.archivedAt, null)
    // Yalnız B'de olan aday kaydı A'dan seçilemez.
    await insertMissingRecords(
      db,
      b.id,
      [
        {
          collection: 'prospects',
          id: 'test-b-aday',
          data: { ...SEED.prospects[0], id: 'test-b-aday' },
        },
      ],
      FIXED_NOW,
    )
    assertError(
      await post(RESULTS, a.cookie, {
        ...EXAM,
        subject: { kind: 'prospect', id: 'test-b-aday' },
        score: 90,
      }),
      404,
    )
    assertError(
      await post(RESULTS, a.cookie, {
        ...EXAM,
        candidateName: 'Can',
        score: 90,
        institutionId: b.id,
      }),
      400,
    )
    assertError(
      await post(`${RESULTS}/import`, a.cookie, {
        ...EXAM,
        csv: 'ad;puan\nCan;90',
        institutionId: b.id,
      }),
      400,
    )
    assert.equal((await get(RESULTS, b.cookie)).json().meta.total, 1, 'B sonuçları değişmedi')
  })
})
