import test from 'node:test'
import assert from 'node:assert/strict'
import { DomainError } from '../packages/school-core/src/lib/errors.ts'
import {
  afterQuietHours,
  assertReminderCancellable,
  createReminderSequenceSchema,
  planProspectReminders,
  reminderDateText,
  reminderSendDecision,
  renderReminderTemplate,
  updateReminderSequenceSchema,
  type ReminderOffer,
  type ReminderSequenceDef,
  type StoredReminderRef,
} from '../packages/school-core/src/lib/prospect-reminders.ts'

// Aday iletişim otomasyonu (DOM-KAY-048; ON-138; K-568…K-570). `NOW` Europe/Istanbul'da
// 2026-10-06 12:00'dir; diziler bir gün önce tanımlanmıştır.

const NOW = '2026-10-06T09:00:00.000Z'
const BEFORE = '2026-10-05T09:00:00.000Z'
const TEMPLATE = 'Merhaba {aday}, {kurum} sizi {tarih} bekliyor.'

const sequence = (overrides: Partial<ReminderSequenceDef> = {}): ReminderSequenceDef => ({
  id: 'seq-stage',
  trigger: { kind: 'stage_entered', stage: 'İletişime geçildi' },
  steps: [
    { delayDays: 1, delayHours: 0, channel: 'sms', category: 'service', template: TEMPLATE },
    { delayDays: 3, delayHours: 0, channel: 'email', category: 'commercial', template: TEMPLATE },
  ],
  isActive: true,
  createdAt: BEFORE,
  ...overrides,
})
const meetingSequence = sequence({
  id: 'seq-meeting',
  trigger: { kind: 'meeting_held' },
  steps: [{ delayDays: 0, delayHours: 2, channel: 'sms', category: 'service', template: TEMPLATE }],
})
const offerSequence = sequence({
  id: 'seq-offer',
  trigger: { kind: 'offer_deadline', daysBefore: 3 },
  steps: [{ delayDays: 0, delayHours: 0, channel: 'sms', category: 'service', template: TEMPLATE }],
})
const prospect = (overrides: Record<string, unknown> = {}) => ({
  name: 'Deniz Yılmaz',
  stage: 'İletişime geçildi',
  phone: '05551112233',
  ...overrides,
})
const MEETING = {
  date: '2026-10-08T07:00:00.000Z',
  duration: 30,
  scheduledAt: NOW,
}
const offer = (overrides: Partial<ReminderOffer> = {}): ReminderOffer => ({
  id: 'offer-1',
  status: 'sent',
  validUntilDate: '2026-10-20',
  sentDate: '2026-10-06',
  ...overrides,
})
const stored = (overrides: Partial<StoredReminderRef> = {}): StoredReminderRef => ({
  id: 'r1',
  sequenceId: 'seq-stage',
  triggerKind: 'stage_entered',
  triggerKey: `stage:İletişime geçildi:${BEFORE}`,
  stepIndex: 0,
  status: 'scheduled',
  ...overrides,
})
const plan = (input: Partial<Parameters<typeof planProspectReminders>[0]> = {}) =>
  planProspectReminders({
    prospect: prospect(),
    sequences: [sequence()],
    offers: [],
    existing: [],
    stageEnteredAt: null,
    now: NOW,
    ...input,
  })

test('DOM-KAY-048: dizi şeması adım, tetikleyici ve şablon değişkenini denetler', () => {
  const valid = createReminderSequenceSchema.parse({
    name: 'Görüşme sonrası',
    trigger: { kind: 'meeting_held' },
    steps: [
      { delayDays: 1, delayHours: 0, channel: 'sms', category: 'service', template: TEMPLATE },
    ],
  })
  assert.equal(valid.isActive, true)
  const unknown = createReminderSequenceSchema.safeParse({
    name: 'Bozuk',
    trigger: { kind: 'meeting_held' },
    steps: [
      {
        delayDays: 1,
        delayHours: 0,
        channel: 'sms',
        category: 'service',
        template: 'Merhaba {ad} ',
      },
    ],
  })
  assert.equal(unknown.success, false)
  assert.match(unknown.error?.issues[0]?.message ?? '', /Tanınmayan değişken: \{ad\}/)
  assert.equal(
    createReminderSequenceSchema.safeParse({
      name: 'Boş',
      trigger: { kind: 'offer_deadline', daysBefore: 0 },
      steps: [],
    }).success,
    false,
  )
  assert.equal(
    createReminderSequenceSchema.safeParse({
      name: 'Kapalı aşama',
      trigger: { kind: 'stage_entered', stage: 'Kayıt oldu' },
      steps: valid.steps,
    }).success,
    false,
  )
  assert.equal(updateReminderSequenceSchema.safeParse({}).success, false)
  assert.equal(updateReminderSequenceSchema.parse({ isActive: false }).isActive, false)
})

