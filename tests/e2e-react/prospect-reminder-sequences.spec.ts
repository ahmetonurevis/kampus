import { expect, test } from './support/fixtures.ts'
import { expectNoHorizontalOverflow } from './support/ui.ts'

// Aday hatırlatma dizisi (DOM-KAY-048, DOM-ILT-022; ON-138). Kural dalları birim ve API
// testlerindedir (`tests/prospect-reminders.test.ts`, `apps/api/test/prospect-reminders.test.ts`);
// burada ön büro "İletişime geçildi" aşamasına bir hizmet ve bir ticari adımlı dizi açar, adayı o
// aşamaya taşır, aday kartında hizmet adımının planlandığını ve izinsiz ticari adımın nedeniyle
// atlandığını görür, planlanmış adımı iptal eder.

test.describe('DOM-KAY-048: aday hatırlatma dizisi', () => {
  test('DOM-KAY-048: ön büro dizi açar; aşama değişince adım planlanır, izinsiz ticari adım atlanır, adım iptal edilir', async ({
    loginAs,
    tenant,
    api,
  }) => {
    const school = await tenant({
      roles: ['onburo'],
      records: [
        {
          collection: 'prospects',
          data: {
            id: 'e2e-pr-reminder',
            name: 'Hatırlatma Aday',
            phone: '05550300777',
            email: 'e2e-pr-reminder@kampus.example',
            guardianName: 'Hatırlatma Veli',
            branchId: 'b1',
            interest: '7. Sınıf · Ortaokul',
            source: 'Web sitesi',
            stage: 'Yeni aday',
            studentId: null,
            createdAt: new Date().toISOString(),
            trialAt: null,
            notes: [],
          },
        },
      ],
    })
    const page = await loginAs(school.user('onburo'))
    await page.goto('/onburo/adaylar')
    await page.getByRole('button', { name: 'Hatırlatma dizileri' }).click()
    const section = page.getByRole('region', { name: 'Hatırlatma dizileri', exact: true })
    await section.getByRole('button', { name: 'Yeni dizi' }).click()

    const form = page.getByRole('dialog', { name: 'Yeni hatırlatma dizisi' })
    await form.getByLabel('Dizi adı').fill('İlk arama sonrası')
    await form.getByLabel('Tetikleyici').selectOption('stage_entered')
    await form.getByLabel('Aşama').selectOption('İletişime geçildi')
    const first = form.getByRole('listitem', { name: 'Adım 1' })
    await first.getByLabel('İleti metni').fill('Merhaba {veli}, görüşelim.')
    await form.getByRole('button', { name: 'Kaydet' }).click()
    await expect(form.getByText(/Tanınmayan değişken: \{veli\}/)).toBeVisible()
    await first
      .getByLabel('İleti metni')
      .fill('Merhaba {aday}, {kurum} olarak aradığımız için teşekkürler.')
    await form.getByRole('button', { name: 'Adım ekle' }).click()
    const second = form.getByRole('listitem', { name: 'Adım 2' })
    await second.getByLabel('İleti türü').selectOption('commercial')
    await second.getByLabel('İleti metni').fill('Merhaba {aday}, erken kayıt indirimi sürüyor.')
    await form.getByRole('button', { name: 'Kaydet' }).click()
    await expect(form).toBeHidden()

    const table = section.getByRole('table', { name: 'Hatırlatma dizileri' })
    const row = table.getByRole('row', { name: /İlk arama sonrası/ })
    await expect(row).toContainText('2 adım (1 ticari)')
    await expect(row).toContainText('Açık')

    await page.goto('/onburo/aday/e2e-pr-reminder')
    await page.getByLabel('Kayıt aşaması').selectOption('İletişime geçildi')
    await page.getByRole('button', { name: 'Aşamayı güncelle' }).click()
    const timeline = page.getByRole('region', { name: 'Hatırlatmalar' })
    const service = timeline.getByRole('listitem', { name: 'İlk arama sonrası, adım 1' })
    const commercial = timeline.getByRole('listitem', { name: 'İlk arama sonrası, adım 2' })
    await expect(service).toContainText('Planlandı')
    await expect(service).toContainText('Merhaba Hatırlatma,')
    // Aday ticari ileti izni vermedi: adım planlanmaz, nedeniyle görünür (DOM-ILT-022).
    await expect(commercial).toContainText('Atlandı')
    await expect(commercial).toContainText('Bu kanalda ticari ileti izni yok')

    await service.getByRole('button', { name: 'İlk arama sonrası, adım 1 iptal et' }).click()
    await expect(service).toContainText('İptal edildi')
    await expect(service.getByRole('button')).toHaveCount(0)

    // Kalıcılık API'den.
    const client = await api(school.user('onburo'))
    const stored = await client.get('/api/v1/prospects/e2e-pr-reminder/reminders')
    const statuses = (stored.body as { data: { stepIndex: number; status: string }[] }).data.map(
      (item) => [item.stepIndex, item.status],
    )
    expect(statuses).toEqual([
      [0, 'cancelled'],
      [1, 'skipped'],
    ])

    await page.setViewportSize({ width: 390, height: 844 })
    await expectNoHorizontalOverflow(page)
  })
})
