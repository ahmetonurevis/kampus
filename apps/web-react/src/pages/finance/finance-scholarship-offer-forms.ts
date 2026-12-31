// Burs teklifi ekranının saf mantığı (DOM-FIN-168; K-562…K-564): sonuç, CSV, teklif ve karar
// formları çekirdek şemalara çevrilir; durum etiketi ve rengi, öneri metni. Kural sunucuda da
// denetlenir; burada yalnız erken uyarı verilir.
import { z } from 'zod'
import type {
  ScholarshipOfferRow,
  ScholarshipResultRow,
} from '@kampus/react-shared/use-finance-scholarship-offers.ts'
import {
  SCHOLARSHIP_DECISION_CHANNELS,
  SCHOLARSHIP_OFFER_STATUS_LABELS,
  type CreateScholarshipOfferInput,
  type DecideScholarshipOfferInput,
  type RecordScholarshipResultInput,
  type ScholarshipOfferStatus,
} from '@kampus/school-core/lib/finance-scholarship-offers.ts'
import { parseRankInput, parseScoreInput, programValueLabel } from './scholarship-forms.ts'

const required = (message: string) => z.string().trim().min(1, message)
const day = required('Günü seçin.')

// `application`: bursluluk sınavı başvurusu (DOM-KAY-047, K-567); sonuç başvuruya bağlanır.
export const SUBJECT_KINDS = ['prospect', 'student', 'external', 'application'] as const
export type SubjectKind = (typeof SUBJECT_KINDS)[number]

export const resultFormSchema = z
  .object({
    academicYear: z.string(),
    examName: z.string().trim().min(2, 'Sınav adını yazın.').max(120),
    examDate: day,
    subjectKind: z.enum(SUBJECT_KINDS),
    /** Yalnız başvuru seçicisinin süzgeci; gövdeye gitmez. */
    scholarshipExamId: z.string(),
    subjectId: z.string(),
    candidateName: z.string(),
    score: z.string(),
    rank: z.string(),
  })
  .superRefine((value, context) => {
    if (value.subjectKind !== 'external' && value.subjectId === '')
      context.addIssue({ code: 'custom', path: ['subjectId'], message: 'Kaydı seçin.' })
    if (value.subjectKind === 'external' && value.candidateName.trim().length < 2)
      context.addIssue({ code: 'custom', path: ['candidateName'], message: 'Adı yazın.' })
    if (parseScoreInput(value.score) === null)
      context.addIssue({ code: 'custom', path: ['score'], message: 'Puanı 92,5 biçiminde girin.' })
    if (value.rank.trim() !== '' && parseRankInput(value.rank) === null)
      context.addIssue({
        code: 'custom',
        path: ['rank'],
        message: 'Sırayı 1 ya da daha büyük tam sayı girin.',
      })
  })
export type ResultFormValues = z.input<typeof resultFormSchema>

export const resultDefaults = (academicYear: number): ResultFormValues => ({
  academicYear: String(academicYear),
  examName: '',
  examDate: '',
  subjectKind: 'prospect',
  scholarshipExamId: '',
  subjectId: '',
  candidateName: '',
  score: '',
  rank: '',
})

export function resultBody(values: ResultFormValues): RecordScholarshipResultInput {
  const rank = parseRankInput(values.rank)
  return {
    academicYear: Number(values.academicYear),
    examName: values.examName.trim(),
    examDate: values.examDate,
    score: parseScoreInput(values.score) ?? 0,
    ...(rank === null ? {} : { rank }),
    ...(values.subjectKind === 'external'
      ? { candidateName: values.candidateName.trim() }
      : values.subjectKind === 'application'
        ? { applicationId: values.subjectId }
        : { subject: { kind: values.subjectKind, id: values.subjectId } }),
  }
}

export const importFormSchema = z.object({
  academicYear: z.string(),
  examName: z.string().trim().min(2, 'Sınav adını yazın.').max(120),
  examDate: day,
  csv: required('CSV dosyasını seçin.'),
})
export type ImportFormValues = z.input<typeof importFormSchema>

/** Teklif formu: öneriden farklı programda gerekçe zorunludur (K-562). */
export const offerFormSchema = (suggestedProgramId: string | null) =>
  z
    .object({
      programId: required('Burs programını seçin.'),
      validUntilDate: day,
      overrideReason: z.string(),
    })
    .superRefine((value, context) => {
      if (value.programId !== suggestedProgramId && value.overrideReason.trim().length < 5)
        context.addIssue({
          code: 'custom',
          path: ['overrideReason'],
          message: 'Önerilenden farklı program için en az 5 karakter gerekçe yazın.',
        })
    })
export type OfferFormValues = z.input<ReturnType<typeof offerFormSchema>>

export function offerBody(
  values: OfferFormValues,
  resultId: string,
  suggestedProgramId: string | null,
): CreateScholarshipOfferInput {
  return {
    resultId,
    programId: values.programId,
    validUntilDate: values.validUntilDate,
    ...(values.programId === suggestedProgramId
      ? {}
      : { overrideReason: values.overrideReason.trim() }),
  }
}

/** Varsayılan geçerlilik: bugünden 14 gün sonrası (en çok 90 gün; K-563). */
export function defaultValidUntil(today: string): string {
  const date = new Date(`${today}T00:00:00.000Z`)
  date.setUTCDate(date.getUTCDate() + 14)
  return date.toISOString().slice(0, 10)
}

export const decisionFormSchema = z.object({
  decision: z.enum(['accepted', 'rejected']),
  channel: z.enum(SCHOLARSHIP_DECISION_CHANNELS),
  decidedDate: day,
})
export type DecisionFormValues = z.input<typeof decisionFormSchema>
export const decisionBody = (values: DecisionFormValues): DecideScholarshipOfferInput => values

export const OFFER_STATUS_TONES = {
  draft: 'gray',
  sent: 'purple',
  accepted: 'green',
  rejected: 'red',
  expired: 'amber',
} as const satisfies Record<ScholarshipOfferStatus, string>

export const offerStatusText = (offer: ScholarshipOfferRow | null) =>
  offer === null ? 'Teklif yok' : SCHOLARSHIP_OFFER_STATUS_LABELS[offer.status]

export const scoreText = (row: Pick<ScholarshipResultRow, 'score' | 'rank'>) =>
  `${String(row.score).replace('.', ',')}${row.rank === null ? '' : ` · ${String(row.rank)}. sıra`}`

export const suggestionText = (row: Pick<ScholarshipResultRow, 'suggestion'>) =>
  row.suggestion === null
    ? 'Öneri yok'
    : `${row.suggestion.programName} (${programValueLabel({ percentBasisPoints: row.suggestion.percentBasisPoints, amountCents: null })})`

/** Kabulden sonra atama yolu (K-563): adayda kesin kayıt, öğrencide yenileme, aynı program. */
export function awardHint(
  row: Pick<ScholarshipResultRow, 'subjectKind'>,
  offer: ScholarshipOfferRow,
) {
  return row.subjectKind === 'student'
    ? `Bursu kayıt yenilemede "${offer.program.name}" programını seçerek atayın.`
    : `Bursu kesin kayıtta "${offer.program.name}" programını seçerek atayın.`
}
