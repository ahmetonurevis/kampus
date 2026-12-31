import { zodResolver } from '@hookform/resolvers/zod'
import { useMemo, useState } from 'react'
import { Controller, useForm, useWatch } from 'react-hook-form'
import { usePublishSchoolEvent } from '@kampus/react-shared/use-finance-school-calendar.ts'
import {
  useCancelOpenDayRegistration,
  useConvertOpenDayRegistration,
  useCreateOpenDay,
  useMarkOpenDayAttendance,
  useOpenDayRegistrations,
  useOpenDays,
  useProspectOpenDays,
  useRegisterForOpenDay,
  type OpenDayRegistrationRow,
  type OpenDayRow,
} from '@kampus/react-shared/use-prospect-open-days.ts'
import { SCHOOL_EVENT_STATUSES } from '@kampus/school-core/lib/finance-school-calendar.ts'
import { SCHOOL_EVENT_STATUS_LABELS } from '@kampus/school-core/lib/finance-school-calendar.ts'
import { dayKey } from '@kampus/school-core/lib/format.ts'
import {
  OPEN_DAY_REGISTRATION_STATUS_LABELS,
  OPEN_DAY_REGISTRATION_STATUSES,
} from '@kampus/school-core/lib/prospect-open-days.ts'
import {
  OPEN_PROSPECT_STAGES,
  prospectAgeGroupRequired,
} from '@kampus/school-core/lib/prospects.ts'
import type { InstitutionType } from '@kampus/school-core/modules/collection-modules.ts'
import { ServerDataTable, type DataColumn } from '@/components/DataTable.tsx'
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
import { ACTIONS_KEY } from '@/lib/list-view.ts'
import { notify } from '@/lib/notify.ts'
import { RootError } from '../management/FormParts.tsx'
import { PRIVACY_NOTICE_TEXT } from './prospect-forms.ts'
import {
  conversionBody,
  conversionDefaults,
  conversionFormSchema,
  createOpenDayBody,
  OPEN_DAY_STATUS_TONES,
  openDayDefaults,
  openDayFormField,
  openDayFormSchema,
  openDayListRow,
  prospectOpenDayLabel,
  REGISTRATION_STATUS_TONES,
  registrationActions,
  registrationBody,
  registrationDefaults,
  registrationFormField,
  registrationFormSchema,
  registrationListRow,
  type ConversionFormValues,
  type OpenDayFormValues,
  type OpenDayListRow,
  type RegistrationFormValues,
  type RegistrationListRow,
} from './prospect-open-day-forms.ts'

const NO_SORT: readonly string[] = []
const OPEN_DAY_FILTERS = [
  {
    key: 'when',
    label: 'Zaman',
    type: 'select' as const,
    options: [
      { value: 'upcoming', label: 'Yaklaşan' },
      { value: 'past', label: 'Geçmiş' },
    ],
  },
  {
    key: 'status',
    label: 'Durum',
    type: 'select' as const,
    options: SCHOOL_EVENT_STATUSES.map((value) => ({
      value,
      label: SCHOOL_EVENT_STATUS_LABELS[value],
    })),
  },
]
const REGISTRATION_FILTERS = [
  {
    key: 'status',
    label: 'Kayıt durumu',
    type: 'select' as const,
    options: OPEN_DAY_REGISTRATION_STATUSES.map((value) => ({
      value,
      label: OPEN_DAY_REGISTRATION_STATUS_LABELS[value],
    })),
  },
]
const text = (value: unknown) => (typeof value === 'string' && value !== '' ? value : null)
const pick = <T extends string>(values: readonly T[], value: string | null): T | undefined =>
  values.find((item) => item === value)

/**
 * Tanıtım günleri (DOM-KAY-046; ON-135): yönetici ve ön büro etkinliği ekler (takvimde taslak
 * açılır), yayımlar, kayıtları alır, katılımı işaretler ve katılan ziyaretçiyi adaya dönüştürür.
 * Başlık, gün, saat ve yer düzenlemesi ve iptal okul takvimindedir (K-559).
 */
