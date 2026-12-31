import { z } from 'zod'

import type { Role } from '../modules/navigation.ts'
import { DomainError } from './errors.ts'
import type { ScholarshipOfferStoredStatus } from './finance-scholarship-offers.ts'
import { dateLabel, dayKey, timeLabel } from './format.ts'
import { DEFAULT_QUIET_END, DEFAULT_QUIET_START, isQuietNow } from './notification-preferences.ts'
import type { NotificationCategory } from './notification-type.ts'
import { OPEN_PROSPECT_STAGES, hasMarketingConsent, type MarketingChannel } from './prospects.ts'

/**
 * Aday iletişim otomasyonu (docs/domain/kayit-ve-crm.md DOM-KAY-048; ON-138; K-568…K-570).
 * Kurum hatırlatma dizisi tanımlar: tetikleyici (aday açık bir aşamaya girdi, tanışma görüşmesi
 * yapıldı, gönderilmiş burs teklifinin son gününe N gün kaldı) ve sıralı adımlar (gecikme, kanal,
 * hizmet/ticari türü, metin şablonu). Fonksiyonlar saftır: kayıtları servis yükler, saat `now` ile
 * dışarıdan gelir.
 *
 * - Tetikleyici olunca dizinin her adımı planlanmış gönderim olarak yazılır; aynı tetikleyici
 *   (aynı dizi, aynı olay anahtarı, aynı adım) ikinci kez plan üretmez.
 * - Ticari adım yalnız o kanalda ticari ileti izni olan adaya planlanır; izin ya da kanalın
 *   iletişim bilgisi yoksa adım "atlandı" olarak nedeniyle yazılır (DOM-ILT-022, DOM-KAY-004).
 *   Gönderim anında izin yeniden denetlenir: geri alınan izin bekleyen ticari adımı atlatır.
 * - Aday aşama değiştirirse aşama ve görüşme adımları, görüşme değişirse görüşme adımları, teklif
 *   kabul/ret edilir ya da süresi dolarsa teklif adımları, aday kayda dönüşür, vazgeçer ya da
 *   silinirse bütün bekleyen adımlar iptal olur. Kapalı ya da silinen dizinin bekleyen adımı da.
 * - Adım anı sessiz saate (DOM-ILT-021 varsayılanı 21:00–08:00, Europe/Istanbul) düşerse sessiz
 *   saatin bitişine kayar; geçmişe düşen adım şimdiye çekilir.
 * - Dizi tanımından önce gerçekleşmiş olaya (dizi açılmadan planlanmış görüşme, gönderilmiş teklif)
 *   geriye dönük plan yapılmaz (K-569).
 */

/** Diziyi tanımlayan ve adımı iptal eden roller (aday yetkisiyle aynı; K-568). */
export const REMINDER_ROLES = ['yonetici', 'onburo'] as const satisfies readonly Role[]

export const REMINDER_TRIGGER_KINDS = ['stage_entered', 'meeting_held', 'offer_deadline'] as const
export type ReminderTriggerKind = (typeof REMINDER_TRIGGER_KINDS)[number]
export const REMINDER_TRIGGER_LABELS = {
  stage_entered: 'Aday aşamaya girdi',
  meeting_held: 'Tanışma görüşmesi yapıldı',
  offer_deadline: 'Burs teklifinin son gününe kalan süre',
} as const satisfies Record<ReminderTriggerKind, string>

/** Tetikleyici olabilen aşamalar: açık aşamalar; kapalı adaya ileti planlanmaz. */
export const REMINDER_STAGES = OPEN_PROSPECT_STAGES
export type ReminderStage = (typeof REMINDER_STAGES)[number]

export const REMINDER_CHANNELS = ['sms', 'email'] as const satisfies readonly MarketingChannel[]
export type ReminderChannel = (typeof REMINDER_CHANNELS)[number]
export const REMINDER_CHANNEL_LABELS = {
  sms: 'SMS',
  email: 'E-posta',
} as const satisfies Record<ReminderChannel, string>

