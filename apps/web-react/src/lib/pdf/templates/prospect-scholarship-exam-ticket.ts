// Bursluluk sınavı giriş belgesi (DOM-KAY-047; ON-136; K-566). Veriler başvuru listesinin
// satırından gelir, burada yeniden hesaplanmaz. Veli iletişimi ve ticari ileti izni belgeye girmez.
import type {
  ScholarshipApplicationRow,
  ScholarshipExamRow,
} from '@kampus/react-shared/use-prospect-scholarship-exams.ts'
import { dateLabel } from '@kampus/school-core/lib/format.ts'
import { SCHOLARSHIP_EXAM_BRING_ITEMS } from '@kampus/school-core/lib/prospect-scholarship-exams.ts'
import {
  applicationNumber,
  gradeLabel,
  yearLabel,
} from '../../../pages/crm/prospect-scholarship-exam-forms.ts'
import { DocumentLayout, type PdfDocument, type TextMeasurer } from '../layout.ts'
import type { TemplateOptions } from './shared.ts'

const dayText = (day: string) =>
  dateLabel(`${day}T09:00:00.000Z`, {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    weekday: 'long',
  })

export const scholarshipTicketFilename = (
  application: Pick<ScholarshipApplicationRow, 'applicationNo'>,
) => `sinav-giris-belgesi-${applicationNumber(application.applicationNo)}.pdf`

export function scholarshipTicketDocument(
  measurer: TextMeasurer,
  exam: Pick<ScholarshipExamRow, 'name' | 'academicYear'>,
  application: ScholarshipApplicationRow,
  options: TemplateOptions,
): PdfDocument {
  const session = application.session
  const doc = new DocumentLayout(measurer, {
    label: 'SINAV GİRİŞ BELGESİ',
    badge: `NO ${applicationNumber(application.applicationNo)}`,
    institution: options.institution,
    generatedAt: options.generatedAt ?? new Date(),
    reference: `bursluluk-${applicationNumber(application.applicationNo)}`,
    footerNote: 'Bursluluk sınavı ücretsizdir. Belge yalnız adı yazılı öğrenci için geçerlidir.',
  })
  doc.heading('Bursluluk sınavı giriş belgesi', exam.name)
  doc.highlight('Başvuru no', applicationNumber(application.applicationNo))
  doc.fields([
    ['Öğrenci', application.studentName ?? '—'],
    ['Sınıf düzeyi', gradeLabel(application.gradeLevel)],
    ['Sınav', exam.name],
    ['Burs eğitim yılı', yearLabel(exam.academicYear)],
    ['Gün', session === null ? '—' : dayText(session.date)],
    ['Saat', session === null ? '—' : `${session.startTime ?? ''}–${session.endTime ?? ''}`],
    ['Yer / salon', session?.location ?? '—'],
  ])
  if (session !== null && session.status === 'cancelled')
    doc.paragraph('Bu oturum iptal edildi. Yeni oturum için kurumla iletişime geçin.')
  doc.section('Getirilecekler')
  for (const item of SCHOLARSHIP_EXAM_BRING_ITEMS) doc.paragraph(`• ${item}`)
  doc.paragraph(
    'Öğrencinin sınav başlamadan en az 30 dakika önce sınav yerinde bulunması önerilir. Sınav sonucu ve burs teklifi kurum tarafından ayrıca bildirilir.',
  )
  return doc.finish()
}
