import { useScholarshipPrograms } from '@kampus/react-shared/use-finance-scholarships.ts'
import { scholarshipAmount } from '@kampus/school-core/lib/finance-scholarships.ts'
import { zodResolver } from '@hookform/resolvers/zod'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { Link, useSearchParams } from 'react-router'
import { installmentAmounts } from '@kampus/school-core/lib/payments.ts'
import {
  allowedGuardianModes,
  enrollmentFormSchema,
  enrollmentFormToBody,
  ENROLLMENT_STEP_FIELDS,
  GUARDIAN_RELATIONSHIP_LABELS,
  GUARDIAN_RELATIONSHIPS,
  OTHER_CAMPUS_CONFIRM_LABEL,
  OTHER_CAMPUS_CONFIRM_MESSAGE,
  previewEnrollment,
  type EnrollmentFormValues,
  type EnrollmentTariff,
  type GuardianMode,
} from '@kampus/school-core/lib/enrollment.ts'
import {
  carriedOverTariffNote,
  DISCOUNT_LINE_LABELS,
  FEE_DISCOUNT_KIND_LABELS,
  FEE_ITEM_KIND_LABELS,
  FEE_ITEM_KINDS,
} from '@kampus/school-core/lib/fee-tariffs.ts'
import { learnerWords } from '@kampus/school-core/lib/enrollment-learner.ts'
import { dayKey, money } from '@kampus/school-core/lib/format.ts'
import { OPEN_PROSPECT_STAGES } from '@kampus/school-core/lib/prospects.ts'
import type { InstitutionType } from '@kampus/school-core/modules/collection-modules.ts'
import {
  contractPaymentTermLabel,
  defaultInstallmentCount,
  installmentOptionLabel,
  offeredInstallmentCounts,
} from '@kampus/school-core/lib/payment-terms.ts'
import { useEffectiveFeeTariff } from '@kampus/react-shared/use-fee-tariffs.ts'
import { useAvailableReferralRewards } from '@kampus/react-shared/use-finance-referrals.ts'
import {
  useEnrollProspect,
  useGuardianMatches,
} from '@kampus/react-shared/use-prospect-commands.ts'
import { useAuth } from '@/auth/use-auth.ts'
import { EmptyState } from '@/components/EmptyState.tsx'
import { FormField } from '@/components/FormField.tsx'
import { FormSteps } from '@/components/FormSteps.tsx'
import { PageHeading } from '@/components/PageHeading.tsx'
import { PdfButton } from '@/components/PdfButton.tsx'
import { QueryError } from '@/components/QueryError.tsx'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { useCoreAll, useCoreCounts } from '@/hooks/use-core-collection.ts'
import { useDocumentTitle } from '@/hooks/use-document-title.ts'
import type { NavPage } from '@/lib/navigation.ts'
import { notify } from '@/lib/notify.ts'
import { useFocusAfterSubmit } from '../management/FormParts.tsx'
import { SummaryLoading } from '../management/SummaryParts.tsx'
import { EnrollmentConsentNotice } from './EnrollmentConsentNotice.tsx'
import { GuardianAccountAction } from './GuardianAccountPanel.tsx'
import { EnrollmentCertificateButton } from './EnrollmentCertificateButton.tsx'
import { EnrollmentAlumniDirectorySection } from './EnrollmentAlumniDirectorySection.tsx'
import { EnrollmentAlumniDocumentsSection } from './EnrollmentAlumniDocumentsSection.tsx'
import { EnrollmentAlumniProfilesSection } from './EnrollmentAlumniProfilesSection.tsx'
import { EnrollmentCertificateSection } from './EnrollmentCertificateSection.tsx'
import { EnrollmentDocumentsSection } from './EnrollmentDocumentsSection.tsx'
import { GuardianInvitationsSection } from './GuardianInvitationsSection.tsx'
import { StudentImportSection } from './StudentImportSection.tsx'
import { EnrollmentEokulImportSection } from './EnrollmentEokulImportSection.tsx'
import { enrollmentParentId } from './enrollment-guardian-account.ts'
import {
  enrollmentConsentNote,
  isAdultOnForm,
  prospectNoticeLabel,
  staffConsentInfo,
} from './enrollment-consent.ts'
import {
  birthDateAgeGroupMismatch,
  enrollmentDoneSummary,
  enrollmentFieldForCode,
  enrollmentServerError,
  guardianModeFor,
  interestGrade,
  paymentPlanHref,
  prospectChangeValues,
  seatsTaken,
  suggestedClassOrder,
} from './enrollment-form.ts'
import { ReferralRewardField } from '../finance/ReferralRewardField.tsx'
import { awardablePrograms, programValueLabel } from '../finance/scholarship-forms.ts'

