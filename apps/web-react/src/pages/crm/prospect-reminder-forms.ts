// Aday hatırlatma dizisi formunun ve zaman çizelgesinin saf mantığı (DOM-KAY-048; ON-138). Kurallar
// core `lib/prospect-reminders.ts`'tedir; burada yalnız form değerleri, API gövdesi ve ekran
// metinleri kurulur. Tetikleyici formda düz alanlardır (tür, aşama, kalan gün), gövdede birleşir.
import { z } from 'zod'
import type {
  CreateReminderSequenceBody,
  ProspectReminderRow,
  ReminderSequenceRow,
  UpdateReminderSequenceBody,
} from '@kampus/react-shared/use-prospect-reminders.ts'
import {
  REMINDER_CANCEL_REASON_LABELS,
  REMINDER_CATEGORY_LABELS,
  REMINDER_CHANNEL_LABELS,
  REMINDER_OFFER_DAYS_MAX,
  REMINDER_SKIP_REASON_LABELS,
  REMINDER_STAGES,
  REMINDER_STATUS_LABELS,
  REMINDER_STEP_LIMIT,
  REMINDER_TRIGGER_KINDS,
  REMINDER_TRIGGER_LABELS,
  createReminderSequenceSchema,
  reminderStepSchema,
  renderReminderTemplate,
  type ReminderStatus,
  type ReminderStep,
  type ReminderTrigger,
} from '@kampus/school-core/lib/prospect-reminders.ts'
import { prospectStageLabel } from '@kampus/school-core/lib/prospects.ts'
import type { InstitutionType } from '@kampus/school-core/modules/collection-modules.ts'
import type { BadgeTone } from '@/lib/badge-tone.ts'

export const reminderSequenceFormSchema = z.object({
  name: createReminderSequenceSchema.shape.name,
  triggerKind: z.enum(REMINDER_TRIGGER_KINDS, 'Tetikleyiciyi seçin.'),
  stage: z.enum(REMINDER_STAGES, 'Aşamayı seçin.'),
  daysBefore: z
    .number('Kalan gün sayısını girin.')
    .int('Kalan gün tam sayı olmalı.')
    .min(1, 'Kalan gün en az 1 olabilir.')
    .max(REMINDER_OFFER_DAYS_MAX, `Kalan gün en çok ${String(REMINDER_OFFER_DAYS_MAX)} olabilir.`),
  isActive: z.boolean(),
  steps: z
    .array(reminderStepSchema)
    .min(1, 'En az bir adım ekleyin.')
    .max(REMINDER_STEP_LIMIT, `En çok ${String(REMINDER_STEP_LIMIT)} adım eklenebilir.`),
})
export type ReminderSequenceFormValues = z.input<typeof reminderSequenceFormSchema>

export const DEFAULT_REMINDER_TEMPLATE = 'Merhaba {aday}, {kurum} olarak {tarih} için hatırlatırız.'
export const newReminderStep = (): ReminderStep => ({
  delayDays: 1,
  delayHours: 0,
  channel: 'sms',
  category: 'service',
  template: DEFAULT_REMINDER_TEMPLATE,
})

export function reminderSequenceDefaults(row?: ReminderSequenceRow): ReminderSequenceFormValues {
  const trigger = row?.trigger
  return {
    name: row?.name ?? '',
    triggerKind: trigger?.kind ?? 'stage_entered',
    stage: trigger?.kind === 'stage_entered' ? trigger.stage : 'İletişime geçildi',
    daysBefore: trigger?.kind === 'offer_deadline' ? trigger.daysBefore : 3,
    isActive: row?.isActive ?? true,
    steps: row?.steps.map((step) => ({ ...step })) ?? [newReminderStep()],
  }
}

function triggerOf(values: ReminderSequenceFormValues): ReminderTrigger {
  switch (values.triggerKind) {
    case 'stage_entered':
      return { kind: 'stage_entered', stage: values.stage }
    case 'meeting_held':
      return { kind: 'meeting_held' }
    case 'offer_deadline':
      return { kind: 'offer_deadline', daysBefore: values.daysBefore }
    default:
      return values.triggerKind satisfies never
  }
}

