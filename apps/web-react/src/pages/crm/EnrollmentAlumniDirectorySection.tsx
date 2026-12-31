import { useMemo } from 'react'
import {
  useAlumniDirectory,
  useAlumniDirectoryExport,
} from '@kampus/react-shared/use-enrollment-alumni-directory.ts'
import {
  ALUMNI_DIRECTORY_STAFF_ROLES,
  canExportAlumniDirectory,
} from '@kampus/school-core/lib/enrollment-alumni-directory.ts'
import { dayKey } from '@kampus/school-core/lib/format.ts'
import { useAuth } from '@/auth/use-auth.ts'
import { useListState } from '@/hooks/use-list-state.ts'
import { CsvButton } from '../finance/CorporateParts.tsx'
import { DirectoryTable, useDirectoryFilters } from './EnrollmentAlumniDirectoryParts.tsx'
import { alumniDirectoryRow } from './enrollment-alumni-directory-forms.ts'

/**
 * Mezun dizini, personel görünümü (DOM-KAY-050; ON-253): dizinde görünmeyi seçmiş mezunlar ve
 * yalnız açtıkları alanlar. Yönetici aynı süzgeçle CSV indirir (taze oturum; K-576).
 */
export function EnrollmentAlumniDirectorySection() {
  const { session } = useAuth()
  const role = session?.role
  if (!ALUMNI_DIRECTORY_STAFF_ROLES.some((allowed) => allowed === role)) return null
  return <AlumniDirectory canExport={canExportAlumniDirectory(role ?? '')} />
}

function AlumniDirectory({ canExport }: { canExport: boolean }) {
  const list = useListState('mezun-dizini', { urlPrefix: 'mezund_' })
  const filters = useDirectoryFilters(list)
  const directory = useAlumniDirectory({
    page: list.state.page,
    pageSize: list.state.pageSize,
    ...filters,
  })
  const exporter = useAlumniDirectoryExport()
  const rows = useMemo(() => directory.data?.data.map(alumniDirectoryRow), [directory.data])
  return (
    <section
      aria-labelledby="mezun-dizini"
      className="panel mt-6 overflow-hidden rounded-card border bg-surface"
    >
      <header className="panel-heading flex flex-wrap items-start justify-between gap-3 px-6 pt-6 pb-2">
        <div>
          <h2 id="mezun-dizini" className="text-lg font-semibold">
            Mezun dizini
          </h2>
          <p className="text-sm text-muted-foreground">
            Yalnız dizinde görünmeyi seçen, rızası geçerli reşit mezunlar ve açtıkları bilgiler.
          </p>
        </div>
        {canExport ? (
          <CsvButton
            label="Dizini indir (CSV)"
            filename={`mezun-dizini-${dayKey()}.csv`}
            busy={exporter.isPending}
            download={() => exporter.submit(filters)}
          />
        ) : null}
      </header>
      <DirectoryTable
        list={list}
        rows={rows}
        total={directory.data?.meta.total ?? 0}
        caption="Mezun dizini"
        loading={directory.isPending}
        fetching={directory.isFetching && !directory.isPending}
        error={directory.error}
        onRetry={() => void directory.refetch()}
      />
    </section>
  )
}
