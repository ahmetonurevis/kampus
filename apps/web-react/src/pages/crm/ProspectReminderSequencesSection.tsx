import { zodResolver } from '@hookform/resolvers/zod'
import { useMemo, useState } from 'react'
import { Controller, useFieldArray, useForm, useWatch } from 'react-hook-form'
import {
  useCreateReminderSequence,
  useReminderSequences,
  useUpdateReminderSequence,
  type ReminderSequenceRow,
} from '@kampus/react-shared/use-prospect-reminders.ts'
import {
  REMINDER_CATEGORIES,
  REMINDER_CATEGORY_LABELS,
  REMINDER_CHANNELS,
  REMINDER_CHANNEL_LABELS,
  REMINDER_STAGES,
  REMINDER_STEP_LIMIT,
  REMINDER_TRIGGER_KINDS,
  REMINDER_TRIGGER_LABELS,
  type ReminderTriggerKind,
} from '@kampus/school-core/lib/prospect-reminders.ts'
import { prospectStageLabel } from '@kampus/school-core/lib/prospects.ts'
import type { InstitutionType } from '@kampus/school-core/modules/collection-modules.ts'
import { useAuth } from '@/auth/use-auth.ts'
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
import { Textarea } from '@/components/ui/textarea'
import { useDebouncedValue } from '@/hooks/use-debounced-value.ts'
import { useListState } from '@/hooks/use-list-state.ts'
import { ACTIONS_KEY } from '@/lib/list-view.ts'
import { notify } from '@/lib/notify.ts'
import { RootError } from '../management/FormParts.tsx'
import {
  createReminderSequenceBody,
  newReminderStep,
  reminderFormField,
  reminderPreview,
  reminderSequenceDefaults,
  reminderSequenceFormSchema,
  reminderStepsLabel,
  reminderTriggerLabel,
  updateReminderSequenceBody,
  type ReminderSequenceFormValues,
} from './prospect-reminder-forms.ts'

const NO_SORT: readonly string[] = []
const MOBILE = ['name', 'status']
const FILTERS = [
  {
    key: 'trigger',
    label: 'Tetikleyici',
    type: 'select' as const,
    options: REMINDER_TRIGGER_KINDS.map((value) => ({
      value,
      label: REMINDER_TRIGGER_LABELS[value],
    })),
  },
  {
    key: 'status',
    label: 'Durum',
    type: 'select' as const,
    options: [
      { value: 'active', label: 'Açık' },
      { value: 'inactive', label: 'Kapalı' },
    ],
  },
]
const text = (value: unknown) => (typeof value === 'string' && value !== '' ? value : null)
const isTrigger = (value: string | null): value is ReminderTriggerKind =>
  REMINDER_TRIGGER_KINDS.some((kind) => kind === value)
const isStatus = (value: string | null): value is 'active' | 'inactive' =>
  value === 'active' || value === 'inactive'

type Row = { id: string; name: string; trigger: string; steps: string; status: string }

/**
 * Aday hatırlatma dizileri (DOM-KAY-048; ON-138): yönetici ve ön büro diziyi ekler, düzeltir, açar
 * ve kapatır. Kapatma dizinin planlanmış adımlarını iptal eder; adım düzeltmesi yalnız sonraki
 * planlara uygulanır (K-569). Ticari adım yalnız izinli adaya planlanır (DOM-ILT-022). `search:
 * false` tablo aramasını kapatır (Kayıt Raporları'nda sayfanın tek arama alanı kanal tablosudur).
 */