test('DOM-KAY-048: şablon adayın ilk adı, kurum ve tarihle dolar', () => {
  const date = reminderDateText('meeting_held', MEETING.date)
  assert.equal(date, '8 Ekim 2026 10:00')
  assert.equal(
    renderReminderTemplate(TEMPLATE, {
      prospectName: ' Deniz Yılmaz ',
      institutionName: 'Akademi Özel Okulları',
      date,
    }),
    'Merhaba Deniz, Akademi Özel Okulları sizi 8 Ekim 2026 10:00 bekliyor.',
  )
  assert.equal(reminderDateText('offer_deadline', '2026-10-20T09:00:00.000Z'), '20 Ekim 2026')
})

test('DOM-KAY-048, DOM-ILT-022: aşamaya girişte hizmet adımı planlanır, izinsiz ticari adım atlanır', () => {
  const { insert, cancel } = plan({ stageEnteredAt: NOW })
  assert.deepEqual(cancel, [])
  assert.deepEqual(
    insert.map((row) => [row.stepIndex, row.status, row.skipReason, row.scheduledAt]),
    [
      [0, 'scheduled', null, '2026-10-07T09:00:00.000Z'],
      [1, 'skipped', 'no_marketing_consent', '2026-10-09T09:00:00.000Z'],
    ],
  )
  assert.equal(insert[0]?.triggerKey, `stage:İletişime geçildi:${NOW}`)
  assert.equal(insert[0]?.template, TEMPLATE)
  // Aşama olayı yoksa (not ekleme, iş) aşama dizisi planlanmaz.
  assert.deepEqual(plan().insert, [])
  // Başka aşamaya giriş bu diziyi tetiklemez.
  assert.deepEqual(
    plan({ prospect: prospect({ stage: 'Yeni aday' }), stageEnteredAt: NOW }).insert,
    [],
  )
})

test('DOM-ILT-022: e-posta izni olan adayın ticari adımı planlanır; e-postasız hizmet adımı atlanır', () => {
  const consented = plan({
    prospect: prospect({
      email: 'veli@example.com',
      marketingConsent: { email: { granted: true, at: NOW } },
    }),
    stageEnteredAt: NOW,
  })
  assert.deepEqual(
    consented.insert.map((row) => row.status),
    ['scheduled', 'scheduled'],
  )
  const noEmail = plan({
    sequences: [
      sequence({
        steps: [
          {
            delayDays: 0,
            delayHours: 1,
            channel: 'email',
            category: 'service',
            template: TEMPLATE,
          },
        ],
      }),
    ],
    stageEnteredAt: NOW,
  })
  assert.equal(noEmail.insert[0]?.skipReason, 'contact_missing')
})

test('DOM-KAY-048: aynı tetikleyici ikinci kez mükerrer plan üretmez', () => {
  const first = plan({ stageEnteredAt: NOW })
  const existing = first.insert.map((row, index) =>
    stored({
      id: `r${String(index)}`,
      triggerKey: row.triggerKey,
      stepIndex: row.stepIndex,
      status: row.status,
    }),
  )
  const meetingFirst = plan({
    prospect: prospect({ stage: 'Görüşme planlandı', meeting: MEETING }),
    sequences: [meetingSequence],
  })
  assert.equal(meetingFirst.insert.length, 1)
  const again = plan({
    prospect: prospect({ stage: 'Görüşme planlandı', meeting: MEETING }),
    sequences: [meetingSequence],
    existing: [
      stored({
        sequenceId: 'seq-meeting',
        triggerKind: 'meeting_held',
        triggerKey: meetingFirst.insert[0]?.triggerKey ?? '',
      }),
    ],
  })
  assert.deepEqual(again, { insert: [], cancel: [] })
  assert.equal(existing.length, 2)
})

