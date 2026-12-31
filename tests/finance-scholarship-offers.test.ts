import assert from 'node:assert/strict'
import test from 'node:test'

import {
  isOpenScholarshipOffer,
  parseScholarshipResultsCsv,
  planScholarshipOfferArchive,
  planScholarshipOfferCreate,
  planScholarshipOfferDecision,
  planScholarshipOfferSend,
  planScholarshipResultArchive,
  recordScholarshipResultSchema,
  scholarshipOfferStatus,
  suggestScholarshipProgram,
  type ScholarshipOfferProgram,
} from '../packages/school-core/src/lib/finance-scholarship-offers.ts'
import { createScholarshipProgramSchema } from '../packages/school-core/src/lib/finance-scholarships.ts'
import { isDomainError } from './support/domain-error.ts'

const TODAY = '2026-10-06'
const program = (over: Partial<ScholarshipOfferProgram> = {}): ScholarshipOfferProgram => ({
  id: '00000000-0000-4000-8000-000000000001',
  name: 'Yüzde elli',
  academicYear: 2027,
  percentBasisPoints: 5000,
  notifiedDate: '2026-09-01',
  capacity: 5,
  awardedCount: 0,
  examMinScore: 80,
  examMaxRank: null,
  ...over,
})
const FULL = program({
  id: '00000000-0000-4000-8000-000000000002',
  name: 'Tam burs',
  percentBasisPoints: 10_000,
  examMinScore: 95,
  examMaxRank: 3,
})
const HALF = program()
const result = (score: number, rank: number | null = null) => ({ academicYear: 2027, score, rank })

test('DOM-FIN-168: öneri eşiği tutan en yüksek oranlı program; sıra eşiği sırasız sonucu almaz', () => {
  assert.equal(suggestScholarshipProgram(result(96, 2), [HALF, FULL])?.id, FULL.id)
  assert.equal(suggestScholarshipProgram(result(96, 4), [HALF, FULL])?.id, HALF.id)
  assert.equal(suggestScholarshipProgram(result(96), [HALF, FULL])?.id, HALF.id)
  assert.equal(suggestScholarshipProgram(result(79.99, 1), [HALF, FULL]), null)
  assert.equal(suggestScholarshipProgram(result(80), [HALF])?.id, HALF.id)
})

test('DOM-FIN-168: bildirilmemiş, başka yılın, dolu, eşiksiz ve tutarlı program önerilmez', () => {
  for (const excluded of [
    program({ notifiedDate: null }),
    program({ academicYear: 2026 }),
    program({ awardedCount: 5 }),
    program({ examMinScore: null, examMaxRank: null }),
    program({ percentBasisPoints: null }),
  ])
    assert.equal(suggestScholarshipProgram(result(100, 1), [excluded]), null)
  const twin = program({ id: '00000000-0000-4000-8000-000000000003', name: 'Akademi' })
  assert.equal(suggestScholarshipProgram(result(90), [HALF, twin])?.id, twin.id, 'eşitlikte ad')
})

test('DOM-FIN-168: sınav eşiği yalnız oranlı programda', () => {
  const base = {
    academicYear: 2027,
    name: 'Tam burs',
    conditions: 'Sınavda ilk üç.',
    terminationConditions: 'Disiplin cezası.',
    durationNote: 'Bir yıl',
    capacity: 3,
  }
  assert.equal(
    createScholarshipProgramSchema.safeParse({
      ...base,
      percentBasisPoints: 10_000,
      examMinScore: 95.5,
      examMaxRank: 3,
    }).success,
    true,
  )
  assert.equal(
    createScholarshipProgramSchema.safeParse({ ...base, amountCents: 1000, examMaxRank: 3 })
      .success,
    false,
  )
  assert.equal(
    createScholarshipProgramSchema.safeParse({
      ...base,
      percentBasisPoints: 100,
      examMinScore: 1.234,
    }).success,
    false,
  )
})

test('DOM-FIN-168: sonuç ya aday/öğrenci kaydına ya da yazılı ada bağlıdır', () => {
  const base = { academicYear: 2027, examName: 'Bursluluk', examDate: '2026-03-14', score: 90 }
  assert.equal(
    recordScholarshipResultSchema.safeParse({ ...base, candidateName: 'Can' }).success,
    true,
  )
  assert.equal(
    recordScholarshipResultSchema.safeParse({ ...base, subject: { kind: 'prospect', id: 'pr1' } })
      .success,
    true,
  )
  assert.equal(recordScholarshipResultSchema.safeParse(base).success, false)
  assert.equal(
    recordScholarshipResultSchema.safeParse({
      ...base,
      candidateName: 'Can',
      subject: { kind: 'student', id: 's1' },
    }).success,
    false,
  )
})