const STEPS = ['Aday ve sınıf', 'Kimlik ve veli', 'Ücret ve taksit', 'Kontrol'] as const
/** Adım başlığı (Vue `step-heading`): adım değişince odak buraya gelir. */
const STEP_TITLES = [
  'Aday ve sınıf seçimi',
  'Kimlik ve veli bilgileri',
  'Ücret ve taksit planı',
  'Kaydı tamamlamadan önce kontrol edin',
] as const satisfies Record<keyof typeof STEPS & `${number}`, string>
const TARIFF_PAGE_SIZE = 100
const OPEN_STAGES: readonly (string | undefined)[] = OPEN_PROSPECT_STAGES
const OCCUPANCY_QUERY = { groupBy: 'classId', isActive: true } as const
const GUARDIAN_MODE_LABELS = {
  new: 'Yeni veli',
  existing: 'Mevcut veliye bağla',
  self: 'Kursiyerin kendisi (18 yaş ve üstü)',
} as const

type Done = {
  studentName: string
  contractId: string | null
  studentId: string | null
  adult: boolean
  /** Sonuç metni veli seçimine göredir: velisiz kursiyerde veli cümlesi yoktur (DOM-KAY-012). */
  guardianMode: GuardianMode
  /** Veli hesabı açılacak veli kaydı (ON-290); kursiyerin kendisi seçildiyse yok. */
  parentId: string | null
  /** Önceki yılın tarifesi uygulandıysa o yıl (DOM-FIN-002, K-11); sunucu yanıtından. */
  tariffCarriedOverFromYear: number | null
}

/**
 * Kayıt İşlemleri (ön büro `/kayit-islemleri`; DOM-KAY-001, -011…-013, -035, DOM-FIN-002, -003,
 * -010, -011, -020…-022): adımlı kesin kayıt. Tutar girilmez, yayındaki tarifeden hesaplanır;
 * önizleme sunucuyla aynı core kuralıdır, kesin hesabı sunucu yapar. Kimlik yanıtta ve listelerde
 * dönmez. Süresinde ilan yoksa önceki yılın tarifesi geçerlidir ve ekranda yazar (K-11); geçerli
 * tarife yoksa form açılmaz. Rıza alınmaz: personel rıza veremez, kayıttan
 * sonra beklenen rızalar bildirilir (IST-017, DOM-YTK-057).
 */
export function EnrollmentPage({ page }: { page: NavPage }) {
  useDocumentTitle(page.title)
  const [, setParams] = useSearchParams()
  const { session } = useAuth()
  const institutionType = session?.institution.type ?? 'school'
  const learner = learnerWords(institutionType)
  const year = session?.institution.academicYear ?? Number(dayKey().slice(0, 4))
  const tariffs = useEffectiveFeeTariff({
    academicYear: year,
    institutionType,
    pageSize: TARIFF_PAGE_SIZE,
  })
  const paymentsHref = paymentPlanHref(session?.role)
  const [done, setDone] = useState<Done | null>(null)
  const [round, setRound] = useState(0)
  const published = tariffs.tariff

  return (
    <>
      <PageHeading title={page.title} description={page.description} />
      {tariffs.error ? (
        <QueryError error={tariffs.error} onRetry={tariffs.refetch} />
      ) : tariffs.isPending ? (
        <SummaryLoading />
      ) : !published ? (
        <EmptyState
          title="Yayımlanmış ücret tarifesi yok"
          description="Kesin kayıt tutarı tarifeden hesaplanır. Yöneticiniz bu eğitim yılının tarifesini Finans sayfasından yayımlamalıdır."
        />
      ) : done ? (
        <section
          aria-labelledby="kayit-tamam"
          className="panel grid justify-items-start gap-3 rounded-card border bg-surface p-6"
        >
          <h2 id="kayit-tamam" className="text-lg font-semibold">
            {done.studentName} kaydedildi
          </h2>
          <p className="text-sm text-muted-foreground">
            {enrollmentDoneSummary(done.guardianMode, learner)}
          </p>
          {done.tariffCarriedOverFromYear === null ? null : (
            <p role="note" className="rounded-md border bg-warning-soft p-3 text-sm">
              {carriedOverTariffNote(done.tariffCarriedOverFromYear)}
            </p>
          )}
          {done.studentId ? (
            <EnrollmentConsentNotice studentId={done.studentId} adult={done.adult} />
          ) : (
            <p role="note" className="text-sm">
              {staffConsentInfo(learner)}
            </p>
          )}
          <div className="flex flex-wrap gap-3">
            {done.studentId && done.parentId ? (
              <GuardianAccountAction
                studentId={done.studentId}
                studentName={done.studentName}
                parentId={done.parentId}
              />
            ) : null}
            {done.contractId ? (
              <PdfButton
                type="contract"
                recordId={done.contractId}
                label="Sözleşmeyi görüntüle"
                ariaLabel={`${done.studentName} sözleşmesini görüntüle`}
              />
            ) : null}
            {done.studentId ? (
              <EnrollmentCertificateButton
                studentId={done.studentId}
                studentName={done.studentName}
              />
            ) : null}
            {paymentsHref ? (
              <Button asChild variant="secondary">
                <Link to={paymentsHref}>Ödeme planını görüntüle</Link>
              </Button>
            ) : null}
            <Button
              variant="secondary"
              onClick={() => {
                setDone(null)
                setRound((value) => value + 1)
                // Kayda alınan aday adreste kalmaz.
                setParams({}, { replace: true })
              }}
            >
              Yeni kayıt
            </Button>
          </div>
        </section>
      ) : (
        <EnrollmentForm
          key={round}
          tariff={published}
          carriedOverFromYear={tariffs.carriedOverFromYear}
          institutionType={institutionType}
          onDone={setDone}
        />
      )}
      <EnrollmentCertificateSection />
      <EnrollmentAlumniDocumentsSection />
      <EnrollmentAlumniProfilesSection />
      <EnrollmentAlumniDirectorySection />
      <EnrollmentDocumentsSection />
      <GuardianInvitationsSection />
      <StudentImportSection />
      <EnrollmentEokulImportSection />
    </>
  )
}

