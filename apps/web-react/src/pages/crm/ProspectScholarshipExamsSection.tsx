import { zodResolver } from '@hookform/resolvers/zod'
import { useMemo, useState } from 'react'
import { Controller, useForm, useWatch, type Control } from 'react-hook-form'
import { usePublishSchoolEvent } from '@kampus/react-shared/use-finance-school-calendar.ts'
import {
  useCancelScholarshipApplication,
  useCreateScholarshipApplication,
  useCreateScholarshipExam,
  useCreateScholarshipSession,
  useMoveScholarshipApplication,
  useScholarshipApplications,
  useScholarshipExams,
  useUpdateScholarshipSession,
  type ScholarshipApplicationRow,
  type ScholarshipExamRow,
  type ScholarshipSessionRow,
} from '@kampus/react-shared/use-prospect-scholarship-exams.ts'
import { dayKey } from '@kampus/school-core/lib/format.ts'
import {
  SCHOLARSHIP_APPLICATION_STATUS_LABELS,
  SCHOLARSHIP_APPLICATION_STATUSES,
} from '@kampus/school-core/lib/prospect-scholarship-exams.ts'
import { OPEN_PROSPECT_STAGES } from '@kampus/school-core/lib/prospects.ts'
import { DataTable, ServerDataTable, type DataColumn } from '@/components/DataTable.tsx'
import { FormField } from '@/components/FormField.tsx'
import { Icon } from '@/components/Icon.tsx'
import { Modal } from '@/components/Modal.tsx'
import { QueryError } from '@/components/QueryError.tsx'
import { StatusBadge } from '@/components/StatusBadge.tsx'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { useCoreAll } from '@/hooks/use-core-collection.ts'
import { useDebouncedValue } from '@/hooks/use-debounced-value.ts'
import { useListState } from '@/hooks/use-list-state.ts'
import { useScholarshipTicketPdf } from '@/hooks/use-prospect-scholarship-exam-pdf.ts'
import { ACTIONS_KEY } from '@/lib/list-view.ts'
import { notify } from '@/lib/notify.ts'
import { RootError } from '../management/FormParts.tsx'
import { PdfDialogButton } from '../finance/CorporateParts.tsx'
import { PRIVACY_NOTICE_TEXT } from './prospect-forms.ts'
import {
  APPLICATION_STATUS_TONES,
  applicationActions,
  applicationBody,
  applicationDefaults,
  applicationFormField,
  applicationFormSchema,
  applicationListRow,
  createSessionBody,
  examBody,
  examDefaults,
  examFormSchema,
  GRADE_OPTIONS,
  gradeLabel,
  SESSION_STATUS_TONES,
  sessionDefaults,
  sessionFormField,
  sessionFormSchema,
  sessionLabel,
  sessionListRow,
  sessionOpen,
  sessionRulesBody,
  yearLabel,
  type ApplicationFormValues,
  type ApplicationListRow,
  type ExamFormValues,
  type SessionFormValues,
  type SessionListRow,
} from './prospect-scholarship-exam-forms.ts'

const NO_SORT: readonly string[] = []
const APPLICATION_FILTERS = [
  {
    key: 'status',
    label: 'Başvuru durumu',
    type: 'select' as const,
    options: SCHOLARSHIP_APPLICATION_STATUSES.map((value) => ({
      value,
      label: SCHOLARSHIP_APPLICATION_STATUS_LABELS[value],
    })),
  },
]
const text = (value: unknown) => (typeof value === 'string' && value !== '' ? value : null)
const pick = <T extends string>(values: readonly T[], value: string | null): T | undefined =>
  values.find((item) => item === value)
const fieldSetter =
  <F extends string>(
    toField: (path: string) => F | null,
    set: (name: F | 'root.server', error: { type: string; message: string }) => void,
  ) =>
  (name: string, error: { type: string; message: string }) => {
    const field = toField(name)
    set(field ?? 'root.server', error)
  }

/**
 * Bursluluk sınavı (DOM-KAY-047; ON-136): yönetici sınavı ve oturumlarını tanımlar (oturum okul
 * takviminde taslak açılır, buradan ya da takvimden yayımlanır), ön büro ve yönetici başvuru alır,
 * oturum değiştirir, iptal eder ve sınav giriş belgesini indirir. Sonuç girişi Burs teklifleri
 * ekranındadır; başvuru oradan seçilir (K-567).
 */
