// Burs programı formunun saf mantığı (DOM-FIN-025): metin alanları çekirdek şemayla doğrulanır,
// oran yüzde, tutar ₺ olarak girilir ve gövdeye on binde birlik ve kuruş olarak çevrilir.
import { z } from 'zod'
import { money } from '@kampus/school-core/lib/format.ts'
import {
  createScholarshipProgramSchema,
  type CreateScholarshipProgramInput,
} from '@kampus/school-core/lib/finance-scholarships.ts'
import { parseAmountInput } from '@kampus/school-core/lib/payments.ts'

const shape = createScholarshipProgramSchema.shape

/** "25" ya da "12,5" → on binde birlik; geçersiz ya da aralık dışıysa `null`. */
export function parsePercentInput(text: string): number | null {
  const value = text.trim()
  if (!/^\d{1,3}(?:[.,]\d{1,2})?$/.test(value)) return null
  const points = Math.round(Number(value.replace(',', '.')) * 100)
  return points >= 1 && points <= 10_000 ? points : null
}

/** "92,5" ya da "88" → puan (en çok iki ondalık); boş ya da geçersizse `null`. */
export function parseScoreInput(text: string): number | null {
  const value = text.trim()
  if (!/^\d{1,5}(?:[.,]\d{1,2})?$/.test(value)) return null
  return Number(value.replace(',', '.'))
}

/** "3" → sıra; boş ya da geçersizse `null`. */
export function parseRankInput(text: string): number | null {
  const value = text.trim()
  return /^[1-9]\d{0,5}$/.test(value) ? Number(value) : null
}

export const programFormSchema = z
  .object({
    name: shape.name,
    conditions: shape.conditions,
    terminationConditions: shape.terminationConditions,
    durationNote: shape.durationNote,
    valueKind: z.enum(['percent', 'amount']),
    percent: z.string(),
    amount: z.string(),
    capacity: z.string().regex(/^[1-9]\d{0,4}$/, 'Burslu sayısını girin.'),
    // Bursluluk sınavı eşikleri (DOM-FIN-168): isteğe bağlı, yalnız oranlı programda.
    examMinScore: z.string(),
    examMaxRank: z.string(),
  })
  .superRefine((value, context) => {
    if (value.valueKind === 'percent' && parsePercentInput(value.percent) === null)
      context.addIssue({
        code: 'custom',
        path: ['percent'],
        message: 'Oranı 0,01 ile 100 arasında girin.',
      })
    if (value.valueKind === 'amount' && parseAmountInput(value.amount) === null)
      context.addIssue({
        code: 'custom',
        path: ['amount'],
        message: 'Tutarı 1.234,56 biçiminde girin.',
      })
    if (value.examMinScore.trim() !== '' && parseScoreInput(value.examMinScore) === null)
      context.addIssue({
        code: 'custom',
        path: ['examMinScore'],
        message: 'Puanı 92,5 biçiminde girin.',
      })
    if (value.examMaxRank.trim() !== '' && parseRankInput(value.examMaxRank) === null)
      context.addIssue({
        code: 'custom',
        path: ['examMaxRank'],
        message: 'Sırayı 1 ya da daha büyük tam sayı girin.',
      })
  })
export type ProgramFormValues = z.input<typeof programFormSchema>

export const programDefaults = (): ProgramFormValues => ({
  name: '',
  conditions: '',
  terminationConditions: '',
  durationNote: 'Bir eğitim yılı',
  valueKind: 'percent',
  percent: '',
  amount: '',
  capacity: '',
  examMinScore: '',
  examMaxRank: '',
})

export function programBody(
  values: z.output<typeof programFormSchema>,
  academicYear: number,
): CreateScholarshipProgramInput {
  const shared = {
    academicYear,
    name: values.name,
    conditions: values.conditions,
    terminationConditions: values.terminationConditions,
    durationNote: values.durationNote,
    capacity: Number(values.capacity),
  }
  if (values.valueKind === 'amount')
    return { ...shared, amountCents: parseAmountInput(values.amount) ?? 0 }
  const minScore = parseScoreInput(values.examMinScore)
  const maxRank = parseRankInput(values.examMaxRank)
  return {
    ...shared,
    percentBasisPoints: parsePercentInput(values.percent) ?? 0,
    ...(minScore === null ? {} : { examMinScore: minScore }),
    ...(maxRank === null ? {} : { examMaxRank: maxRank }),
  }
}

/** Programın miktarı: `%25` ya da `1.000,00 ₺`. */
export const programValueLabel = (program: {
  percentBasisPoints: number | null
  amountCents: number | null
}) =>
  program.amountCents === null
    ? `%${String((program.percentBasisPoints ?? 0) / 100).replace('.', ',')}`
    : money(program.amountCents)

/** Kesin kayıtta seçilebilen programlar: bildirilmiş ve kontenjanı dolmamış (DOM-FIN-025). */
export const awardablePrograms = <
  T extends { notifiedDate: string | null; awardedCount: number; capacity: number },
>(
  programs: readonly T[],
): T[] =>
  programs.filter(
    (program) => program.notifiedDate !== null && program.awardedCount < program.capacity,
  )
