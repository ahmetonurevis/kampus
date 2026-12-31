import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, describe, test } from 'node:test'

import { and, eq } from 'drizzle-orm'

import { ALUMNI_CONSENT_NOTICE_VERSION } from '@kampus/school-core/lib/enrollment-alumni-profiles.ts'

import type { App } from '../src/app.ts'
import { ROLES } from '../src/auth.ts'
import type { Database } from '../src/db/client.ts'
import type { RecordData } from '../src/db/collections.ts'
import { insertMissingRecords } from '../src/db/records.ts'
import { auditLog } from '../src/db/schema/audit-log.ts'
import { alumniProfiles } from '../src/db/schema/enrollment-alumni-profiles.ts'
import { studentGuardians } from '../src/db/schema/student-guardians.ts'
import { studentIdentities } from '../src/db/schema/student-identities.ts'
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
 * Mezun dizini uçları (DOM-KAY-050; ON-253, K-574…K-576). Her test kendi kurumunu kurar: reşit lise
 * mezunları Deniz ve Ali (12-A, 2026), 18 yaş altı ortaokul mezunu Ece (8-B, 2025; velisi Ayşe) ve
 * aktif öğrenci Mert. Profiller açılır, reşit mezunların rızası ve alanları personelce kaydedilir;
 * dizin tercihini mezun kendi hesabından verir. FIXED_NOW 2026-10-06.
 */

const DIRECTORY = '/api/v1/prospects/alumni-directory'
const PROFILES = '/api/v1/prospects/alumni-profiles'
const ME = `${PROFILES}/me`
const OWN_DIRECTORY = `${ME}/directory`
const VISIBILITY = `${ME}/directory-visibility`
const DENIZ = 'ald-s1'
const ALI = 'ald-s2'
const ECE = 'ald-s3'
const ACTIVE = 'ald-s4'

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

