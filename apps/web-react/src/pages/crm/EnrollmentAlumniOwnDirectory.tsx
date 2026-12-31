import { useMemo, useState } from 'react'
import {
  useOwnAlumniDirectory,
  useOwnAlumniDirectoryVisibility,
} from '@kampus/react-shared/use-enrollment-alumni-directory.ts'
import type { AlumniProfileRow } from '@kampus/react-shared/use-enrollment-alumni-profiles.ts'
import {
  ALUMNI_DIRECTORY_FIELD_LABELS,
  ALUMNI_DIRECTORY_FIELDS,
  type AlumniDirectoryPreference,
} from '@kampus/school-core/lib/enrollment-alumni-directory.ts'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { useListState } from '@/hooks/use-list-state.ts'
import { notify } from '@/lib/notify.ts'
import { RootError } from '../management/FormParts.tsx'
import { DirectoryTable, useDirectoryFilters } from './EnrollmentAlumniDirectoryParts.tsx'
import { alumniDirectoryRow } from './enrollment-alumni-directory-forms.ts'

/**
 * Mezunun dizin tercihi ve dizini (DOM-KAY-050; ON-253, K-574…K-576): "Mezun profilim" altında,
 * yalnız rıza varken. Dizinde görünmek varsayılan kapalıdır; açık alanlar ayrıca seçilir. Mezun
 * dizinde görünüyorsa diğer görünen mezunları görür; dışa aktarım yoktur.
 */
export function EnrollmentAlumniOwnDirectory({ profile }: { profile: AlumniProfileRow }) {
  return (
    <section aria-labelledby="mezun-dizinim" className="mt-6 border-t pt-4">
      <h3 id="mezun-dizinim" className="text-base font-semibold">
        Mezun dizini
      </h3>
      <p className="mb-3 text-sm text-muted-foreground">
        Dizinde görünürseniz adınız ve mezuniyet yılınız, ayrıca açtığınız bilgiler dizinde görünen
        diğer mezunlara ve okul yönetimine gösterilir. Telefonunuz dizinde hiç görünmez.
      </p>
      <VisibilityForm key={profile.version} profile={profile} />
      {profile.directory.listed ? <PeerDirectory /> : null}
    </section>
  )
}

function VisibilityForm({ profile }: { profile: AlumniProfileRow }) {
  const command = useOwnAlumniDirectoryVisibility()
  const [value, setValue] = useState<AlumniDirectoryPreference>(() => ({
    listed: profile.directory.listed,
    showOccupation: profile.directory.showOccupation,
    showCity: profile.directory.showCity,
    showEmail: profile.directory.showEmail,
  }))
  const [error, setError] = useState<string | undefined>()
  async function submit() {
    const outcome = await command.submit(
      { version: profile.version, body: value },
      { setError: (_name: string, issue: { message: string }) => setError(issue.message) },
    )
    if (outcome.status === 'success')
      notify.success(
        value.listed ? 'Dizin tercihiniz kaydedildi.' : 'Mezun dizininden çıkarıldınız.',
      )
  }
  return (
    <form
      noValidate
      aria-label="Dizin tercihi"
      className="grid gap-3 rounded-lg border p-4"
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
    >
      <label className="flex items-start gap-2 text-sm font-medium" htmlFor="mezun-dizin-gorun">
        <Checkbox
          id="mezun-dizin-gorun"
          checked={value.listed}
          onCheckedChange={(checked) =>
            setValue((current) => ({ ...current, listed: checked === true }))
          }
          className="mt-0.5 size-5"
        />
        Mezun dizininde görünmek istiyorum
      </label>
      <fieldset className="grid gap-2 pl-7" disabled={!value.listed}>
        <legend className="mb-1 text-sm text-muted-foreground">
          Dizinde gösterilecek bilgiler
        </legend>
        {ALUMNI_DIRECTORY_FIELDS.map((field) => (
          <label
            key={field}
            className="flex items-start gap-2 text-sm"
            htmlFor={`mezun-dizin-${field}`}
          >
            <Checkbox
              id={`mezun-dizin-${field}`}
              checked={value.listed && value[field]}
              onCheckedChange={(checked) =>
                setValue((current) => ({ ...current, [field]: checked === true }))
              }
              className="mt-0.5 size-5"
            />
            {ALUMNI_DIRECTORY_FIELD_LABELS[field]}
          </label>
        ))}
      </fieldset>
      <RootError message={error} />
      <span>
        <Button
          type="submit"
          size="sm"
          disabled={command.isPending}
          aria-busy={command.isPending || undefined}
        >
          Tercihi kaydet
        </Button>
      </span>
    </form>
  )
}

function PeerDirectory() {
  const list = useListState('mezun-dizinim', { urlPrefix: 'dizinim_' })
  const filters = useDirectoryFilters(list)
  const directory = useOwnAlumniDirectory({
    page: list.state.page,
    pageSize: list.state.pageSize,
    ...filters,
  })
  const rows = useMemo(() => directory.data?.data.map(alumniDirectoryRow), [directory.data])
  return (
    <div className="mt-4 overflow-hidden rounded-lg border">
      <DirectoryTable
        list={list}
        rows={rows}
        total={directory.data?.meta.total ?? 0}
        caption="Dizindeki mezunlar"
        loading={directory.isPending}
        fetching={directory.isFetching && !directory.isPending}
        error={directory.error}
        onRetry={() => void directory.refetch()}
      />
    </div>
  )
}
