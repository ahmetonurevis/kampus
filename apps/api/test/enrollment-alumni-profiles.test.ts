import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, describe, test } from 'node:test'

import { and, eq } from 'drizzle-orm'

import { ALUMNI_CONSENT_NOTICE_VERSION } from '@kampus/school-core/lib/enrollment-alumni-profiles.ts'

import type { App } from '../src/app.ts'
import { ROLES } from '../src/auth.ts'
import type { Database } from '../src/db/client.ts'
import type { RecordData } from '../src/db/collections.ts'
import { findRecord, insertMissingRecords } from '../src/db/records.ts'
import { auditLog } from '../src/db/schema/audit-log.ts'
import { alumniProfiles } from '../src/db/schema/enrollment-alumni-profiles.ts'
import { studentGuardians } from '../src/db/schema/student-guardians.ts'
import { studentIdentities } from '../src/db/schema/student-identities.ts'
import { rows as sampleRows, SAMPLE, SEED } from './support/commands-harness.ts'
import {
  buildTestApp,
  createInstitution,
  createMember,
  createTestDatabase,
  FIXED_NOW,
  signInAs,
  TEST_ORIGIN,
  type InstitutionOverrides,
} from './support/app.ts'

/**
 * Mezun profili ve mezun rızası uçları (DOM-KAY-049; ON-252, K-571…K-573). Her test kendi kurumunu
 * kurar: reşit lise mezunu Deniz (12-A, 2026-06-26), 18 yaş altı ortaokul mezunu Ece (8-B; velisi
 * Ayşe velayetli, Kemal velayetsiz ve iletişimi kısıtlı), ayrılan Can ve aktif Mert. FIXED_NOW 2026-10-06.
 */

const BASE = '/api/v1/prospects/alumni-profiles'
const ME = `${BASE}/me`
const ADULT = 'alp-s1'
const MINOR = 'alp-s2'
const LEAVER = 'alp-s3'
const ACTIVE = 'alp-s4'

type Json = Record<string, unknown>
type Response = Awaited<ReturnType<App['inject']>>

const selfConsent = { givenBy: 'self', privacyNoticeVersion: ALUMNI_CONSENT_NOTICE_VERSION }
const graduation = (id: string, studentId: string, classId: string, activatedAt: string) => ({
  collection: 'renewals' as const,
  id,
  data: {
    id,
    studentId,
    mode: 'graduate',
    status: 'Mezun',
    year: 2026,
    fromClassId: classId,
    targetClassId: classId,
    createdAt: '2026-06-01T07:00:00.000Z',
    activatedAt,
  },
})