export const REMINDER_CATEGORIES = [
  'service',
  'commercial',
] as const satisfies readonly NotificationCategory[]
export type ReminderCategory = (typeof REMINDER_CATEGORIES)[number]
export const REMINDER_CATEGORY_LABELS = {
  service: 'Hizmet iletisi',
  commercial: 'Ticari ileti',
} as const satisfies Record<ReminderCategory, string>

export const REMINDER_STATUSES = ['scheduled', 'sent', 'skipped', 'cancelled'] as const
export type ReminderStatus = (typeof REMINDER_STATUSES)[number]
export const REMINDER_STATUS_LABELS = {
  scheduled: 'Planlandı',
  sent: 'Gönderildi',
  skipped: 'Atlandı',
  cancelled: 'İptal edildi',
} as const satisfies Record<ReminderStatus, string>

export const REMINDER_SKIP_REASONS = [
  'no_marketing_consent',
  'contact_missing',
  'after_deadline',
] as const
export type ReminderSkipReason = (typeof REMINDER_SKIP_REASONS)[number]
export const REMINDER_SKIP_REASON_LABELS = {
  no_marketing_consent: 'Bu kanalda ticari ileti izni yok',
  contact_missing: 'Kanalın iletişim bilgisi yok',
  after_deadline: 'Teklifin son gününden sonraya düşüyor',
} as const satisfies Record<ReminderSkipReason, string>

export const REMINDER_CANCEL_REASONS = [
  'stage_changed',
  'meeting_changed',
  'offer_closed',
  'prospect_closed',
  'sequence_inactive',
  'sequence_changed',
  'manual',
] as const
export type ReminderCancelReason = (typeof REMINDER_CANCEL_REASONS)[number]
export const REMINDER_CANCEL_REASON_LABELS = {
  stage_changed: 'Adayın aşaması değişti',
  meeting_changed: 'Görüşme değişti ya da kalktı',
  offer_closed: 'Teklif kabul ya da ret edildi veya süresi doldu',
  prospect_closed: 'Aday kayda dönüştü, vazgeçti ya da silindi',
  sequence_inactive: 'Dizi kapatıldı',
  sequence_changed: 'Dizinin tetikleyicisi değişti',
  manual: 'Elle iptal edildi',
} as const satisfies Record<ReminderCancelReason, string>

export const REMINDER_NAME_MAX = 80
export const REMINDER_STEP_LIMIT = 5
/** SMS'te üç parçayı geçmeyen uzunluk. */
export const REMINDER_TEMPLATE_MAX = 480
export const REMINDER_DELAY_DAYS_MAX = 60
export const REMINDER_OFFER_DAYS_MAX = 30
/** Gün bazlı tetikleyicinin (teklifin son gününe N gün) saati, Europe/Istanbul. */
export const REMINDER_DAY_HOUR = 10

/** Şablon değişkenleri; başka `{…}` reddedilir. */
export const REMINDER_PLACEHOLDERS = {
  aday: 'adayın ilk adı',
  kurum: 'kurumun adı',
  tarih: 'aşamaya giriş günü, görüşme anı ya da teklifin son günü',
} as const
type Placeholder = keyof typeof REMINDER_PLACEHOLDERS
const PLACEHOLDER = /\{([^{}]*)\}/g
const PLACEHOLDER_LIST = Object.keys(REMINDER_PLACEHOLDERS)
  .map((name) => `{${name}}`)
  .join(', ')
const isPlaceholder = (name: string): name is Placeholder =>
  Object.hasOwn(REMINDER_PLACEHOLDERS, name)

// --- Şemalar ------------------------------------------------------------------------------

const count = (label: string, max: number, min = 0) =>
  z
    .number(`${label} girin.`)
    .int(`${label} tam sayı olmalı.`)
    .min(min, `${label} en az ${String(min)} olabilir.`)
    .max(max, `${label} en çok ${String(max)} olabilir.`)

