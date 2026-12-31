import { zodResolver } from '@hookform/resolvers/zod'
import { useId, useMemo, useState, type ChangeEvent, type ComponentProps } from 'react'
import { Controller, useForm, useWatch, type UseFormReturn } from 'react-hook-form'
import {
  useArchiveScholarshipOffer,
  useArchiveScholarshipResult,
  useCreateScholarshipOffer,
  useDecideScholarshipOffer,
  useImportScholarshipResults,
  useRecordScholarshipResult,
  useScholarshipResults,
  useSendScholarshipOffer,
  type ScholarshipOfferRow,
  type ScholarshipResultRow,
} from '@kampus/react-shared/use-finance-scholarship-offers.ts'
import { useScholarshipPrograms } from '@kampus/react-shared/use-finance-scholarships.ts'
import {
  useScholarshipApplications,
  useScholarshipExams,
} from '@kampus/react-shared/use-prospect-scholarship-exams.ts'
import {
  SCHOLARSHIP_DECISION_CHANNEL_LABELS,
  SCHOLARSHIP_DECISION_CHANNELS,
  SCHOLARSHIP_RESULT_IMPORT_SAMPLE,
} from '@kampus/school-core/lib/finance-scholarship-offers.ts'
import { dateLabel, dayKey } from '@kampus/school-core/lib/format.ts'
import { ServerDataTable, type DataColumn } from '@/components/DataTable.tsx'
import { FormField } from '@/components/FormField.tsx'
import { Icon } from '@/components/Icon.tsx'
import { Modal } from '@/components/Modal.tsx'
import { QueryError } from '@/components/QueryError.tsx'
import { StatusBadge } from '@/components/StatusBadge.tsx'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Textarea } from '@/components/ui/textarea'
import { useDebouncedValue } from '@/hooks/use-debounced-value.ts'
import { useScholarshipOfferPdf } from '@/hooks/use-finance-scholarship-offer-pdf.ts'
import { useListState } from '@/hooks/use-list-state.ts'
import { saveBlob } from '@/lib/download.ts'
import { ACTIONS_KEY } from '@/lib/list-view.ts'
import { notify } from '@/lib/notify.ts'
import { applicationOptionLabel } from '../crm/prospect-scholarship-exam-forms.ts'
import { PdfDialogButton } from './CorporateParts.tsx'
import {
  awardHint,
  decisionBody,
  decisionFormSchema,
  defaultValidUntil,
  importFormSchema,
  OFFER_STATUS_TONES,
  offerBody,
  offerFormSchema,
  offerStatusText,
  resultBody,
  resultDefaults,
  resultFormSchema,
  scoreText,
  suggestionText,
  type DecisionFormValues,
  type ImportFormValues,
  type OfferFormValues,
  type ResultFormValues,
} from './finance-scholarship-offer-forms.ts'
import { FinanceStudentSearch } from './FinanceStudentSearch.tsx'
import { awardablePrograms, programValueLabel } from './scholarship-forms.ts'

type Row = ScholarshipResultRow & { candidate: string; exam: string; result: string; hint: string }
type Years = readonly [number, number]
type Decision = { row: ScholarshipResultRow; offer: ScholarshipOfferRow }

const NO_SORT: readonly string[] = []
const MOBILE = ['candidate', 'offer', ACTIONS_KEY]
const dayText = (day: string) => dateLabel(day, { year: 'numeric' })
const yearLabel = (year: number) => `${String(year)}–${String(year + 1)}`

/**
 * Bursluluk sınavı sonuçları ve burs teklifleri (DOM-FIN-168; ON-137; K-562…K-564). Yönetici sonucu
 * elle ya da CSV'den girer, öneriyle (ya da gerekçeyle başka programla) süreli teklif oluşturur,
 * mektubu PDF olarak verir ve veli/adayın kabul ya da reddini onun adına kaydeder. Kabulden sonra
 * burs kesin kayıtta ya da yenilemede aynı programla atanır. Ön büro yalnız görür.
 */