test('DOM-FIN-168: CSV puanı virgüllü okunur, sıra isteğe bağlı; hatalı satır numarasıyla reddedilir', () => {
  assert.deepEqual(
    parseScholarshipResultsCsv('ad soyad;puan;sıra\nAlara Güven;92,5;1\nCan;88;\n'),
    [
      { line: 2, candidateName: 'Alara Güven', score: 92.5, rank: 1, applicationNo: null },
      { line: 3, candidateName: 'Can', score: 88, rank: null, applicationNo: null },
    ],
  )
  assert.deepEqual(parseScholarshipResultsCsv('Puan,Ad\n70,Ece'), [
    { line: 2, candidateName: 'Ece', score: 70, rank: null, applicationNo: null },
  ])
  for (const raw of [
    'ad soyad;puan\nAlara;doksan',
    'ad soyad;puan;sıra\nAlara;90;0',
    'ad soyad;puan\nA;90',
    'ad soyad;puan\nAlara;90;fazla',
  ])
    assert.throws(
      () => parseScholarshipResultsCsv(raw),
      (error: unknown) =>
        isDomainError('scholarship_result_csv_invalid')(error) &&
        error instanceof Error &&
        error.message.startsWith('CSV 2. satır'),
    )
  assert.throws(() => parseScholarshipResultsCsv('puan\n90'), isDomainError('csv_missing_column'))
})

const createContext = (over: Partial<Parameters<typeof planScholarshipOfferCreate>[1]> = {}) => ({
  result: { academicYear: 2027 },
  program: HALF,
  suggestedProgramId: HALF.id,
  hasOpenOffer: false,
  today: TODAY,
  ...over,
})
const offerInput = (over: Record<string, unknown> = {}) => ({
  resultId: '00000000-0000-4000-8000-0000000000aa',
  programId: HALF.id,
  validUntilDate: '2026-10-20',
  ...over,
})

test('DOM-FIN-168: önerilen programla teklif gerekçesiz; farklı program gerekçe ister (K-562)', () => {
  assert.deepEqual(planScholarshipOfferCreate(offerInput(), createContext()), {
    programId: HALF.id,
    suggestedProgramId: HALF.id,
    validUntilDate: '2026-10-20',
    overrideReason: null,
  })
  const other = createContext({ program: FULL })
  assert.throws(
    () => planScholarshipOfferCreate(offerInput({ programId: FULL.id }), other),
    isDomainError('scholarship_offer_reason_required'),
  )
  assert.equal(
    planScholarshipOfferCreate(
      offerInput({ programId: FULL.id, overrideReason: 'Kardeşi de burslu' }),
      other,
    ).overrideReason,
    'Kardeşi de burslu',
  )
  assert.throws(
    () => planScholarshipOfferCreate(offerInput(), createContext({ suggestedProgramId: null })),
    isDomainError('scholarship_offer_reason_required'),
  )
  // Öneriyle aynı programda yazılan gerekçe saklanmaz.
  assert.equal(
    planScholarshipOfferCreate(offerInput({ overrideReason: 'Gereksiz gerekçe' }), createContext())
      .overrideReason,
    null,
  )
})

test('DOM-FIN-168: teklif programı, süresi ve açık teklif denetlenir (K-563)', () => {
  assert.throws(
    () => planScholarshipOfferCreate(offerInput(), createContext({ program: null })),
    isDomainError('scholarship_program_not_found', 'not_found'),
  )
  assert.throws(
    () =>
      planScholarshipOfferCreate(
        offerInput(),
        createContext({ program: program({ academicYear: 2026 }) }),
      ),
    isDomainError('scholarship_program_not_found', 'not_found'),
  )
  assert.throws(
    () =>
      planScholarshipOfferCreate(
        offerInput(),
        createContext({ program: program({ notifiedDate: null }) }),
      ),
    isDomainError('scholarship_program_not_notified'),
  )
  assert.throws(
    () => planScholarshipOfferCreate(offerInput({ validUntilDate: '2026-10-05' }), createContext()),
    isDomainError('scholarship_offer_valid_until_past'),
  )
  assert.equal(
    planScholarshipOfferCreate(offerInput({ validUntilDate: '2027-01-04' }), createContext())
      .validUntilDate,
    '2027-01-04',
  )
  assert.throws(
    () => planScholarshipOfferCreate(offerInput({ validUntilDate: '2027-01-05' }), createContext()),
    isDomainError('scholarship_offer_valid_until_far'),
  )
  assert.throws(
    () => planScholarshipOfferCreate(offerInput(), createContext({ hasOpenOffer: true })),
    isDomainError('scholarship_offer_exists', 'conflict'),
  )
})

