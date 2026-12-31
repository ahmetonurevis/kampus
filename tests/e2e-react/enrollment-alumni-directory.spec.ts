import { readFile } from 'node:fs/promises'

import { apiRequest } from './support/api.ts'
import { expect, test } from './support/fixtures.ts'
import { expectNoHorizontalOverflow } from './support/ui.ts'

// Mezun dizini (ON-253, DOM-KAY-050): mezuniyetle açılan profile personel rızayı ve bilgileri
// kaydeder; mezun kendi hesabında dizinde görünmeyi ve yalnız şehrini açmayı seçer, dizini görür;
// yönetici "Mezun dizini" bölümünde aynı kaydı görür ve yalnız görünen alanlarla CSV indirir.
// Rıza bağımlılığı, 18 yaş altı, kim görür ve kurumlar arası kurallar API ve birim testlerindedir
// (`apps/api/test/enrollment-alumni-directory.test.ts`, `tests/enrollment-alumni-directory.test.ts`).

const GRADUATE = { id: 's1', name: 'Deniz Yılmaz' }
const RENEWAL = 'e2e-alumni-directory-r1'
const PROFILES = '/api/v1/prospects/alumni-profiles'

type Profile = { id: string; studentId: string; version: number }

test('ON-253 DOM-KAY-050: mezun dizinde görünmeyi ve şehrini açmayı seçer; yönetici dizini yalnız görünen alanlarla indirir', async ({
  api,
  loginAs,
  tenant,
}) => {
  const school = await tenant({
    roles: ['ogrenci'],
    birthDates: { [GRADUATE.id]: '2007-01-15' },
    records: [
      {
        collection: 'renewals',
        data: {
          id: RENEWAL,
          studentId: GRADUATE.id,
          mode: 'graduate',
          status: 'Planlandı',
          year: 2027,
          amount: 0,
          fromClassId: 'c1',
          targetClassId: 'c1',
          createdAt: '2026-06-01T07:00:00.000Z',
          updatedAt: '2026-06-01T07:00:00.000Z',
        },
      },
    ],
  })
  const admin = await api(school.user('yonetici'))
  expect((await admin.post(`/api/v1/finance/renewals/${RENEWAL}/activate`, {})).status).toBe(200)
  const profiles = (await admin.get(PROFILES)).body as { data: Profile[] }
  const profile = profiles.data.find((item) => item.studentId === GRADUATE.id)
  if (!profile) throw new Error('Mezun profili açılmadı.')
  const given = await admin.post(
    `${PROFILES}/${profile.id}/consent`,
    { givenBy: 'self', privacyNoticeVersion: 'mezun-aydinlatma-2026-1' },
    { 'if-match': `"${String(profile.version)}"` },
  )
  expect(given.status).toBe(200)
  const edited = await apiRequest(
    admin.context,
    'PATCH',
    `${PROFILES}/${profile.id}`,
    { city: 'İzmir', occupation: 'Mühendis', contactPhone: '05321234567' },
    { 'if-match': `"${String((given.body as { data: Profile }).data.version)}"` },
  )
  expect(edited.status).toBe(200)

  const graduate = await loginAs(school.user('ogrenci'))
  await graduate.goto('/ogrenci/odemelerim')
  const own = graduate.getByRole('region', { name: 'Mezun profilim' })
  const preference = own.getByRole('form', { name: 'Dizin tercihi' })
  await expect(preference.getByLabel('Şehrim')).toBeDisabled()
  await preference.getByLabel('Mezun dizininde görünmek istiyorum').check()
  await preference.getByLabel('Şehrim').check()
  await preference.getByRole('button', { name: 'Tercihi kaydet' }).click()
  await expect(graduate.getByText('Dizin tercihiniz kaydedildi.')).toBeVisible()
  const peers = own.getByRole('table', { name: 'Dizindeki mezunlar' })
  await expect(peers.getByRole('row').filter({ hasText: GRADUATE.name })).toContainText('İzmir')
  await expect(peers.getByText('Mühendis')).toHaveCount(0)
  await expectNoHorizontalOverflow(graduate)

  const page = await loginAs(school.user('yonetici'))
  await page.goto('/yonetici/kayit-islemleri')
  const section = page.getByRole('region', { name: 'Mezun dizini' })
  const row = section.getByRole('row').filter({ hasText: GRADUATE.name })
  await expect(row).toContainText('İzmir')
  await expect(row).not.toContainText('Mühendis')
  const downloading = page.waitForEvent('download')
  await section.getByRole('button', { name: 'Dizini indir (CSV)' }).click()
  const csv = await readFile(await (await downloading).path(), 'utf8')
  expect(csv).toContain(GRADUATE.name)
  expect(csv).toContain('İzmir')
  for (const hidden of ['Mühendis', '05321234567']) expect(csv).not.toContain(hidden)

  const directory = await admin.get('/api/v1/prospects/alumni-directory')
  expect(directory.status).toBe(200)
  expect((directory.body as { data: unknown[] }).data).toEqual([
    expect.objectContaining({ name: GRADUATE.name, city: 'İzmir', occupation: null, email: null }),
  ])
  const audit = await admin.get('/api/v1/audit-events?entityType=alumni_profiles&pageSize=100')
  const actions = (audit.body as { data: { action: string }[] }).data.map((event) => event.action)
  for (const action of ['alumni_profile.directory_update', 'alumni_directory.export'])
    expect(actions).toContain(action)
})
