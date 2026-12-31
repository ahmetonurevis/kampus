import { zodResolver } from '@hookform/resolvers/zod'
import { useForm } from 'react-hook-form'
import type {
  AlumniProfileFieldsBody,
  AlumniProfileRow,
} from '@kampus/react-shared/use-enrollment-alumni-profiles.ts'
import {
  ALUMNI_CONSENT_STATUS_LABELS,
  ALUMNI_OPTIONAL_FIELD_LABELS,
  ALUMNI_OPTIONAL_FIELDS,
} from '@kampus/school-core/lib/enrollment-alumni-profiles.ts'
import { dateLabel } from '@kampus/school-core/lib/format.ts'
import { FormField } from '@/components/FormField.tsx'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { notify } from '@/lib/notify.ts'
import { RootError } from '../management/FormParts.tsx'
import {
  alumniProfileBody,
  alumniProfileFormDefaults,
  alumniProfileFormField,
  alumniProfileFormSchema,
  consentSummary,
  type AlumniProfileFormValues,
} from './enrollment-alumni-profile-forms.ts'

// Mezun profilinin personel bölümü ve mezunun kendi görünümünde ortak parçalar (DOM-KAY-049).

const YEAR = { year: 'numeric' } as const

export function profileFacts(
  profile: AlumniProfileRow,
  guardianName: string | null,
): [string, string][] {
  return [
    ['Okul no', profile.schoolNumber ?? '—'],
    [
      'Mezuniyet',
      profile.graduationDate === null
        ? String(profile.graduationYear)
        : dateLabel(profile.graduationDate, YEAR),
    ],
    ['Son sınıf', profile.lastClassName ?? '—'],
    ['Rıza', `${ALUMNI_CONSENT_STATUS_LABELS[profile.consent.status]}`],
    ['Rıza kaydı', consentSummary(profile, guardianName)],
  ]
}

export function Facts({ items }: { items: [string, string][] }) {
  return (
    <dl className="grid grid-cols-[minmax(8rem,auto)_1fr] gap-x-4 gap-y-2 text-sm">
      {items.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="break-words">{value}</dd>
        </div>
      ))}
    </dl>
  )
}

export function WithdrawForm({
  busy,
  onCancel,
  onConfirm,
}: {
  busy: boolean
  onCancel: () => void
  onConfirm: () => Promise<void>
}) {
  return (
    <form
      noValidate
      aria-label="Rızayı geri al"
      className="mt-4 grid gap-3 rounded-lg border p-4"
      onSubmit={(event) => {
        event.preventDefault()
        void onConfirm()
      }}
    >
      <p className="text-sm">
        Rıza geri alınınca güncel e-posta, telefon, meslek, okul ve şehir bilgileri silinir;
        mezuniyet bilgisi kalır. Rıza sonradan yeniden verilebilir.
      </p>
      <span className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" disabled={busy} aria-busy={busy || undefined}>
          Rızayı geri al
        </Button>
        <Button type="button" size="sm" variant="secondary" onClick={onCancel} disabled={busy}>
          Vazgeç
        </Button>
      </span>
    </form>
  )
}

type SetError = (name: string, error: { type: string; message: string }) => void

export function ProfileFieldsForm({
  profile,
  busy,
  submit,
}: {
  profile: AlumniProfileRow
  busy: boolean
  submit: (
    body: AlumniProfileFieldsBody,
    setError: SetError,
  ) => Promise<{ status: 'success' } | { status: string }>
}) {
  const form = useForm<AlumniProfileFormValues>({
    resolver: zodResolver(alumniProfileFormSchema),
    defaultValues: alumniProfileFormDefaults(profile),
  })
  const errors = form.formState.errors
  const locked = busy || form.formState.isSubmitting
  const onSubmit = form.handleSubmit(async (values) => {
    const body = alumniProfileBody(values, profile)
    if (body === null) {
      form.setError('root.server', { type: 'server', message: 'Değiştirilecek bilgi yok.' })
      return
    }
    const outcome = await submit(body, (name, error) => {
      const field = alumniProfileFormField(name)
      if (field) form.setError(field, error, { shouldFocus: true })
      else form.setError('root.server', error)
    })
    if (outcome.status === 'success') notify.success('Mezun bilgileri kaydedildi.')
  })
  return (
    <form
      noValidate
      aria-label="Mezun bilgileri"
      className="mt-4 grid grid-cols-2 gap-4 rounded-lg border p-4 max-[650px]:grid-cols-1"
      onSubmit={(event) => void onSubmit(event)}
    >
      {ALUMNI_OPTIONAL_FIELDS.map((field) => (
        <FormField
          key={field}
          id={`mezun-${field}`}
          label={ALUMNI_OPTIONAL_FIELD_LABELS[field]}
          error={errors[field]}
        >
          {(control) => (
            <Input
              {...control}
              {...form.register(field)}
              type={field === 'contactEmail' ? 'email' : field === 'contactPhone' ? 'tel' : 'text'}
              maxLength={field === 'contactEmail' ? 254 : 120}
              disabled={locked}
            />
          )}
        </FormField>
      ))}
      <div className="col-span-full grid gap-3">
        <RootError message={errors.root?.server?.message} />
        <span>
          <Button type="submit" size="sm" disabled={locked} aria-busy={locked || undefined}>
            Bilgileri kaydet
          </Button>
        </span>
      </div>
    </form>
  )
}