function EnrollmentForm({
  tariff,
  carriedOverFromYear,
  institutionType,
  onDone,
}: {
  tariff: EnrollmentTariff
  /** Önceki yılın tarifesi uygulanıyorsa o yıl (DOM-FIN-002, K-11). */
  carriedOverFromYear: number | null
  institutionType: InstitutionType
  onDone: (done: Done) => void
}) {
  const learner = learnerWords(institutionType)
  const [params] = useSearchParams()
  const prospects = useCoreAll('prospects')
  const classes = useCoreAll('classes')
  const branches = useCoreAll('branches')
  const enroll = useEnrollProspect()
  const [step, setStep] = useState(0)
  // Kullanıcı adım değiştirince (Devam et, Geri, adım göstergesi) odak yeni adımın başlığına gider
  // (Vue `goToStep`); sunucu hatasının adımı geri alması odağı hatalı alanda bırakır.
  const stepHeading = useRef<HTMLHeadingElement>(null)
  const focusHeading = useRef(false)
  const goToStep = (next: number) => {
    focusHeading.current = true
    setStep(next)
  }
  useEffect(() => {
    if (!focusHeading.current) return
    focusHeading.current = false
    stepHeading.current?.focus()
  }, [step])
  const today = dayKey()
  const schema = useMemo(() => enrollmentFormSchema(institutionType), [institutionType])
  const form = useForm<EnrollmentFormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      prospectId: params.get('aday') ?? '',
      classId: '',
      identityKind: 'tc',
      identityNumber: '',
      birthDate: '',
      guardianMode: 'new',
      guardianName: '',
      guardianPhone: '',
      relationship: 'mother',
      existingParentId: '',
      referralRewardId: '',
      studentPhone: '',
      studentEmail: '',
      lessonHours: '',
      discounts: [],
      extras: [],
      installmentCount: String(defaultInstallmentCount(tariff.paymentTerms)),
      firstDueDate: today,
      allCampuses: false,
      confirmOtherCampus: false,
    },
  })
  const values = useWatch({ control: form.control }) as EnrollmentFormValues
  const matches = useGuardianMatches(values.prospectId)
  const errors = form.formState.errors
  const busy = enroll.isPending || form.formState.isSubmitting
  const focusAfterSubmit = useFocusAfterSubmit(form, busy)

  const openProspects = (prospects.data ?? []).filter((row) =>
    OPEN_STAGES.includes(row.record.stage),
  )
  const prospect = openProspects.find((row) => row.id === values.prospectId)
  // Aday kampüsündeki etkin sınıflar; kampüs değişince eski seçim listeden düşer. "Tüm kampüsler"
  // başka kampüsün sınıfını da getirir; böyle bir sınıf ayrıca açık onay ister ve gövdeye
  // `allowOtherCampus` yalnız bu onayla gider (yoksa 422 `class_campus_mismatch`).
  const branchId = prospect?.record.branchId
  const activeClasses = (classes.data ?? []).filter(
    (row) =>
      row.record.isActive !== false &&
      (values.allCampuses || !branchId || row.record.branchId === branchId),
  )
  const campusName = (id: string) => branches.data?.find((row) => row.id === id)?.record.name ?? ''
  const occupancy = useCoreCounts('students', OCCUPANCY_QUERY)
  const occupied = (classId: string) =>
    seatsTaken(
      classId,
      occupancy.data?.groups.find((group) => group.value === classId)?.count ?? 0,
      (plannedRenewals.data ?? []).map((row) => row.record),
    )
  // Adayın ilgi metnindeki düzeye uyan sınıflar önce gelir (DOM-KAY-014, ON-120); yalnız okulda.
  const targetGrade = institutionType === 'school' ? interestGrade(prospect?.record.interest) : null
  const classOptions = suggestedClassOrder(activeClasses, targetGrade)
  const room = activeClasses.find((row) => row.id === values.classId)
  const gradeMismatch =
    targetGrade !== null && room !== undefined && room.record.grade !== targetGrade
  // Veli seçimleri doğum tarihine göre: "kendisi" yalnız kursta 18 yaş ve üstünde (DOM-KAY-012).
  const guardianModes = allowedGuardianModes(institutionType, values.birthDate)
  // Kurs adayının yaş grubu doğum tarihiyle uyuşmazsa sunucu 422 `birth_date_minor_mismatch`
  // verir; uyarı alanda önden görünür ve sonraki adıma geçilmez (ON-126, DOM-KAY-012).
  const ageGroupMismatch = birthDateAgeGroupMismatch(
    institutionType,
    prospect?.record.minor,
    values.birthDate,
  )
  const otherCampus = Boolean(room && branchId && room.record.branchId !== branchId)
  const { session } = useAuth()
  // Planlanmış yenilemeler de yer tutar (DOM-KAY-010, ON-116); yenileme modülü kapalıysa plan yoktur.
  const plannedRenewals = useCoreAll(
    'renewals',
    { filters: { status: ['Planlandı'] } },
    { enabled: session?.modules.renewal === true },
  )
  // Bursu yalnız yönetici atar (DOM-FIN-052); ön büroya seçenek gösterilmez.
  const scholarshipPrograms = useScholarshipPrograms(
    {
      academicYear: session?.institution.academicYear ?? Number(dayKey().slice(0, 4)),
      pageSize: 100,
    },
    { enabled: session?.role === 'yonetici' },
  )
  const awardable = awardablePrograms(scholarshipPrograms.data?.data ?? [])
  // Referans kalemi hakkın sabit tutarıyla önizlenir; alan da aynı sorguyu okur (DOM-FIN-024).
  const referralOwner =
    values.discounts?.includes('referral') &&
    values.guardianMode === 'existing' &&
    values.existingParentId
      ? { parentId: values.existingParentId }
      : null
  const { items: referralRewards } = useAvailableReferralRewards(referralOwner)
  const preview = previewEnrollment(tariff, values, {
    institutionType,
    level:
      institutionType === 'language_school'
        ? (room?.record.level ?? '')
        : String(room?.record.grade ?? ''),
    referralRewardCents: referralRewards.find((item) => item.id === values.referralRewardId)
      ?.amountCents,
  })
  // Burs indirim değildir, netten düşer; kesin hesabı sunucu yapar (DOM-FIN-025).
  const selectedProgram = awardable.find((item) => item.id === values.scholarshipProgramId)
  const scholarshipCents =
    preview.ok && selectedProgram
      ? scholarshipAmount(selectedProgram, preview.price.grossCents, preview.price.netCents)
      : 0
  const netCents = preview.ok ? preview.price.netCents - scholarshipCents : 0
  const plan =
    preview.ok && netCents > 0 && Number(values.installmentCount) >= 1
      ? installmentAmounts(netCents, Number(values.installmentCount))
      : []

  async function next() {
    // Hatalı ilk alan odak alır (Vue `useFormErrors`): klavye ve ekran okuyucu hatayı kaçırmaz.
    const valid = await form.trigger(ENROLLMENT_STEP_FIELDS[step] ?? [], { shouldFocus: true })
    if (!valid) return
    if (step === 1 && ageGroupMismatch) {
      focusAfterSubmit('birthDate')
      return
    }
    if (step === 0 && !prospect) {
      form.setError('prospectId', { type: 'closed', message: 'Kaydı açık bir aday seçin.' })
      focusAfterSubmit('prospectId')
      return
    }
    if (step === 0 && !room) {
      form.setError('classId', { type: 'branch', message: 'Adayın kampüsünden bir sınıf seçin.' })
      focusAfterSubmit('classId')
      return
    }
    if (step === 0 && otherCampus && !values.confirmOtherCampus) {
      form.setError('confirmOtherCampus', { type: 'campus', message: OTHER_CAMPUS_CONFIRM_MESSAGE })
      focusAfterSubmit('confirmOtherCampus')
      return
    }
    // Veli alanları adaydan dolar; kullanıcı dilediğini değiştirir.
    if (step === 0 && prospect) {
      if (!form.getValues('guardianName'))
        form.setValue('guardianName', prospect.record.guardianName ?? '')
      if (!form.getValues('guardianPhone'))
        form.setValue('guardianPhone', prospect.record.phone ?? '')
    }
    if (step === 2 && !preview.ok) {
      form.setError('root.server', { type: 'preview', message: preview.message })
      return
    }
    form.clearErrors('root.server')
    goToStep(step + 1)
  }

  const onSubmit = form.handleSubmit(async (data) => {
    if (!prospect) return
    const outcome = await enroll.submit(
      {
        prospectId: prospect.id,
        version: prospect.version,
        body: enrollmentFormToBody(data, tariff.id),
      },
      {
        fieldFor: (error) => enrollmentFieldForCode(error.code),
        // Sınıf, veli, doğum tarihi ve kimlik hatası kendi alanına ve adımına döner; odak alana
        // gider (DOM-KAY-010, DOM-KAY-012).
        setError: (name, error) => {
          const target = enrollmentServerError(name, error)
          if (target.step !== null) {
            setStep(target.step)
            focusAfterSubmit(target.field)
          }
          // Form açıkken sınıf dolmuş ya da kampüsü değişmiş olabilir: liste ve doluluk tazelenir.
          if (target.field === 'classId') {
            void classes.refetch()
            void occupancy.refetch()
          }
          form.setError(target.field, { type: target.type, message: target.message })
        },
      },
    )
    if (outcome.status === 'success') {
      notify.success('Kesin kayıt, sözleşme ve taksit planı oluşturuldu.')
      const contract = outcome.data.data.records.find((row) => row.collection === 'contracts')
      onDone({
        studentName: prospect.record.name,
        contractId: contract?.id ?? null,
        studentId: outcome.data.data.entity?.id ?? null,
        adult: isAdultOnForm(data.birthDate),
        guardianMode: data.guardianMode,
        parentId: enrollmentParentId(
          data.guardianMode,
          data.existingParentId,
          outcome.data.data.records,
        ),
        tariffCarriedOverFromYear: outcome.data.data.tariffCarriedOverFromYear ?? null,
      })
    }
  })

  const loadError = prospects.error ?? classes.error
  if (loadError)
    return (
      <QueryError
        error={loadError}
        onRetry={() => {
          void prospects.refetch()
          void classes.refetch()
        }}
      />
    )
  if (!prospects.data || !classes.data) return <SummaryLoading />

  // Her ek hizmet bir kez: sınıf düzeyinin kalemi, yoksa genel kalem (sunucu kuralıyla aynı).
  const classLevel =
    institutionType === 'language_school' ? room?.record.level : String(room?.record.grade ?? '')
  const extraItems = FEE_ITEM_KINDS.filter((kind) => kind !== 'tuition').flatMap((kind) => {
    const item =
      tariff.items.find((row) => row.kind === kind && row.level === classLevel) ??
      tariff.items.find((row) => row.kind === kind && row.level === null)
    return item ? [item] : []
  })
  const summary: readonly [string, string][] = [
    ['Aday', prospect?.record.name ?? '—'],
    ['Sınıf', room?.record.name ?? '—'],
    [
      'Veli',
      values.guardianMode === 'self'
        ? 'Kursiyerin kendisi'
        : values.guardianMode === 'existing'
          ? 'Mevcut veli'
          : values.guardianName,
    ],
    ['Taksit', `${values.installmentCount} taksit · İlk vade ${values.firstDueDate}`],
    ...(preview.ok && preview.price.paymentTerm
      ? ([['Ödeme koşulu', contractPaymentTermLabel(preview.price.paymentTerm)]] as [
          string,
          string,
        ][])
      : []),
    ['Aday aydınlatması', prospectNoticeLabel(prospect?.record.privacyNotice)],
  ]

  return (
    <div className="grid gap-6">
      <section
        aria-labelledby="kayit-formu"
        className="panel rounded-card border bg-surface p-6 max-[650px]:p-4"
      >
        <h2 id="kayit-formu" className="mb-3 text-lg font-semibold">
          {learner.title} kayıt bilgileri
        </h2>
        {carriedOverFromYear === null ? null : (
          <p role="note" className="mb-3 rounded-md border bg-warning-soft p-3 text-sm">
            {carriedOverTariffNote(carriedOverFromYear)}
          </p>
        )}
        <FormSteps steps={STEPS} current={step} onBack={goToStep} />
        <form
          noValidate
          className="mt-5 grid gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            if (step < STEPS.length - 1) void next()
            else void onSubmit(event)
          }}
        >
          <h3 ref={stepHeading} tabIndex={-1} className="text-base font-semibold">
            {STEP_TITLES[step]}
          </h3>
          {step === 0 ? (
            <>
              <FormField id="kayit-aday" label={`Aday ${learner.noun}`} error={errors.prospectId}>
                {(control) => (
                  <NativeSelect
                    {...control}
                    {...form.register('prospectId', {
                      // Başka adayın sınıfı, kampüs onayı, kimlik, doğum tarihi, veli ve iletişim
                      // bilgisi yeni adaya taşınmaz (KVKK); alanların hataları da kalkar.
                      onChange: () => {
                        const reset = prospectChangeValues(institutionType)
                        const names = Object.keys(reset) as (keyof typeof reset)[]
                        for (const name of names) form.setValue(name, reset[name])
                        form.clearErrors(names)
                      },
                    })}
                  >
                    <NativeSelectOption value="">Aday seçin</NativeSelectOption>
                    {openProspects.map((row) => (
                      <NativeSelectOption key={row.id} value={row.id}>
                        {row.record.name} · {row.record.interest}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                )}
              </FormField>
              <FormField id="kayit-sinif" label="Sınıf" error={errors.classId}>
                {(control) => (
                  <NativeSelect
                    {...control}
                    {...form.register('classId', {
                      // Onay seçilen sınıfa özgüdür: sınıf değişince yeniden istenir.
                      onChange: () => {
                        form.setValue('confirmOtherCampus', false)
                        form.clearErrors('confirmOtherCampus')
                      },
                    })}
                  >
                    <NativeSelectOption value="">Sınıf seçin</NativeSelectOption>
                    {classOptions.map((row) => (
                      <NativeSelectOption
                        key={row.id}
                        value={row.id}
                        disabled={occupied(row.id) >= row.record.capacity}
                      >
                        {row.record.name}
                        {values.allCampuses ? ` · ${campusName(row.record.branchId)}` : ''} (
                        {occupied(row.id)}/{row.record.capacity})
                        {targetGrade !== null && row.record.grade === targetGrade
                          ? ' · önerilen'
                          : ''}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                )}
              </FormField>
              {gradeMismatch ? (
                <p role="note" className="text-sm text-muted-foreground">
                  Seçilen sınıf adayın ilgilendiği düzeyden ({targetGrade}. sınıf) farklı; naklen ya
                  da farklı düzeye kayıt değilse önerilen sınıflardan birini seçin.
                </p>
              ) : null}
              <label className="flex min-h-6 items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="size-4"
                  {...form.register('allCampuses', {
                    // Liste daralınca başka kampüsün seçili sınıfı formda kalmaz.
                    onChange: () => {
                      form.setValue('classId', '')
                      form.setValue('confirmOtherCampus', false)
                      form.clearErrors('confirmOtherCampus')
                    },
                  })}
                />
                Tüm kampüslerin sınıflarını göster
              </label>
              {otherCampus ? (
                <div className="grid gap-2 rounded-card border bg-warning-soft p-4">
                  <p id="kayit-kampus-onayi-aciklama" className="text-sm">
                    Seçilen sınıf adayın kampüsünde ({campusName(branchId ?? '')}) değil.
                  </p>
                  <label className="flex min-h-6 items-center gap-2 text-sm font-medium">
                    <input
                      id="kayit-kampus-onayi"
                      type="checkbox"
                      className="size-4"
                      aria-invalid={errors.confirmOtherCampus ? true : undefined}
                      aria-describedby={
                        errors.confirmOtherCampus
                          ? 'kayit-kampus-onayi-aciklama kayit-kampus-onayi-hata'
                          : 'kayit-kampus-onayi-aciklama'
                      }
                      {...form.register('confirmOtherCampus', {
                        onChange: () => form.clearErrors('confirmOtherCampus'),
                      })}
                    />
                    {OTHER_CAMPUS_CONFIRM_LABEL}
                  </label>
                  {errors.confirmOtherCampus ? (
                    <p
                      id="kayit-kampus-onayi-hata"
                      role="alert"
                      className="text-sm text-destructive"
                    >
                      {errors.confirmOtherCampus.message}
                    </p>
                  ) : null}
                </div>
              ) : null}
            </>
          ) : null}

          {step === 1 ? (
            <>
              <div className="grid grid-cols-2 gap-4 max-[650px]:grid-cols-1">
                <FormField id="kayit-kimlik-tur" label="Kimlik türü" error={errors.identityKind}>
                  {(control) => (
                    <NativeSelect {...control} {...form.register('identityKind')}>
                      <NativeSelectOption value="tc">T.C. kimlik no</NativeSelectOption>
                      <NativeSelectOption value="foreign">Yabancı kimlik no</NativeSelectOption>
                    </NativeSelect>
                  )}
                </FormField>
                <FormField id="kayit-kimlik" label="Kimlik numarası" error={errors.identityNumber}>
                  {(control) => (
                    <Input
                      {...control}
                      {...form.register('identityNumber')}
                      inputMode="numeric"
                      autoComplete="off"
                    />
                  )}
                </FormField>
                <FormField
                  id="kayit-dogum"
                  label="Doğum tarihi"
                  error={
                    errors.birthDate ??
                    (ageGroupMismatch ? { message: ageGroupMismatch } : undefined)
                  }
                >
                  {(control) => (
                    <Input
                      {...control}
                      {...form.register('birthDate', {
                        // Veli seçimi yaşa uyar: kursta 18 yaş ve üstünde "kendisi" (DOM-KAY-012).
                        onChange: () => {
                          const values = form.getValues()
                          form.setValue(
                            'guardianMode',
                            guardianModeFor(values.guardianMode, institutionType, values.birthDate),
                          )
                          form.clearErrors('guardianMode')
                        },
                      })}
                      type="date"
                      max={today}
                    />
                  )}
                </FormField>
              </div>
              <FormField
                id="kayit-veli-tur"
                label="Veli ve ödeyici"
                error={errors.guardianMode}
                description={
                  institutionType === 'school'
                    ? 'Okulda veli her yaşta zorunludur.'
                    : '18 yaş altında veli zorunludur; 18 yaş ve üstü kursiyer kendi ödeyicisidir.'
                }
              >
                {(control) => (
                  <NativeSelect {...control} {...form.register('guardianMode')}>
                    {guardianModes.map((mode) => (
                      <NativeSelectOption key={mode} value={mode}>
                        {GUARDIAN_MODE_LABELS[mode]}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                )}
              </FormField>
              {values.guardianMode === 'self' ? (
                <div className="grid grid-cols-2 gap-4 max-[650px]:grid-cols-1">
                  <FormField
                    id="kayit-kursiyer-telefon"
                    label="Kursiyer telefonu (isteğe bağlı)"
                    error={errors.studentPhone}
                    description="Boş bırakılırsa aday kartındaki telefon yazılır."
                  >
                    {(control) => (
                      <Input
                        {...control}
                        {...form.register('studentPhone')}
                        inputMode="tel"
                        autoComplete="off"
                      />
                    )}
                  </FormField>
                  <FormField
                    id="kayit-kursiyer-eposta"
                    label="Kursiyer e-postası (isteğe bağlı)"
                    error={errors.studentEmail}
                    description="Boş bırakılırsa aday kartındaki e-posta yazılır."
                  >
                    {(control) => (
                      <Input
                        {...control}
                        {...form.register('studentEmail')}
                        type="email"
                        autoComplete="off"
                      />
                    )}
                  </FormField>
                </div>
              ) : null}
              {values.guardianMode === 'new' ? (
                <div className="grid grid-cols-2 gap-4 max-[650px]:grid-cols-1">
                  <FormField id="kayit-veli-ad" label="Veli adı soyadı" error={errors.guardianName}>
                    {(control) => <Input {...control} {...form.register('guardianName')} />}
                  </FormField>
                  <FormField
                    id="kayit-veli-telefon"
                    label="Veli telefonu"
                    error={errors.guardianPhone}
                  >
                    {(control) => (
                      <Input {...control} {...form.register('guardianPhone')} inputMode="tel" />
                    )}
                  </FormField>
                  <FormField
                    id="kayit-veli-yakinlik"
                    label="Yakınlık derecesi"
                    error={errors.relationship}
                  >
                    {(control) => (
                      <NativeSelect {...control} {...form.register('relationship')}>
                        {GUARDIAN_RELATIONSHIPS.map((item) => (
                          <NativeSelectOption key={item} value={item}>
                            {GUARDIAN_RELATIONSHIP_LABELS[item]}
                          </NativeSelectOption>
                        ))}
                      </NativeSelect>
                    )}
                  </FormField>
                </div>
              ) : null}
              {values.guardianMode === 'existing' ? (
                <FormField
                  id="kayit-veli-mevcut"
                  label="Mevcut veli"
                  error={errors.existingParentId}
                  description="Kardeş adayın velisi ve adayın telefonuyla eşleşen veliler önerilir."
                >
                  {(control) => (
                    <NativeSelect
                      {...control}
                      {...form.register('existingParentId', {
                        // Hak velinindir; veli değişince önceki velinin hakkı seçili kalmaz.
                        onChange: () => form.setValue('referralRewardId', ''),
                      })}
                    >
                      <NativeSelectOption value="">
                        {matches.data?.data.length ? 'Veli seçin' : 'Eşleşen veli yok'}
                      </NativeSelectOption>
                      {(matches.data?.data ?? []).map((match) => (
                        <NativeSelectOption key={match.parentId} value={match.parentId}>
                          {match.name} ({match.studentCount} {learner.noun}
                          {match.match === 'sibling' ? ', kardeş adayın velisi' : ''})
                        </NativeSelectOption>
                      ))}
                    </NativeSelect>
                  )}
                </FormField>
              ) : null}
            </>
          ) : null}

          {step === 2 ? (
            <>
              {institutionType === 'language_school' ? (
                <FormField id="kayit-saat" label="Paket ders saati" error={errors.lessonHours}>
                  {(control) => (
                    <Input {...control} {...form.register('lessonHours')} inputMode="numeric" />
                  )}
                </FormField>
              ) : null}
              {tariff.discounts.length > 0 ? (
                <fieldset className="grid gap-2 text-sm">
                  <legend className="mb-1 font-medium">İlan edilen indirimler</legend>
                  {tariff.discounts.map((discount) => (
                    <label key={discount.kind} className="flex min-h-6 items-center gap-2">
                      <input
                        type="checkbox"
                        className="size-4"
                        value={discount.kind}
                        {...form.register('discounts')}
                      />
                      {FEE_DISCOUNT_KIND_LABELS[discount.kind]}
                    </label>
                  ))}
                </fieldset>
              ) : null}
              {values.discounts?.includes('referral') ? (
                <ReferralRewardField
                  id="kayit-referans-hakki"
                  query={referralOwner}
                  error={errors.referralRewardId}
                  register={form.register('referralRewardId')}
                />
              ) : null}
              {awardable.length > 0 ? (
                <FormField
                  id="kayit-burs"
                  label="Burs programı (isteğe bağlı)"
                  description="Burs indirim tavanına girmez; bildirilmiş ve kontenjanı dolmamış programlar listelenir."
                  error={errors.scholarshipProgramId}
                >
                  {(control) => (
                    <NativeSelect
                      {...control}
                      {...form.register('scholarshipProgramId')}
                      className="w-full"
                    >
                      <NativeSelectOption value="">Burs yok</NativeSelectOption>
                      {awardable.map((item) => (
                        <NativeSelectOption key={item.id} value={item.id}>
                          {item.name} · {programValueLabel(item)}
                        </NativeSelectOption>
                      ))}
                    </NativeSelect>
                  )}
                </FormField>
              ) : null}
              {extraItems.length > 0 ? (
                <fieldset className="grid gap-2 text-sm">
                  <legend className="mb-1 font-medium">Talep edilen ek hizmetler</legend>
                  {extraItems.map((item) => (
                    <label
                      key={`${item.kind}-${item.level ?? ''}`}
                      className="flex min-h-6 items-center gap-2"
                    >
                      <input
                        type="checkbox"
                        className="size-4"
                        value={item.kind}
                        {...form.register('extras')}
                      />
                      {FEE_ITEM_KIND_LABELS[item.kind]} · {money(item.amountCents)}
                    </label>
                  ))}
                </fieldset>
              ) : null}
              <div className="grid grid-cols-2 gap-4 max-[650px]:grid-cols-1">
                <FormField id="kayit-taksit" label="Taksit sayısı" error={errors.installmentCount}>
                  {(control) => (
                    <NativeSelect {...control} {...form.register('installmentCount')}>
                      {offeredInstallmentCounts(tariff.paymentTerms).map((count) => (
                        <NativeSelectOption key={count} value={String(count)}>
                          {installmentOptionLabel(count, tariff.paymentTerms)}
                        </NativeSelectOption>
                      ))}
                    </NativeSelect>
                  )}
                </FormField>
                <FormField id="kayit-vade" label="İlk taksit tarihi" error={errors.firstDueDate}>
                  {(control) => (
                    <Input {...control} {...form.register('firstDueDate')} type="date" />
                  )}
                </FormField>
              </div>
            </>
          ) : null}

          {step === 3 ? (
            <>
              <dl className="grid gap-1 text-sm">
                {summary.map(([label, value]) => (
                  <div key={label} className="flex flex-wrap justify-between gap-3 border-b py-1.5">
                    <dt className="text-muted-foreground">{label}</dt>
                    <dd className="font-medium">{value}</dd>
                  </div>
                ))}
              </dl>
              <p role="note" className="rounded-xl border bg-surface-soft p-4 text-sm">
                {enrollmentConsentNote(learner)}
              </p>
            </>
          ) : null}

          {errors.root?.server?.message ? (
            <p role="alert" className="text-sm text-danger">
              {errors.root.server.message}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-3">
            {step > 0 ? (
              <Button
                type="button"
                variant="secondary"
                disabled={busy}
                onClick={() => goToStep(step - 1)}
              >
                Geri
              </Button>
            ) : null}
            <Button type="submit" disabled={busy} aria-busy={busy || undefined}>
              {step < STEPS.length - 1 ? 'Devam et' : 'Kaydı tamamla'}
            </Button>
          </div>
        </form>
      </section>

      {step >= 2 && preview.ok ? (
        <section
          aria-labelledby="odeme-onizleme"
          className="panel rounded-card border bg-surface p-6 max-[650px]:p-4"
        >
          <h2 id="odeme-onizleme" className="mb-2 text-lg font-semibold">
            Ödeme planı önizlemesi
          </h2>
          <dl className="grid gap-1 text-sm">
            {carriedOverFromYear === null ? null : (
              <Line
                label="Uygulanan tarife"
                value={`${String(carriedOverFromYear)}–${String(carriedOverFromYear + 1)} (önceki yıl)`}
              />
            )}
            {preview.price.paymentTerm ? (
              <Line
                label="Ödeme koşulu"
                value={contractPaymentTermLabel(preview.price.paymentTerm)}
              />
            ) : null}
            <Line label="İlan ücreti" value={money(preview.price.grossCents)} />
            {preview.price.discounts.map((line) => (
              <Line
                key={line.kind}
                label={`${DISCOUNT_LINE_LABELS[line.kind]} indirimi`}
                value={`-${money(line.amountCents)}`}
              />
            ))}
            {scholarshipCents > 0 ? (
              <Line
                label={`Burs · ${selectedProgram?.name ?? ''}`}
                value={`-${money(scholarshipCents)}`}
              />
            ) : null}
            <Line label="Net öğrenim ücreti" value={money(netCents)} strong />
            {preview.price.extras.map((line) => (
              <Line
                key={line.kind}
                label={FEE_ITEM_KIND_LABELS[line.kind]}
                value={money(line.amountCents)}
              />
            ))}
            {plan.map((amount, index) => (
              <Line
                key={`taksit-${String(index + 1)}`}
                label={`${index + 1}. taksit`}
                value={money(amount)}
              />
            ))}
          </dl>
        </section>
      ) : null}
    </div>
  )
}

function Line({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div
      className={`flex flex-wrap justify-between gap-3 border-b py-1.5 ${strong ? 'font-semibold' : ''}`}
    >
      <dt className={strong ? undefined : 'text-muted-foreground'}>{label}</dt>
      <dd className="font-medium">{value}</dd>
    </div>
  )
}