export const reminderTemplateSchema = z
  .string('İleti metnini yazın.')
  .trim()
  .min(10, 'İleti metni en az 10 karakter olmalı.')
  .max(REMINDER_TEMPLATE_MAX, `En fazla ${String(REMINDER_TEMPLATE_MAX)} karakter girebilirsiniz.`)
  .superRefine((value, context) => {
    for (const [, name = ''] of value.matchAll(PLACEHOLDER))
      if (!isPlaceholder(name))
        context.addIssue({
          code: 'custom',
          message: `Tanınmayan değişken: {${name}}. Kullanılabilenler: ${PLACEHOLDER_LIST}.`,
        })
  })

export const reminderStepSchema = z.strictObject({
  delayDays: count('Gün', REMINDER_DELAY_DAYS_MAX),
  delayHours: count('Saat', 23),
  channel: z.enum(REMINDER_CHANNELS, 'Kanalı seçin.'),
  category: z.enum(REMINDER_CATEGORIES, 'İleti türünü seçin.'),
  template: reminderTemplateSchema,
})
export type ReminderStep = z.output<typeof reminderStepSchema>

export const reminderTriggerSchema = z.discriminatedUnion(
  'kind',
  [
    z.strictObject({
      kind: z.literal('stage_entered'),
      stage: z.enum(REMINDER_STAGES, 'Aşamayı seçin.'),
    }),
    z.strictObject({ kind: z.literal('meeting_held') }),
    z.strictObject({
      kind: z.literal('offer_deadline'),
      daysBefore: count('Kalan gün', REMINDER_OFFER_DAYS_MAX, 1),
    }),
  ],
  { error: 'Tetikleyiciyi seçin.' },
)
export type ReminderTrigger = z.output<typeof reminderTriggerSchema>

const nameSchema = z
  .string('Dizinin adını yazın.')
  .trim()
  .min(2, 'Dizinin adını yazın.')
  .max(REMINDER_NAME_MAX, `En fazla ${String(REMINDER_NAME_MAX)} karakter girebilirsiniz.`)
const stepsSchema = z
  .array(reminderStepSchema)
  .min(1, 'En az bir adım ekleyin.')
  .max(REMINDER_STEP_LIMIT, `En çok ${String(REMINDER_STEP_LIMIT)} adım eklenebilir.`)

export const createReminderSequenceSchema = z.strictObject({
  name: nameSchema,
  trigger: reminderTriggerSchema,
  steps: stepsSchema,
  isActive: z.boolean().default(true),
})
export type CreateReminderSequenceInput = z.input<typeof createReminderSequenceSchema>

export const updateReminderSequenceSchema = z
  .strictObject({
    name: nameSchema.optional(),
    trigger: reminderTriggerSchema.optional(),
    steps: stepsSchema.optional(),
    isActive: z.boolean().optional(),
  })
  .refine((value) => Object.values(value).some((field) => field !== undefined), {
    message: 'Değiştirilecek bir alan gönderin.',
  })
export type UpdateReminderSequenceInput = z.input<typeof updateReminderSequenceSchema>

// --- Şablon -------------------------------------------------------------------------------

/** `{tarih}` metni: görüşmede gün ve saat, diğerlerinde gün (Europe/Istanbul). */
export function reminderDateText(kind: ReminderTriggerKind, referenceAt: string): string {
  const day = dateLabel(referenceAt, { month: 'long', year: 'numeric' })
  return kind === 'meeting_held' ? `${day} ${timeLabel(referenceAt)}` : day
}

/**
 * Şablonu doldurur. Aday adının yalnız ilk adı yazılır; gövdeye not, puan ya da tutar girmez
 * (DOM-ILT-023).
 */
export function renderReminderTemplate(
  template: string,
  values: { prospectName: string; institutionName: string; date: string },
): string {
  const text: Record<Placeholder, string> = {
    aday: values.prospectName.trim().split(/\s+/)[0] ?? '',
    kurum: values.institutionName,
    tarih: values.date,
  }
  return template.replace(PLACEHOLDER, (match, name: string) =>
    isPlaceholder(name) ? text[name] : match,
  )
}

