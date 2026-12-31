import { createSeed } from '../../packages/school-core/src/data/seed.ts'

import { istanbulDay } from './support/commands.ts'
import { pdfText } from './support/finance-pdf-text.ts'
import { expect, test } from './support/fixtures.ts'
import { expectNoHorizontalOverflow } from './support/ui.ts'

// Bursluluk sınavı başvurusu (DOM-KAY-047; ON-136; K-565…K-567). Kural dalları birim ve API
// testlerindedir (`tests/prospect-scholarship-exams.test.ts`,
// `apps/api/test/prospect-scholarship-exams.test.ts`); burada yönetici sınavı ve tek kişilik oturumu
// açar (takvimde taslak), yayımlar, başvuruyu alır (kontenjan dolar), giriş belgesini indirir ve
// sonucu başvurudan girer; ön büro aynı başvuruları Aday Öğrenciler sayfasında görür.

const ADMIN_URL = '/yonetici/finans?gorunum=bursluluk'

test('DOM-KAY-047: yönetici sınav ve oturum açar, başvuru alır, giriş belgesini indirir ve sonucu başvurudan girer', async ({
  api,
  loginAs,
  tenant,
}) => {
  const school = await tenant({ roles: ['onburo'] })
  // Sonuç formunun varsayılan yılı gelecek eğitim yılıdır; sınav da o yılın bursu içindir.
  const year = createSeed(new Date()).academicYear + 1
  const page = await loginAs(school.user('yonetici'))
  await page.goto(ADMIN_URL)
  const exams = page.getByRole('region', { name: 'Bursluluk sınavları', exact: true })
  await exams.getByRole('button', { name: 'Yeni sınav' }).click()
  const examForm = page.getByRole('dialog', { name: 'Yeni bursluluk sınavı' })
  await examForm.getByLabel('Sınav adı').fill('Deneme Bursluluk')
  await examForm.getByLabel('Burs eğitim yılı').selectOption(String(year))
  await examForm.getByRole('button', { name: 'Kaydet' }).click()
  await expect(examForm).toBeHidden()

  const sessions = page.getByRole('region', { name: 'Oturumlar · Deneme Bursluluk' })
  await sessions.getByRole('button', { name: 'Oturum ekle' }).click()
  const sessionForm = page.getByRole('dialog', { name: 'Yeni oturum' })
  await sessionForm.getByLabel('Gün', { exact: true }).fill(istanbulDay(7))
  await sessionForm.getByLabel('Yer / salon').fill('A salonu')
  await sessionForm.getByLabel('Kontenjan (öğrenci)').fill('1')
  await sessionForm.getByLabel('Son başvuru günü').fill(istanbulDay(8))
  await sessionForm.getByRole('button', { name: 'Kaydet' }).click()
  await expect(
    sessionForm.getByText('Son başvuru günü oturum gününden sonra olamaz.'),
  ).toBeVisible()
  await expect(sessionForm.getByText('En az bir sınıf düzeyi seçin.')).toBeVisible()
  await sessionForm.getByLabel('Son başvuru günü').fill(istanbulDay(3))
  await sessionForm.getByRole('checkbox', { name: '5. sınıf' }).check()
  await sessionForm.getByRole('button', { name: 'Kaydet' }).click()
  await expect(sessionForm).toBeHidden()

  const sessionRow = sessions.getByRole('row', { name: /A salonu/ })
  await expect(sessionRow).toContainText('Taslak')
  await expect(sessionRow).toContainText('0 / 1')
  const applications = page.getByRole('region', { name: 'Başvurular · Deneme Bursluluk' })
  // Taslak oturum başvuruya kapalıdır (K-565).
  await expect(applications.getByRole('button', { name: 'Başvuru al' })).toBeDisabled()
  await sessionRow.getByRole('button', { name: /oturumunu yayımla/ }).click()
  await expect(sessionRow).toContainText('Yayımlandı')

  await applications.getByRole('button', { name: 'Başvuru al' }).click()
  const apply = page.getByRole('dialog', { name: 'Bursluluk sınavı başvurusu' })
  await apply.getByLabel('Öğrencinin adı soyadı').fill('Deneme Öğrenci')
  await apply.getByLabel('Sınıf düzeyi').selectOption('5')
  await apply.getByLabel('Oturum').selectOption({ index: 1 })
  await apply.getByLabel('Velinin adı soyadı').fill('Deneme Veli')
  await apply.getByLabel('Veli telefonu').fill('0532 555 44 33')
  await expect(apply.getByRole('checkbox', { name: 'SMS' })).not.toBeChecked()
  await apply.getByRole('button', { name: 'Başvuruyu kaydet' }).click()
  await expect(apply.getByText('Aydınlatma metninin gösterildiğini onaylayın.')).toBeVisible()
  await apply.getByRole('checkbox', { name: 'Aydınlatma metni veliye gösterildi' }).check()
  await apply.getByRole('button', { name: 'Başvuruyu kaydet' }).click()
  await expect(apply).toBeHidden()

  const table = applications.getByRole('table', { name: 'Deneme Bursluluk başvuruları' })
  const row = table.getByRole('row', { name: /Deneme Öğrenci/ })
  await expect(row).toContainText('0001')
  await expect(row).toContainText('Başvurdu')
  await expect(sessionRow).toContainText('1 / 1')
  // Kontenjan doldu: bekleme listesi yok (K-565).
  await expect(applications.getByRole('button', { name: 'Başvuru al' })).toBeDisabled()

  await row.getByRole('button', { name: 'Deneme Öğrenci giriş belgesi' }).click()
  const ticket = page.getByRole('dialog', { name: 'Sınav giriş belgesi · 0001 · Önizleme' })
  const downloading = page.waitForEvent('download')
  await ticket.getByRole('button', { name: 'PDF’yi indir' }).click()
  const download = await downloading
  expect(download.suggestedFilename()).toBe('sinav-giris-belgesi-0001.pdf')
  const text = await pdfText(download)
  for (const part of ['Bursluluk sınavı giriş belgesi', 'Deneme Öğrenci', 'A salonu', '0001'])
    expect(text).toContain(part)
  expect(text).not.toContain('05325554433')
  await page.keyboard.press('Escape')

  // Sonuç başvurudan girilir; ad, sınav ve gün başvurudan dolar (K-567).
  await page.goto('/yonetici/finans?gorunum=burs-teklifi')
  const offers = page.getByRole('region', { name: 'Bursluluk sınavı ve burs teklifleri' })
  await offers.getByRole('button', { name: 'Sonuç gir' }).click()
  const entry = page.getByRole('dialog', { name: 'Sınav sonucu gir' })
  await entry.getByLabel('Sınava giren').selectOption({ label: 'Bursluluk başvurusu' })
  await entry.getByLabel('Bursluluk sınavı').selectOption({ label: 'Deneme Bursluluk' })
  await expect(entry.getByLabel('Sınav adı')).toHaveValue('Deneme Bursluluk')
  await entry.getByLabel('Başvuru').selectOption({ label: '0001 · Deneme Öğrenci · 5. sınıf' })
  await expect(entry.getByLabel('Sınav günü')).toHaveValue(istanbulDay(7))
  await entry.getByLabel('Puan').fill('88')
  await entry.getByRole('button', { name: 'Kaydet' }).click()
  await expect(entry).toBeHidden()
  await expect(offers.getByRole('row', { name: /Deneme Öğrenci/ })).toBeVisible()

  // Kalıcılık API'den: sonuç başvuruya bağlı; ön büro başvuruyu sonuçlu görür, taşıyamaz.
  const front = await api(school.user('onburo'))
  const listed = await front.get('/api/v1/prospects/scholarship-exams')
  const exam = (listed.body as { data: { id: string; name: string }[] }).data.find(
    (item) => item.name === 'Deneme Bursluluk',
  )
  expect(exam).toBeDefined()
  const stored = await front.get(
    `/api/v1/prospects/scholarship-exams/${exam?.id ?? ''}/applications`,
  )
  const [application] = (stored.body as { data: { resultId: string | null }[] }).data
  expect(application?.resultId).toEqual(expect.any(String))

  const frontPage = await loginAs(school.user('onburo'))
  await frontPage.goto('/onburo/adaylar?gorunum=bursluluk')
  const frontExams = frontPage.getByRole('region', { name: 'Bursluluk sınavları', exact: true })
  await expect(frontExams.getByRole('button', { name: 'Yeni sınav' })).toHaveCount(0)
  await frontExams.getByRole('button', { name: 'Deneme Bursluluk sınavını aç' }).click()
  const frontRow = frontPage
    .getByRole('region', { name: 'Başvurular · Deneme Bursluluk' })
    .getByRole('row', { name: /Deneme Öğrenci/ })
  await expect(frontRow).toContainText('Sonuç girildi')
  await expect(frontRow.getByRole('button', { name: /oturumunu değiştir/ })).toHaveCount(0)

  await frontPage.setViewportSize({ width: 390, height: 844 })
  await expectNoHorizontalOverflow(frontPage)
})