export function FinanceScholarshipOffersSection({
  canManage,
  academicYear,
}: {
  canManage: boolean
  academicYear: number
}) {
  const years = [academicYear + 1, academicYear] as const
  const filters = useMemo(
    () => [
      {
        key: 'academicYear',
        label: 'Eğitim yılı',
        type: 'select' as const,
        options: [academicYear + 1, academicYear].map((year) => ({
          value: String(year),
          label: yearLabel(year),
        })),
      },
    ],
    [academicYear],
  )
  const list = useListState('burs-teklifleri', { urlPrefix: 'teklif_' })
  const search = useDebouncedValue(list.state.query).trim()
  const yearFilter = Number(list.state.filters.academicYear)
  const results = useScholarshipResults({
    page: list.state.page,
    pageSize: list.state.pageSize,
    ...(search.length >= 2 ? { q: search } : {}),
    ...(Number.isInteger(yearFilter) && yearFilter > 0 ? { academicYear: yearFilter } : {}),
  })
  const sendOffer = useSendScholarshipOffer()
  const archiveOffer = useArchiveScholarshipOffer()
  const archiveResult = useArchiveScholarshipResult()
  const [entering, setEntering] = useState(false)
  const [importing, setImporting] = useState(false)
  const [offering, setOffering] = useState<ScholarshipResultRow | null>(null)
  const [deciding, setDeciding] = useState<Decision | null>(null)
  const busy = sendOffer.isPending || archiveOffer.isPending || archiveResult.isPending

  const rows = useMemo(
    () =>
      results.data?.data.map((row): Row => ({
        ...row,
        candidate: row.candidateName,
        exam: `${row.examName} · ${dayText(row.examDate)}`,
        result: scoreText(row),
        hint:
          row.offer?.status === 'accepted'
            ? awardHint(row, row.offer)
            : row.offer?.status === 'sent' || row.offer?.status === 'draft'
              ? `Son gün ${dayText(row.offer.validUntilDate)}`
              : '',
      })),
    [results.data],
  )

  const columns = useMemo<DataColumn<Row>[]>(() => {
    async function send(offer: ScholarshipOfferRow) {
      const outcome = await sendOffer.submit({ offerId: offer.id, version: offer.version })
      if (outcome.status === 'success') notify.success('Teklif gönderildi olarak işaretlendi.')
    }
    async function dropOffer(offer: ScholarshipOfferRow) {
      const outcome = await archiveOffer.submit({ offerId: offer.id, version: offer.version })
      if (outcome.status === 'success') notify.success('Taslak teklif silindi.')
    }
    async function dropResult(row: ScholarshipResultRow) {
      const outcome = await archiveResult.submit({ resultId: row.id, version: row.version })
      if (outcome.status === 'success') notify.success('Sınav sonucu silindi.')
    }
    return [
      { key: 'candidate', label: 'Aday' },
      { key: 'exam', label: 'Sınav' },
      { key: 'result', label: 'Puan' },
      { key: 'suggestion', label: 'Öneri', cell: (row) => suggestionText(row) },
      {
        key: 'offer',
        label: 'Teklif',
        cell: (row) => (
          <div className="grid gap-1">
            <span className="flex flex-wrap items-center gap-2">
              <StatusBadge
                text={offerStatusText(row.offer)}
                tone={row.offer === null ? 'gray' : OFFER_STATUS_TONES[row.offer.status]}
              />
              {row.offer ? (
                <span className="text-sm">{`${row.offer.program.name} · ${programValueLabel(row.offer.program)}`}</span>
              ) : null}
            </span>
            {row.hint ? <span className="text-sm text-muted-foreground">{row.hint}</span> : null}
          </div>
        ),
      },
      {
        key: ACTIONS_KEY,
        label: 'İşlemler',
        cell: (row) => {
          const offer = row.offer
          const canOffer =
            offer === null || offer.status === 'rejected' || offer.status === 'expired'
          return (
            <span className="flex flex-wrap gap-2">
              {canManage && canOffer ? (
                <Button
                  className="min-h-11"
                  aria-label={`${row.candidate} için teklif oluştur`}
                  disabled={busy}
                  onClick={() => setOffering(row)}
                >
                  Teklif oluştur
                </Button>
              ) : null}
              {canManage && offer?.status === 'draft' ? (
                <>
                  <Button
                    className="min-h-11"
                    aria-label={`${row.candidate} teklifini gönder`}
                    disabled={busy}
                    onClick={() => void send(offer)}
                  >
                    Gönderildi işaretle
                  </Button>
                  <Button
                    className="min-h-11"
                    variant="ghost"
                    aria-label={`${row.candidate} taslak teklifini sil`}
                    disabled={busy}
                    onClick={() => void dropOffer(offer)}
                  >
                    Taslağı sil
                  </Button>
                </>
              ) : null}
              {canManage && offer?.status === 'sent' ? (
                <Button
                  className="min-h-11"
                  aria-label={`${row.candidate} kabul ya da reddini kaydet`}
                  disabled={busy}
                  onClick={() => setDeciding({ row, offer })}
                >
                  Kabul/ret kaydet
                </Button>
              ) : null}
              {offer ? (
                <PdfDialogButton
                  label="Teklif mektubu"
                  title="Burs teklif mektubu"
                  accessibleName={`${row.candidate} burs teklif mektubu`}
                  id={{ result: row, offer }}
                  usePdf={useScholarshipOfferPdf}
                />
              ) : null}
              {canManage && !row.hasOffers ? (
                <Button
                  className="min-h-11"
                  variant="ghost"
                  aria-label={`${row.candidate} sonucunu sil`}
                  disabled={busy}
                  onClick={() => void dropResult(row)}
                >
                  Sonucu sil
                </Button>
              ) : null}
            </span>
          )
        },
      },
    ]
  }, [archiveOffer, archiveResult, busy, canManage, sendOffer])

  return (
    <section
      aria-labelledby="burs-teklifleri"
      className="panel overflow-hidden rounded-card border bg-surface"
    >
      <header className="panel-heading flex flex-wrap items-start justify-between gap-3 px-6 pt-6 pb-2">
        <div className="grid gap-1">
          <h2 id="burs-teklifleri" className="text-lg font-semibold">
            Bursluluk sınavı ve burs teklifleri
          </h2>
          <p className="text-sm text-muted-foreground">
            Öneri, sınav eşiği tutan bildirilmiş en yüksek oranlı programdır. Süresi dolan teklif
            kabul edilemez; kabulden sonra burs kesin kayıtta ya da yenilemede atanır ve indirim
            tavanına girmez.
          </p>
        </div>
        {canManage ? (
          <span className="flex flex-wrap gap-2">
            <Button variant="secondary" className="min-h-11" onClick={() => setImporting(true)}>
              <Icon name="Upload" size={17} aria-hidden="true" />
              CSV'den al
            </Button>
            <Button className="min-h-11" onClick={() => setEntering(true)}>
              <Icon name="Plus" size={17} aria-hidden="true" />
              Sonuç gir
            </Button>
          </span>
        ) : null}
      </header>
      <ServerDataTable
        list={list}
        rows={rows}
        total={results.data?.meta.total ?? 0}
        sortable={NO_SORT}
        filters={filters}
        columns={columns}
        mobileColumns={MOBILE}
        caption="Bursluluk sınavı sonuçları"
        empty="Henüz sınav sonucu yok."
        emptyFiltered="Bu arama ya da süzgeçle eşleşen sonuç yok."
        loading={results.isPending}
        fetching={results.isFetching && !results.isPending}
        error={
          results.error ? (
            <QueryError error={results.error} onRetry={() => void results.refetch()} />
          ) : undefined
        }
      />
      {entering ? <ResultModal years={years} onClose={() => setEntering(false)} /> : null}
      {importing ? <ImportModal years={years} onClose={() => setImporting(false)} /> : null}
      {offering ? <OfferModal row={offering} onClose={() => setOffering(null)} /> : null}
      {deciding ? <DecisionModal target={deciding} onClose={() => setDeciding(null)} /> : null}
    </section>
  )
}

