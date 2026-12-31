import { z } from 'zod'

import {
  SCHOLARSHIP_DECISION_CHANNELS,
  SCHOLARSHIP_RESULT_SOURCES,
  SCHOLARSHIP_RESULT_SUBJECT_KINDS,
} from '@kampus/school-core/lib/finance-scholarship-offers.ts'

import { dataResponse, pageMetaSchema, pageQuerySchema } from './common.schemas.ts'

/** Bursluluk sınavı sonucu ve burs teklifi şemaları (DOM-FIN-168; K-562…K-564). */

const offerProgramSchema = z.object({
  id: z.string(),
  name: z.string(),
  percentBasisPoints: z.number().int().nullable().describe('Oran, on binde birlik'),
  amountCents: z.number().int().nullable().describe('Sabit tutar, kuruş'),
  conditions: z.string(),
  terminationConditions: z.string(),
  durationNote: z.string(),
})

const offerSchema = z.object({
  id: z.string(),
  status: z
    .enum(['draft', 'sent', 'accepted', 'rejected', 'expired'])
    .describe('`expired`: gönderilmiş ve son günü geçmiş (bugüne göre hesaplanır, kabul edilemez)'),
  validUntilDate: z.string().describe('Geçerlilik son günü (YYYY-MM-DD, dahil)'),
  sentDate: z.string().nullable(),
  decidedDate: z.string().nullable().describe('Kabul ya da ret günü'),
  decisionChannel: z.enum(SCHOLARSHIP_DECISION_CHANNELS).nullable(),
  suggestedProgramId: z.string().nullable().describe('Teklif anında önerilen program'),
  // kvkk: K — öneriden farklı program gerekçesi
  overrideReason: z.string().nullable(),
  version: z.number().int().describe('`If-Match` için teklif sürümü'),
  program: offerProgramSchema,
})

export const scholarshipResultSchema = z.object({
  id: z.string(),
  academicYear: z.number().int(),
  examName: z.string(),
  examDate: z.string(),
  // kvkk: K
  candidateName: z.string(),
  score: z.number(),
  rank: z.number().int().nullable(),
  subjectKind: z.enum(SCHOLARSHIP_RESULT_SUBJECT_KINDS).nullable(),
  subjectId: z.string().nullable(),
  source: z.enum(SCHOLARSHIP_RESULT_SOURCES),
  applicationId: z
    .string()
    .nullable()
    .describe('Bursluluk sınavı başvurusu (ON-136, K-567); başvurusuz sonuçta boş'),
  version: z.number().int().describe('`If-Match` için sonuç sürümü'),
  suggestion: z
    .object({
      programId: z.string(),
      programName: z.string(),
      percentBasisPoints: z.number().int(),
    })
    .nullable()
    .describe('Sonuçtan önerilen program (K-562); okumada hesaplanır'),
  hasOffers: z.boolean().describe('Arşivlenmemiş teklifi var; varsa sonuç silinmez'),
  offer: offerSchema.nullable().describe('Son teklif'),
})

export const scholarshipResultListQuery = z.strictObject({
  ...pageQuerySchema.shape,
  academicYear: z.coerce.number().int().min(2000).max(2100).optional(),
  q: z.string().trim().min(2).max(80).optional().describe('Aday ya da sınav adında arama'),
})
export const scholarshipResultListResponse = z.object({
  data: z.array(scholarshipResultSchema),
  meta: pageMetaSchema,
})
export const scholarshipResultResponse = dataResponse(scholarshipResultSchema)
export const scholarshipResultImportResponse = dataResponse(
  z.object({ imported: z.number().int().describe('Yazılan sonuç sayısı') }),
)
export const scholarshipResultArchivedResponse = dataResponse(
  z.object({ id: z.string(), archived: z.literal(true) }),
)
export const scholarshipResultParams = z.object({ resultId: z.uuid('Sonuç kimliği geçersiz.') })
export const scholarshipOfferParams = z.object({ offerId: z.uuid('Teklif kimliği geçersiz.') })
