import { z } from 'zod'

import { csvTable, type CsvColumn } from './delimited-input.ts'
import { daySchema } from './domain.ts'
import { DomainError } from './errors.ts'
import { scholarshipRankSchema, scholarshipScoreSchema } from './finance-scholarships.ts'

/**
 * Bursluluk sınavı sonucu ve burs teklifi (docs/domain/finans.md DOM-FIN-168; ON-137; K-562…K-564).
 * Sonuç yönetici tarafından elle ya da CSV'den girilir; ON-136 başvurusuna elle girişte
 * `applicationId`, CSV'de başvuru numarasıyla bağlanır (DOM-KAY-047, K-567). Öneri, sonucun eğitim yılındaki bildirilmiş, kontenjanı dolmamış ve sınav eşiği
 * tutan oranlı programların en yüksek oranlısıdır (K-562). Teklif bir programa bağlıdır; burs
 * ataması kabulden sonra mevcut yoldan (kesin kayıt ya da yenileme) aynı programla yapılır, burs
 * indirim tavanına girmez (DOM-FIN-021, DOM-FIN-025; K-563). Süresi dolan teklif kabul edilemez;
 * "süresi doldu" saklanmaz, bugüne göre hesaplanır.
 */

export const SCHOLARSHIP_RESULT_SUBJECT_KINDS = ['prospect', 'student'] as const
export type ScholarshipResultSubjectKind = (typeof SCHOLARSHIP_RESULT_SUBJECT_KINDS)[number]
/** Sonucun giriş yolu; başvuru bağı (ON-136) ayrı alandır (`applicationId`), kaynak değildir. */
export const SCHOLARSHIP_RESULT_SOURCES = ['manual', 'csv'] as const
export type ScholarshipResultSource = (typeof SCHOLARSHIP_RESULT_SOURCES)[number]

export const SCHOLARSHIP_OFFER_STATUSES = ['draft', 'sent', 'accepted', 'rejected'] as const
export type ScholarshipOfferStoredStatus = (typeof SCHOLARSHIP_OFFER_STATUSES)[number]
/** Ekrandaki durum: gönderilmiş ve son günü geçmiş teklif `expired` sayılır. */
export type ScholarshipOfferStatus = ScholarshipOfferStoredStatus | 'expired'
export const SCHOLARSHIP_OFFER_STATUS_LABELS = {
  draft: 'Taslak',
  sent: 'Gönderildi',
  accepted: 'Kabul edildi',
  rejected: 'Reddedildi',
  expired: 'Süresi doldu',
} as const satisfies Record<ScholarshipOfferStatus, string>

/** Veli ya da adayın kararını bildirdiği kanal; yönetici onun adına kaydeder (K-564). */
export const SCHOLARSHIP_DECISION_CHANNELS = ['in_person', 'phone', 'email', 'written'] as const
export type ScholarshipDecisionChannel = (typeof SCHOLARSHIP_DECISION_CHANNELS)[number]
export const SCHOLARSHIP_DECISION_CHANNEL_LABELS = {
  in_person: 'Kurumda şahsen',
  phone: 'Telefon',
  email: 'E-posta',
  written: 'Yazılı (dilekçe)',
} as const satisfies Record<ScholarshipDecisionChannel, string>

/** Teklifin geçerlilik süresi en çok 90 gündür (K-563). */
export const SCHOLARSHIP_OFFER_MAX_DAYS = 90
export const SCHOLARSHIP_RESULT_IMPORT_MAX_ROWS = 2000
const IMPORT_MAX_CHARS = 200_000

const examFields = {
  academicYear: z.number('Eğitim yılını seçin.').int().min(2000).max(2100),
  examName: z
    .string('Sınav adını yazın.')
    .trim()
    .min(2, 'Sınav adını yazın.')
    .max(120, 'En fazla 120 karakter girebilirsiniz.'),
  examDate: daySchema,
}
// kvkk: K — sınava giren adayın adı
const candidateNameSchema = z
  .string('Adayın adını yazın.')
  .trim()
  .min(2, 'Adayın adını yazın.')
  .max(120, 'En fazla 120 karakter girebilirsiniz.')