export function ProspectReminderSequencesSection({
  type,
  search: searchable = true,
}: {
  type: InstitutionType
  search?: boolean
}) {
  const list = useListState('hatirlatma-dizileri', { urlPrefix: 'dizi_' })
  const search = useDebouncedValue(list.state.query).trim()
  const trigger = text(list.state.filters.trigger)
  const status = text(list.state.filters.status)
  const sequences = useReminderSequences({
    page: list.state.page,
    pageSize: list.state.pageSize,
    ...(search.length >= 1 ? { q: search } : {}),
    ...(isTrigger(trigger) ? { trigger } : {}),
    ...(isStatus(status) ? { status } : {}),
  })
  const toggle = useUpdateReminderSequence()
  const [editing, setEditing] = useState<ReminderSequenceRow | 'new' | null>(null)
  const byId = useMemo(
    () => new Map((sequences.data?.data ?? []).map((item) => [item.id, item])),
    [sequences.data],
  )
  const rows = useMemo<Row[] | undefined>(
    () =>
      sequences.data?.data.map((item) => ({
        id: item.id,
        name: item.name,
        trigger: reminderTriggerLabel(item.trigger, type),
        steps: reminderStepsLabel(item.steps),
        status: item.isActive ? 'Açık' : 'Kapalı',
      })),
    [sequences.data, type],
  )
  const columns = useMemo<DataColumn<Row>[]>(
    () => [
      { key: 'name', label: 'Dizi' },
      { key: 'trigger', label: 'Tetikleyici' },
      { key: 'steps', label: 'Adımlar' },
      {
        key: 'status',
        label: 'Durum',
        cell: (row) => (
          <StatusBadge text={row.status} tone={row.status === 'Açık' ? 'green' : 'gray'} />
        ),
      },
      {
        key: ACTIONS_KEY,
        label: 'İşlemler',
        cell: (row) => {
          const sequence = byId.get(row.id)
          if (!sequence) return null
          async function flip(target: ReminderSequenceRow) {
            const outcome = await toggle.submit({
              sequenceId: target.id,
              version: target.version,
              body: { isActive: !target.isActive },
            })
            if (outcome.status === 'success')
              notify.success(
                target.isActive
                  ? `${target.name} kapatıldı; planlanmış adımları iptal edildi.`
                  : `${target.name} açıldı.`,
              )
          }
          return (
            <span className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="secondary"
                aria-label={`${row.name} dizisini düzenle`}
                onClick={() => setEditing(sequence)}
              >
                Düzenle
              </Button>
              <Button
                size="sm"
                variant="outline"
                aria-label={`${row.name} dizisini ${sequence.isActive ? 'kapat' : 'aç'}`}
                disabled={toggle.isPending}
                onClick={() => void flip(sequence)}
              >
                {sequence.isActive ? 'Kapat' : 'Aç'}
              </Button>
            </span>
          )
        },
      },
    ],
    [byId, toggle],
  )

  return (
    <section
      aria-labelledby="hatirlatma-dizileri"
      className="panel mb-6 overflow-hidden rounded-card border bg-surface"
    >
      <header className="panel-heading flex flex-wrap items-start justify-between gap-3 px-6 pt-6 pb-2">
        <div>
          <h2 id="hatirlatma-dizileri" className="text-lg font-semibold">
            Hatırlatma dizileri
          </h2>
          <p className="text-sm text-muted-foreground">
            Aşamaya giriş, görüşme ve burs teklifinin son gününe göre adaya zamanlanmış ileti.
            Ticari adım yalnız ticari ileti izni olan adaya planlanır; sessiz saatteki adım 08:00'de
            gider.
          </p>
        </div>
        <Button onClick={() => setEditing('new')}>
          <Icon name="Plus" size={17} aria-hidden="true" />
          Yeni dizi
        </Button>
      </header>
      <ServerDataTable
        list={list}
        rows={rows}
        total={sequences.data?.meta.total ?? 0}
        sortable={NO_SORT}
        search={searchable}
        columns={columns}
        filters={FILTERS}
        mobileColumns={MOBILE}
        caption="Hatırlatma dizileri"
        empty="Henüz hatırlatma dizisi yok."
        emptyFiltered="Bu seçimle eşleşen dizi yok."
        loading={sequences.isPending}
        fetching={sequences.isFetching && !sequences.isPending}
        error={
          sequences.error ? (
            <QueryError error={sequences.error} onRetry={() => void sequences.refetch()} />
          ) : undefined
        }
      />
      {editing !== null ? (
        <SequenceFormModal
          type={type}
          {...(editing === 'new' ? {} : { sequence: editing })}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </section>
  )
}

const FORM_ID = 'hatirlatma-dizisi-formu'

function SequenceFormModal({
  sequence,
  type,
  onClose,
}: {
  sequence?: ReminderSequenceRow
  type: InstitutionType
  onClose: () => void
}) {
  const { session } = useAuth()
  const institutionName = session?.institution.name ?? ''
  const create = useCreateReminderSequence()
  const update = useUpdateReminderSequence()
  const form = useForm<ReminderSequenceFormValues>({
    resolver: zodResolver(reminderSequenceFormSchema),
    defaultValues: reminderSequenceDefaults(sequence),
  })
  const steps = useFieldArray({ control: form.control, name: 'steps' })
  const triggerKind = useWatch({ control: form.control, name: 'triggerKind' })
  const templates = useWatch({ control: form.control, name: 'steps' })
  const busy = create.isPending || update.isPending || form.formState.isSubmitting
  const errors = form.formState.errors
  const fields = {
    setError: (name: string, error: { type: string; message: string }) => {
      const field = reminderFormField(name)
      if (field) form.setError(field, error, { shouldFocus: true })
      else form.setError('root.server', error)
    },
  }
  const onSubmit = form.handleSubmit(async (values) => {
    if (sequence) {
      const body = updateReminderSequenceBody(values, sequence)
      if (Object.keys(body).length === 0) {
        onClose()
        return
      }
      const outcome = await update.submit(
        { sequenceId: sequence.id, version: sequence.version, body },
        fields,
      )
      if (outcome.status === 'success') {
        notify.success(`${sequence.name} güncellendi.`)
        onClose()
      } else if (outcome.status === 'failed' && outcome.error.code === 'version_conflict') onClose()
      return
    }
    const outcome = await create.submit(createReminderSequenceBody(values), fields)
    if (outcome.status === 'success') {
      notify.success(`${outcome.data.data.name} dizisi eklendi.`)
      onClose()
    }
  })
  const title = sequence ? 'Hatırlatma dizisini düzenle' : 'Yeni hatırlatma dizisi'
  return (
    <Modal
      open
      size="wide"
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={title}
      description="Değişkenler: {aday} adayın ilk adı, {kurum} kurum adı, {tarih} aşamaya giriş günü, görüşme anı ya da teklifin son günü."
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Vazgeç
          </Button>
          <Button type="submit" form={FORM_ID} disabled={busy} aria-busy={busy || undefined}>
            Kaydet
          </Button>
        </>
      }
    >
      <form
        id={FORM_ID}
        noValidate
        aria-label={title}
        onSubmit={(event) => void onSubmit(event)}
        className="grid grid-cols-2 gap-4 max-[650px]:grid-cols-1"
      >
        <FormField id="dizi-ad" label="Dizi adı" error={errors.name}>
          {(control) => (
            <Input {...control} {...form.register('name')} maxLength={80} disabled={busy} />
          )}
        </FormField>
        <FormField id="dizi-tetikleyici" label="Tetikleyici" error={errors.triggerKind}>
          {(control) => (
            <NativeSelect
              {...control}
              {...form.register('triggerKind')}
              className="w-full"
              disabled={busy}
            >
              {REMINDER_TRIGGER_KINDS.map((value) => (
                <NativeSelectOption key={value} value={value}>
                  {REMINDER_TRIGGER_LABELS[value]}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          )}
        </FormField>
        {triggerKind === 'stage_entered' ? (
          <FormField id="dizi-asama" label="Aşama" error={errors.stage}>
            {(control) => (
              <NativeSelect
                {...control}
                {...form.register('stage')}
                className="w-full"
                disabled={busy}
              >
                {REMINDER_STAGES.map((value) => (
                  <NativeSelectOption key={value} value={value}>
                    {prospectStageLabel(value, type)}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            )}
          </FormField>
        ) : null}
        {triggerKind === 'offer_deadline' ? (
          <FormField
            id="dizi-kalan-gun"
            label="Son güne kalan gün"
            description="Adımlar o gün 10:00'dan sayılır."
            error={errors.daysBefore}
          >
            {(control) => (
              <Input
                {...control}
                {...form.register('daysBefore', { valueAsNumber: true })}
                type="number"
                min={1}
                max={30}
                disabled={busy}
              />
            )}
          </FormField>
        ) : null}
        <Controller
          name="isActive"
          control={form.control}
          render={({ field }) => (
            <div className="col-span-full flex min-h-11 items-center gap-2.5">
              <Checkbox
                id="dizi-acik"
                checked={field.value}
                onCheckedChange={(value) => field.onChange(value === true)}
                disabled={busy}
              />
              <Label htmlFor="dizi-acik" className="font-normal">
                Açık (kapalı dizi plan üretmez)
              </Label>
            </div>
          )}
        />
        <ol className="col-span-full grid gap-4">
          {steps.fields.map((step, index) => {
            const stepErrors = errors.steps?.[index]
            const prefix = `dizi-adim-${String(index)}`
            const template = templates[index]?.template ?? ''
            return (
              <li
                key={step.id}
                aria-label={`Adım ${String(index + 1)}`}
                className="grid grid-cols-4 gap-3 rounded-card border p-4 max-[650px]:grid-cols-2"
              >
                <FormField id={`${prefix}-gun`} label="Gün sonra" error={stepErrors?.delayDays}>
                  {(control) => (
                    <Input
                      {...control}
                      {...form.register(`steps.${index}.delayDays`, { valueAsNumber: true })}
                      type="number"
                      min={0}
                      max={60}
                      disabled={busy}
                    />
                  )}
                </FormField>
                <FormField id={`${prefix}-saat`} label="Saat sonra" error={stepErrors?.delayHours}>
                  {(control) => (
                    <Input
                      {...control}
                      {...form.register(`steps.${index}.delayHours`, { valueAsNumber: true })}
                      type="number"
                      min={0}
                      max={23}
                      disabled={busy}
                    />
                  )}
                </FormField>
                <FormField id={`${prefix}-kanal`} label="Kanal" error={stepErrors?.channel}>
                  {(control) => (
                    <NativeSelect
                      {...control}
                      {...form.register(`steps.${index}.channel`)}
                      className="w-full"
                      disabled={busy}
                    >
                      {REMINDER_CHANNELS.map((value) => (
                        <NativeSelectOption key={value} value={value}>
                          {REMINDER_CHANNEL_LABELS[value]}
                        </NativeSelectOption>
                      ))}
                    </NativeSelect>
                  )}
                </FormField>
                <FormField id={`${prefix}-tur`} label="İleti türü" error={stepErrors?.category}>
                  {(control) => (
                    <NativeSelect
                      {...control}
                      {...form.register(`steps.${index}.category`)}
                      className="w-full"
                      disabled={busy}
                    >
                      {REMINDER_CATEGORIES.map((value) => (
                        <NativeSelectOption key={value} value={value}>
                          {REMINDER_CATEGORY_LABELS[value]}
                        </NativeSelectOption>
                      ))}
                    </NativeSelect>
                  )}
                </FormField>
                <div className="col-span-full">
                  <FormField
                    id={`${prefix}-metin`}
                    label="İleti metni"
                    description={`Önizleme: ${reminderPreview(template, institutionName)}`}
                    error={stepErrors?.template}
                  >
                    {(control) => (
                      <Textarea
                        {...control}
                        {...form.register(`steps.${index}.template`)}
                        rows={3}
                        maxLength={480}
                        disabled={busy}
                      />
                    )}
                  </FormField>
                </div>
                {steps.fields.length > 1 ? (
                  <div className="col-span-full">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => steps.remove(index)}
                      disabled={busy}
                      aria-label={`Adım ${String(index + 1)} kaldır`}
                    >
                      Adımı kaldır
                    </Button>
                  </div>
                ) : null}
              </li>
            )
          })}
        </ol>
        <div className="col-span-full flex flex-wrap items-center gap-3">
          <Button
            type="button"
            variant="secondary"
            onClick={() => steps.append(newReminderStep())}
            disabled={busy || steps.fields.length >= REMINDER_STEP_LIMIT}
          >
            <Icon name="Plus" size={17} aria-hidden="true" />
            Adım ekle
          </Button>
          {(errors.steps?.root?.message ?? errors.steps?.message) ? (
            <p role="alert" className="text-sm text-destructive">
              {errors.steps.root?.message ?? errors.steps.message}
            </p>
          ) : null}
        </div>
        <div className="col-span-full">
          <RootError message={errors.root?.server?.message} />
        </div>
      </form>
    </Modal>
  )
}
