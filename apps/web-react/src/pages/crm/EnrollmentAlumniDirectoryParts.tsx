import { useMemo, type ReactNode } from 'react'
import { dayKey } from '@kampus/school-core/lib/format.ts'
import { ServerDataTable, type DataColumn, type ListController } from '@/components/DataTable.tsx'
import { QueryError } from '@/components/QueryError.tsx'
import { Input } from '@/components/ui/input'
import { useDebouncedValue } from '@/hooks/use-debounced-value.ts'
import {
  alumniDirectoryFilters,
  type AlumniDirectoryTableRow,
} from './enrollment-alumni-directory-forms.ts'
import { graduationYearOptions } from './enrollment-alumni-profile-forms.ts'

// Mezun dizini tablosu (DOM-KAY-050): personel bölümü ve mezunun kendi görünümünde ortak.

const NO_SORT: readonly string[] = []
const MOBILE = ['name', 'year']
const COLUMNS: DataColumn<AlumniDirectoryTableRow>[] = [
  { key: 'name', label: 'Ad soyad' },
  { key: 'year', label: 'Mezuniyet yılı' },
  { key: 'work', label: 'Meslek ve okul' },
  { key: 'city', label: 'Şehir' },
  { key: 'email', label: 'E-posta' },
]
const textFilter = (value: unknown) => (typeof value === 'string' ? value : '')

/** Liste durumundan dizin süzgeci; metin alanları her tuşta istek atmasın diye bekletilir. */
export function useDirectoryFilters(list: ListController) {
  const query = useDebouncedValue(list.state.query)
  const city = useDebouncedValue(textFilter(list.state.filters.city))
  const occupation = useDebouncedValue(textFilter(list.state.filters.occupation))
  return alumniDirectoryFilters(query, { ...list.state.filters, city, occupation })
}

export function DirectoryTable({
  list,
  rows,
  total,
  caption,
  loading,
  fetching,
  error,
  onRetry,
}: {
  list: ListController
  rows: AlumniDirectoryTableRow[] | undefined
  total: number
  caption: string
  loading: boolean
  fetching: boolean
  error: unknown
  onRetry: () => void
}) {
  const filters = useMemo(
    () => [
      {
        key: 'graduationYear',
        label: 'Mezuniyet yılı',
        type: 'select' as const,
        options: graduationYearOptions(dayKey(new Date())),
      },
    ],
    [],
  )
  const city = textFilter(list.state.filters.city)
  const occupation = textFilter(list.state.filters.occupation)
  const setFilter = (key: 'city' | 'occupation', value: string) =>
    list.dispatch({ type: 'filter', key, value })
  const toolbar: ReactNode = (
    <>
      <Input
        aria-label="Şehirde ara"
        placeholder="Şehir"
        value={city}
        maxLength={100}
        onChange={(event) => setFilter('city', event.target.value)}
        className="min-h-9 w-40 text-sm"
      />
      <Input
        aria-label="Meslekte ya da okulda ara"
        placeholder="Meslek ya da okul"
        value={occupation}
        maxLength={100}
        onChange={(event) => setFilter('occupation', event.target.value)}
        className="min-h-9 w-48 text-sm"
      />
    </>
  )
  return (
    <ServerDataTable
      list={list}
      rows={rows}
      total={total}
      sortable={NO_SORT}
      columns={COLUMNS}
      filters={filters}
      mobileColumns={MOBILE}
      caption={caption}
      empty="Dizinde henüz görünen mezun yok."
      emptyFiltered="Bu seçimle eşleşen mezun yok."
      loading={loading}
      fetching={fetching}
      toolbar={toolbar}
      externalActive={Boolean(city || occupation)}
      externalLabel="Seçili süzgeçler"
      onReset={() => {
        setFilter('city', '')
        setFilter('occupation', '')
      }}
      error={error ? <QueryError error={error} onRetry={onRetry} /> : undefined}
    />
  )
}
