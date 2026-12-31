import assert from 'node:assert/strict'
import { test } from 'node:test'
import type {
  ProspectReminderRow,
  ReminderSequenceRow,
} from '@kampus/react-shared/use-prospect-reminders.ts'
import {
  createReminderSequenceBody,
  reminderFormField,
  reminderPreview,
  reminderReasonLabel,
  reminderSequenceDefaults,
  reminderSequenceFormSchema,
  reminderStepsLabel,
  reminderTriggerLabel,
  updateReminderSequenceBody,
} from '../src/pages/crm/prospect-reminder-forms.ts'

// Aday hatırlatma dizisi formu ve zaman çizelgesi metinleri (DOM-KAY-048, DOM-ILT-022; ON-138).

const SEQUENCE: ReminderSequenceRow = {
  id: 'seq-1',
  name: 'Görüşme sonrası',
  trigger: { kind: 'meeting_held' },
  steps: [
    {
      delayDays: 1,
      delayHours: 0,
      channel: 'sms',
      category: 'service',
      template: 'Merhaba {aday}, {tarih} görüşmeniz için teşekkürler.',
    },
    {
      delayDays: 3,
      delayHours: 2,
      channel: 'email',
      category: 'commercial',
      template: 'Merhaba {aday}, {kurum} erken kayıt indirimi sürüyor.',
    },
  ],
  isActive: true,
  version: 2,
  createdAt: '2026-10-01T07:00:00.000Z',
  updatedAt: '2026-10-01T07:00:00.000Z',
}

test('DOM-KAY-048: yeni dizi formu varsayılanla geçerli, gövde tetikleyiciyi birleştirir', () => {
  const values = reminderSequenceDefaults()
  values.name = '  Teklif hatırlatması  '
  values.triggerKind = 'offer_deadline'
  values.daysBefore = 5
  assert.equal(reminderSequenceFormSchema.safeParse(values).success, true)
  const body = createReminderSequenceBody(values)
  assert.equal(body.name, 'Teklif hatırlatması')
  assert.deepEqual(body.trigger, { kind: 'offer_deadline', daysBefore: 5 })
  assert.equal(body.steps.length, 1)
  const stage = createReminderSequenceBody({ ...values, triggerKind: 'stage_entered' })
  assert.deepEqual(stage.trigger, { kind: 'stage_entered', stage: 'İletişime geçildi' })
})

test('DOM-KAY-048: tanınmayan değişken ve adımsız dizi form hatasıdır', () => {
  const values = reminderSequenceDefaults()
  values.name = 'Dizi'
  const step = values.steps[0]
  assert.ok(step)
  const bad = reminderSequenceFormSchema.safeParse({
    ...values,
    steps: [{ ...step, template: 'Merhaba {veli}, görüşelim.' }],
  })
  assert.equal(bad.success, false)
  assert.match(bad.error?.issues[0]?.message ?? '', /Tanınmayan değişken: \{veli\}/)
  const empty = reminderSequenceFormSchema.safeParse({ ...values, steps: [] })
  assert.equal(empty.error?.issues[0]?.message, 'En az bir adım ekleyin.')
})

test('DOM-KAY-048: düzeltme gövdesi yalnız değişen alanları taşır', () => {
  const values = reminderSequenceDefaults(SEQUENCE)
  assert.deepEqual(updateReminderSequenceBody(values, SEQUENCE), {})
  assert.deepEqual(updateReminderSequenceBody({ ...values, isActive: false }, SEQUENCE), {
    isActive: false,
  })
  const changed = updateReminderSequenceBody(
    { ...values, triggerKind: 'stage_entered', stage: 'Teklif verildi' },
    SEQUENCE,
  )
  assert.deepEqual(changed, { trigger: { kind: 'stage_entered', stage: 'Teklif verildi' } })
})

test('DOM-KAY-048: sunucu alan yolu form alanına eşlenir', () => {
  assert.equal(reminderFormField('name'), 'name')
  assert.equal(reminderFormField('trigger.daysBefore'), 'daysBefore')
  assert.equal(reminderFormField('steps.1.template'), 'steps.1.template')
  assert.equal(reminderFormField('unknown'), null)
})

test('DOM-KAY-048, DOM-ILT-022: liste ve zaman çizelgesi metinleri', () => {
  assert.equal(reminderTriggerLabel(SEQUENCE.trigger), 'Tanışma görüşmesi yapıldı')
  assert.equal(
    reminderTriggerLabel({ kind: 'offer_deadline', daysBefore: 3 }),
    'Burs teklifinin son gününe 3 gün kala',
  )
  assert.equal(reminderStepsLabel(SEQUENCE.steps), '2 adım (1 ticari)')
  assert.equal(
    reminderPreview('Merhaba {aday}, {kurum} {tarih}.', 'Akademi'),
    'Merhaba Deniz, Akademi 12 Ekim 2026.',
  )
  const row = { skipReason: 'no_marketing_consent', cancelReason: null } as const satisfies Pick<
    ProspectReminderRow,
    'skipReason' | 'cancelReason'
  >
  assert.ok(reminderReasonLabel(row))
  assert.equal(reminderReasonLabel({ skipReason: null, cancelReason: null }), null)
})
