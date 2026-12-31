import { useQuery } from '@tanstack/react-query'
import { institutionKey } from '@kampus/react-shared/query-keys.ts'
import { useActiveInstitutionId } from '@kampus/react-shared/use-active-institution.ts'
import type {
  ScholarshipApplicationRow,
  ScholarshipExamRow,
} from '@kampus/react-shared/use-prospect-scholarship-exams.ts'
import { useAuth } from '@/auth/use-auth.ts'
import { DocumentPdfError, type DocumentPdf } from '@/hooks/use-document-pdf.ts'
import { documentErrorMessage } from '@/lib/pdf/document-state.ts'

export type ScholarshipTicketTarget = {
  exam: Pick<ScholarshipExamRow, 'name' | 'academicYear'>
  application: ScholarshipApplicationRow
}

/**
 * Bursluluk sınavı giriş belgesi PDF'i (DOM-KAY-047; ON-136). Veriler listedeki satırdandır; jsPDF
 * ve şablon belge açılınca yüklenir. Anahtar başvuru sürümünü içerir: oturum değişince belge
 * yeniden üretilir.
 */
export function useScholarshipTicketPdf(target: ScholarshipTicketTarget, enabled: boolean) {
  const institutionId = useActiveInstitutionId()
  const { session } = useAuth()
  const institution = session?.institution.name ?? 'Kampüs'
  return useQuery<DocumentPdf, DocumentPdfError>({
    queryKey: institutionKey(
      institutionId,
      'document-pdf',
      'scholarship-ticket',
      target.application.id,
      target.application.version,
    ),
    enabled: institutionId !== null && enabled,
    gcTime: 0,
    staleTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    queryFn: async () => {
      try {
        const [{ renderPdf }, template] = await Promise.all([
          import('@/lib/pdf/render.ts'),
          import('@/lib/pdf/templates/prospect-scholarship-exam-ticket.ts'),
        ])
        const { blob, pages } = await renderPdf((measurer) =>
          template.scholarshipTicketDocument(measurer, target.exam, target.application, {
            institution,
          }),
        )
        return { blob, pages, filename: template.scholarshipTicketFilename(target.application) }
      } catch (error) {
        console.error('[kampus]', 'pdf', error)
        throw new DocumentPdfError(documentErrorMessage(error), error)
      }
    },
  })
}