function YearSelect({
  years,
  ...props
}: { years: readonly number[] } & Omit<ComponentProps<'select'>, 'size'>) {
  return (
    <NativeSelect className="w-full" {...props}>
      {years.map((year) => (
        <NativeSelectOption key={year} value={String(year)}>
          {yearLabel(year)}
        </NativeSelectOption>
      ))}
    </NativeSelect>
  )
}

const RESULT_FORM = 'burs-sonuc-formu'

function ResultModal({ years, onClose }: { years: Years; onClose: () => void }) {
  const record = useRecordScholarshipResult()
  const form = useForm<ResultFormValues>({
    resolver: zodResolver(resultFormSchema),
    defaultValues: resultDefaults(years[0]),
  })
  const kind = useWatch({ control: form.control, name: 'subjectKind' })
  const busy = record.isPending || form.formState.isSubmitting
  const errors = form.formState.errors

  const onSubmit = form.handleSubmit(async (values) => {
    const outcome = await record.submit(resultBody(values), {
      setError: (_name, error) => form.setError('root.server', error),
    })
    if (outcome.status === 'success') {
      notify.success('Sınav sonucu kaydedildi.')
      onClose()
    }
  })

  return (
    <Modal
      open
      size="wide"
      onOpenChange={(open) => (open ? undefined : onClose())}
      title="Sınav sonucu gir"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Vazgeç
          </Button>
          <Button type="submit" form={RESULT_FORM} disabled={busy} aria-busy={busy || undefined}>
            Kaydet
          </Button>
        </>
      }
    >
      <form id={RESULT_FORM} noValidate onSubmit={(e) => void onSubmit(e)} className="grid gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField id="sonuc-yil" label="Burs eğitim yılı" error={errors.academicYear}>
            {(control) => (
              <YearSelect
                {...control}
                {...form.register('academicYear')}
                years={years}
                disabled={busy}
              />
            )}
          </FormField>
          <FormField id="sonuc-sinav" label="Sınav adı" error={errors.examName}>
            {(control) => <Input {...control} {...form.register('examName')} disabled={busy} />}
          </FormField>
          <FormField id="sonuc-gun" label="Sınav günü" error={errors.examDate}>
            {(control) => (
              <Input {...control} {...form.register('examDate')} type="date" disabled={busy} />
            )}
          </FormField>
          <FormField id="sonuc-kim" label="Sınava giren" error={errors.subjectKind}>
            {(control) => (
              <NativeSelect
                {...control}
                {...form.register('subjectKind', {
                  onChange: () => form.setValue('subjectId', ''),
                })}
                className="w-full"
                disabled={busy}
              >
                <NativeSelectOption value="prospect">Kayıtlı aday</NativeSelectOption>
                <NativeSelectOption value="student">Öğrenci</NativeSelectOption>
                <NativeSelectOption value="external">Dışarıdan katılan</NativeSelectOption>
                <NativeSelectOption value="application">Bursluluk başvurusu</NativeSelectOption>
              </NativeSelect>
            )}
          </FormField>
        </div>
        {kind === 'application' ? (
          <ResultApplicationPicker form={form} years={years} disabled={busy} />
        ) : kind === 'external' ? (
          <FormField id="sonuc-ad" label="Adı soyadı" error={errors.candidateName}>
            {(control) => (
              <Input {...control} {...form.register('candidateName')} disabled={busy} />
            )}
          </FormField>
        ) : (
          <Controller
            control={form.control}
            name="subjectId"
            render={({ field, fieldState }) => (
              <FinanceStudentSearch
                collection={kind === 'student' ? 'students' : 'prospects'}
                label={kind === 'student' ? 'Öğrenci ara' : 'Aday ara'}
                value={field.value}
                onChange={field.onChange}
                error={fieldState.error?.message}
                disabled={busy}
              />
            )}
          />
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField id="sonuc-puan" label="Puan" error={errors.score}>
            {(control) => (
              <Input {...control} {...form.register('score')} inputMode="decimal" disabled={busy} />
            )}
          </FormField>
          <FormField id="sonuc-sira" label="Sıra (isteğe bağlı)" error={errors.rank}>
            {(control) => (
              <Input {...control} {...form.register('rank')} inputMode="numeric" disabled={busy} />
            )}
          </FormField>
        </div>
        {errors.root?.server?.message ? (
          <p role="alert" className="text-sm text-danger">
            {errors.root.server.message}
          </p>
        ) : null}
      </form>
    </Modal>
  )
}

/**
 * Sonucu bursluluk başvurusuna bağlar (DOM-KAY-047, K-567): sınav seçilince sınav adı ve yılı,
 * başvuru seçilince sınav günü (oturumun günü) dolar; listede yalnız sonucu girilmemiş etkin
 * başvurular vardır.
 */
function ResultApplicationPicker({
  form,
  years,
  disabled,
}: {
  form: UseFormReturn<ResultFormValues>
  years: Years
  disabled: boolean
}) {
  const examId = useWatch({ control: form.control, name: 'scholarshipExamId' })
  const exams = useScholarshipExams({ pageSize: 100 })
  const applications = useScholarshipApplications(examId === '' ? null : examId, {
    pageSize: 100,
    status: 'active',
    withoutResult: 'true',
  })
  const errors = form.formState.errors
  const choose = (id: string) => {
    form.setValue('subjectId', '')
    const exam = exams.data?.data.find((item) => item.id === id)
    if (!exam) return
    form.setValue('examName', exam.name, { shouldValidate: true })
    const first = exam.sessions[0]
    if (first) form.setValue('examDate', first.date, { shouldValidate: true })
    if ((years as readonly number[]).includes(exam.academicYear))
      form.setValue('academicYear', String(exam.academicYear))
  }
  const failure = exams.error ?? applications.error
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <FormField id="sonuc-bursluluk" label="Bursluluk sınavı">
        {(control) => (
          <NativeSelect
            {...control}
            {...form.register('scholarshipExamId', {
              onChange: (event: ChangeEvent<HTMLSelectElement>) => choose(event.target.value),
            })}
            className="w-full"
            disabled={disabled || !exams.data}
          >
            <NativeSelectOption value="">
              {exams.data ? 'Sınavı seçin' : 'Sınavlar yükleniyor…'}
            </NativeSelectOption>
            {exams.data?.data.map((item) => (
              <NativeSelectOption key={item.id} value={item.id}>
                {item.name}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        )}
      </FormField>
      <FormField id="sonuc-basvuru" label="Başvuru" error={errors.subjectId}>
        {(control) => (
          <NativeSelect
            {...control}
            {...form.register('subjectId', {
              // Sınav günü başvurunun oturumundandır (birden çok oturumlu sınav).
              onChange: (event: ChangeEvent<HTMLSelectElement>) => {
                const day = applications.data?.data.find((item) => item.id === event.target.value)
                  ?.session?.date
                if (day) form.setValue('examDate', day, { shouldValidate: true })
              },
            })}
            className="w-full"
            disabled={disabled || examId === '' || !applications.data}
          >
            <NativeSelectOption value="">
              {applications.data?.data.length === 0
                ? 'Sonucu girilmemiş başvuru yok'
                : 'Başvuruyu seçin'}
            </NativeSelectOption>
            {applications.data?.data.map((item) => (
              <NativeSelectOption key={item.id} value={item.id}>
                {applicationOptionLabel(item)}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        )}
      </FormField>
      {failure ? (
        <p role="alert" className="text-sm text-danger sm:col-span-2">
          Başvurular yüklenemedi. Aday modülü kapalıysa sonucu aday ya da adla girin.
        </p>
      ) : null}
    </div>
  )
}

const IMPORT_FORM = 'burs-csv-formu'

function ImportModal({ years, onClose }: { years: Years; onClose: () => void }) {
  const importResults = useImportScholarshipResults()
  const fileId = useId()
  const form = useForm<ImportFormValues>({
    resolver: zodResolver(importFormSchema),
    defaultValues: {
      academicYear: String(years[0]),
      examName: '',
      examDate: '',
      csv: '',
    },
  })
  const csv = useWatch({ control: form.control, name: 'csv' })
  const busy = importResults.isPending || form.formState.isSubmitting
  const errors = form.formState.errors

  async function read(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget
    const file = input.files?.[0]
    if (!file) return
    try {
      form.setValue('csv', await file.text(), { shouldValidate: true })
    } catch (error) {
      notify.error('CSV okunamadı. UTF-8 olarak kaydedip tekrar deneyin.', error)
    }
  }

  const onSubmit = form.handleSubmit(async (values) => {
    const outcome = await importResults.submit(
      { ...values, academicYear: Number(values.academicYear) },
      { setError: (_name, error) => form.setError('csv', error) },
    )
    if (outcome.status === 'success') {
      notify.success(`${String(outcome.data.data.imported)} sınav sonucu aktarıldı.`)
      onClose()
    }
  })

  return (
    <Modal
      open
      onOpenChange={(open) => (open ? undefined : onClose())}
      title="Sınav sonuçlarını CSV'den al"
      description="Başlıklar: ad soyad; puan; sıra; başvuru no (sıra ve başvuru no isteğe bağlı). Başvuru no yazılan satır bursluluk başvurusuna bağlanır, ad boş bırakılabilir. Tek hatalı satırda hiçbir sonuç yazılmaz."
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Vazgeç
          </Button>
          <Button type="submit" form={IMPORT_FORM} disabled={busy} aria-busy={busy || undefined}>
            Aktar
          </Button>
        </>
      }
    >
      <form id={IMPORT_FORM} noValidate onSubmit={(e) => void onSubmit(e)} className="grid gap-4">
        <FormField id="csv-yil" label="Burs eğitim yılı" error={errors.academicYear}>
          {(control) => (
            <YearSelect
              {...control}
              {...form.register('academicYear')}
              years={years}
              disabled={busy}
            />
          )}
        </FormField>
        <FormField id="csv-sinav" label="Sınav adı" error={errors.examName}>
          {(control) => <Input {...control} {...form.register('examName')} disabled={busy} />}
        </FormField>
        <FormField id="csv-gun" label="Sınav günü" error={errors.examDate}>
          {(control) => (
            <Input {...control} {...form.register('examDate')} type="date" disabled={busy} />
          )}
        </FormField>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          className="justify-self-start"
          onClick={() =>
            saveBlob(
              new Blob(['\uFEFF', SCHOLARSHIP_RESULT_IMPORT_SAMPLE], {
                type: 'text/csv;charset=utf-8',
              }),
              'bursluluk-sonuc-sablonu.csv',
            )
          }
        >
          <Icon name="Download" size={16} aria-hidden="true" />
          CSV şablonunu indir
        </Button>
        <div className="grid gap-1.5">
          <Label htmlFor={fileId}>CSV dosyası</Label>
          <Input
            id={fileId}
            type="file"
            accept=".csv,text/csv,.txt"
            disabled={busy}
            aria-invalid={Boolean(errors.csv)}
            onChange={(event) => void read(event)}
          />
          {errors.csv?.message ? (
            <p role="alert" className="text-sm text-danger">
              {errors.csv.message}
            </p>
          ) : csv ? (
            <p role="status" className="text-sm text-muted-foreground">
              Dosya okundu.
            </p>
          ) : null}
        </div>
      </form>
    </Modal>
  )
}

const OFFER_FORM = 'burs-teklif-formu'

function OfferModal({ row, onClose }: { row: ScholarshipResultRow; onClose: () => void }) {
  const create = useCreateScholarshipOffer()
  const programs = useScholarshipPrograms({ academicYear: row.academicYear, pageSize: 100 })
  const [today] = useState(() => dayKey(Date.now()))
  const suggested = row.suggestion?.programId ?? null
  const form = useForm<OfferFormValues>({
    resolver: zodResolver(offerFormSchema(suggested)),
    defaultValues: {
      programId: suggested ?? '',
      validUntilDate: defaultValidUntil(today),
      overrideReason: '',
    },
  })
  const programId = useWatch({ control: form.control, name: 'programId' })
  const busy = create.isPending || form.formState.isSubmitting
  const errors = form.formState.errors
  const options = awardablePrograms(programs.data?.data ?? [])

  const onSubmit = form.handleSubmit(async (values) => {
    const outcome = await create.submit(offerBody(values, row.id, suggested), {
      setError: (name, error) => {
        if (name === 'programId' || name === 'validUntilDate' || name === 'overrideReason')
          form.setError(name, error, { shouldFocus: true })
        else form.setError('root.server', error)
      },
    })
    if (outcome.status === 'success') {
      notify.success('Taslak teklif oluşturuldu.')
      onClose()
    }
  })

  return (
    <Modal
      open
      onOpenChange={(open) => (open ? undefined : onClose())}
      title="Burs teklifi oluştur"
      description={`${row.candidateName} · ${scoreText(row)} · Öneri: ${suggestionText(row)}`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Vazgeç
          </Button>
          <Button type="submit" form={OFFER_FORM} disabled={busy} aria-busy={busy || undefined}>
            Taslak oluştur
          </Button>
        </>
      }
    >
      <form id={OFFER_FORM} noValidate onSubmit={(e) => void onSubmit(e)} className="grid gap-4">
        <FormField id="teklif-program" label="Burs programı" error={errors.programId}>
          {(control) => (
            <NativeSelect
              {...control}
              {...form.register('programId')}
              // Seçenekler sorgudan sonra gelir; denetimli değer önerilen programı korur.
              value={programId}
              className="w-full"
              disabled={busy || programs.isPending}
            >
              <NativeSelectOption value="">Seçin</NativeSelectOption>
              {options.map((program) => (
                <NativeSelectOption key={program.id} value={program.id}>
                  {`${program.name} · ${programValueLabel(program)}${program.id === suggested ? ' (önerilen)' : ''}`}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          )}
        </FormField>
        <FormField id="teklif-son-gun" label="Geçerlilik son günü" error={errors.validUntilDate}>
          {(control) => (
            <Input
              {...control}
              {...form.register('validUntilDate')}
              type="date"
              min={today}
              disabled={busy}
            />
          )}
        </FormField>
        {programId !== '' && programId !== suggested ? (
          <FormField
            id="teklif-gerekce"
            label="Önerilenden farklı program gerekçesi"
            error={errors.overrideReason}
          >
            {(control) => (
              <Textarea
                {...control}
                {...form.register('overrideReason')}
                rows={2}
                disabled={busy}
              />
            )}
          </FormField>
        ) : null}
        {errors.root?.server?.message ? (
          <p role="alert" className="text-sm text-danger">
            {errors.root.server.message}
          </p>
        ) : null}
      </form>
    </Modal>
  )
}

const DECISION_FORM = 'burs-karar-formu'

function DecisionModal({ target, onClose }: { target: Decision; onClose: () => void }) {
  const decide = useDecideScholarshipOffer()
  const [today] = useState(() => dayKey(Date.now()))
  const form = useForm<DecisionFormValues>({
    resolver: zodResolver(decisionFormSchema),
    defaultValues: { decision: 'accepted', channel: 'in_person', decidedDate: today },
  })
  const busy = decide.isPending || form.formState.isSubmitting
  const errors = form.formState.errors

  const onSubmit = form.handleSubmit(async (values) => {
    const outcome = await decide.submit(
      { offerId: target.offer.id, version: target.offer.version, body: decisionBody(values) },
      {
        setError: (name, error) => {
          if (name === 'decidedDate') form.setError(name, error, { shouldFocus: true })
          else form.setError('root.server', error)
        },
      },
    )
    if (outcome.status === 'success') {
      notify.success(values.decision === 'accepted' ? 'Kabul kaydedildi.' : 'Ret kaydedildi.')
      onClose()
    }
  })

  return (
    <Modal
      open
      onOpenChange={(open) => (open ? undefined : onClose())}
      title="Kabul ya da reddi kaydet"
      description={`${target.row.candidateName} · ${target.offer.program.name} · son gün ${dayText(target.offer.validUntilDate)}. Veli ya da aday adına kaydedilir.`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Vazgeç
          </Button>
          <Button type="submit" form={DECISION_FORM} disabled={busy} aria-busy={busy || undefined}>
            Kaydet
          </Button>
        </>
      }
    >
      <form id={DECISION_FORM} noValidate onSubmit={(e) => void onSubmit(e)} className="grid gap-4">
        <FormField id="karar-tur" label="Karar" error={errors.decision}>
          {(control) => (
            <NativeSelect
              {...control}
              {...form.register('decision')}
              className="w-full"
              disabled={busy}
            >
              <NativeSelectOption value="accepted">Kabul etti</NativeSelectOption>
              <NativeSelectOption value="rejected">Reddetti</NativeSelectOption>
            </NativeSelect>
          )}
        </FormField>
        <FormField id="karar-kanal" label="Bildirim kanalı" error={errors.channel}>
          {(control) => (
            <NativeSelect
              {...control}
              {...form.register('channel')}
              className="w-full"
              disabled={busy}
            >
              {SCHOLARSHIP_DECISION_CHANNELS.map((channel) => (
                <NativeSelectOption key={channel} value={channel}>
                  {SCHOLARSHIP_DECISION_CHANNEL_LABELS[channel]}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          )}
        </FormField>
        <FormField id="karar-gun" label="Karar günü" error={errors.decidedDate}>
          {(control) => (
            <Input
              {...control}
              {...form.register('decidedDate')}
              type="date"
              max={today}
              disabled={busy}
            />
          )}
        </FormField>
        {errors.root?.server?.message ? (
          <p role="alert" className="text-sm text-danger">
            {errors.root.server.message}
          </p>
        ) : null}
      </form>
    </Modal>
  )
}
