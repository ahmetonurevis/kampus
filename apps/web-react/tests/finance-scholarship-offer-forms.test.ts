import assert from 'node:assert/strict'
import { test } from 'node:test'
import type {
  ScholarshipOfferRow,
  ScholarshipResultRow,
} from '@kampus/react-shared/use-finance-scholarship-offers.ts'
import {
  scholarshipOfferDocument,
  scholarshipOfferFilename,
} from '../src/lib/pdf/templates/finance-scholarship-offer.ts'
import {
  awardHint,
  defaultValidUntil,
  offerBody,
  offerFormSchema,
  offerStatusText,
  resultBody,
  resultDefaults,
  resultFormSchema,
  scoreText,
  suggestionText,
} from '../src/pages/finance/finance-scholarship-offer-forms.ts'
import { programBody, programDefaults } from '../src/pages/finance/scholarship-forms.ts'
import { allTexts, measurer } from './support/pdf-measurer.ts'

// Burs teklifi ekranı ve teklif mektubu (DOM-FIN-168; ON-137; K-562…K-564).

const offer: ScholarshipOfferRow = {
  id: 'a1b2c3d4-0000-4000-8000-000000000001',
  status: 'sent',
  validUntilDate: '2026-10-20',
  sentDate: '2026-10-06',
  decidedDate: null,
  decisionChannel: null,
  suggestedProgramId: 'p1',
  overrideReason: 'İç gerekçe metni',
  version: 2,
  program: {
    id: 'p1',
    name: 'Tam burs',
    percentBasisPoints: 10_000,
    amountCents: null,
    conditions: 'Sınavda ilk üç.',
    terminationConditions: 'Disiplin cezası alan öğrencinin bursu kesilir.',
    durationNote: 'Bir eğitim yılı',
  },
}
const result: ScholarshipResultRow = {
  id: 'r1',
  academicYear: 2027,
  examName: '2027 Bursluluk Sınavı',
  examDate: '2026-03-14',
  candidateName: 'Alara Güven',
  score: 96.5,
  rank: 2,
  subjectKind: 'prospect',
  subjectId: 'pr1',
  source: 'manual',
  applicationId: null,
  version: 1,
  suggestion: { programId: 'p1', programName: 'Tam burs', percentBasisPoints: 10_000 },
  hasOffers: true,
  offer,
}

test('DOM-FIN-168: sonuç formu kayıtlı aday, öğrenci ya da dışarıdan katılan için gövde üretir', () => {
  const base = {
    ...resultDefaults(2027),
    examName: 'Bursluluk',
    examDate: '2026-03-14',
    score: '92,5',
  }
  assert.equal(resultFormSchema.safeParse(base).success, false, 'aday seçilmedi')
  assert.deepEqual(resultBody({ ...base, subjectId: 'pr1', rank: '3' }), {
    academicYear: 2027,
    examName: 'Bursluluk',
    examDate: '2026-03-14',
    score: 92.5,
    rank: 3,
    subject: { kind: 'prospect', id: 'pr1' },
  })
  const external = { ...base, subjectKind: 'external' as const, candidateName: ' Can Demir ' }
  assert.equal(resultFormSchema.safeParse(external).success, true)
  assert.equal(resultBody(external).candidateName, 'Can Demir')
  for (const bad of [
    { ...external, score: '92,555' },
    { ...external, rank: '0' },
  ])
    assert.equal(resultFormSchema.safeParse(bad).success, false)
})

test('DOM-FIN-168: önerilenden farklı program gerekçe ister; öneriyle gerekçe gönderilmez (K-562)', () => {
  const schema = offerFormSchema('p1')
  const values = { programId: 'p1', validUntilDate: '2026-10-20', overrideReason: '' }
  assert.equal(schema.safeParse(values).success, true)
  assert.equal(schema.safeParse({ ...values, programId: 'p2' }).success, false)
  assert.deepEqual(offerBody({ ...values, overrideReason: 'gereksiz' }, 'r1', 'p1'), {
    resultId: 'r1',
    programId: 'p1',
    validUntilDate: '2026-10-20',
  })
  assert.equal(
    offerBody({ ...values, programId: 'p2', overrideReason: ' Kurul kararı ' }, 'r1', 'p1')
      .overrideReason,
    'Kurul kararı',
  )
  assert.equal(offerFormSchema(null).safeParse(values).success, false, 'önerisiz sonuç')
  assert.equal(defaultValidUntil('2026-12-25'), '2027-01-08')
})

test('DOM-FIN-168: program formu sınav eşiğini yalnız oranlı programda gönderir', () => {
  const values = {
    ...programDefaults(),
    name: 'Tam burs',
    conditions: 'Sınavda ilk üç.',
    terminationConditions: 'Disiplin cezası.',
    percent: '100',
    capacity: '3',
    examMinScore: '95,5',
    examMaxRank: '3',
  }
  const percent = programBody({ ...values, valueKind: 'percent' }, 2027)
  assert.equal(percent.examMinScore, 95.5)
  assert.equal(percent.examMaxRank, 3)
  const amount = programBody({ ...values, valueKind: 'amount', amount: '1.000' }, 2027)
  assert.equal('examMinScore' in amount, false)
})

test('DOM-FIN-168: liste metinleri ve kabulden sonra atama yolu (K-563)', () => {
  assert.equal(scoreText(result), '96,5 · 2. sıra')
  assert.equal(suggestionText(result), 'Tam burs (%100)')
  assert.equal(suggestionText({ suggestion: null }), 'Öneri yok')
  assert.equal(offerStatusText(null), 'Teklif yok')
  assert.equal(offerStatusText({ ...offer, status: 'expired' }), 'Süresi doldu')
  assert.match(awardHint(result, offer), /kesin kayıtta "Tam burs"/)
  assert.match(awardHint({ subjectKind: 'student' }, offer), /kayıt yenilemede/)
})

test('DOM-FIN-168: teklif mektubu sınav, program, oran, son gün ve şartları taşır; iç gerekçe yoktur', () => {
  const text = allTexts(
    scholarshipOfferDocument(measurer, result, offer, {
      institution: 'Akademi Özel Okulları',
      generatedAt: new Date('2026-10-06T09:00:00.000Z'),
    }),
  ).join(' ')
  for (const part of [
    'Burs teklif mektubu',
    'Alara Güven',
    '2027 Bursluluk Sınavı',
    '96,5 puan · 2. sıra',
    'Tam burs',
    '%100',
    '20 Eki 2026',
    'Sınavda ilk üç.',
    'Disiplin cezası alan öğrencinin bursu kesilir.',
    'senet',
  ])
    assert.ok(text.includes(part), part)
  assert.ok(!text.includes('İç gerekçe metni'))
  assert.equal(scholarshipOfferFilename(offer), 'burs-teklifi-a1b2c3d4.pdf')
})