const sent = { status: 'sent' as const, validUntilDate: '2026-10-20', sentDate: '2026-10-01' }

test('DOM-FIN-168: süre dolunca teklif "süresi doldu" olur ve açık sayılmaz', () => {
  assert.equal(scholarshipOfferStatus(sent, '2026-10-20'), 'sent')
  assert.equal(scholarshipOfferStatus(sent, '2026-10-21'), 'expired')
  assert.equal(scholarshipOfferStatus({ ...sent, status: 'draft' }, '2026-10-21'), 'draft')
  assert.equal(scholarshipOfferStatus({ ...sent, status: 'accepted' }, '2026-12-01'), 'accepted')
  assert.equal(isOpenScholarshipOffer(sent, '2026-10-20'), true)
  assert.equal(isOpenScholarshipOffer(sent, '2026-10-21'), false)
  assert.equal(isOpenScholarshipOffer({ ...sent, status: 'rejected' }, TODAY), false)
  assert.equal(isOpenScholarshipOffer({ ...sent, status: 'accepted' }, '2027-01-01'), true)
})

test('DOM-FIN-168: yalnız taslak ve süresi geçmemiş teklif gönderilir', () => {
  const draft = { ...sent, status: 'draft' as const, sentDate: null }
  assert.deepEqual(planScholarshipOfferSend(draft, TODAY), { sentDate: TODAY })
  assert.throws(
    () => planScholarshipOfferSend(sent, TODAY),
    isDomainError('scholarship_offer_not_draft', 'conflict'),
  )
  assert.throws(
    () => planScholarshipOfferSend(draft, '2026-10-21'),
    isDomainError('scholarship_offer_valid_until_past'),
  )
})

test('DOM-FIN-168: kabul yalnız süre içinde, bugüne göre; geçmiş tarihli kayıt süreyi açmaz (K-564)', () => {
  const accept = { decision: 'accepted', channel: 'phone', decidedDate: '2026-10-15' }
  assert.equal(planScholarshipOfferDecision(sent, accept, '2026-10-20').decision, 'accepted')
  assert.throws(
    () => planScholarshipOfferDecision(sent, accept, '2026-10-21'),
    isDomainError('scholarship_offer_expired'),
  )
  assert.throws(
    () => planScholarshipOfferDecision(sent, { ...accept, decision: 'rejected' }, '2026-10-21'),
    isDomainError('scholarship_offer_expired'),
  )
  for (const decidedDate of ['2026-09-30', '2026-10-16'])
    assert.throws(
      () => planScholarshipOfferDecision(sent, { ...accept, decidedDate }, '2026-10-15'),
      isDomainError('scholarship_offer_decided_date_invalid'),
    )
  for (const status of ['draft', 'accepted', 'rejected'] as const)
    assert.throws(
      () => planScholarshipOfferDecision({ ...sent, status }, accept, '2026-10-15'),
      isDomainError('scholarship_offer_not_sent', 'conflict'),
    )
  assert.throws(() => planScholarshipOfferDecision(sent, { ...accept, channel: 'sms' }, TODAY))
})

test('DOM-FIN-168: yalnız taslak teklif ve teklifsiz sonuç silinir', () => {
  assert.doesNotThrow(() => planScholarshipOfferArchive({ status: 'draft' }))
  assert.throws(
    () => planScholarshipOfferArchive({ status: 'sent' }),
    isDomainError('scholarship_offer_not_draft', 'conflict'),
  )
  assert.doesNotThrow(() => planScholarshipResultArchive(0))
  assert.throws(
    () => planScholarshipResultArchive(1),
    isDomainError('scholarship_result_has_offer', 'conflict'),
  )
})