describe('DOM-KAY-049: mezun profili ve mezun rızası uçları', () => {
  let db: Database
  let close: () => Promise<void>
  let app: App
  let tenants = 0
  let clientIp = '10.149.0.1'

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
      remoteAddress: clientIp,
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
  const key = () => ({ 'idempotency-key': randomUUID() })
  const ifMatch = (version: unknown) => ({ 'if-match': `"${String(version)}"` })
  function ok(response: Response, status = 200): Json {
    assert.equal(response.statusCode, status, response.body)
    return response.json().data as Json
  }
  function assertError(response: Response, status: number, code?: string) {
    assert.equal(response.statusCode, status, response.body)
    if (code !== undefined) assert.equal(response.json().code, code)
  }

  async function institution(overrides: Partial<InstitutionOverrides> = {}) {
    clientIp = `10.149.${String((tenants += 1))}.1`
    const created = await createInstitution(app, { name: 'Akademi Özel Okulları', ...overrides })
    const student = (id: string, data: RecordData) => ({
      collection: 'students' as const,
      id,
      data: { id, ...data },
    })
    await insertMissingRecords(
      db,
      created.id,
      [
        { collection: 'classes', id: 'alp-c12', data: { id: 'alp-c12', name: '12-A' } },
        { collection: 'classes', id: 'alp-c8', data: { id: 'alp-c8', name: '8-B' } },
        student(ADULT, {
          name: 'Deniz Yılmaz',
          classId: 'alp-c12',
          number: '2022001',
          isActive: false,
        }),
        student(MINOR, {
          name: 'Ece Yılmaz',
          classId: 'alp-c8',
          number: '2022002',
          isActive: false,
        }),
        student(LEAVER, { name: 'Can Demir', classId: 'alp-c12', isActive: false }),
        student(ACTIVE, { name: 'Mert Kaya', classId: 'alp-c12', isActive: true }),
        { collection: 'parents', id: 'alp-p1', data: { id: 'alp-p1', name: 'Ayşe Yılmaz' } },
        { collection: 'parents', id: 'alp-p2', data: { id: 'alp-p2', name: 'Kemal Yılmaz' } },
        graduation('alp-r1', ADULT, 'alp-c12', '2026-06-26T08:00:00.000Z'),
        graduation('alp-r2', MINOR, 'alp-c8', '2025-06-20T08:00:00.000Z'),
      ],
      FIXED_NOW,
    )
    await db.insert(studentIdentities).values([
      {
        institutionId: created.id,
        studentId: ADULT,
        identityKind: 'tc',
        identityNumber: '10000000146',
        birthDate: '2008-02-01',
        academicYear: 2022,
      },
      {
        institutionId: created.id,
        studentId: MINOR,
        identityKind: 'tc',
        identityNumber: '10000000078',
        birthDate: '2011-05-05',
        academicYear: 2022,
      },
    ])
    await db.insert(studentGuardians).values([
      {
        institutionId: created.id,
        id: randomUUID(),
        studentId: MINOR,
        parentId: 'alp-p1',
        relationship: 'mother',
        custody: 'full',
      },
      {
        institutionId: created.id,
        id: randomUUID(),
        studentId: MINOR,
        parentId: 'alp-p2',
        relationship: 'father',
        custody: 'none',
        isContactRestricted: true,
      },
    ])
    const front = await createMember(app, created.id, 'onburo')
    return {
      id: created.id,
      admin: await signInAs(app, created.admin),
      front: await signInAs(app, front),
    }
  }
  type Tenant = Awaited<ReturnType<typeof institution>>

  const open = (t: Tenant, body: Json, cookie = t.front, headers = key()) =>
    call('POST', BASE, cookie, body, headers)
  async function profileOf(t: Tenant, studentId: string): Promise<Json> {
    const [id] = (ok(await open(t, { studentIds: [studentId] })).profileIds as string[]) ?? []
    const profileId =
      id ??
      (await profileRows(t.id)).find((row) => row.studentId === studentId)?.id ??
      assert.fail('profil yok')
    return ok(await get(`${BASE}/${profileId}`, t.front))
  }
  const consent = (t: Tenant, profile: Json, body: Json = selfConsent) =>
    call('POST', `${BASE}/${String(profile.id)}/consent`, t.front, body, ifMatch(profile.version))
  const patch = (t: Tenant, profile: Json, body: Json, cookie = t.front) =>
    call('PATCH', `${BASE}/${String(profile.id)}`, cookie, body, ifMatch(profile.version))
  const withdraw = (t: Tenant, profile: Json) =>
    call(
      'POST',
      `${BASE}/${String(profile.id)}/withdraw-consent`,
      t.front,
      {},
      ifMatch(profile.version),
    )
  const profileRows = (institutionId: string) =>
    db.select().from(alumniProfiles).where(eq(alumniProfiles.institutionId, institutionId))
  const audits = (institutionId: string, action: string) =>
    db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.institutionId, institutionId), eq(auditLog.action, action)))

  test('DOM-KAY-049 K-572: oturumsuz 401; personel uçlarında yönetici ve ön büro dışı 403; /me yalnız öğrenci; crm kapalı 403', async () => {
    assertError(await get(BASE, null), 401)
    assertError(await get(ME, null), 401)
    const t = await institution()
    for (const role of ROLES.filter((value) => value !== 'yonetici' && value !== 'onburo')) {
      const cookie = await signInAs(app, await createMember(app, t.id, role))
      assertError(await get(BASE, cookie), 403, 'forbidden')
      assertError(await open(t, { studentIds: [ADULT] }, cookie), 403, 'forbidden')
    }
    for (const role of ROLES.filter((value) => value !== 'ogrenci')) {
      const cookie = await signInAs(app, await createMember(app, t.id, role))
      assertError(await get(ME, cookie), 403, 'forbidden')
    }
    assert.equal((await profileRows(t.id)).length, 0)
    const closed = await institution({ enabledModules: { crm: false } })
    assertError(await get(BASE, closed.admin), 403, 'module_disabled')
    assertError(await open(closed, {}, closed.admin), 403, 'module_disabled')
  })

  test('DOM-KAY-049: profil yalnız mezuna açılır, öğrenci başına tektir ve Idempotency-Key ister', async () => {
    const t = await institution()
    assertError(
      await call('POST', BASE, t.front, { studentIds: [ADULT] }),
      400,
      'idempotency_key_required',
    )
    assertError(await open(t, { studentIds: [LEAVER] }), 422, 'alumni_profile_not_graduated')
    assertError(await open(t, { studentIds: [ACTIVE] }), 422, 'alumni_profile_not_graduated')
    assertError(await open(t, { studentIds: ['alp-yok'] }), 404, 'not_found')
    assertError(await open(t, { studentIds: [] }), 400)
    assert.equal((await profileRows(t.id)).length, 0)

    const headers = key()
    const first = ok(await open(t, { studentIds: [ADULT] }, t.front, headers))
    assert.deepEqual([first.created, first.skipped], [1, 0])
    const replay = await open(t, { studentIds: [ADULT] }, t.front, headers)
    assert.equal(replay.headers['idempotent-replayed'], 'true')
    assert.deepEqual(replay.json().data, first)
    const again = ok(await open(t, { studentIds: [ADULT] }))
    assert.deepEqual([again.created, again.skipped], [0, 1])
    // Toplu açma ayrılanı atlar, profili olanı yeniden açmaz.
    const bulk = ok(await open(t, {}, t.admin))
    assert.deepEqual([bulk.created, bulk.skipped], [1, 0])
    const rows = await profileRows(t.id)
    assert.deepEqual(
      rows
        .map((row) => [row.studentId, row.graduationYear, row.graduationDate, row.lastClassName])
        .sort(),
      [
        [ADULT, 2026, '2026-06-26', '12-A'],
        [MINOR, 2025, '2025-06-20', '8-B'],
      ],
    )
    assert.equal((await audits(t.id, 'alumni_profile.open')).length, 2)
  })

  test('DOM-KAY-049 K-571: rıza yokken isteğe bağlı alan yazılmaz; reşit mezun kendi rızasını verir, alanlar sonra yazılır', async () => {
    const t = await institution()
    const profile = await profileOf(t, ADULT)
    assert.equal(profile.consentGiver, 'self')
    assert.deepEqual(profile.consent, {
      status: 'none',
      givenAt: null,
      givenBy: null,
      guardianParentId: null,
      noticeVersion: null,
      withdrawnAt: null,
    })
    assertError(await patch(t, profile, { city: 'İzmir' }), 422, 'alumni_consent_required')
    assertError(await patch(t, profile, { contactPhone: '123' }), 400)
    assertError(
      await consent(t, profile, { ...selfConsent, privacyNoticeVersion: 'eski-1' }),
      422,
      'alumni_consent_notice_outdated',
    )
    assertError(
      await consent(t, profile, {
        givenBy: 'guardian',
        guardianParentId: 'alp-p1',
        privacyNoticeVersion: ALUMNI_CONSENT_NOTICE_VERSION,
      }),
      422,
      'alumni_consent_self_required',
    )
    const [unchanged] = await profileRows(t.id)
    assert.equal(unchanged?.version, 1)
    assert.equal(unchanged?.city, null)

    const given = ok(await consent(t, profile))
    assert.equal((given.consent as Json).status, 'given')
    assert.equal((given.consent as Json).noticeVersion, ALUMNI_CONSENT_NOTICE_VERSION)
    assertError(await consent(t, profile), 409, 'version_conflict')
    assertError(await consent(t, given), 422, 'alumni_consent_already_given')
    const edited = ok(
      await patch(t, given, {
        city: 'İzmir',
        occupation: 'Mühendis',
        contactEmail: 'DENIZ@example.com',
      }),
    )
    assert.deepEqual(
      [edited.city, edited.occupation, edited.contactEmail],
      ['İzmir', 'Mühendis', 'deniz@example.com'],
    )
    const [audit] = await audits(t.id, 'alumni_profile.update')
    assert.deepEqual(audit?.changes, { fields: ['contactEmail', 'occupation', 'city'] })
    assert.doesNotMatch(JSON.stringify(audit), /İzmir|Mühendis|deniz@/)
  })

  test('DOM-KAY-049: rıza geri alınınca isteğe bağlı alanlar silinir, denetime yalnız alan adı yazılır', async () => {
    const t = await institution()
    const profile = await profileOf(t, ADULT)
    const given = ok(await consent(t, profile))
    const edited = ok(await patch(t, given, { city: 'İzmir', contactPhone: '05321234567' }))
    const withdrawn = ok(await withdraw(t, edited))
    assert.equal((withdrawn.consent as Json).status, 'withdrawn')
    assert.deepEqual(
      [
        withdrawn.contactEmail,
        withdrawn.contactPhone,
        withdrawn.occupation,
        withdrawn.currentSchool,
        withdrawn.city,
      ],
      [null, null, null, null, null],
    )
    const [row] = await profileRows(t.id)
    assert.deepEqual([row?.city, row?.contactPhone, row?.graduationYear], [null, null, 2026])
    const [audit] = await audits(t.id, 'alumni_profile.consent_withdraw')
    assert.deepEqual(audit?.changes, { fields: ['consentWithdrawnAt', 'contactPhone', 'city'] })
    assert.doesNotMatch(JSON.stringify(audit), /İzmir|05321234567/)
    assertError(await withdraw(t, withdrawn), 422, 'alumni_consent_not_given')
    assertError(await patch(t, withdrawn, { city: 'Ankara' }), 422, 'alumni_consent_required')
    // Liste rıza durumuyla ve mezuniyet yılıyla süzülür.
    ok(await open(t, { studentIds: [MINOR] }))
    const filtered = await get(`${BASE}?consent=withdrawn`, t.front)
    assert.deepEqual(
      (filtered.json().data as Json[]).map((item) => item.studentId),
      [ADULT],
    )
    const none = await get(`${BASE}?consent=none&graduationYear=2025`, t.front)
    assert.deepEqual(
      (none.json().data as Json[]).map((item) => item.studentId),
      [MINOR],
    )
    const searched = await get(`${BASE}?q=2022001`, t.front)
    assert.equal(searched.json().meta.total, 1)
    // Geri alınan rıza yeniden verilebilir.
    const again = ok(await consent(t, withdrawn))
    assert.deepEqual(
      [(again.consent as Json).status, (again.consent as Json).withdrawnAt],
      ['given', null],
    )
  })

  test('DOM-KAY-049 K-571: 18 yaş altı mezunun rızasını velayetli ve iletişimi kısıtsız veli verir', async () => {
    const t = await institution()
    const profile = await profileOf(t, MINOR)
    assert.equal(profile.consentGiver, 'guardian')
    assert.deepEqual(
      (profile.guardians as Json[]).map((item) => [item.name, item.contactRestricted]),
      [
        ['Ayşe Yılmaz', false],
        ['Kemal Yılmaz', true],
      ],
    )
    const guardian = (parentId: string) => ({
      givenBy: 'guardian',
      guardianParentId: parentId,
      privacyNoticeVersion: ALUMNI_CONSENT_NOTICE_VERSION,
    })
    assertError(await consent(t, profile), 422, 'alumni_consent_guardian_required')
    assertError(
      await consent(t, profile, guardian('alp-p2')),
      422,
      'alumni_consent_guardian_not_authorized',
    )
    assertError(
      await consent(t, profile, guardian('alp-yok')),
      422,
      'alumni_consent_guardian_unknown',
    )
    const given = ok(await consent(t, profile, guardian('alp-p1')))
    assert.deepEqual(given.consent, {
      ...(given.consent as Json),
      status: 'given',
      givenBy: 'guardian',
      guardianParentId: 'alp-p1',
    })
    const [audit] = await audits(t.id, 'alumni_profile.consent_give')
    assert.deepEqual(audit?.changes, {
      fields: ['consentGivenBy', 'consentNoticeVersion', 'consentGuardianParentId'],
    })
  })

  test('DOM-KAY-049 DOM-KAY-022: mezun hesabı kendi profilini görür, rızayla alanlarını düzenler ve rızasını geri alır', async () => {
    const t = await institution()
    const profile = await profileOf(t, ADULT)
    const graduate = await signInAs(
      app,
      await createMember(app, t.id, 'ogrenci', [{ kind: 'student', recordId: ADULT }]),
    )
    const own = ok(await get(ME, graduate))
    assert.equal(own.id, profile.id)
    assert.equal('guardians' in own, false)
    assertError(
      await call('PATCH', ME, graduate, { city: 'İzmir' }, ifMatch(own.version)),
      422,
      'alumni_consent_required',
    )
    const given = ok(await consent(t, profile))
    const edited = ok(
      await call(
        'PATCH',
        ME,
        graduate,
        { currentSchool: 'Ege Üniversitesi' },
        ifMatch(given.version),
      ),
    )
    assert.equal(edited.currentSchool, 'Ege Üniversitesi')
    assertError(await call('PATCH', ME, graduate, { city: 'İzmir' }), 400, 'if_match_required')
    const withdrawn = ok(
      await call('POST', `${ME}/withdraw-consent`, graduate, {}, ifMatch(edited.version)),
    )
    assert.equal(withdrawn.currentSchool, null)
    // Mezun hesabı personel uçlarına erişemez; profili olmayan öğrenci hesabı `null` görür.
    assertError(await get(`${BASE}/${String(profile.id)}`, graduate), 403, 'forbidden')
    const other = await signInAs(
      app,
      await createMember(app, t.id, 'ogrenci', [{ kind: 'student', recordId: ACTIVE }]),
    )
    assert.equal(ok(await get(ME, other)), null)
    assertError(await call('PATCH', ME, other, { city: 'İzmir' }, ifMatch(1)), 404, 'not_found')
  })

  test('DOM-KAY-049 IST-002: başka kurumun mezun profili 404, listede yok, B değişmez', async () => {
    const a = await institution()
    const b = await institution()
    const bProfile = await profileOf(b, ADULT)
    const bUrl = `${BASE}/${String(bProfile.id)}`
    clientIp = '10.149.250.1'
    assertError(await get(bUrl, a.admin), 404, 'not_found')
    assertError(
      await call('PATCH', bUrl, a.admin, { city: 'Ankara' }, ifMatch(bProfile.version)),
      404,
      'not_found',
    )
    assertError(
      await call('POST', `${bUrl}/consent`, a.admin, selfConsent, ifMatch(bProfile.version)),
      404,
      'not_found',
    )
    assertError(
      await call('POST', `${bUrl}/withdraw-consent`, a.admin, {}, ifMatch(bProfile.version)),
      404,
      'not_found',
    )
    const [bRow] = await profileRows(b.id)
    assert.deepEqual([bRow?.version, bRow?.consentGivenAt], [1, null])
    assert.equal((await get(BASE, a.admin)).json().meta.total, 0)
    // Gövdedeki B öğrencisi ve `institutionId` etkisiz.
    await insertMissingRecords(
      db,
      b.id,
      [
        {
          collection: 'students',
          id: 'alp-b-only',
          data: { id: 'alp-b-only', name: 'B Öğrenci', classId: 'alp-c12', isActive: false },
        },
      ],
      FIXED_NOW,
    )
    assertError(await open(a, { studentIds: ['alp-b-only'] }, a.admin), 404, 'not_found')
    assertError(await open(a, { studentIds: [ADULT], institutionId: b.id }, a.admin), 400)
    assert.equal((await profileRows(a.id)).length, 0)
    // B öğrencisine bağlı A hesabı B profilini görmez.
    const linked = await signInAs(
      app,
      await createMember(app, a.id, 'ogrenci', [{ kind: 'student', recordId: 'alp-b-only' }]),
    )
    assert.equal(ok(await get(ME, linked)), null)
  })

  test('DOM-KAY-049 DOM-KAY-022: mezuniyet geçişi uygulanınca mezun profili kendiliğinden açılır', async () => {
    clientIp = '10.149.251.1'
    const created = await createInstitution(app)
    await insertMissingRecords(db, created.id, sampleRows(SAMPLE), FIXED_NOW)
    const student = SAMPLE.students?.[0] as { id: string; classId: string } | undefined
    assert.ok(student)
    const klass = SEED.classes.find((item) => item.id === student.classId)
    await insertMissingRecords(
      db,
      created.id,
      [
        {
          collection: 'renewals',
          id: 'alp-r-plan',
          data: {
            id: 'alp-r-plan',
            studentId: student.id,
            mode: 'graduate',
            status: 'Planlandı',
            year: 2027,
            amount: 0,
            fromClassId: student.classId,
            targetClassId: student.classId,
            createdAt: FIXED_NOW.toISOString(),
            updatedAt: FIXED_NOW.toISOString(),
          },
        },
      ],
      FIXED_NOW,
    )
    const admin = await signInAs(app, created.admin)
    const activated = await call('POST', '/api/v1/finance/renewals/alp-r-plan/activate', admin, {})
    assert.equal(activated.statusCode, 200, activated.body)
    const renewal = await findRecord(db, created.id, 'renewals', 'alp-r-plan')
    assert.equal(renewal?.data.status, 'Mezun')
    const rows = await profileRows(created.id)
    assert.deepEqual(
      rows.map((row) => [row.studentId, row.graduationYear, row.graduationDate, row.lastClassName]),
      [[student.id, 2026, '2026-10-06', klass?.name ?? null]],
    )
    // Yeniden açma profili çoğaltmaz.
    assert.equal(ok(await open({ id: created.id, admin, front: admin }, {}, admin)).created, 0)
  })
})