// --- Planlama -----------------------------------------------------------------------------

export interface ReminderSequenceDef {
  id: string
  trigger: ReminderTrigger
  steps: ReminderStep[]
  isActive: boolean
  createdAt: string
}

export interface ReminderOffer {
  id: string
  status: ScholarshipOfferStoredStatus
  validUntilDate: string
  sentDate: string | null
}

export interface StoredReminderRef {
  id: string
  sequenceId: string
  triggerKind: ReminderTriggerKind
  triggerKey: string
  stepIndex: number
  status: ReminderStatus
}

export interface NewReminder {
  sequenceId: string
  triggerKind: ReminderTriggerKind
  triggerKey: string
  stepIndex: number
  channel: ReminderChannel
  category: ReminderCategory
  /** Adımın planlandığı andaki metni; dizi sonradan düzeltilse de plan değişmez (K-569). */
  template: string
  /** `{tarih}` değerinin anı. */
  referenceAt: string
  scheduledAt: string
  status: 'scheduled' | 'skipped'
  skipReason: ReminderSkipReason | null
}

export interface ReminderPlan {
  insert: NewReminder[]
  cancel: { id: string; reason: ReminderCancelReason }[]
}

const consentEntry = z.object({ granted: z.boolean(), at: z.string() })
/** Aday kaydından planlamanın okuduğu alanlar; bozuk alan kaydı düşürmez, yok sayılır. */
const prospectFacts = z.object({
  stage: z.string().optional().catch(undefined),
  studentId: z.string().nullish().catch(null),
  phone: z.string().nullish().catch(null),
  email: z.string().nullish().catch(null),
  marketingConsent: z
    .object({ sms: consentEntry, email: consentEntry, call: consentEntry })
    .partial()
    .optional()
    .catch(undefined),
  meeting: z
    .object({ date: z.string(), duration: z.number(), scheduledAt: z.string() })
    .optional()
    .catch(undefined),
})
type ProspectFacts = z.output<typeof prospectFacts>

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const QUIET = { enabled: true, start: DEFAULT_QUIET_START, end: DEFAULT_QUIET_END }

function addDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00.000Z`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}
/** Europe/Istanbul gününün verilen saati (Türkiye 2016'dan beri sabit UTC+3). */
const istanbulAt = (day: string, time: string) => Date.parse(`${day}T${time}:00+03:00`)

/** Sessiz saatteki an sessiz saatin bitişine kayar (gece yarısından önceyse ertesi sabah). */
export function afterQuietHours(at: number): number {
  const instant = new Date(at)
  if (!isQuietNow(QUIET, instant)) return at
  const day = dayKey(instant)
  const end = istanbulAt(day, DEFAULT_QUIET_END)
  return end > at ? end : istanbulAt(addDays(day, 1), DEFAULT_QUIET_END)
}

const isOpenStage = (stage: string | undefined): stage is ReminderStage =>
  (REMINDER_STAGES as readonly (string | undefined)[]).includes(stage)

/** Aday kapalı mı: kayıt yok (silinmiş), kesin kayda dönmüş ya da açık aşamada değil. */
const isClosed = (facts: ProspectFacts | null): facts is null =>
  facts === null || Boolean(facts.studentId) || !isOpenStage(facts.stage)

function readFacts(prospect: unknown): ProspectFacts | null {
  if (prospect === null || prospect === undefined) return null
  const parsed = prospectFacts.safeParse(prospect)
  return parsed.success ? parsed.data : null
}

/** Adım bu adaya bu kanaldan gidebilir mi; gidemezse nedeni (DOM-ILT-022, DOM-KAY-004). */
function blockedBy(
  step: { channel: ReminderChannel; category: ReminderCategory },
  facts: ProspectFacts,
): ReminderSkipReason | null {
  if (step.category === 'commercial' && !hasMarketingConsent(facts, step.channel))
    return 'no_marketing_consent'
  const contact = step.channel === 'sms' ? facts.phone : facts.email
  return contact?.trim() ? null : 'contact_missing'
}

const isOpenOffer = (offer: ReminderOffer, today: string) =>
  offer.status === 'sent' && today <= offer.validUntilDate

const meetingKey = (meeting: { date: string }) => `meeting:${meeting.date}`
const offerKey = (offer: { id: string }) => `offer:${offer.id}`
const stagePrefix = (stage: string) => `stage:${stage}:`

interface Occurrence {
  sequence: ReminderSequenceDef
  key: string
  anchor: number
  referenceAt: string
  /** Bu andan sonraya düşen adım atlanır (teklifin son günü bitişi). */
  deadline: number | null
}

function occurrencesOf(
  sequence: ReminderSequenceDef,
  facts: ProspectFacts & { stage: ReminderStage },
  offers: readonly ReminderOffer[],
  stageEnteredAt: string | null,
  now: number,
): Occurrence[] {
  const { trigger } = sequence
  const since = Date.parse(sequence.createdAt)
  switch (trigger.kind) {
    case 'stage_entered':
      return stageEnteredAt !== null && facts.stage === trigger.stage
        ? [
            {
              sequence,
              key: `${stagePrefix(trigger.stage)}${stageEnteredAt}`,
              anchor: Date.parse(stageEnteredAt),
              referenceAt: stageEnteredAt,
              deadline: null,
            },
          ]
        : []
    case 'meeting_held': {
      const meeting = facts.meeting
      if (meeting === undefined || Date.parse(meeting.scheduledAt) < since) return []
      const end = Date.parse(meeting.date) + meeting.duration * MINUTE
      // Görüşme bitmişse olay geçmiştir: geriye dönük plan yok.
      return end > now
        ? [
            {
              sequence,
              key: meetingKey(meeting),
              anchor: end,
              referenceAt: meeting.date,
              deadline: null,
            },
          ]
        : []
    }
    case 'offer_deadline': {
      const today = dayKey(now)
      return offers
        .filter(
          (offer) =>
            isOpenOffer(offer, today) && offer.sentDate !== null && offer.sentDate >= dayKey(since),
        )
        .map((offer) => ({
          sequence,
          key: offerKey(offer),
          anchor: istanbulAt(
            addDays(offer.validUntilDate, -trigger.daysBefore),
            `${String(REMINDER_DAY_HOUR).padStart(2, '0')}:00`,
          ),
          referenceAt: new Date(istanbulAt(offer.validUntilDate, '12:00')).toISOString(),
          deadline: istanbulAt(addDays(offer.validUntilDate, 1), '00:00'),
        }))
    }
    default:
      return trigger satisfies never
  }
}

function cancelReason(
  row: StoredReminderRef,
  sequence: ReminderSequenceDef | undefined,
  facts: ProspectFacts | null,
  offers: readonly ReminderOffer[],
  stageEnteredAt: string | null,
  today: string,
): ReminderCancelReason | null {
  if (sequence === undefined || !sequence.isActive) return 'sequence_inactive'
  if (sequence.trigger.kind !== row.triggerKind) return 'sequence_changed'
  if (isClosed(facts)) return 'prospect_closed'
  switch (row.triggerKind) {
    case 'stage_entered':
      return stageEnteredAt !== null || !row.triggerKey.startsWith(stagePrefix(facts.stage ?? ''))
        ? 'stage_changed'
        : null
    case 'meeting_held':
      if (facts.meeting === undefined || row.triggerKey !== meetingKey(facts.meeting))
        return 'meeting_changed'
      return stageEnteredAt !== null ? 'stage_changed' : null
    case 'offer_deadline': {
      const offer = offers.find((item) => offerKey(item) === row.triggerKey)
      return offer === undefined || !isOpenOffer(offer, today) ? 'offer_closed' : null
    }
    default:
      return row.triggerKind satisfies never
  }
}

/**
 * Adayın hatırlatma planını günceller. `prospect` aday kaydının verisidir (silinmiş ya da
 * arşivlenmişse `null`); `stageEnteredAt` bu işlemde aday yeni bir aşamaya girdiyse o andır
 * (aşama geçmişi saklanmadığı için aşama tetikleyicisi yalnız olay anında planlanır). Bekleyen
 * (`scheduled`) adımlardan geçersiz kalanlar nedeniyle iptal, yeni olayların adımları eklenir;
 * var olan (dizi, olay, adım) üçlüsü yeniden eklenmez.
 */
export function planProspectReminders(input: {
  prospect: unknown
  sequences: readonly ReminderSequenceDef[]
  offers: readonly ReminderOffer[]
  existing: readonly StoredReminderRef[]
  stageEnteredAt: string | null
  now: string | Date
}): ReminderPlan {
  const now = new Date(input.now).getTime()
  const today = dayKey(now)
  const facts = readFacts(input.prospect)
  const byId = new Map(input.sequences.map((sequence) => [sequence.id, sequence]))
  const cancel: ReminderPlan['cancel'] = []
  for (const row of input.existing) {
    if (row.status !== 'scheduled') continue
    const reason = cancelReason(
      row,
      byId.get(row.sequenceId),
      facts,
      input.offers,
      input.stageEnteredAt,
      today,
    )
    if (reason !== null) cancel.push({ id: row.id, reason })
  }
  if (isClosed(facts)) return { insert: [], cancel }

  const open = { ...facts, stage: facts.stage as ReminderStage }
  const taken = new Set(
    input.existing.map((row) => `${row.sequenceId}\u0000${row.triggerKey}\u0000${row.stepIndex}`),
  )
  const insert: NewReminder[] = []
  for (const sequence of input.sequences) {
    if (!sequence.isActive) continue
    for (const occurrence of occurrencesOf(sequence, open, input.offers, input.stageEnteredAt, now))
      sequence.steps.forEach((step, stepIndex) => {
        if (taken.has(`${sequence.id}\u0000${occurrence.key}\u0000${stepIndex}`)) return
        const at = afterQuietHours(
          Math.max(occurrence.anchor + step.delayDays * DAY + step.delayHours * HOUR, now),
        )
        const skipReason =
          blockedBy(step, open) ??
          (occurrence.deadline !== null && at >= occurrence.deadline ? 'after_deadline' : null)
        insert.push({
          sequenceId: sequence.id,
          triggerKind: sequence.trigger.kind,
          triggerKey: occurrence.key,
          stepIndex,
          channel: step.channel,
          category: step.category,
          template: step.template,
          referenceAt: occurrence.referenceAt,
          scheduledAt: new Date(at).toISOString(),
          status: skipReason === null ? 'scheduled' : 'skipped',
          skipReason,
        })
      })
  }
  return { insert, cancel }
}

/**
 * Zamanı gelen adımın gönderim kararı: izin ve iletişim bilgisi gönderim anında yeniden okunur
 * (geri alınan ticari ileti izni anında etkilidir, DOM-KAY-004). Planın geçerliliği önce
 * `planProspectReminders` ile denetlenir.
 */
export function reminderSendDecision(
  step: { channel: ReminderChannel; category: ReminderCategory },
  prospect: unknown,
): { status: 'sent' } | { status: 'skipped'; skipReason: ReminderSkipReason } {
  const facts = readFacts(prospect)
  const skipReason = facts === null ? 'contact_missing' : blockedBy(step, facts)
  return skipReason === null ? { status: 'sent' } : { status: 'skipped', skipReason }
}

/** Yalnız planlanmış adım elle iptal edilir. */
export function assertReminderCancellable(reminder: { status: ReminderStatus }) {
  if (reminder.status !== 'scheduled')
    throw new DomainError(
      'prospect_reminder_not_scheduled',
      'Yalnız planlanmış adım iptal edilebilir.',
      { kind: 'conflict' },
    )
}