export function ProspectScholarshipExamsSection({ canManage }: { canManage: boolean }) {
  const list = useListState('bursluluk-sinavlari', { urlPrefix: 'bursluluk_' })
  const search = useDebouncedValue(list.state.query).trim()
  const [thisYear] = useState(() => new Date().getFullYear())
  const yearFilters = useMemo(
    () => [
      {
        key: 'academicYear',
        label: 'Burs eğitim yılı',
        type: 'select' as const,
        options: [thisYear - 1, thisYear, thisYear + 1].map((year) => ({
          value: String(year),
          label: yearLabel(year),
        })),
      },
    ],
    [thisYear],
  )
  const year = text(list.state.filters.academicYear)
  const exams = useScholarshipExams({
    page: list.state.page,
    pageSize: list.state.pageSize,
    ...(search.length >= 1 ? { q: search } : {}),
    ...(year ? { academicYear: Number(year) } : {}),
  })
  const [creating, setCreating] = useState(false)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const byId = useMemo(
    () => new Map((exams.data?.data ?? []).map((item) => [item.id, item])),
    [exams.data],
  )
  const selected = selectedId === null ? undefined : byId.get(selectedId)
  const rows = useMemo(
    () =>
      exams.data?.data.map((exam) => ({
        id: exam.id,
        name: exam.name,
        year: yearLabel(exam.academicYear),
        sessions: String(exam.sessions.length),
        applications: String(exam.applicationCount),
      })),
    [exams.data],
  )
  const columns = useMemo<DataColumn<NonNullable<typeof rows>[number]>[]>(
    () => [
      { key: 'name', label: 'Sınav' },
      { key: 'year', label: 'Burs eğitim yılı' },
      { key: 'sessions', label: 'Oturum' },
      { key: 'applications', label: 'Başvuru' },
      {
        key: ACTIONS_KEY,
        label: 'İşlemler',
        cell: (row) => (
          <Button
            size="sm"
            variant="secondary"
            aria-label={`${row.name} sınavını aç`}
            aria-pressed={selectedId === row.id}
            onClick={() => setSelectedId(row.id)}
          >
            Oturum ve başvurular
          </Button>
        ),
      },
    ],
    [selectedId],
  )

  return (
    <>
      <section
        aria-labelledby="bursluluk-sinavlari"
        className="panel mb-6 overflow-hidden rounded-card border bg-surface"
      >
        <header className="panel-heading flex flex-wrap items-start justify-between gap-3 px-6 pt-6 pb-2">
          <div>
            <h2 id="bursluluk-sinavlari" className="text-lg font-semibold">
              Bursluluk sınavları
            </h2>
            <p className="text-sm text-muted-foreground">
              Sınav ücretsizdir. Oturumlar okul takviminde taslak açılır; yayımlanınca başvuru
              alınır. Herkese açık başvuru formu yoktur.
            </p>
          </div>
          {canManage ? (
            <Button onClick={() => setCreating(true)}>
              <Icon name="Plus" size={17} aria-hidden="true" />
              Yeni sınav
            </Button>
          ) : null}
        </header>
        <ServerDataTable
          list={list}
          rows={rows}
          total={exams.data?.meta.total ?? 0}
          sortable={NO_SORT}
          columns={columns}
          filters={yearFilters}
          mobileColumns={['name', 'applications']}
          caption="Bursluluk sınavları"
          empty="Henüz bursluluk sınavı yok."
          emptyFiltered="Bu seçimle eşleşen sınav yok."
          loading={exams.isPending}
          fetching={exams.isFetching && !exams.isPending}
          error={
            exams.error ? (
              <QueryError error={exams.error} onRetry={() => void exams.refetch()} />
            ) : undefined
          }
        />
        {creating ? (
          <ExamFormModal
            year={thisYear}
            onClose={() => setCreating(false)}
            onCreated={(id) => setSelectedId(id)}
          />
        ) : null}
      </section>
      {selected ? (
        <>
          <SessionsSection exam={selected} canManage={canManage} />
          <ApplicationsSection exam={selected} />
        </>
      ) : null}
    </>
  )
}

const EXAM_FORM = 'bursluluk-sinav-formu'

