import { useQuery } from '@tanstack/react-query'
import { institutionKey } from '@kampus/react-shared/query-keys.ts'
import { useActiveInstitutionId } from '@kampus/react-shared/use-active-institution.ts'
import type {
  ScholarshipOfferRow,
  ScholarshipResultRow,
} from '@kampus/react-shared/use-finance-scholarship-offers.ts'
import { useAuth } from '@/auth/use-auth.ts'
import { DocumentPdfError, type DocumentPdf } from '@/hooks/use-document-pdf.ts'
import { documentErrorMessage } from '@/lib/pdf/document-state.ts'

export type ScholarshipOfferPdfTarget = { result: ScholarshipResultRow; offer: ScholarshipOfferRow }

/**
 * Burs teklif mektubu PDF'i (DOM-FIN-168; ON-137). Veriler listedeki satırdandır, ek istek yoktur;
 * jsPDF ve şablon belge açılınca dinamik yüklenir. Anahtar teklif sürümünü içerir: gönderim ya da
 * karar sonrası mektup yeniden üretilir.
 */
export function useScholarshipOfferPdf(target: ScholarshipOfferPdfTarget, enabled: boolean) {
  const institutionId = useActiveInstitutionId()
  const { session } = useAuth()
  const institution = session?.institution.name ?? 'Kampüs'
  return useQuery<DocumentPdf, DocumentPdfError>({
    queryKey: institutionKey(
      institutionId,
      'document-pdf',
      'scholarship-offer',
      target.offer.id,
      target.offer.version,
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
          import('@/lib/pdf/templates/finance-scholarship-offer.ts'),
        ])
        const { blob, pages } = await renderPdf((measurer) =>
          template.scholarshipOfferDocument(measurer, target.result, target.offer, { institution }),
        )
        return { blob, pages, filename: template.scholarshipOfferFilename(target.offer) }
      } catch (error) {
        console.error('[kampus]', 'pdf', error)
        throw new DocumentPdfError(documentErrorMessage(error), error)
      }
    },
  })
}