export function ProspectOpenDaysSection({ type }: { type: InstitutionType }) {
  const list = useListState('tanitim-gunleri', { urlPrefix: 'tanitim_' })
  const search = useDebouncedValue(list.state.query).trim()
  const when = pick(['upcoming', 'past'] as const, text(list.state.filters.when))
  const status = pick(SCHOOL_EVENT_STATUSES, text(list.state.filters.status))
  const openDays = useOpenDays({
    page: list.state.page,
    pageSize: list.state.pageSize,
    ...(search.length >= 1 ? { q: search } : {}),
    ...(when ? { when } : {}),
    ...(status ? { status } : {}),
  })
  const [creating, setCreating] = useState(false)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const publish = usePublishSchoolEvent()
  const byId = useMemo(
    () => new Map((openDays.data?.data ?? []).map((item) => [item.id, item])),
    [openDays.data],
  )
  const selected = selectedId === null ? undefined : byId.get(selectedId)
  const rows = useMemo(() => openDays.data?.data.map(openDayListRow), [openDays.data])

  const columns = useMemo<DataColumn<OpenDayListRow>[]>(
    () => [
      { key: 'title', label: 'Etkinlik' },
      { key: 'when', label: 'Gün ve saat' },
      { key: 'location', label: 'Yer' },
      {
        key: 'status',
        label: 'Durum',
        cell: (row) => (
          <StatusBadge text={row.statusLabel} tone={OPEN_DAY_STATUS_TONES[row.status]} />
        ),
      },
      { key: 'seats', label: 'Kayıt / kontenjan' },
      { key: 'attended', label: 'Katılan' },
      {
        key: ACTIONS_KEY,
        label: 'İşlemler',
        cell: (row) => {
          const day = byId.get(row.id)
          if (!day) return null
          return (
            <span className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="secondary"
                aria-label={`${row.title} kayıtlarını aç`}
                aria-pressed={selectedId === row.id}
                onClick={() => setSelectedId(row.id)}
              >
                Kayıtlar
              </Button>
              {day.status === 'draft' ? (
                <Button
                  size="sm"
                  variant="outline"
                  aria-label={`${row.title} etkinliğini yayımla`}
                  disabled={publish.isPending}
                  onClick={() =>
                    void publish
                      .submit({ eventId: day.calendarEventId, version: day.calendarVersion })
                      .then((outcome) => {
                        if (outcome.status === 'success')
                          notify.success(`${day.title} yayımlandı; kayıt alınabilir.`)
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
    ],
    [byId, selectedId, publish],
  )

  return (
    <>
      <section
        aria-labelledby="tanitim-gunleri"
        className="panel mb-6 overflow-hidden rounded-card border bg-surface"
      >
        <header className="panel-heading flex flex-wrap items-start justify-between gap-3 px-6 pt-6 pb-2">
          <div>
            <h2 id="tanitim-gunleri" className="text-lg font-semibold">
              Tanıtım günleri
            </h2>
            <p className="text-sm text-muted-foreground">
              Etkinlik okul takviminde taslak açılır; yayımlanınca kayıt alınır. Saat, yer ve iptal
              okul takviminden düzenlenir.
            </p>
          </div>
          <Button onClick={() => setCreating(true)}>
            <Icon name="Plus" size={17} aria-hidden="true" />
            Yeni tanıtım günü
          </Button>
        </header>
        <ServerDataTable
          list={list}
          rows={rows}
          total={openDays.data?.meta.total ?? 0}
          sortable={NO_SORT}
          columns={columns}
          filters={OPEN_DAY_FILTERS}
          mobileColumns={['title', 'status']}
          caption="Tanıtım günleri"
          empty="Henüz tanıtım günü yok."
          emptyFiltered="Bu seçimle eşleşen tanıtım günü yok."
          loading={openDays.isPending}
          fetching={openDays.isFetching && !openDays.isPending}
          error={
            openDays.error ? (
              <QueryError error={openDays.error} onRetry={() => void openDays.refetch()} />
            ) : undefined
          }
        />
        {creating ? <OpenDayFormModal onClose={() => setCreating(false)} /> : null}
      </section>
      {selected ? <RegistrationsSection openDay={selected} type={type} /> : null}
    </>
  )
}

const OPEN_DAY_FORM = 'tanitim-gunu-formu'

function OpenDayFormModal({ onClose }: { onClose: () => void }) {
  const create = useCreateOpenDay()
  const [today] = useState(() => dayKey(new Date()))
  const form = useForm<OpenDayFormValues>({
    resolver: zodResolver(openDayFormSchema),
    defaultValues: openDayDefaults(today),
  })
  const busy = create.isPending || form.formState.isSubmitting
  const errors = form.formState.errors
  const onSubmit = form.handleSubmit(async (values) => {
    const outcome = await create.submit(createOpenDayBody(values), {
      setError: (name: string, error: { type: string; message: string }) => {
        const field = openDayFormField(name)
        if (field) form.setError(field, error, { shouldFocus: true })
        else form.setError('root.server', error)
      },
    })
    if (outcome.status === 'success') {
      notify.success(`${outcome.data.data.title} takvime taslak olarak eklendi.`)
      onClose()
    }
  })
  return (
    <Modal
      open
      size="wide"
      onOpenChange={(open) => (open ? undefined : onClose())}
      title="Yeni tanıtım günü"
      description="Okul takviminde taslak etkinlik açılır; kayıt almak için yayımlayın."
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Vazgeç
          </Button>
          <Button type="submit" form={OPEN_DAY_FORM} disabled={busy} aria-busy={busy || undefined}>
            Kaydet
          </Button>
        </>
      }
    >
      <form
        id={OPEN_DAY_FORM}
        noValidate
        aria-label="Yeni tanıtım günü"
        onSubmit={(event) => void onSubmit(event)}
        className="grid grid-cols-2 gap-4 max-[650px]:grid-cols-1"
      >
        <FormField id="tanitim-baslik" label="Başlık" error={errors.title}>
          {(control) => (
            <Input {...control} {...form.register('title')} maxLength={120} disabled={busy} />
          )}
        </FormField>
        <FormField id="tanitim-yer" label="Yer" error={errors.location}>
          {(control) => (
            <Input {...control} {...form.register('location')} maxLength={160} disabled={busy} />
          )}
        </FormField>
        <FormField id="tanitim-gun" label="Gün" error={errors.date}>
          {(control) => (
            <Input {...control} {...form.register('date')} type="date" disabled={busy} />
          )}
        </FormField>
        <FormField
          id="tanitim-kontenjan"
          label="Kontenjan (kişi)"
          description="Kontenjan dolunca kayıt alınmaz; bekleme listesi yoktur."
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
        <FormField id="tanitim-baslangic" label="Başlangıç saati" error={errors.startTime}>
          {(control) => (
            <Input {...control} {...form.register('startTime')} type="time" disabled={busy} />
          )}
        </FormField>
        <FormField id="tanitim-bitis" label="Bitiş saati" error={errors.endTime}>
          {(control) => (
            <Input {...control} {...form.register('endTime')} type="time" disabled={busy} />
          )}
        </FormField>
        <div className="col-span-full">
          <RootError message={errors.root?.server?.message} />
        </div>
      </form>
    </Modal>
  )
}

// --- Kayıtlar ------------------------------------------------------------------------------------

function RegistrationsSection({ openDay, type }: { openDay: OpenDayRow; type: InstitutionType }) {
  const list = useListState('tanitim-kayitlari', { urlPrefix: 'tanitim_kayit_' })
  const search = useDebouncedValue(list.state.query).trim()
  const status = pick(OPEN_DAY_REGISTRATION_STATUSES, text(list.state.filters.status))
  const registrations = useOpenDayRegistrations(openDay.id, {
    page: list.state.page,
    pageSize: list.state.pageSize,
    ...(search.length >= 1 ? { q: search } : {}),
    ...(status ? { status } : {}),
  })
  const [today] = useState(() => dayKey(new Date()))
  const [adding, setAdding] = useState(false)
  const [converting, setConverting] = useState<OpenDayRegistrationRow | null>(null)
  const attendance = useMarkOpenDayAttendance()
  const cancel = useCancelOpenDayRegistration()
  const byId = useMemo(
    () => new Map((registrations.data?.data ?? []).map((item) => [item.id, item])),
    [registrations.data],
  )
  const rows = useMemo(
    () => registrations.data?.data.map(registrationListRow),
    [registrations.data],
  )
  const busy = attendance.isPending || cancel.isPending
  const open = openDay.status === 'published' && openDay.date >= today

  const columns = useMemo<DataColumn<RegistrationListRow>[]>(
    () => [
      { key: 'name', label: 'Ad soyad' },
      { key: 'phone', label: 'Telefon' },
      { key: 'interest', label: 'İlgilendiği sınıf' },
      { key: 'kindLabel', label: 'Tür' },
      {
        key: 'status',
        label: 'Durum',
        cell: (row) => (
          <StatusBadge text={row.statusLabel} tone={REGISTRATION_STATUS_TONES[row.status]} />
        ),
      },
      {
        key: ACTIONS_KEY,
        label: 'İşlemler',
        cell: (row) => {
          const registration = byId.get(row.id)
          if (!registration) return null
          const actions = registrationActions(openDay, registration, today)
          const target = {
            openDayId: openDay.id,
            registrationId: registration.id,
            version: registration.version,
          }
          return (
            <span className="flex flex-wrap gap-2">
              {actions.attended ? (
                <Button
                  size="sm"
                  variant="secondary"
                  aria-label={`${row.name} katıldı`}
                  disabled={busy}
                  onClick={() => void attendance.submit({ ...target, attended: true })}
                >
                  Katıldı
                </Button>
              ) : null}
              {actions.noShow ? (
                <Button
                  size="sm"
                  variant="outline"
                  aria-label={`${row.name} gelmedi`}
                  disabled={busy}
                  onClick={() => void attendance.submit({ ...target, attended: false })}
                >
                  Gelmedi
                </Button>
              ) : null}
              {actions.convert ? (
                <Button
                  size="sm"
                  aria-label={`${row.name} adaya dönüştür`}
                  onClick={() => setConverting(registration)}
                >
                  Adaya dönüştür
                </Button>
              ) : null}
              {actions.cancel ? (
                <Button
                  size="sm"
                  variant="outline"
                  aria-label={`${row.name} kaydını iptal et`}
                  disabled={busy}
                  onClick={() =>
                    void cancel.submit(target).then((outcome) => {
                      if (outcome.status === 'success') notify.success('Kayıt iptal edildi.')
                    })
                  }
                >
                  Kaydı iptal et
                </Button>
              ) : null}
            </span>
          )
        },
      },
    ],
    [byId, openDay, today, busy, attendance, cancel],
  )

  return (
    <section
      aria-labelledby="tanitim-kayitlari"
      className="panel mb-6 overflow-hidden rounded-card border bg-surface"
    >
      <header className="panel-heading flex flex-wrap items-start justify-between gap-3 px-6 pt-6 pb-2">
        <div>
          <h2 id="tanitim-kayitlari" className="text-lg font-semibold">
            Kayıtlar · {openDay.title}
          </h2>
          <p className="text-sm text-muted-foreground">
            {openDay.seated} / {openDay.capacity} kayıt · {openDay.remaining} boş yer ·{' '}
            {openDay.attended} katılan
          </p>
        </div>
        <Button
          onClick={() => setAdding(true)}
          disabled={!open || openDay.remaining === 0}
          title={
            !open
              ? 'Kayıt yalnız yayımlanmış ve günü geçmemiş etkinliğe alınır.'
              : openDay.remaining === 0
                ? 'Kontenjan dolu.'
                : undefined
          }
        >
          <Icon name="Plus" size={17} aria-hidden="true" />
          Kayıt ekle
        </Button>
      </header>
      <ServerDataTable
        list={list}
        rows={rows}
        total={registrations.data?.meta.total ?? 0}
        sortable={NO_SORT}
        columns={columns}
        filters={REGISTRATION_FILTERS}
        mobileColumns={['name', 'status']}
        caption={`${openDay.title} kayıtları`}
        empty="Henüz kayıt yok."
        emptyFiltered="Bu seçimle eşleşen kayıt yok."
        loading={registrations.isPending}
        fetching={registrations.isFetching && !registrations.isPending}
        error={
          registrations.error ? (
            <QueryError error={registrations.error} onRetry={() => void registrations.refetch()} />
          ) : undefined
        }
      />
      {adding ? <RegistrationFormModal openDay={openDay} onClose={() => setAdding(false)} /> : null}
      {converting ? (
        <ConversionModal
          openDayId={openDay.id}
          registration={converting}
          type={type}
          onClose={() => setConverting(null)}
        />
      ) : null}
    </section>
  )
}

const REGISTRATION_FORM = 'tanitim-kayit-formu'

function RegistrationFormModal({ openDay, onClose }: { openDay: OpenDayRow; onClose: () => void }) {
  const register = useRegisterForOpenDay()
  const form = useForm<RegistrationFormValues>({
    resolver: zodResolver(registrationFormSchema),
    defaultValues: registrationDefaults(),
  })
  const mode = useWatch({ control: form.control, name: 'mode' })
  const prospects = useCoreAll(
    'prospects',
    { filters: { stage: [...OPEN_PROSPECT_STAGES] } },
    { enabled: mode === 'prospect' },
  )
  const busy = register.isPending || form.formState.isSubmitting
  const errors = form.formState.errors
  const onSubmit = form.handleSubmit(async (values) => {
    const outcome = await register.submit(
      { openDayId: openDay.id, body: registrationBody(values) },
      {
        setError: (name: string, error: { type: string; message: string }) => {
          const field = registrationFormField(name)
          if (field) form.setError(field, error, { shouldFocus: true })
          else form.setError('root.server', error)
        },
      },
    )
    if (outcome.status === 'success') {
      notify.success('Kayıt alındı.')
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
      title="Tanıtım gününe kayıt"
      description={`${openDay.title} · ${String(openDay.remaining)} boş yer`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Vazgeç
          </Button>
          <Button
            type="submit"
            form={REGISTRATION_FORM}
            disabled={busy}
            aria-busy={busy || undefined}
          >
            Kaydet
          </Button>
        </>
      }
    >
      <form
        id={REGISTRATION_FORM}
        noValidate
        aria-label="Tanıtım gününe kayıt"
        onSubmit={(event) => void onSubmit(event)}
        className="grid grid-cols-2 gap-4 max-[650px]:grid-cols-1"
      >
        <FormField id="tanitim-kayit-turu" label="Kayıt türü">
          {(control) => (
            <NativeSelect
              {...control}
              {...form.register('mode')}
              className="w-full"
              disabled={busy}
            >
              <NativeSelectOption value="visitor">Yeni ziyaretçi</NativeSelectOption>
              <NativeSelectOption value="prospect">Mevcut aday</NativeSelectOption>
            </NativeSelect>
          )}
        </FormField>
        {mode === 'prospect' ? (
          <FormField id="tanitim-aday" label="Aday" error={errors.prospectId}>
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
          <>
            <FormField id="tanitim-ad" label="Ad soyad" error={errors.fullName}>
              {(control) => (
                <Input {...control} {...form.register('fullName')} maxLength={80} disabled={busy} />
              )}
            </FormField>
            <FormField id="tanitim-telefon" label="Telefon" error={errors.phone}>
              {(control) => (
                <Input
                  {...control}
                  {...form.register('phone')}
                  inputMode="tel"
                  placeholder="05XXXXXXXXX"
                  disabled={busy}
                />
              )}
            </FormField>
            <FormField id="tanitim-eposta" label="E-posta (isteğe bağlı)" error={errors.email}>
              {(control) => (
                <Input {...control} {...form.register('email')} type="email" disabled={busy} />
              )}
            </FormField>
            <FormField id="tanitim-ilgi" label="İlgilendiği sınıf / seviye" error={errors.interest}>
              {(control) => (
                <Input
                  {...control}
                  {...form.register('interest')}
                  maxLength={200}
                  disabled={busy}
                />
              )}
            </FormField>
            <fieldset className="grid gap-1">
              <legend className="text-sm font-medium">Ticari ileti izni (isteğe bağlı)</legend>
              <p className="text-xs text-muted-foreground">
                İzin verilmezse yalnız etkinlik bilgilendirmesi gönderilir.
              </p>
              {check('sms', 'tanitim-izin-sms', 'SMS')}
              {check('emailConsent', 'tanitim-izin-eposta', 'E-posta')}
              {check('call', 'tanitim-izin-arama', 'Arama')}
              <RootError message={errors.emailConsent?.message} />
            </fieldset>
            <fieldset className="grid gap-1">
              <legend className="text-sm font-medium">Aydınlatma metni</legend>
              <p className="text-sm text-muted-foreground">{PRIVACY_NOTICE_TEXT}</p>
              {check(
                'noticeShown',
                'tanitim-aydinlatma',
                'Aydınlatma metni ziyaretçiye gösterildi',
              )}
              <RootError message={errors.noticeShown?.message} />
            </fieldset>
          </>
        )}
        <div className="col-span-full">
          <RootError message={errors.root?.server?.message} />
        </div>
      </form>
    </Modal>
  )
}

const CONVERSION_FORM = 'tanitim-donusum-formu'

function ConversionModal({
  openDayId,
  registration,
  type,
  onClose,
}: {
  openDayId: string
  registration: OpenDayRegistrationRow
  type: InstitutionType
  onClose: () => void
}) {
  const convert = useConvertOpenDayRegistration()
  const branches = useCoreAll('branches')
  const active = (branches.data ?? []).filter((item) => item.record.isActive)
  const form = useForm<ConversionFormValues>({
    resolver: zodResolver(conversionFormSchema(type)),
    defaultValues: conversionDefaults(registration, type, ''),
  })
  const busy = convert.isPending || form.formState.isSubmitting
  const errors = form.formState.errors
  const onSubmit = form.handleSubmit(async (values) => {
    const outcome = await convert.submit(
      {
        openDayId,
        registrationId: registration.id,
        version: registration.version,
        body: conversionBody(values, type),
      },
      {
        setError: (name: string, error: { type: string; message: string }) => {
          if (name === 'name' || name === 'branchId' || name === 'minor')
            form.setError(name, error, { shouldFocus: true })
          else form.setError('root.server', error)
        },
      },
    )
    if (outcome.status === 'success') {
      notify.success(`${values.name.trim()} aday olarak eklendi.`)
      onClose()
    }
  })
  return (
    <Modal
      open
      onOpenChange={(open) => (open ? undefined : onClose())}
      title="Adaya dönüştür"
      description={`${registration.name ?? ''} · ${registration.phone ?? ''}. Telefon, e-posta, ilgi ve izinler kayıttan gelir; kaynak "Tanıtım günü".`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Vazgeç
          </Button>
          <Button
            type="submit"
            form={CONVERSION_FORM}
            disabled={busy}
            aria-busy={busy || undefined}
          >
            Aday kaydı aç
          </Button>
        </>
      }
    >
      <form
        id={CONVERSION_FORM}
        noValidate
        aria-label="Adaya dönüştür"
        onSubmit={(event) => void onSubmit(event)}
        className="grid gap-4"
      >
        <FormField
          id="donusum-ad"
          label="Aday öğrencinin adı soyadı"
          description={
            prospectAgeGroupRequired(type) ? undefined : 'Ziyaretçi adayın velisi olarak yazılır.'
          }
          error={errors.name}
        >
          {(control) => (
            <Input {...control} {...form.register('name')} maxLength={80} disabled={busy} />
          )}
        </FormField>
        <FormField id="donusum-kampus" label="Kampüs" error={errors.branchId}>
          {(control) => (
            <NativeSelect
              {...control}
              {...form.register('branchId')}
              className="w-full"
              disabled={busy}
            >
              <NativeSelectOption value="">Kampüs seçin</NativeSelectOption>
              {active.map((item) => (
                <NativeSelectOption key={item.record.id} value={item.record.id}>
                  {item.record.name}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          )}
        </FormField>
        {prospectAgeGroupRequired(type) ? (
          <FormField id="donusum-yas" label="Aday 18 yaş altı mı?" error={errors.minor}>
            {(control) => (
              <NativeSelect
                {...control}
                {...form.register('minor')}
                className="w-full"
                disabled={busy}
              >
                <NativeSelectOption value="">Seçin</NativeSelectOption>
                <NativeSelectOption value="yes">Evet (ziyaretçi velidir)</NativeSelectOption>
                <NativeSelectOption value="no">Hayır</NativeSelectOption>
              </NativeSelect>
            )}
          </FormField>
        ) : null}
        <RootError message={errors.root?.server?.message} />
      </form>
    </Modal>
  )
}

/** Aday kartında adayın tanıtım günü katılımları (DOM-KAY-046, K-561); kaydı yoksa bölüm çıkmaz. */
export function ProspectOpenDayAttendance({ prospectId }: { prospectId: string }) {
  const openDays = useProspectOpenDays(prospectId)
  const items = openDays.data?.data ?? []
  if (openDays.error)
    return <QueryError error={openDays.error} onRetry={() => void openDays.refetch()} />
  if (items.length === 0) return null
  return (
    <section aria-labelledby="aday-tanitim" className="panel rounded-card border bg-surface p-6">
      <h2 id="aday-tanitim" className="mb-4 text-lg font-semibold">
        Tanıtım günü katılımı
      </h2>
      <ul className="grid gap-3">
        {items.map((item) => (
          <li key={item.registrationId} className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-medium">{item.title}</span>
            <span className="text-muted-foreground">{prospectOpenDayLabel(item)}</span>
            <StatusBadge
              text={OPEN_DAY_REGISTRATION_STATUS_LABELS[item.status]}
              tone={REGISTRATION_STATUS_TONES[item.status]}
            />
            {item.convertedAt ? (
              <StatusBadge text="Aday bu katılımdan açıldı" tone="purple" />
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  )
}
