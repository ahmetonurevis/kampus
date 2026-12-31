import { expect, test } from './support/fixtures.ts'
import { expectNoHorizontalOverflow } from './support/ui.ts'

// Mezun profili ve mezun rızası (ON-252, DOM-KAY-049): mezuniyet geçişi profili açar, yönetici
// reşit mezunun rızasını kaydedip şehrini girer, mezun kendi hesabında profilini görür ve rızasını
// geri alır; alanlar silinir. Veli rızası, tekillik ve kurumlar arası kurallar API ve birim
// testlerindedir (`apps/api/test/enrollment-alumni-profiles.test.ts`,
// `tests/enrollment-alumni-profiles.test.ts`).

const GRADUATE = { id: 's1', name: 'Deniz Yılmaz' }
const RENEWAL = 'e2e-alumni-profile-r1'

test('ON-252 DOM-KAY-049: mezuniyetle açılan profile rıza kaydedilir, mezun kendi profilini görür ve rızasını geri alır', async ({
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
  const activated = await admin.post(`/api/v1/finance/renewals/${RENEWAL}/activate`, {})
  expect(activated.status).toBe(200)

  const page = await loginAs(school.user('yonetici'))
  await page.goto('/yonetici/kayit-islemleri')
  const section = page.getByRole('region', { name: 'Mezun profilleri' })
  await section.getByRole('button', { name: `${GRADUATE.name} mezun profilini aç` }).click()
  const detail = page.getByRole('dialog', { name: `${GRADUATE.name} · Mezun profili` })
  await expect(detail.getByText('Rıza: Rıza yok')).toBeVisible()
  await detail.getByRole('button', { name: 'Rızayı kaydet' }).click()
  const consent = detail.getByRole('form', { name: 'Mezun rızası' })
  await consent.getByLabel('Aydınlatma metni gösterildi; açık rıza alındı').check()
  await consent.getByRole('button', { name: 'Rızayı kaydet' }).click()
  await expect(detail.getByText('Rıza: Rıza verildi')).toBeVisible()
  const fields = detail.getByRole('form', { name: 'Mezun bilgileri' })
  await fields.getByLabel('Şehir').fill('İzmir')
  await fields.getByRole('button', { name: 'Bilgileri kaydet' }).click()
  await expect(page.getByText('Mezun bilgileri kaydedildi.')).toBeVisible()

  const graduate = await loginAs(school.user('ogrenci'))
  await graduate.goto('/ogrenci/odemelerim')
  const own = graduate.getByRole('region', { name: 'Mezun profilim' })
  await expect(own.getByLabel('Şehir')).toHaveValue('İzmir')
  await expectNoHorizontalOverflow(graduate)
  await own.getByRole('button', { name: 'Rızamı geri al' }).click()
  await own
    .getByRole('form', { name: 'Rızayı geri al' })
    .getByRole('button', { name: 'Rızayı geri al' })
    .click()
  await expect(own.getByText(/rızanız yok/)).toBeVisible()
  await expect(own.getByLabel('Şehir')).toHaveCount(0)

  const list = await admin.get('/api/v1/prospects/alumni-profiles?consent=withdrawn')
  expect(list.status).toBe(200)
  const [profile] = (list.body as { data: { studentId: string; city: string | null }[] }).data
  expect(profile).toMatchObject({ studentId: GRADUATE.id, city: null })
  const audit = await admin.get('/api/v1/audit-events?entityType=alumni_profiles&pageSize=100')
  const actions = (audit.body as { data: { action: string }[] }).data.map((event) => event.action)
  for (const action of [
    'alumni_profile.open',
    'alumni_profile.consent_give',
    'alumni_profile.update',
    'alumni_profile.consent_withdraw',
  ])
    expect(actions).toContain(action)
})