function ExamFormModal({
  year,
  onClose,
  onCreated,
}: {
  year: number
  onClose: () => void
  onCreated: (id: string) => void
}) {
  const create = useCreateScholarshipExam()
  const form = useForm<ExamFormValues>({
    resolver: zodResolver(examFormSchema),
    defaultValues: examDefaults(year),
  })
  const busy = create.isPending || form.formState.isSubmitting
  const errors = form.formState.errors
  const onSubmit = form.handleSubmit(async (values) => {
    const outcome = await create.submit(examBody(values), {
      setError: (name: string, error: { type: string; message: string }) =>
        form.setError(name === 'name' || name === 'academicYear' ? name : 'root.server', error),
    })
    if (outcome.status === 'success') {
      notify.success(`${outcome.data.data.name} eklendi; oturum ekleyin.`)
      onCreated(outcome.data.data.id)
      onClose()
    }
  })
  return (
    <Modal
      open
      onOpenChange={(open) => (open ? undefined : onClose())}
      title="Yeni bursluluk sınavı"
      description="Gün, saat, salon, kontenjan ve sınıf düzeyleri oturumlarda tanımlanır."
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Vazgeç
          </Button>
          <Button type="submit" form={EXAM_FORM} disabled={busy} aria-busy={busy || undefined}>
            Kaydet
          </Button>
        </>
      }
    >
      <form
        id={EXAM_FORM}
        noValidate
        aria-label="Yeni bursluluk sınavı"
        onSubmit={(event) => void onSubmit(event)}
        className="grid gap-4"
      >
        <FormField id="bursluluk-ad" label="Sınav adı" error={errors.name}>
          {(control) => (
            <Input {...control} {...form.register('name')} maxLength={120} disabled={busy} />
          )}
        </FormField>
        <FormField id="bursluluk-yil" label="Burs eğitim yılı" error={errors.academicYear}>
          {(control) => (
            <NativeSelect
              {...control}
              {...form.register('academicYear')}
              className="w-full"
              disabled={busy}
            >
              {[year - 1, year, year + 1].map((item) => (
                <NativeSelectOption key={item} value={String(item)}>
                  {yearLabel(item)}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          )}
        </FormField>
        <RootError message={errors.root?.server?.message} />
      </form>
    </Modal>
  )
}

// --- Oturumlar -----------------------------------------------------------------------------------

function SessionsSection({ exam, canManage }: { exam: ScholarshipExamRow; canManage: boolean }) {
  const publish = usePublishSchoolEvent()
  const [editing, setEditing] = useState<ScholarshipSessionRow | 'new' | null>(null)
  const byId = useMemo(() => new Map(exam.sessions.map((item) => [item.id, item])), [exam])
  const rows = useMemo(() => exam.sessions.map(sessionListRow), [exam])
  const columns = useMemo<DataColumn<SessionListRow>[]>(
    () => [
      { key: 'when', label: 'Gün ve saat' },
      { key: 'location', label: 'Yer / salon' },
      { key: 'grades', label: 'Sınıf düzeyi' },
      { key: 'deadline', label: 'Son başvuru' },
      { key: 'seats', label: 'Başvuru / kontenjan' },
      {
        key: 'status',
        label: 'Durum',
        cell: (row) => (
          <span className="flex flex-wrap gap-1.5">
            <StatusBadge text={row.statusLabel} tone={SESSION_STATUS_TONES[row.status]} />
            {row.warning ? <StatusBadge text={row.warning} tone="amber" /> : null}
          </span>
        ),
      },
      ...(canManage
        ? [
            {
              key: ACTIONS_KEY,
              label: 'İşlemler',
              cell: (row: SessionListRow) => {
                const session = byId.get(row.id)
                if (!session || session.status === 'cancelled') return null
                return (
                  <span className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      aria-label={`${row.when} oturumunu düzenle`}
                      onClick={() => setEditing(session)}
                    >
                      Düzenle
                    </Button>
                    {session.status === 'draft' ? (
                      <Button
                        size="sm"
                        variant="outline"
                        aria-label={`${row.when} oturumunu yayımla`}
                        disabled={publish.isPending}
                        onClick={() =>
                          void publish
                            .submit({
                              eventId: session.calendarEventId,
                              version: session.calendarVersion,
                            })
                            .then((outcome) => {
                              if (outcome.status === 'success')
                                notify.success('Oturum yayımlandı; başvuru alınabilir.')
                            })
                        }
                      >
                        Yayımla
                      </Button>
                    ) : null}
                  </span>
                )
              },
            },
          ]
        : []),
    ],
    [byId, canManage, publish],
  )
  return (
    <section
      aria-labelledby="bursluluk-oturumlari"
      className="panel mb-6 overflow-hidden rounded-card border bg-surface"
    >
      <header className="panel-heading flex flex-wrap items-start justify-between gap-3 px-6 pt-6 pb-2">
        <div>
          <h2 id="bursluluk-oturumlari" className="text-lg font-semibold">
            Oturumlar · {exam.name}
          </h2>
          <p className="text-sm text-muted-foreground">
            Gün, saat ve salon değişikliği ile iptal okul takvimindedir; burada kontenjan, sınıf
            düzeyi ve son başvuru günü değişir.
          </p>
        </div>
        {canManage ? (
          <Button onClick={() => setEditing('new')}>
            <Icon name="Plus" size={17} aria-hidden="true" />
            Oturum ekle
          </Button>
        ) : null}
      </header>
      <DataTable
        listKey={`bursluluk-oturumlari-${exam.id}`}
        rows={rows}
        columns={columns}
        mobileColumns={['when', 'seats']}
        caption={`${exam.name} oturumları`}
        empty="Henüz oturum yok."
        emptyFiltered="Bu aramayla eşleşen oturum yok."
      />
      {editing ? (
        <SessionFormModal
          exam={exam}
          session={editing === 'new' ? undefined : editing}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </section>
  )
}

const SESSION_FORM = 'bursluluk-oturum-formu'

function GradeChecks({
  control,
  disabled,
  invalid,
}: {
  control: Control<SessionFormValues>
  disabled: boolean
  invalid: boolean
}) {
  return (
    <Controller
      name="gradeLevels"
      control={control}
      render={({ field }) => (
        <div className="flex flex-wrap gap-x-4">
          {GRADE_OPTIONS.map((grade) => {
            const id = `bursluluk-sinif-${String(grade)}`
            return (
              <div key={grade} className="flex min-h-11 items-center gap-2">
                <Checkbox
                  id={id}
                  checked={field.value.includes(grade)}
                  onCheckedChange={(value) =>
                    field.onChange(
                      value === true
                        ? [...field.value, grade]
                        : field.value.filter((item) => item !== grade),
                    )
                  }
                  disabled={disabled}
                  aria-invalid={invalid || undefined}
                />
                <Label htmlFor={id} className="font-normal">
                  {gradeLabel(grade)}
                </Label>
              </div>
            )
          })}
        </div>
      )}
    />
  )
}

function SessionFormModal({
  exam,
  session,
  onClose,
}: {
  exam: ScholarshipExamRow
  session: ScholarshipSessionRow | undefined
  onClose: () => void
}) {
  const create = useCreateScholarshipSession()
  const update = useUpdateScholarshipSession()
  const editing = session !== undefined
  const form = useForm<SessionFormValues>({
    resolver: zodResolver(sessionFormSchema),
    defaultValues: sessionDefaults(session),
  })
  const busy = create.isPending || update.isPending || form.formState.isSubmitting
  const errors = form.formState.errors
  const title = editing ? 'Oturumu düzenle' : 'Yeni oturum'
  const onSubmit = form.handleSubmit(async (values) => {
    const setError = fieldSetter(sessionFormField, (name, error) =>
      form.setError(name, error, { shouldFocus: name !== 'root.server' }),
    )
    const outcome = editing
      ? await update.submit(
          {
            examId: exam.id,
            sessionId: session.id,
            version: session.version,
            body: sessionRulesBody(values),
          },
          { setError },
        )
      : await create.submit({ examId: exam.id, body: createSessionBody(values) }, { setError })
    if (outcome.status === 'success') {
      notify.success(
        editing ? 'Oturum güncellendi.' : 'Oturum takvime taslak olarak eklendi; yayımlayın.',
      )
      onClose()
    }
  })
  return (
    <Modal
      open
      size="wide"
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={title}
      description={exam.name}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Vazgeç
          </Button>
          <Button type="submit" form={SESSION_FORM} disabled={busy} aria-busy={busy || undefined}>
            Kaydet
          </Button>
        </>
      }
    >
      <form
        id={SESSION_FORM}
        noValidate
        aria-label={title}
        onSubmit={(event) => void onSubmit(event)}
        className="grid grid-cols-2 gap-4 max-[650px]:grid-cols-1"
      >
        {editing ? (
          <p className="col-span-full text-sm text-muted-foreground">{sessionLabel(session)}</p>
        ) : (
          <>
            <FormField id="bursluluk-gun" label="Gün" error={errors.date}>
              {(control) => (
                <Input {...control} {...form.register('date')} type="date" disabled={busy} />
              )}
            </FormField>
            <FormField id="bursluluk-yer" label="Yer / salon" error={errors.location}>
              {(control) => (
                <Input
                  {...control}
                  {...form.register('location')}
                  maxLength={160}
                  disabled={busy}
                />
              )}
            </FormField>
            <FormField id="bursluluk-baslangic" label="Başlangıç saati" error={errors.startTime}>
              {(control) => (
                <Input {...control} {...form.register('startTime')} type="time" disabled={busy} />
              )}
            </FormField>
            <FormField id="bursluluk-bitis" label="Bitiş saati" error={errors.endTime}>
              {(control) => (
                <Input {...control} {...form.register('endTime')} type="time" disabled={busy} />
              )}
            </FormField>
          </>
        )}
        <FormField
          id="bursluluk-kontenjan"
          label="Kontenjan (öğrenci)"
          description="Kontenjan dolunca başvuru alınmaz."
          error={errors.capacity}
        >
          {(control) => (
            <Input
              {...control}
              {...form.register('capacity')}
              inputMode="numeric"
              disabled={busy}
            />
          )}
        </FormField>
        <FormField
          id="bursluluk-son-gun"
          label="Son başvuru günü"
          description="Bu gün dahil başvuru alınır."
          error={errors.applicationDeadline}
        >
          {(control) => (
            <Input
              {...control}
              {...form.register('applicationDeadline')}
              type="date"
              disabled={busy}
            />
          )}
        </FormField>
        <fieldset className="col-span-full grid gap-1">
          <legend className="text-sm font-medium">Başvurulabilir sınıf düzeyleri</legend>
          <GradeChecks
            control={form.control}
            disabled={busy}
            invalid={Boolean(errors.gradeLevels)}
          />
          <RootError message={errors.gradeLevels?.message} />
        </fieldset>
        <div className="col-span-full">
          <RootError message={errors.root?.server?.message} />
        </div>
      </form>
    </Modal>
  )
}

// --- Başvurular ----------------------------------------------------------------------------------

function ApplicationsSection({ exam }: { exam: ScholarshipExamRow }) {
  const list = useListState('bursluluk-basvurulari', { urlPrefix: 'bursluluk_basvuru_' })
  const search = useDebouncedValue(list.state.query).trim()
  const status = pick(SCHOLARSHIP_APPLICATION_STATUSES, text(list.state.filters.status))
  const sessionId = text(list.state.filters.sessionId)
  const applications = useScholarshipApplications(exam.id, {
    page: list.state.page,
    pageSize: list.state.pageSize,
    ...(search.length >= 1 ? { q: search } : {}),
    ...(status ? { status } : {}),
    ...(sessionId ? { sessionId } : {}),
  })
  const [today] = useState(() => dayKey(new Date()))
  const [adding, setAdding] = useState(false)
  const [moving, setMoving] = useState<ScholarshipApplicationRow | null>(null)
  const cancel = useCancelScholarshipApplication()
  const filters = useMemo(
    () => [
      ...APPLICATION_FILTERS,
      {
        key: 'sessionId',
        label: 'Oturum',
        type: 'select' as const,
        options: exam.sessions.map((item) => ({ value: item.id, label: sessionLabel(item) })),
      },
    ],
    [exam],
  )
  const byId = useMemo(
    () => new Map((applications.data?.data ?? []).map((item) => [item.id, item])),
    [applications.data],
  )
  const rows = useMemo(() => applications.data?.data.map(applicationListRow), [applications.data])
  const anyOpen = exam.sessions.some((item) => sessionOpen(item, today))
  const columns = useMemo<DataColumn<ApplicationListRow>[]>(
    () => [
      { key: 'number', label: 'Başvuru no' },
      { key: 'student', label: 'Öğrenci' },
      { key: 'grade', label: 'Sınıf' },
      { key: 'guardian', label: 'Veli' },
      { key: 'session', label: 'Oturum' },
      {
        key: 'status',
        label: 'Durum',
        cell: (row) => (
          <StatusBadge text={row.statusLabel} tone={APPLICATION_STATUS_TONES[row.status]} />
        ),
      },
      {
        key: ACTIONS_KEY,
        label: 'İşlemler',
        cell: (row) => {
          const application = byId.get(row.id)
          if (!application) return null
          const actions = applicationActions(application)
          const target = {
            examId: exam.id,
            applicationId: application.id,
            version: application.version,
          }
          return (
            <span className="flex flex-wrap gap-2">
              {actions.ticket ? (
                <PdfDialogButton
                  label="Giriş belgesi"
                  title={`Sınav giriş belgesi · ${row.number}`}
                  id={{ exam, application }}
                  usePdf={useScholarshipTicketPdf}
                  accessibleName={`${row.student} giriş belgesi`}
                />
              ) : null}
              {actions.move ? (
                <Button
                  size="sm"
                  variant="secondary"
                  aria-label={`${row.student} oturumunu değiştir`}
                  onClick={() => setMoving(application)}
                >
                  Oturum değiştir
                </Button>
              ) : null}
              {actions.cancel ? (
                <Button
                  size="sm"
                  variant="outline"
                  aria-label={`${row.student} başvurusunu iptal et`}
                  disabled={cancel.isPending}
                  onClick={() =>
                    void cancel.submit(target).then((outcome) => {
                      if (outcome.status === 'success') notify.success('Başvuru iptal edildi.')
                    })
                  }
                >
                  İptal et
                </Button>
              ) : null}
            </span>
          )
        },
      },
    ],
    [byId, exam, cancel],
  )
  return (
    <section
      aria-labelledby="bursluluk-basvurulari"
      className="panel mb-6 overflow-hidden rounded-card border bg-surface"
    >
      <header className="panel-heading flex flex-wrap items-start justify-between gap-3 px-6 pt-6 pb-2">
        <div>
          <h2 id="bursluluk-basvurulari" className="text-lg font-semibold">
            Başvurular · {exam.name}
          </h2>
          <p className="text-sm text-muted-foreground">
            {exam.applicationCount} etkin başvuru · arama ad, telefon ve başvuru numarasında çalışır
          </p>
        </div>
        <Button
          onClick={() => setAdding(true)}
          disabled={!anyOpen}
          title={
            anyOpen
              ? undefined
              : 'Başvuruya açık (yayımlanmış, son günü geçmemiş, boş yeri olan) oturum yok.'
          }
        >
          <Icon name="Plus" size={17} aria-hidden="true" />
          Başvuru al
        </Button>
      </header>
      <ServerDataTable
        list={list}
        rows={rows}
        total={applications.data?.meta.total ?? 0}
        sortable={NO_SORT}
        columns={columns}
        filters={filters}
        mobileColumns={['number', 'student', 'status']}
        caption={`${exam.name} başvuruları`}
        empty="Henüz başvuru yok."
        emptyFiltered="Bu seçimle eşleşen başvuru yok."
        loading={applications.isPending}
        fetching={applications.isFetching && !applications.isPending}
        error={
          applications.error ? (
            <QueryError error={applications.error} onRetry={() => void applications.refetch()} />
          ) : undefined
        }
      />
      {adding ? (
        <ApplicationFormModal exam={exam} today={today} onClose={() => setAdding(false)} />
      ) : null}
      {moving ? (
        <MoveModal exam={exam} application={moving} today={today} onClose={() => setMoving(null)} />
      ) : null}
    </section>
  )
}

const APPLICATION_FORM = 'bursluluk-basvuru-formu'

function ApplicationFormModal({
  exam,
  today,
  onClose,
}: {
  exam: ScholarshipExamRow
  today: string
  onClose: () => void
}) {
  const create = useCreateScholarshipApplication()
  const form = useForm<ApplicationFormValues>({
    resolver: zodResolver(applicationFormSchema),
    defaultValues: applicationDefaults(),
  })
  const mode = useWatch({ control: form.control, name: 'mode' })
  const grade = useWatch({ control: form.control, name: 'gradeLevel' })
  const prospects = useCoreAll(
    'prospects',
    { filters: { stage: [...OPEN_PROSPECT_STAGES] } },
    { enabled: mode === 'prospect' },
  )
  const open = exam.sessions.filter((item) => sessionOpen(item, today))
  const grades = GRADE_OPTIONS.filter((item) => open.some((s) => s.gradeLevels.includes(item)))
  const sessions = open.filter((item) => grade === '' || item.gradeLevels.includes(Number(grade)))
  const busy = create.isPending || form.formState.isSubmitting
  const errors = form.formState.errors
  const onSubmit = form.handleSubmit(async (values) => {
    const outcome = await create.submit(
      { examId: exam.id, body: applicationBody(values) },
      {
        setError: fieldSetter(applicationFormField, (name, error) =>
          form.setError(name, error, { shouldFocus: name !== 'root.server' }),
        ),
      },
    )
    if (outcome.status === 'success') {
      notify.success(`Başvuru alındı: ${String(outcome.data.data.applicationNo)}.`)
      onClose()
    }
  })
  const check = (
    name: 'sms' | 'emailConsent' | 'call' | 'noticeShown',
    id: string,
    label: string,
  ) => (
    <Controller
      name={name}
      control={form.control}
      render={({ field }) => (
        <div className="flex min-h-11 items-center gap-2.5">
          <Checkbox
            id={id}
            checked={field.value}
            onCheckedChange={(value) => field.onChange(value === true)}
            disabled={busy}
            aria-invalid={Boolean(errors[name]) || undefined}
          />
          <Label htmlFor={id} className="font-normal">
            {label}
          </Label>
        </div>
      )}
    />
  )
  return (
    <Modal
      open
      size="wide"
      onOpenChange={(open) => (open ? undefined : onClose())}
      title="Bursluluk sınavı başvurusu"
      description={exam.name}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Vazgeç
          </Button>
          <Button
            type="submit"
            form={APPLICATION_FORM}
            disabled={busy}
            aria-busy={busy || undefined}
          >
            Başvuruyu kaydet
          </Button>
        </>
      }
    >
      <form
        id={APPLICATION_FORM}
        noValidate
        aria-label="Bursluluk sınavı başvurusu"
        onSubmit={(event) => void onSubmit(event)}
        className="grid grid-cols-2 gap-4 max-[650px]:grid-cols-1"
      >
        <FormField id="bursluluk-basvuru-turu" label="Başvuran">
          {(control) => (
            <NativeSelect
              {...control}
              {...form.register('mode')}
              className="w-full"
              disabled={busy}
            >
              <NativeSelectOption value="applicant">Yeni başvurucu</NativeSelectOption>
              <NativeSelectOption value="prospect">Mevcut aday</NativeSelectOption>
            </NativeSelect>
          )}
        </FormField>
        {mode === 'prospect' ? (
          <FormField id="bursluluk-aday" label="Aday" error={errors.prospectId}>
            {(control) => (
              <NativeSelect
                {...control}
                {...form.register('prospectId')}
                className="w-full"
                disabled={busy || !prospects.data}
              >
                <NativeSelectOption value="">
                  {prospects.data ? 'Adayı seçin' : 'Adaylar yükleniyor…'}
                </NativeSelectOption>
                {prospects.data?.map((item) => (
                  <NativeSelectOption key={item.record.id} value={item.record.id}>
                    {item.record.name} · {item.record.phone}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            )}
          </FormField>
        ) : (
          <FormField
            id="bursluluk-ogrenci"
            label="Öğrencinin adı soyadı"
            error={errors.studentName}
          >
            {(control) => (
              <Input
                {...control}
                {...form.register('studentName')}
                maxLength={80}
                disabled={busy}
              />
            )}
          </FormField>
        )}
        <FormField id="bursluluk-sinif" label="Sınıf düzeyi" error={errors.gradeLevel}>
          {(control) => (
            <NativeSelect
              {...control}
              {...form.register('gradeLevel', {
                onChange: () => form.setValue('sessionId', ''),
              })}
              className="w-full"
              disabled={busy}
            >
              <NativeSelectOption value="">Sınıf seçin</NativeSelectOption>
              {grades.map((item) => (
                <NativeSelectOption key={item} value={String(item)}>
                  {gradeLabel(item)}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          )}
        </FormField>
        <FormField
          id="bursluluk-oturum"
          label="Oturum"
          description="Yalnız sınıf düzeyine açık, boş yeri olan oturumlar listelenir."
          error={errors.sessionId}
        >
          {(control) => (
            <NativeSelect
              {...control}
              {...form.register('sessionId')}
              className="w-full"
              disabled={busy}
            >
              <NativeSelectOption value="">Oturum seçin</NativeSelectOption>
              {sessions.map((item) => (
                <NativeSelectOption key={item.id} value={item.id}>
                  {sessionLabel(item)} · {String(item.remaining)} boş yer
                </NativeSelectOption>
              ))}
            </NativeSelect>
          )}
        </FormField>
        {mode === 'applicant' ? (
          <>
            <FormField id="bursluluk-veli" label="Velinin adı soyadı" error={errors.guardianName}>
              {(control) => (
                <Input
                  {...control}
                  {...form.register('guardianName')}
                  maxLength={80}
                  disabled={busy}
                />
              )}
            </FormField>
            <FormField id="bursluluk-telefon" label="Veli telefonu" error={errors.guardianPhone}>
              {(control) => (
                <Input
                  {...control}
                  {...form.register('guardianPhone')}
                  inputMode="tel"
                  placeholder="05XXXXXXXXX"
                  disabled={busy}
                />
              )}
            </FormField>
            <FormField
              id="bursluluk-eposta"
              label="Veli e-postası (isteğe bağlı)"
              error={errors.guardianEmail}
            >
              {(control) => (
                <Input
                  {...control}
                  {...form.register('guardianEmail')}
                  type="email"
                  disabled={busy}
                />
              )}
            </FormField>
            <fieldset className="grid gap-1">
              <legend className="text-sm font-medium">Ticari ileti izni (isteğe bağlı)</legend>
              <p className="text-xs text-muted-foreground">
                İzin verilmezse yalnız sınav ve sonuç bilgilendirmesi gönderilir.
              </p>
              {check('sms', 'bursluluk-izin-sms', 'SMS')}
              {check('emailConsent', 'bursluluk-izin-eposta', 'E-posta')}
              {check('call', 'bursluluk-izin-arama', 'Arama')}
              <RootError message={errors.emailConsent?.message} />
            </fieldset>
            <fieldset className="col-span-full grid gap-1">
              <legend className="text-sm font-medium">Aydınlatma metni</legend>
              <p className="text-sm text-muted-foreground">{PRIVACY_NOTICE_TEXT}</p>
              {check('noticeShown', 'bursluluk-aydinlatma', 'Aydınlatma metni veliye gösterildi')}
              <RootError message={errors.noticeShown?.message} />
            </fieldset>
          </>
        ) : null}
        <div className="col-span-full">
          <RootError message={errors.root?.server?.message} />
        </div>
      </form>
    </Modal>
  )
}

const MOVE_FORM = 'bursluluk-oturum-degistir'

function MoveModal({
  exam,
  application,
  today,
  onClose,
}: {
  exam: ScholarshipExamRow
  application: ScholarshipApplicationRow
  today: string
  onClose: () => void
}) {
  const move = useMoveScholarshipApplication()
  const targets = exam.sessions.filter(
    (item) => item.id !== application.sessionId && sessionOpen(item, today, application.gradeLevel),
  )
  const [sessionId, setSessionId] = useState('')
  const [error, setError] = useState<string | undefined>()
  const busy = move.isPending
  async function submit() {
    if (!sessionId) {
      setError('Yeni oturumu seçin.')
      return
    }
    const outcome = await move.submit(
      {
        examId: exam.id,
        applicationId: application.id,
        version: application.version,
        sessionId,
      },
      { setError: (_name: string, issue: { message: string }) => setError(issue.message) },
    )
    if (outcome.status === 'success') {
      notify.success('Oturum değiştirildi; giriş belgesini yeniden verin.')
      onClose()
    }
  }
  return (
    <Modal
      open
      onOpenChange={(open) => (open ? undefined : onClose())}
      title="Oturum değiştir"
      description={`${application.studentName ?? ''} · ${gradeLabel(application.gradeLevel)}`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Vazgeç
          </Button>
          <Button type="submit" form={MOVE_FORM} disabled={busy} aria-busy={busy || undefined}>
            Değiştir
          </Button>
        </>
      }
    >
      <form
        id={MOVE_FORM}
        noValidate
        aria-label="Oturum değiştir"
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
        className="grid gap-4"
      >
        <FormField
          id="bursluluk-yeni-oturum"
          label="Yeni oturum"
          error={error === undefined ? undefined : { message: error }}
        >
          {(control) => (
            <NativeSelect
              {...control}
              value={sessionId}
              onChange={(event) => setSessionId(event.target.value)}
              className="w-full"
              disabled={busy}
            >
              <NativeSelectOption value="">
                {targets.length === 0 ? 'Uygun başka oturum yok' : 'Oturum seçin'}
              </NativeSelectOption>
              {targets.map((item) => (
                <NativeSelectOption key={item.id} value={item.id}>
                  {sessionLabel(item)} · {String(item.remaining)} boş yer
                </NativeSelectOption>
              ))}
            </NativeSelect>
          )}
        </FormField>
      </form>
    </Modal>
  )
}