export const recordScholarshipResultSchema = z
  .strictObject({
    ...examFields,
    score: scholarshipScoreSchema,
    rank: scholarshipRankSchema.optional(),
    /** Kurumdaki aday ya da öğrenci; verilirse ad kayıttan alınır. */
    subject: z
      .strictObject({
        kind: z.enum(SCHOLARSHIP_RESULT_SUBJECT_KINDS, 'Aday ya da öğrenci seçin.'),
        id: z.string().trim().min(1, 'Aday ya da öğrenci seçin.').max(120),
      })
      .optional(),
    candidateName: candidateNameSchema.optional(),
    /** Bursluluk sınavı başvurusu (ON-136, K-567); verilirse ad ve aday bağı başvurudan alınır. */
    applicationId: z.uuid('Başvuruyu seçin.').optional(),
  })
  .refine(
    (data) =>
      [data.subject, data.candidateName, data.applicationId].filter((value) => value !== undefined)
        .length === 1,
    {
      message: 'Başvuru, aday ya da öğrenci seçin veya sınava girenin adını yazın.',
      path: ['candidateName'],
    },
  )
export type RecordScholarshipResultInput = z.input<typeof recordScholarshipResultSchema>

export const importScholarshipResultsSchema = z.strictObject({
  ...examFields,
  // kvkk: K — satırlar aday adı taşır; içerik loglanmaz, denetime yazılmaz.
  csv: z
    .string()
    .min(1, 'Dosya içeriği boş.')
    .max(IMPORT_MAX_CHARS, 'Dosya çok büyük. En çok 2.000 satır aktarılabilir.'),
})

export const SCHOLARSHIP_RESULT_IMPORT_COLUMNS = {
  candidateName: { aliases: ['ad soyad', 'ad', 'adı soyadı', 'aday'], required: true },
  score: { aliases: ['puan'], required: true },
  rank: { aliases: ['sıra', 'sıralama'], required: false },
  /** Başvuru numarası (ON-136, K-567); doluysa ad başvurudan gelir, ad hücresi boş olabilir. */
  applicationNo: { aliases: ['başvuru no', 'başvuru numarası'], required: false },
} as const satisfies Record<string, CsvColumn>

/** İndirilebilir örnek dosya (`;` ayraçlı, Excel Türkçe yerelinde açılır). */
export const SCHOLARSHIP_RESULT_IMPORT_SAMPLE = [
  'ad soyad;puan;sıra;başvuru no',
  'Alara Güven;92,5;1;',
  'Can Demir;88;2;',
  ';85;3;12',
].join('\n')

export interface ParsedScholarshipResult {
  line: number
  /** Başvuru numaralı satırda boş olabilir (`null`); ad başvurudan gelir. */
  candidateName: string | null
  score: number
  rank: number | null
  applicationNo: number | null
}

const lineError = (line: number, message: string) =>
  new DomainError('scholarship_result_csv_invalid', `CSV ${String(line)}. satır: ${message}`, {
    path: ['csv'],
  })

/**
 * CSV satırlarını sonuçlara çevirir; tek hatalı satırda hiçbir sonuç yazılmaz. Puan Türkçe ondalık
 * virgülüyle de yazılabilir ("92,5").
 */
export function parseScholarshipResultsCsv(raw: string): ParsedScholarshipResult[] {
  return csvTable(raw, SCHOLARSHIP_RESULT_IMPORT_COLUMNS, SCHOLARSHIP_RESULT_IMPORT_MAX_ROWS).map(
    ({ line, values, extraCells }) => {
      if (extraCells) throw lineError(line, 'Satırda başlıktan fazla dolu hücre var.')
      const noText = values.applicationNo.replace(/\s/g, '')
      if (noText !== '' && !/^[1-9]\d{0,8}$/.test(noText))
        throw lineError(line, 'Başvuru no pozitif tam sayı olmalı.')
      const applicationNo = noText === '' ? null : Number(noText)
      const name =
        applicationNo !== null && values.candidateName === ''
          ? null
          : candidateNameSchema.safeParse(values.candidateName)
      if (name !== null && !name.success)
        throw lineError(line, name.error.issues[0]?.message ?? 'Ad geçersiz.')
      const candidateName = name === null ? null : name.data
      const scoreText = values.score.replace(/\s/g, '').replace(',', '.')
      const score = scholarshipScoreSchema.safeParse(
        /^\d+(\.\d+)?$/.test(scoreText) ? Number(scoreText) : Number.NaN,
      )
      if (!score.success) throw lineError(line, 'Puan geçerli bir sayı olmalı (ör. 92,5).')
      const rankText = values.rank.replace(/\s/g, '')
      const row = { line, candidateName, score: score.data, applicationNo }
      if (rankText === '') return { ...row, rank: null }
      const rank = scholarshipRankSchema.safeParse(
        /^\d+$/.test(rankText) ? Number(rankText) : Number.NaN,
      )
      if (!rank.success) throw lineError(line, 'Sıralama 1 ya da daha büyük tam sayı olmalı.')
      return { ...row, rank: rank.data }
    },
  )
}