test('DOM-ILT-021: sessiz saate düşen adım sabah 08:00ye kayar, geçmişe düşen şimdiye çekilir', () => {
  // 22:30 İstanbul → ertesi gün 08:00; 03:00 → aynı gün 08:00; 12:00 değişmez.
  assert.equal(
    new Date(afterQuietHours(Date.parse('2026-10-06T19:30:00.000Z'))).toISOString(),
    '2026-10-07T05:00:00.000Z',
  )
  assert.equal(
    new Date(afterQuietHours(Date.parse('2026-10-06T00:00:00.000Z'))).toISOString(),
    '2026-10-06T05:00:00.000Z',
  )
  assert.equal(afterQuietHours(Date.parse(NOW)), Date.parse(NOW))
  const late = plan({
    sequences: [
      sequence({
        steps: [
          { delayDays: 0, delayHours: 10, channel: 'sms', category: 'service', template: TEMPLATE },
        ],
      }),
    ],
    stageEnteredAt: NOW,
  })
  assert.equal(late.insert[0]?.scheduledAt, '2026-10-07T05:00:00.000Z')
})

test('DOM-KAY-048: görüşme bitişinden sonra planlanır; yeniden planlanan görüşme eskisini iptal eder', () => {
  const facts = prospect({ stage: 'Görüşme planlandı', meeting: MEETING })
  const first = plan({ prospect: facts, sequences: [meetingSequence] })
  assert.equal(first.insert[0]?.scheduledAt, '2026-10-08T09:30:00.000Z')
  assert.equal(first.insert[0]?.referenceAt, MEETING.date)
  const old = stored({
    sequenceId: 'seq-meeting',
    triggerKind: 'meeting_held',
    triggerKey: first.insert[0]?.triggerKey ?? '',
  })
  const moved = plan({
    prospect: prospect({
      stage: 'Görüşme planlandı',
      meeting: { ...MEETING, date: '2026-10-09T07:00:00.000Z' },
    }),
    sequences: [meetingSequence],
    existing: [old],
  })
  assert.deepEqual(moved.cancel, [{ id: 'r1', reason: 'meeting_changed' }])
  assert.equal(moved.insert[0]?.triggerKey, 'meeting:2026-10-09T07:00:00.000Z')
  // Dizi tanımından önce planlanmış ya da bitmiş görüşmeye geriye dönük plan yok (K-569).
  assert.deepEqual(
    plan({
      prospect: prospect({
        stage: 'Görüşme planlandı',
        meeting: { ...MEETING, scheduledAt: '2026-10-01T09:00:00.000Z' },
      }),
      sequences: [meetingSequence],
    }).insert,
    [],
  )
  assert.deepEqual(
    plan({
      prospect: prospect({
        stage: 'Görüşme planlandı',
        meeting: { ...MEETING, date: '2026-10-06T06:00:00.000Z' },
      }),
      sequences: [meetingSequence],
    }).insert,
    [],
  )
})

test('DOM-KAY-048: aşama değişince aşama ve görüşme adımları iptal olur, teklif adımı kalır', () => {
  const existing = [
    stored({ id: 'stage' }),
    stored({
      id: 'meeting',
      sequenceId: 'seq-meeting',
      triggerKind: 'meeting_held',
      triggerKey: `meeting:${MEETING.date}`,
    }),
    stored({
      id: 'offer',
      sequenceId: 'seq-offer',
      triggerKind: 'offer_deadline',
      triggerKey: 'offer:offer-1',
    }),
    stored({ id: 'sent', status: 'sent' }),
  ]
  const result = plan({
    prospect: prospect({ stage: 'Teklif verildi', meeting: MEETING }),
    sequences: [sequence(), meetingSequence, offerSequence],
    offers: [offer()],
    existing,
    stageEnteredAt: NOW,
  })
  assert.deepEqual(result.cancel, [
    { id: 'stage', reason: 'stage_changed' },
    { id: 'meeting', reason: 'stage_changed' },
  ])
  // Aşama olayı bildirilmeden (iş taraması) de eski aşamanın adımı geçersizdir.
  assert.deepEqual(
    plan({ prospect: prospect({ stage: 'Teklif verildi' }), existing: [stored()] }).cancel,
    [{ id: 'r1', reason: 'stage_changed' }],
  )
})

