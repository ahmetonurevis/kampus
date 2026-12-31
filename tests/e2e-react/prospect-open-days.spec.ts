import { expect, test } from './support/fixtures.ts'
import { expectNoHorizontalOverflow } from './support/ui.ts'

// Tanıtım günü (DOM-KAY-046; ON-135). Kural dalları birim ve API testlerindedir
// (`tests/prospect-open-days.test.ts`, `apps/api/test/prospect-open-days.test.ts`); burada ön büro
// bugüne tek kişilik tanıtım günü açar (takvimde taslak), yayımlar, ziyaretçiyi kaydeder (kontenjan
// dolar, K-559), katılımı işaretler, ziyaretçiyi adaya dönüştürür ve aday kartında katılımı görür.

/** Bugünün İstanbul günü (`YYYY-MM-DD`). */
const istanbulToday = () => new Date(Date.now() + 3 * 3_600_000).toISOString().slice(0, 10)

test.describe('DOM-KAY-046: tanıtım günü', () => {
  test('DOM-KAY-046: ön büro tanıtım günü açar, ziyaretçiyi kaydeder, katılımı işaretler ve adaya dönüştürür', async ({
    loginAs,
    tenant,
    api,
  }) => {
    const school = await tenant({ roles: ['onburo'] })
    const page = await loginAs(school.user('onburo'))
    await page.goto('/onburo/adaylar')
    await page.getByRole('button', { name: 'Tanıtım günleri' }).click()
    const section = page.getByRole('region', { name: 'Tanıtım günleri', exact: true })
    await section.getByRole('button', { name: 'Yeni tanıtım günü' }).click()

    const form = page.getByRole('dialog', { name: 'Yeni tanıtım günü' })
    await form.getByLabel('Başlık').fill('Bahar açık kapı')
    await form.getByLabel('Yer').fill('Konferans salonu')
    await form.getByLabel('Gün', { exact: true }).fill(istanbulToday())
    await form.getByLabel('Kontenjan (kişi)').fill('1')
    await form.getByLabel('Başlangıç saati').fill('10:00')
    await form.getByLabel('Bitiş saati').fill('09:00')
    await form.getByRole('button', { name: 'Kaydet' }).click()
    await expect(form.getByText('Bitiş saati başlangıç saatinden sonra olmalı.')).toBeVisible()
    await form.getByLabel('Bitiş saati').fill('12:00')
    await form.getByRole('button', { name: 'Kaydet' }).click()
    await expect(form).toBeHidden()

    const table = section.getByRole('table', { name: 'Tanıtım günleri' })
    const row = table.getByRole('row', { name: /Bahar açık kapı/ })
    await expect(row).toContainText('Taslak')
    await expect(row).toContainText('0 / 1')
    await row.getByRole('button', { name: 'Bahar açık kapı etkinliğini yayımla' }).click()
    await expect(row).toContainText('Yayımlandı')
    await row.getByRole('button', { name: 'Bahar açık kapı kayıtlarını aç' }).click()

    const registrations = page.getByRole('region', { name: 'Kayıtlar · Bahar açık kapı' })
    await registrations.getByRole('button', { name: 'Kayıt ekle' }).click()
    const register = page.getByRole('dialog', { name: 'Tanıtım gününe kayıt' })
    await register.getByLabel('Ad soyad').fill('Deneme Ziyaretçi')
    await register.getByLabel('Telefon').fill('0532 555 44 33')
    await register.getByLabel('İlgilendiği sınıf / seviye').fill('5. sınıf')
    await expect(register.getByRole('checkbox', { name: 'SMS' })).not.toBeChecked()
    await register.getByRole('button', { name: 'Kaydet' }).click()
    await expect(register.getByText('Aydınlatma metninin gösterildiğini onaylayın.')).toBeVisible()
    await register
      .getByRole('checkbox', { name: 'Aydınlatma metni ziyaretçiye gösterildi' })
      .check()
    await register.getByRole('button', { name: 'Kaydet' }).click()
    await expect(register).toBeHidden()

    const regTable = registrations.getByRole('table', { name: 'Bahar açık kapı kayıtları' })
    const visitor = regTable.getByRole('row', { name: /Deneme Ziyaretçi/ })
    await expect(visitor).toContainText('Kayıtlı')
    await expect(row).toContainText('1 / 1')
    // Kontenjan doldu: bekleme listesi yok, yeni kayıt alınmaz (K-559).
    await expect(registrations.getByRole('button', { name: 'Kayıt ekle' })).toBeDisabled()

    await visitor.getByRole('button', { name: 'Deneme Ziyaretçi katıldı' }).click()
    await expect(visitor).toContainText('Katıldı')
    await visitor.getByRole('button', { name: 'Deneme Ziyaretçi adaya dönüştür' }).click()
    const convert = page.getByRole('dialog', { name: 'Adaya dönüştür' })
    await convert.getByLabel('Aday öğrencinin adı soyadı').fill('Deneme Aday')
    await convert.getByLabel('Kampüs').selectOption({ index: 1 })
    await convert.getByRole('button', { name: 'Aday kaydı aç' }).click()
    await expect(convert).toBeHidden()
    // Dönüşümde iletişim verisi aday kartına taşınır; satır adayın adını gösterir (K-560).
    const converted = regTable.getByRole('row', { name: /Deneme Aday/ })
    await expect(converted).toContainText('Adaya dönüştü')

    // Kalıcılık API'den: aday "Tanıtım günü" kaynağıyla açıldı, kayıt adaya bağlandı.
    const client = await api(school.user('onburo'))
    const days = await client.get('/api/v1/prospects/open-days')
    const openDay = (days.body as { data: { id: string; title: string }[] }).data.find(
      (item) => item.title === 'Bahar açık kapı',
    )
    expect(openDay).toBeDefined()
    const list = await client.get(`/api/v1/prospects/open-days/${openDay?.id ?? ''}/registrations`)
    const registration = (
      list.body as {
        data: { prospectId: string | null; kind: string; convertedAt: string | null }[]
      }
    ).data[0]
    expect(registration?.prospectId).toEqual(expect.any(String))
    expect(registration?.convertedAt).toEqual(expect.any(String))

    await page.goto(`/onburo/aday/${registration?.prospectId ?? ''}`)
    const attendance = page.getByRole('region', { name: 'Tanıtım günü katılımı' })
    await expect(attendance).toContainText('Bahar açık kapı')
    await expect(attendance).toContainText('Katıldı')
    await expect(attendance).toContainText('Aday bu katılımdan açıldı')
    await expect(page.getByText('Tanıtım günü üzerinden aday kaydı oluşturuldu')).toBeVisible()

    await page.setViewportSize({ width: 390, height: 844 })
    await expectNoHorizontalOverflow(page)
  })
})