/** Öneride değerlendirilen program bilgisi (depodan, kontenjan kullanımıyla). */
export interface ScholarshipOfferProgram {
  id: string
  name: string
  academicYear: number
  percentBasisPoints: number | null
  notifiedDate: string | null
  capacity: number
  awardedCount: number
  examMinScore: number | null
  examMaxRank: number | null
}

/**
 * Sonuçtan burs programı önerisi (K-562): sonucun eğitim yılında, bildirilmiş, kontenjanı dolmamış,
 * en az bir sınav eşiği olan ve bütün eşiklerini tutan oranlı programların en yüksek oranlısı;
 * eşitlikte ad sırası. Sıralaması girilmemiş sonuç sıra eşikli programı tutmaz. Yoksa `null`.
 */
export function suggestScholarshipProgram(
  result: { academicYear: number; score: number; rank: number | null },
  programs: readonly ScholarshipOfferProgram[],
): ScholarshipOfferProgram | null {
  const eligible = programs.filter(
    (program) =>
      program.academicYear === result.academicYear &&
      program.notifiedDate !== null &&
      program.percentBasisPoints !== null &&
      program.awardedCount < program.capacity &&
      (program.examMinScore !== null || program.examMaxRank !== null) &&
      (program.examMinScore === null || result.score >= program.examMinScore) &&
      (program.examMaxRank === null ||
        (result.rank !== null && result.rank <= program.examMaxRank)),
  )
  eligible.sort(
    (a, b) =>
      (b.percentBasisPoints ?? 0) - (a.percentBasisPoints ?? 0) ||
      a.name.localeCompare(b.name, 'tr'),
  )
  return eligible[0] ?? null
}

// kvkk: K — öneriden farklı program seçiminin gerekçesi; serbest metin, loglanmaz.
const overrideReasonSchema = z
  .string()
  .trim()
  .min(5, 'Gerekçe en az 5 karakter olmalı.')
  .max(500, 'En fazla 500 karakter girebilirsiniz.')

export const createScholarshipOfferSchema = z.strictObject({
  resultId: z.uuid('Sınav sonucu seçin.'),
  programId: z.uuid('Burs programı seçin.'),
  validUntilDate: daySchema,
  overrideReason: overrideReasonSchema.optional(),
})
export type CreateScholarshipOfferInput = z.input<typeof createScholarshipOfferSchema>

export const decideScholarshipOfferSchema = z.strictObject({
  decision: z.enum(['accepted', 'rejected'], 'Kabul ya da ret seçin.'),
  channel: z.enum(SCHOLARSHIP_DECISION_CHANNELS, 'Kararın nasıl bildirildiğini seçin.'),
  decidedDate: daySchema,
})
export type DecideScholarshipOfferInput = z.input<typeof decideScholarshipOfferSchema>

export interface ScholarshipOfferState {
  status: ScholarshipOfferStoredStatus
  validUntilDate: string
  sentDate: string | null
}

/** Saklanan durum ve bugünden ekrandaki durum; yalnız gönderilmiş teklifin süresi dolar. */
export function scholarshipOfferStatus(
  offer: Pick<ScholarshipOfferState, 'status' | 'validUntilDate'>,
  today: string,
): ScholarshipOfferStatus {
  return offer.status === 'sent' && today > offer.validUntilDate ? 'expired' : offer.status
}

/** Sonucu bağlayan açık teklif: taslak, süresi sürmekte olan gönderilmiş ya da kabul edilmiş. */
export const isOpenScholarshipOffer = (
  offer: Pick<ScholarshipOfferState, 'status' | 'validUntilDate'>,
  today: string,
) => ['draft', 'sent', 'accepted'].includes(scholarshipOfferStatus(offer, today))

function addDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00.000Z`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

function requireValidUntil(validUntilDate: string, today: string) {
  if (validUntilDate < today)
    throw new DomainError(
      'scholarship_offer_valid_until_past',
      'Geçerlilik son günü bugünden önce olamaz.',
      { path: ['validUntilDate'] },
    )
  if (validUntilDate > addDays(today, SCHOLARSHIP_OFFER_MAX_DAYS))
    throw new DomainError(
      'scholarship_offer_valid_until_far',
      `Geçerlilik süresi en çok ${String(SCHOLARSHIP_OFFER_MAX_DAYS)} gün olabilir.`,
      { path: ['validUntilDate'] },
    )
}

/**
 * Teklif oluşturma (K-562, K-563): program sonucun eğitim yılının ve bildirilmiş olmalı; öneriden
 * farklı program (ya da önerisiz sonuç) gerekçe ister; sonucun açık teklifi varsa ikincisi
 * açılmaz. Kontenjan burada ayrılmaz, atamada sayılır.
 */
export function planScholarshipOfferCreate(
  input: unknown,
  context: {
    result: { academicYear: number }
    program: ScholarshipOfferProgram | null
    suggestedProgramId: string | null
    hasOpenOffer: boolean
    today: string
  },
) {
  const data = createScholarshipOfferSchema.parse(input)
  const { program } = context
  if (program === null || program.academicYear !== context.result.academicYear)
    throw new DomainError(
      'scholarship_program_not_found',
      'Sonucun eğitim yılında bu burs programı bulunamadı.',
      { kind: 'not_found', path: ['programId'] },
    )
  if (program.notifiedDate === null)
    throw new DomainError(
      'scholarship_program_not_notified',
      'İl millî eğitim müdürlüğüne bildirilmemiş burs programı kullanılamaz.',
      { path: ['programId'] },
    )
  requireValidUntil(data.validUntilDate, context.today)
  const overridden = program.id !== context.suggestedProgramId
  if (overridden && data.overrideReason === undefined)
    throw new DomainError(
      'scholarship_offer_reason_required',
      'Önerilen programdan farklı bir program için gerekçe yazın.',
      { path: ['overrideReason'] },
    )
  if (context.hasOpenOffer)
    throw new DomainError('scholarship_offer_exists', 'Bu sonucun açık bir burs teklifi var.', {
      kind: 'conflict',
    })
  return {
    programId: program.id,
    suggestedProgramId: context.suggestedProgramId,
    validUntilDate: data.validUntilDate,
    overrideReason: overridden ? (data.overrideReason ?? null) : null,
  }
}

/** Taslak gönderilir; son günü geçmiş taslak gönderilmez. Gönderim günü bugündür. */
export function planScholarshipOfferSend(offer: ScholarshipOfferState, today: string) {
  if (offer.status !== 'draft')
    throw new DomainError('scholarship_offer_not_draft', 'Yalnız taslak teklif gönderilir.', {
      kind: 'conflict',
    })
  if (offer.validUntilDate < today)
    throw new DomainError(
      'scholarship_offer_valid_until_past',
      'Teklifin son günü geçmiş; taslağı silip yeni teklif oluşturun.',
    )
  return { sentDate: today }
}

/**
 * Veli ya da adayın kararı (K-564): yalnız gönderilmiş ve süresi dolmamış teklifte, bugüne göre;
 * geçmiş tarihli kayıt süresi dolmuş teklifi açmaz. Karar günü gönderim gününden önce ve bugünden
 * sonra olamaz.
 */
export function planScholarshipOfferDecision(
  offer: ScholarshipOfferState,
  input: unknown,
  today: string,
) {
  const data = decideScholarshipOfferSchema.parse(input)
  const status = scholarshipOfferStatus(offer, today)
  if (status === 'expired')
    throw new DomainError(
      'scholarship_offer_expired',
      'Teklifin süresi doldu; kabul ya da ret kaydedilemez.',
    )
  if (status !== 'sent')
    throw new DomainError(
      'scholarship_offer_not_sent',
      status === 'draft' ? 'Teklif henüz gönderilmedi.' : 'Bu teklif için karar zaten kayıtlı.',
      { kind: 'conflict' },
    )
  if (data.decidedDate > today || (offer.sentDate !== null && data.decidedDate < offer.sentDate))
    throw new DomainError(
      'scholarship_offer_decided_date_invalid',
      'Karar günü gönderim gününden önce ya da bugünden sonra olamaz.',
      { path: ['decidedDate'] },
    )
  return data
}

/** Yalnız taslak silinir (arşivlenir); gönderilmiş teklif kararla kapanır. */
export function planScholarshipOfferArchive(offer: Pick<ScholarshipOfferState, 'status'>) {
  if (offer.status !== 'draft')
    throw new DomainError('scholarship_offer_not_draft', 'Yalnız taslak teklif silinir.', {
      kind: 'conflict',
    })
}

/** Teklifi olan sonuç silinmez; önce taslak teklif silinir. */
export function planScholarshipResultArchive(offerCount: number) {
  if (offerCount > 0)
    throw new DomainError(
      'scholarship_result_has_offer',
      'Burs teklifi yapılmış sınav sonucu silinemez.',
      { kind: 'conflict' },
    )
}