describe('DOM-KAY-050: mezun dizini uçları', () => {
  let db: Database
  let close: () => Promise<void>
  let app: App
  let tenants = 0
  let clientIp = '10.153.0.1'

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
    target: App = app,
  ) {
    return target.inject({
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
  function list(response: Response): { data: Json[]; total: number } {
    assert.equal(response.statusCode, 200, response.body)
    const body = response.json() as { data: Json[]; meta: { total: number } }
    return { data: body.data, total: body.meta.total }
  }
  function assertError(response: Response, status: number, code?: string) {
    assert.equal(response.statusCode, status, response.body)
    if (code !== undefined) assert.equal(response.json().code, code)
  }

  async function institution(overrides: Partial<InstitutionOverrides> = {}) {
    clientIp = `10.153.${String((tenants += 1))}.1`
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
        { collection: 'classes', id: 'ald-c12', data: { id: 'ald-c12', name: '12-A' } },
        { collection: 'classes', id: 'ald-c8', data: { id: 'ald-c8', name: '8-B' } },
        student(DENIZ, { name: 'Deniz Yılmaz', classId: 'ald-c12', isActive: false }),
        student(ALI, { name: 'Ali Şahin', classId: 'ald-c12', isActive: false }),
        student(ECE, { name: 'Ece Yılmaz', classId: 'ald-c8', isActive: false }),
        student(ACTIVE, { name: 'Mert Kaya', classId: 'ald-c12', isActive: true }),
        { collection: 'parents', id: 'ald-p1', data: { id: 'ald-p1', name: 'Ayşe Yılmaz' } },
        graduation('ald-r1', DENIZ, 'ald-c12', '2026-06-26T08:00:00.000Z'),
        graduation('ald-r2', ALI, 'ald-c12', '2026-06-26T08:00:00.000Z'),
        graduation('ald-r3', ECE, 'ald-c8', '2025-06-20T08:00:00.000Z'),
      ],
      FIXED_NOW,
    )
    const identity = (studentId: string, identityNumber: string, birthDate: string) => ({
      institutionId: created.id,
      studentId,
      identityKind: 'tc' as const,
      identityNumber,
      birthDate,
      academicYear: 2022,
    })
    await db
      .insert(studentIdentities)
      .values([
        identity(DENIZ, '10000000146', '2008-02-01'),
        identity(ALI, '10000000078', '2007-09-09'),
        identity(ECE, '10000000214', '2011-05-05'),
      ])
    await db.insert(studentGuardians).values({
      institutionId: created.id,
      id: randomUUID(),
      studentId: ECE,
      parentId: 'ald-p1',
      relationship: 'mother',
      custody: 'full',
    })
    const front = await createMember(app, created.id, 'onburo')
    const t = {
      id: created.id,
      admin: await signInAs(app, created.admin),
      front: await signInAs(app, front),
    }
    if (overrides.enabledModules?.crm !== false)
      assert.equal(ok(await call('POST', PROFILES, t.front, {}, key())).created, 3)
    return t
  }
  type Tenant = Awaited<ReturnType<typeof institution>>

  const profileRow = async (institutionId: string, studentId: string) => {
    const [row] = await db
      .select()
      .from(alumniProfiles)
      .where(
        and(
          eq(alumniProfiles.institutionId, institutionId),
          eq(alumniProfiles.studentId, studentId),
        ),
      )
    return row ?? assert.fail('profil yok')
  }
  const graduate = async (t: Tenant, studentId: string) =>
    signInAs(
      app,
      await createMember(app, t.id, 'ogrenci', [{ kind: 'student', recordId: studentId }]),
    )

  /** Personel rızayı ve alanları kaydeder (K-572). */
  async function consented(t: Tenant, studentId: string, fields: Json) {
    const row = await profileRow(t.id, studentId)
    const url = `${PROFILES}/${row.id}`
    const given = ok(
      await call('POST', `${url}/consent`, t.front, selfConsent, ifMatch(row.version)),
    )
    return ok(await call('PATCH', url, t.front, fields, ifMatch(given.version)))
  }
  async function setVisibility(cookie: string, body: Json) {
    const own = ok(await get(ME, cookie))
    return call('PATCH', VISIBILITY, cookie, body, ifMatch(own.version))
  }
  const audits = (institutionId: string, action: string) =>
    db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.institutionId, institutionId), eq(auditLog.action, action)))

  const DENIZ_FIELDS = {
    contactEmail: 'deniz@example.com',
    contactPhone: '05321234567',
    occupation: 'Yazılım mühendisi',
    currentSchool: 'Ege Üniversitesi',
    city: 'İzmir',
  }
  const ALI_FIELDS = { occupation: 'Hekim', city: 'Ankara', contactEmail: 'ali@example.com' }

  test('DOM-KAY-050 K-576: oturumsuz 401; personel dizini yönetici ve ön büro dışı 403; mezun uçları yalnız öğrenci; crm kapalı 403', async () => {
    assertError(await get(DIRECTORY, null), 401)
    assertError(await get(OWN_DIRECTORY, null), 401)
    assertError(await call('PATCH', VISIBILITY, null, { listed: true }, ifMatch(1)), 401)
    const t = await institution()
    for (const role of ROLES.filter((value) => value !== 'yonetici' && value !== 'onburo')) {
      const cookie = await signInAs(app, await createMember(app, t.id, role))
      assertError(await get(DIRECTORY, cookie), 403, 'forbidden')
    }
    for (const role of ROLES.filter((value) => value !== 'ogrenci')) {
      const cookie = await signInAs(app, await createMember(app, t.id, role))
      assertError(await get(OWN_DIRECTORY, cookie), 403, 'forbidden')
      assertError(
        await call('PATCH', VISIBILITY, cookie, { listed: true }, ifMatch(1)),
        403,
        'forbidden',
      )
    }
    const closed = await institution({ enabledModules: { crm: false } })
    assertError(await get(DIRECTORY, closed.admin), 403, 'module_disabled')
  })

  test('DOM-KAY-050: dizin varsayılan kapalıdır; mezun görünmeyi seçer, yalnız açtığı alanlar görünür', async () => {
    const t = await institution()
    await consented(t, DENIZ, DENIZ_FIELDS)
    assert.equal(list(await get(DIRECTORY, t.admin)).total, 0)
    const deniz = await graduate(t, DENIZ)
    const own = ok(await get(ME, deniz))
    assert.deepEqual(own.directory, {
      listed: false,
      listedAt: null,
      showOccupation: false,
      showCity: false,
      showEmail: false,
    })

    // Biçim, sürüm ve If-Match hatasında kayıt değişmez.
    const before = await profileRow(t.id, DENIZ)
    assertError(await setVisibility(deniz, { listed: true, showPhone: true }), 400)
    assertError(await call('PATCH', VISIBILITY, deniz, { listed: true }), 400, 'if_match_required')
    assertError(
      await call('PATCH', VISIBILITY, deniz, { listed: true }, ifMatch(Number(own.version) + 5)),
      409,
      'version_conflict',
    )
    assert.deepEqual(await profileRow(t.id, DENIZ), before)

    const saved = ok(await setVisibility(deniz, { listed: true, showCity: true }))
    assert.deepEqual(saved.directory, {
      listed: true,
      listedAt: FIXED_NOW.toISOString(),
      showOccupation: false,
      showCity: true,
      showEmail: false,
    })
    const staff = list(await get(DIRECTORY, t.front))
    assert.equal(staff.total, 1)
    assert.deepEqual(staff.data[0], {
      name: 'Deniz Yılmaz',
      graduationYear: 2026,
      occupation: null,
      currentSchool: null,
      city: 'İzmir',
      email: null,
      profileId: before.id,
      studentId: DENIZ,
      schoolNumber: null,
    })
    assert.equal(JSON.stringify(staff.data).includes('05321234567'), false)
    const [audit] = await audits(t.id, 'alumni_profile.directory_update')
    assert.deepEqual(audit?.changes, { fields: ['directoryListedAt', 'directoryShowCity'] })

    // Alan seçimi düzenlenince görünme anı korunur; dizinden çıkmak seçimleri kapatır.
    const edited = ok(await setVisibility(deniz, { listed: true, showOccupation: true }))
    assert.equal((edited.directory as Json).listedAt, FIXED_NOW.toISOString())
    assert.equal(list(await get(DIRECTORY, t.admin)).data[0]?.occupation, 'Yazılım mühendisi')
    const off = ok(await setVisibility(deniz, { listed: false, showCity: true }))
    assert.deepEqual(off.directory, own.directory)
    assert.equal(list(await get(DIRECTORY, t.admin)).total, 0)
  })

  test('DOM-KAY-050 K-575: rıza yokken dizinde görünülmez; rıza geri alınınca kayıt dizinden kaybolur ve tercih sıfırlanır', async () => {
    const t = await institution()
    const deniz = await graduate(t, DENIZ)
    assertError(await setVisibility(deniz, { listed: true }), 422, 'alumni_consent_required')
    assert.equal((await profileRow(t.id, DENIZ)).directoryListedAt, null)

    await consented(t, DENIZ, DENIZ_FIELDS)
    ok(await setVisibility(deniz, { listed: true, showEmail: true }))
    assert.equal(list(await get(DIRECTORY, t.admin)).data[0]?.email, 'deniz@example.com')
    const row = await profileRow(t.id, DENIZ)
    ok(
      await call(
        'POST',
        `${PROFILES}/${row.id}/withdraw-consent`,
        t.front,
        {},
        ifMatch(row.version),
      ),
    )
    assert.equal(list(await get(DIRECTORY, t.admin)).total, 0)
    const withdrawn = await profileRow(t.id, DENIZ)
    assert.deepEqual(
      [withdrawn.directoryListedAt, withdrawn.directoryShowEmail, withdrawn.contactEmail],
      [null, false, null],
    )
    const [audit] = await audits(t.id, 'alumni_profile.consent_withdraw')
    const fields = (audit?.changes as { fields: string[] }).fields
    assert.ok(fields.includes('directoryListedAt') && fields.includes('directoryShowEmail'))
    // Rıza yeniden verilse de dizin tercihi kendiliğinden açılmaz.
    const again = await profileRow(t.id, DENIZ)
    ok(
      await call(
        'POST',
        `${PROFILES}/${again.id}/consent`,
        t.front,
        selfConsent,
        ifMatch(again.version),
      ),
    )
    assert.equal(list(await get(DIRECTORY, t.admin)).total, 0)
  })

  test('DOM-KAY-050 K-574: 18 yaş altı mezun dizinde görünmeyi seçemez ve görünmez', async () => {
    const t = await institution()
    const row = await profileRow(t.id, ECE)
    ok(
      await call(
        'POST',
        `${PROFILES}/${row.id}/consent`,
        t.front,
        {
          givenBy: 'guardian',
          guardianParentId: 'ald-p1',
          privacyNoticeVersion: ALUMNI_CONSENT_NOTICE_VERSION,
        },
        ifMatch(row.version),
      ),
    )
    const ece = await graduate(t, ECE)
    assertError(await setVisibility(ece, { listed: true }), 422, 'alumni_directory_minor')
    assert.equal((await profileRow(t.id, ECE)).directoryListedAt, null)
    // Tercih kaydedilmiş olsa bile (ör. doğum tarihi sonradan düzeltildi) bugün reşit değilse görünmez.
    await db
      .update(alumniProfiles)
      .set({ directoryListedAt: FIXED_NOW })
      .where(and(eq(alumniProfiles.institutionId, t.id), eq(alumniProfiles.studentId, ECE)))
    assert.equal(list(await get(DIRECTORY, t.admin)).data.length, 0)
    assertError(await get(OWN_DIRECTORY, ece), 403, 'alumni_directory_not_listed')
  })

  test('DOM-KAY-050: dizinde görünen mezun diğer görünenleri kimliksiz görür; görünmeyen mezun ve mezun olmayan öğrenci görmez; süzgeç kapalı alanda aramaz', async () => {
    const t = await institution()
    await consented(t, DENIZ, DENIZ_FIELDS)
    await consented(t, ALI, ALI_FIELDS)
    const deniz = await graduate(t, DENIZ)
    const ali = await graduate(t, ALI)
    ok(await setVisibility(deniz, { listed: true, showOccupation: true, showCity: true }))
    assertError(await get(OWN_DIRECTORY, ali), 403, 'alumni_directory_not_listed')
    assertError(await get(OWN_DIRECTORY, await graduate(t, ACTIVE)), 404, 'not_found')

    const alone = list(await get(OWN_DIRECTORY, deniz))
    assert.equal(alone.total, 1)
    assert.deepEqual(Object.keys(alone.data[0] ?? {}).sort(), [
      'city',
      'currentSchool',
      'email',
      'graduationYear',
      'name',
      'occupation',
    ])
    ok(await setVisibility(ali, { listed: true, showOccupation: true }))
    const both = list(await get(OWN_DIRECTORY, ali))
    assert.deepEqual(
      both.data.map((entry) => [entry.name, entry.city]),
      [
        ['Ali Şahin', null],
        ['Deniz Yılmaz', 'İzmir'],
      ],
    )
    // Ali şehrini açmadı: şehir süzgeci onu bulmaz (değer sızmaz); açtığı meslekte bulunur.
    assert.equal(list(await get(`${OWN_DIRECTORY}?city=ankara`, deniz)).total, 0)
    assert.deepEqual(
      list(await get(`${OWN_DIRECTORY}?city=izmir`, ali)).data.map((entry) => entry.name),
      ['Deniz Yılmaz'],
    )
    assert.deepEqual(
      list(await get(`${DIRECTORY}?occupation=hek`, t.admin)).data.map((entry) => entry.name),
      ['Ali Şahin'],
    )
    assert.deepEqual(
      list(await get(`${DIRECTORY}?occupation=ege`, t.admin)).data.map((entry) => entry.name),
      ['Deniz Yılmaz'],
    )
    assert.equal(list(await get(`${DIRECTORY}?q=sahin`, t.admin)).total, 1)
    assert.equal(list(await get(`${DIRECTORY}?graduationYear=2025`, t.admin)).total, 0)
    assert.equal(list(await get(`${DIRECTORY}?graduationYear=2026&pageSize=1`, t.admin)).total, 2)
    assertError(await get(`${DIRECTORY}?phone=0532`, t.admin), 400)
    // Mezun dizininde toplu dışa aktarım yoktur; okuma denetime yazılmaz.
    const csv = await call('GET', OWN_DIRECTORY, deniz, undefined, { accept: 'text/csv' })
    assert.equal(csv.statusCode, 200)
    assert.match(String(csv.headers['content-type']), /application\/json/)
    assert.equal(
      (await db.select().from(auditLog).where(eq(auditLog.institutionId, t.id))).filter((row) =>
        row.action.startsWith('alumni_directory'),
      ).length,
      0,
    )
  })

  test('DOM-KAY-050 K-576: yönetici dizini yalnız görünen alanlarla ve taze oturumla CSV indirir; ön büro indiremez', async () => {
    const t = await institution()
    await consented(t, DENIZ, { ...DENIZ_FIELDS, city: '=HYPERLINK("x")' })
    await consented(t, ALI, ALI_FIELDS)
    ok(await setVisibility(await graduate(t, DENIZ), { listed: true, showCity: true }))
    ok(await setVisibility(await graduate(t, ALI), { listed: true, showEmail: true }))
    const file = await call('GET', DIRECTORY, t.admin, undefined, { accept: 'text/csv' })
    assert.equal(file.statusCode, 200, file.body)
    assert.match(String(file.headers['content-type']), /text\/csv/)
    const lines = file.body.replace('\uFEFF', '').split('\r\n')
    assert.deepEqual(lines, [
      '"Ad soyad";"Mezuniyet yılı";"Meslek";"Okul";"Şehir";"E-posta"',
      '"Ali Şahin";2026;"";"";"";"ali@example.com"',
      '"Deniz Yılmaz";2026;"";"";"\'=HYPERLINK(""x"")";""',
    ])
    for (const hidden of ['Hekim', 'Ankara', 'deniz@example.com', '05321234567', 'Ege'])
      assert.equal(file.body.includes(hidden), false, hidden)
    assert.equal((await audits(t.id, 'alumni_directory.export')).length, 1)
    assertError(
      await call('GET', DIRECTORY, t.front, undefined, { accept: 'text/csv' }),
      403,
      'forbidden',
    )
    const later = await buildTestApp(db, { clock: () => new Date(Date.now() + 16 * 60 * 1000) })
    try {
      assertError(
        await call('GET', DIRECTORY, t.admin, undefined, { accept: 'text/csv' }, later),
        403,
        'reauthentication_required',
      )
    } finally {
      await later.close()
    }
    assert.equal((await audits(t.id, 'alumni_directory.export')).length, 1)
  })

  test('DOM-KAY-050 IST-002: başka kurumun mezunu dizinde yok; B tercihine yazılamaz, B değişmez', async () => {
    const a = await institution()
    const b = await institution()
    await consented(b, DENIZ, DENIZ_FIELDS)
    ok(await setVisibility(await graduate(b, DENIZ), { listed: true, showCity: true }))
    await consented(a, ALI, ALI_FIELDS)
    const aAli = await graduate(a, ALI)
    ok(await setVisibility(aAli, { listed: true }))
    clientIp = '10.153.250.1'
    assert.deepEqual(
      list(await get(DIRECTORY, a.admin)).data.map((entry) => entry.name),
      ['Ali Şahin'],
    )
    assert.deepEqual(
      list(await get(OWN_DIRECTORY, aAli)).data.map((entry) => entry.name),
      ['Ali Şahin'],
    )
    assert.equal(
      (await call('GET', DIRECTORY, a.admin, undefined, { accept: 'text/csv' })).body.includes(
        'Deniz',
      ),
      false,
    )
    // B'nin mezun öğrencisine bağlı olmayan A hesabı (B öğrenci kimliğiyle) B profiline ulaşamaz.
    const bRow = await profileRow(b.id, DENIZ)
    await insertMissingRecords(
      db,
      b.id,
      [
        {
          collection: 'students',
          id: 'ald-b-only',
          data: { id: 'ald-b-only', name: 'B Öğrenci', classId: 'ald-c12', isActive: false },
        },
      ],
      FIXED_NOW,
    )
    const linked = await graduate(a, 'ald-b-only')
    assertError(await get(OWN_DIRECTORY, linked), 404, 'not_found')
    assertError(
      await call('PATCH', VISIBILITY, linked, { listed: false }, ifMatch(bRow.version)),
      404,
      'not_found',
    )
    assertError(
      await call(
        'PATCH',
        VISIBILITY,
        aAli,
        { listed: true, institutionId: b.id },
        ifMatch((await profileRow(a.id, ALI)).version),
      ),
      400,
    )
    assert.deepEqual(await profileRow(b.id, DENIZ), bRow)
  })
})
