// Burs teklif mektubu (DOM-FIN-168; ON-137; K-562…K-564). Veriler sonuç listesinin satırından
// gelir, burada yeniden hesaplanmaz. Gerekçe (öneriden farklı program) iç kayıttır, mektuba girmez.
// Mektup örnek metindir; burs belgesinin biçimi ve bildirim yükümlülüğü doğrulanmalıdır (H-125).
import type {
  ScholarshipOfferRow,
  ScholarshipResultRow,
} from '@kampus/react-shared/use-finance-scholarship-offers.ts'
import { SCHOLARSHIP_OFFER_STATUS_LABELS } from '@kampus/school-core/lib/finance-scholarship-offers.ts'
import { dateLabel, money } from '@kampus/school-core/lib/format.ts'
import { DocumentLayout, type PdfDocument, type TextMeasurer } from '../layout.ts'
import type { TemplateOptions } from './shared.ts'

const dayText = (day: string) => dateLabel(`${day}T09:00:00.000Z`, { year: 'numeric' })
const scoreText = (score: number) => String(score).replace('.', ',')

/** Programın burs miktarı: "%50 (öğrenim ücretinin)" ya da "12.000,00 ₺". */
export function offerValueText(program: ScholarshipOfferRow['program']): string {
  return program.amountCents === null
    ? `%${String((program.percentBasisPoints ?? 0) / 100).replace('.', ',')} (ilan edilen öğrenim ücreti üzerinden)`
    : money(program.amountCents)
}

export const scholarshipOfferFilename = (offer: Pick<ScholarshipOfferRow, 'id'>) =>
  `burs-teklifi-${offer.id.slice(0, 8)}.pdf`

export function scholarshipOfferDocument(
  measurer: TextMeasurer,
  result: ScholarshipResultRow,
  offer: ScholarshipOfferRow,
  options: TemplateOptions,
): PdfDocument {
  const draft = offer.status === 'draft'
  const doc = new DocumentLayout(measurer, {
    label: 'BURS TEKLİFİ',
    badge: draft ? 'TASLAK' : SCHOLARSHIP_OFFER_STATUS_LABELS[offer.status].toLocaleUpperCase('tr'),
    institution: options.institution,
    generatedAt: options.generatedAt ?? new Date(),
    reference: `burs-teklif-${offer.id.slice(0, 8)}`,
    footerNote:
      'Burs, kesin kayıtta ya da kayıt yenilemede bu programdan atanır; indirim tavanına dahil değildir.',
  })
  doc.heading('Burs teklif mektubu', offer.program.name)
  doc.fields([
    ['Aday', result.candidateName],
    ['Sınav', `${result.examName} · ${dayText(result.examDate)}`],
    [
      'Sonuç',
      result.rank === null
        ? `${scoreText(result.score)} puan`
        : `${scoreText(result.score)} puan · ${String(result.rank)}. sıra`,
    ],
    ['Eğitim yılı', `${String(result.academicYear)}–${String(result.academicYear + 1)}`],
    ['Burs programı', offer.program.name],
    ['Burs', offerValueText(offer.program)],
    ['Süre', offer.program.durationNote],
    ['Geçerlilik son günü', dayText(offer.validUntilDate)],
  ])
  doc.paragraph(
    `Sayın veli/aday, ${result.examName} sonucunuza göre kurumumuz ${offer.program.name} kapsamında yukarıdaki bursu teklif eder. Teklif ${dayText(offer.validUntilDate)} gününe kadar geçerlidir; bu günden sonra kabul edilemez.`,
  )
  doc.paragraph(
    'Kabulünüzü kuruma şahsen, telefonla, e-postayla ya da yazılı olarak bildirebilirsiniz. Burs, kesin kayıtta (kayıtlı öğrencide kayıt yenilemede) uygulanır; bursluya burs belgeleri dışında maddi yükümlülük doğuran belge (senet, taahhüt) düzenlenmez.',
  )
  doc.section('Burs şartları')
  doc.paragraph(offer.program.conditions)
  doc.section('Kesilme koşulları')
  doc.paragraph(offer.program.terminationConditions)
  doc.signatures('Kurum yetkilisi', 'Kabul eden (veli / aday)', true)
  return doc.finish()
}