test('DOM-KAY-048: teklif son gününe N gün kala 10:00 planlanır; karar ve süre sonu iptal eder', () => {
  const first = plan({ sequences: [offerSequence], offers: [offer()] })
  assert.equal(first.insert[0]?.scheduledAt, '2026-10-17T07:00:00.000Z')
  assert.equal(first.insert[0]?.triggerKey, 'offer:offer-1')
  const row = stored({
    sequenceId: 'seq-offer',
    triggerKind: 'offer_deadline',
    triggerKey: 'offer:offer-1',
  })
  for (const closed of [offer({ status: 'accepted' }), offer({ status: 'rejected' })])
    assert.deepEqual(plan({ sequences: [offerSequence], offers: [closed], existing: [row] }), {
      insert: [],
      cancel: [{ id: 'r1', reason: 'offer_closed' }],
    })
  assert.deepEqual(plan({ sequences: [offerSequence], offers: [], existing: [row] }).cancel, [
    { id: 'r1', reason: 'offer_closed' },
  ])
  assert.deepEqual(
    plan({
      sequences: [offerSequence],
      offers: [offer({ validUntilDate: '2026-10-05' })],
      existing: [row],
    }).cancel,
    [{ id: 'r1', reason: 'offer_closed' }],
  )
  // Süresi kısa teklif: N gün öncesi geçmiş, adım şimdi gider; son günü aşan adım atlanır.
  const short = plan({
    sequences: [
      sequence({
        id: 'seq-offer',
        trigger: { kind: 'offer_deadline', daysBefore: 3 },
        steps: [
          { delayDays: 0, delayHours: 0, channel: 'sms', category: 'service', template: TEMPLATE },
          { delayDays: 5, delayHours: 0, channel: 'sms', category: 'service', template: TEMPLATE },
        ],
      }),
    ],
    offers: [offer({ validUntilDate: '2026-10-07' })],
  })
  assert.deepEqual(
    short.insert.map((item) => [item.scheduledAt, item.status, item.skipReason]),
    [
      [NOW, 'scheduled', null],
      ['2026-10-09T07:00:00.000Z', 'skipped', 'after_deadline'],
    ],
  )
  // Taslak ve diziden önce gönderilmiş teklif planlanmaz.
  assert.deepEqual(
    plan({ sequences: [offerSequence], offers: [offer({ status: 'draft', sentDate: null })] })
      .insert,
    [],
  )
  assert.deepEqual(
    plan({ sequences: [offerSequence], offers: [offer({ sentDate: '2026-10-01' })] }).insert,
    [],
  )
})

test('DOM-KAY-048: kayda dönen, vazgeçen ya da silinen adayın bekleyen adımları iptal olur', () => {
  for (const closed of [
    prospect({ stage: 'Kayıt oldu', studentId: 's9' }),
    prospect({ stage: 'Vazgeçti' }),
    null,
  ])
    assert.deepEqual(plan({ prospect: closed, existing: [stored()], stageEnteredAt: NOW }), {
      insert: [],
      cancel: [{ id: 'r1', reason: 'prospect_closed' }],
    })
})

test('DOM-KAY-048: kapatılan ya da tetikleyicisi değişen dizinin adımı iptal olur', () => {
  assert.deepEqual(
    plan({ sequences: [sequence({ isActive: false })], existing: [stored()] }).cancel,
    [{ id: 'r1', reason: 'sequence_inactive' }],
  )
  assert.deepEqual(plan({ sequences: [], existing: [stored()] }).cancel, [
    { id: 'r1', reason: 'sequence_inactive' },
  ])
  assert.deepEqual(
    plan({ sequences: [sequence({ trigger: { kind: 'meeting_held' } })], existing: [stored()] })
      .cancel,
    [{ id: 'r1', reason: 'sequence_changed' }],
  )
  // Kapalı dizi yeni plan da üretmez.
  assert.deepEqual(
    plan({ sequences: [sequence({ isActive: false })], stageEnteredAt: NOW }).insert,
    [],
  )
})

test('DOM-KAY-004: gönderim anında geri alınmış ticari izin adımı atlatır', () => {
  const commercial = { channel: 'sms', category: 'commercial' } as const
  assert.deepEqual(
    reminderSendDecision(
      commercial,
      prospect({ marketingConsent: { sms: { granted: true, at: NOW } } }),
    ),
    { status: 'sent' },
  )
  assert.deepEqual(
    reminderSendDecision(
      commercial,
      prospect({ marketingConsent: { sms: { granted: false, at: NOW } } }),
    ),
    { status: 'skipped', skipReason: 'no_marketing_consent' },
  )
  assert.deepEqual(reminderSendDecision({ channel: 'sms', category: 'service' }, prospect()), {
    status: 'sent',
  })
  assert.deepEqual(reminderSendDecision({ channel: 'sms', category: 'service' }, null), {
    status: 'skipped',
    skipReason: 'contact_missing',
  })
})

test('DOM-KAY-048: yalnız planlanmış adım elle iptal edilir', () => {
  assert.doesNotThrow(() => assertReminderCancellable({ status: 'scheduled' }))
  for (const status of ['sent', 'skipped', 'cancelled'] as const)
    assert.throws(
      () => assertReminderCancellable({ status }),
      (error) => error instanceof DomainError && error.code === 'prospect_reminder_not_scheduled',
    )
})