const trimmedSteps = (values: ReminderSequenceFormValues) =>
  values.steps.map((step) => ({ ...step, template: step.template.trim() }))

export function createReminderSequenceBody(
  values: ReminderSequenceFormValues,
): CreateReminderSequenceBody {
  return {
    name: values.name.trim(),
    trigger: triggerOf(values),
    steps: trimmedSteps(values),
    isActive: values.isActive,
  }
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** Düzeltme gövdesi: yalnız değişen alanlar. */
export function updateReminderSequenceBody(
  values: ReminderSequenceFormValues,
  row: ReminderSequenceRow,
): UpdateReminderSequenceBody {
  const next = createReminderSequenceBody(values)
  return {
    ...(next.name !== row.name ? { name: next.name } : {}),
    ...(same(next.trigger, row.trigger) ? {} : { trigger: next.trigger }),
    ...(same(next.steps, row.steps) ? {} : { steps: next.steps }),
    ...(next.isActive !== row.isActive ? { isActive: next.isActive } : {}),
  }
}

/** Sunucu alan yolu → form alanı; bilinmeyen yol `null` (formun genel hatası). */
export function reminderFormField(
  path: string,
):
  'name' | 'stage' | 'daysBefore' | 'triggerKind' | `steps.${number}.${keyof ReminderStep}` | null {
  if (path === 'name') return 'name'
  if (path === 'trigger.stage') return 'stage'
  if (path === 'trigger.daysBefore') return 'daysBefore'
  if (path === 'trigger' || path === 'trigger.kind') return 'triggerKind'
  const step = /^steps\.(\d+)\.(delayDays|delayHours|channel|category|template)$/.exec(path)
  return step ? (`steps.${Number(step[1])}.${step[2] as keyof ReminderStep}` as const) : null
}

// --- Ekran metinleri ----------------------------------------------------------------------

export function reminderTriggerLabel(
  trigger: ReminderTrigger,
  type: InstitutionType = 'school',
): string {
  switch (trigger.kind) {
    case 'stage_entered':
      return `${REMINDER_TRIGGER_LABELS.stage_entered}: ${prospectStageLabel(trigger.stage, type)}`
    case 'meeting_held':
      return REMINDER_TRIGGER_LABELS.meeting_held
    case 'offer_deadline':
      return `Burs teklifinin son gününe ${String(trigger.daysBefore)} gün kala`
    default:
      return trigger satisfies never
  }
}

export function reminderStepsLabel(steps: readonly ReminderStep[]): string {
  const commercial = steps.filter((step) => step.category === 'commercial').length
  return `${String(steps.length)} adım${commercial > 0 ? ` (${String(commercial)} ticari)` : ''}`
}

export const reminderStepLabel = (step: Pick<ReminderStep, 'channel' | 'category'>) =>
  `${REMINDER_CHANNEL_LABELS[step.channel]} · ${REMINDER_CATEGORY_LABELS[step.category]}`

/** Önizleme: şablon örnek adayla doldurulur. */
export const reminderPreview = (template: string, institutionName: string) =>
  renderReminderTemplate(template, {
    prospectName: 'Deniz Yılmaz',
    institutionName,
    date: '12 Ekim 2026',
  })

export const REMINDER_STATUS_TONES = {
  scheduled: 'purple',
  sent: 'green',
  skipped: 'amber',
  cancelled: 'gray',
} as const satisfies Record<ReminderStatus, BadgeTone>

export const reminderStatusLabel = (status: ReminderStatus) => REMINDER_STATUS_LABELS[status]

/** Atlanma ya da iptal nedeni; planlanmış ve gönderilmiş adımda `null`. */
export function reminderReasonLabel(row: Pick<ProspectReminderRow, 'skipReason' | 'cancelReason'>) {
  if (row.skipReason !== null) return REMINDER_SKIP_REASON_LABELS[row.skipReason]
  if (row.cancelReason !== null) return REMINDER_CANCEL_REASON_LABELS[row.cancelReason]
  return null
}
