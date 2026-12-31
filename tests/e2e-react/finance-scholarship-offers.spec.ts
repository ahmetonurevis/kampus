import { randomUUID } from 'node:crypto'

import { createSeed } from '../../packages/school-core/src/data/seed.ts'

import type { ApiResult } from './support/api.ts'
import { istanbulDay } from './support/commands.ts'
import { pdfText } from './support/finance-pdf-text.ts'
import { expect, test } from './support/fixtures.ts'
import { expectNoHorizontalOverflow } from './support/ui.ts'

// Bursluluk sınavı sonucu ve burs teklifi (ON-137; DOM-FIN-168; K-562…K-564). Kural dalları birim
// ve API testlerindedir (`tests/finance-scholarship-offers.test.ts`,
// `apps/api/test/finance-scholarship-offers.test.ts`); burada yönetici sonucu girer, önerilen
// programla teklif oluşturur, gönderir, mektubu açar ve kabulü veli adına kaydeder.

const URL = '/yonetici/finans?gorunum=burs-teklifi'

const body = (result: ApiResult) => result.body as { data: { id: string; version: number } }

test('DOM-FIN-168: yönetici sonuç girer, önerilen programla teklif verir, mektubu açar ve kabulü kaydeder', async ({
  api,
  loginAs,
  tenant,
}) => {
  const school = await tenant({ roles: [] })
  // Sonuçlar gelecek eğitim yılının bursu içindir (ekranın varsayılan yılı).
  const year = createSeed(new Date()).academicYear + 1
  const admin = await api(school.user('yonetici'))
  const program = await admin.post(
    '/api/v1/finance/scholarship-programs',
    {
      academicYear: year,
      name: 'Tam burs',
      conditions: 'Bursluluk sınavında 90 puan ve üstü.',
      terminationConditions: 'Disiplin cezası alan öğrencinin bursu kesilir.',
      durationNote: 'Bir eğitim yılı',
      percentBasisPoints: 10_000,
      capacity: 3,
      examMinScore: 90,
    },
    { 'idempotency-key': randomUUID() },
  )
  expect(program.status, JSON.stringify(program.body)).toBe(201)
  const { id, version } = body(program).data
  const notified = await admin.post(
    `/api/v1/finance/scholarship-programs/${id}/notify`,
    { notifiedDate: istanbulDay(0) },
    { 'if-match': `"${String(version)}"` },
  )
  expect(notified.status, JSON.stringify(notified.body)).toBe(200)

  const page = await loginAs(school.user('yonetici'))
  await page.goto(URL)
  const section = page.getByRole('region', { name: 'Bursluluk sınavı ve burs teklifleri' })
  await section.getByRole('button', { name: 'Sonuç gir' }).click()
  const entry = page.getByRole('dialog', { name: 'Sınav sonucu gir' })
  await entry.getByLabel('Sınav adı').fill('Bursluluk Sınavı')
  await entry.getByLabel('Sınav günü').fill(istanbulDay(-7))
  await entry.getByLabel('Sınava giren').selectOption({ label: 'Dışarıdan katılan' })
  await entry.getByLabel('Adı soyadı').fill('Alara Güven')
  await entry.getByLabel('Puan').fill('92,5')
  await entry.getByLabel('Sıra (isteğe bağlı)').fill('1')
  await entry.getByRole('button', { name: 'Kaydet' }).click()
  await expect(entry).toBeHidden()

  const row = section.getByRole('row', { name: /Alara Güven/ })
  await expect(row).toContainText('Tam burs (%100)')
  await expect(row).toContainText('Teklif yok')
  await row.getByRole('button', { name: 'Alara Güven için teklif oluştur' }).click()
  const offer = page.getByRole('dialog', { name: 'Burs teklifi oluştur' })
  await expect(offer.getByLabel('Burs programı')).toHaveValue(id)
  await offer.getByRole('button', { name: 'Taslak oluştur' }).click()
  await expect(offer).toBeHidden()
  await expect(row).toContainText('Taslak')

  await row.getByRole('button', { name: 'Alara Güven teklifini gönder' }).click()
  await expect(row).toContainText('Gönderildi')
  await row.getByRole('button', { name: 'Alara Güven burs teklif mektubu' }).click()
  const letter = page.getByRole('dialog', { name: 'Burs teklif mektubu · Önizleme' })
  const downloading = page.waitForEvent('download')
  await letter.getByRole('button', { name: 'PDF’yi indir' }).click()
  const download = await downloading
  expect(download.suggestedFilename()).toMatch(/^burs-teklifi-[0-9a-f]{8}\.pdf$/)
  const text = await pdfText(download)
  expect(text).toContain('Burs teklif mektubu')
  expect(text).toContain('Alara Güven')
  await page.keyboard.press('Escape')

  await row.getByRole('button', { name: 'Alara Güven kabul ya da reddini kaydet' }).click()
  const decision = page.getByRole('dialog', { name: 'Kabul ya da reddi kaydet' })
  await decision.getByLabel('Bildirim kanalı').selectOption({ label: 'Telefon' })
  await decision.getByRole('button', { name: 'Kaydet' }).click()
  await expect(decision).toBeHidden()
  await expect(row).toContainText('Kabul edildi')
  await expect(row).toContainText('kesin kayıtta "Tam burs"')

  const listed = await admin.get(`/api/v1/finance/scholarship-exam-results?academicYear=${year}`)
  const [stored] = (
    listed.body as { data: { offer: { status: string; decisionChannel: string } }[] }
  ).data
  expect(stored?.offer).toMatchObject({ status: 'accepted', decisionChannel: 'phone' })
  await page.setViewportSize({ width: 390, height: 844 })
  await expectNoHorizontalOverflow(page)
})
