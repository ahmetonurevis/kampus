import { useMemo, useState } from 'react'
import {
  useAlumniProfile,
  useAlumniProfileCommand,
  useAlumniProfiles,
  useOpenAlumniProfiles,
  type AlumniProfileDetail,
} from '@kampus/react-shared/use-enrollment-alumni-profiles.ts'
import {
  ALUMNI_CONSENT_GIVER_LABELS,
  ALUMNI_CONSENT_NOTICE_VERSION,
  ALUMNI_CONSENT_STATUS_LABELS,
  ALUMNI_CONSENT_STATUSES,
  ALUMNI_CONSENT_TEXT,
  ALUMNI_PROFILE_ROLES,
  type AlumniConsentStatus,
} from '@kampus/school-core/lib/enrollment-alumni-profiles.ts'
import { dayKey } from '@kampus/school-core/lib/format.ts'
import { useAuth } from '@/auth/use-auth.ts'
import { ServerDataTable, type DataColumn } from '@/components/DataTable.tsx'
import { FormField } from '@/components/FormField.tsx'
import { Modal } from '@/components/Modal.tsx'
import { QueryError } from '@/components/QueryError.tsx'
import { StatusBadge } from '@/components/StatusBadge.tsx'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { useDebouncedValue } from '@/hooks/use-debounced-value.ts'
import { useListState } from '@/hooks/use-list-state.ts'
import { ACTIONS_KEY } from '@/lib/list-view.ts'
import { notify } from '@/lib/notify.ts'
import { RootError } from '../management/FormParts.tsx'
import {
  Facts,
  ProfileFieldsForm,
  WithdrawForm,
  profileFacts,
} from './EnrollmentAlumniProfileParts.tsx'
import {
  ALUMNI_CONSENT_TONES,
  alumniProfileListRow,
  consentGuardians,
  graduationYearOptions,
  type AlumniProfileListRow,
} from './enrollment-alumni-profile-forms.ts'

const NO_SORT: readonly string[] = []
const MOBILE = ['student', 'consent']
const text = (value: unknown) => (typeof value === 'string' && value !== '' ? value : null)
const isConsent = (value: string | null): value is AlumniConsentStatus =>
  ALUMNI_CONSENT_STATUSES.some((status) => status === value)
const hasRole = (roles: readonly string[], role: string | undefined) =>
  roles.some((allowed) => allowed === role)

/**
 * Mezun profilleri (DOM-KAY-049; ON-252): mezuniyetle açılan profiller, mezun rızası ve rızaya bağlı
 * iletişim ve profil alanları. Rıza gösterilen aydınlatma sürümüyle kaydedilir; reşit olmayan
 * mezunun rızasını velisi verir; geri alınınca alanlar silinir.
 */
export function EnrollmentAlumniProfilesSection() {
  const { session } = useAuth()
  if (!hasRole(ALUMNI_PROFILE_ROLES, session?.role)) return null
  return <AlumniProfiles />
}

function AlumniProfiles() {
  const list = useListState('mezun-profilleri', { urlPrefix: 'mezunp_' })
  const search = useDebouncedValue(list.state.query).trim()
  const year = Number(text(list.state.filters.graduationYear))
  const consent = text(list.state.filters.consent)
  const profiles = useAlumniProfiles({
    page: list.state.page,
    pageSize: list.state.pageSize,
    ...(search.length >= 2 ? { q: search } : {}),
    ...(Number.isInteger(year) && year > 0 ? { graduationYear: year } : {}),
    ...(isConsent(consent) ? { consent } : {}),
  })
  const open = useOpenAlumniProfiles()
  const [openId, setOpenId] = useState<string | null>(null)
  const filters = useMemo(
    () => [
      {
        key: 'graduationYear',
        label: 'Mezuniyet yılı',
        type: 'select' as const,
        options: graduationYearOptions(dayKey(new Date())),
      },
      {
        key: 'consent',
        label: 'Rıza durumu',
        type: 'select' as const,
        options: ALUMNI_CONSENT_STATUSES.map((value) => ({
          value,
          label: ALUMNI_CONSENT_STATUS_LABELS[value],
        })),
      },
    ],
    [],
  )
  const rows = useMemo(() => profiles.data?.data.map(alumniProfileListRow), [profiles.data])
  const columns = useMemo<DataColumn<AlumniProfileListRow>[]>(
    () => [
      { key: 'student', label: 'Mezun' },
      { key: 'number', label: 'Okul no' },
      { key: 'year', label: 'Mezuniyet yılı' },
      { key: 'lastClass', label: 'Son sınıf' },
      { key: 'contact', label: 'İletişim' },
      {
        key: 'consent',
        label: 'Rıza',
        cell: (row) => (
          <StatusBadge text={row.consentLabel} tone={ALUMNI_CONSENT_TONES[row.consentStatus]} />
        ),
      },
      {
        key: ACTIONS_KEY,
        label: 'İşlemler',
        cell: (row) => (
          <Button
            size="sm"
            variant="secondary"
            aria-label={`${row.student} mezun profilini aç`}
            onClick={() => setOpenId(row.id)}
          >
            Aç
          </Button>
        ),
      },
    ],
    [],
  )

  async function openMissing() {
    const outcome = await open.submit({})
    if (outcome.status !== 'success') return
    const { created } = outcome.data.data
    notify.success(
      created === 0 ? 'Profili olmayan mezun yok.' : `${String(created)} mezun için profil açıldı.`,
    )
  }

  return (
    <section
      aria-labelledby="mezun-profilleri"
      className="panel mt-6 overflow-hidden rounded-card border bg-surface"
    >
      <header className="panel-heading flex flex-wrap items-start justify-between gap-3 px-6 pt-6 pb-2">
        <div>
          <h2 id="mezun-profilleri" className="text-lg font-semibold">
            Mezun profilleri
          </h2>
          <p className="text-sm text-muted-foreground">
            Mezuniyetle açılan profiller. İletişim ve profil bilgileri yalnız mezun rızasıyla
            tutulur; rıza geri alınınca silinir.
          </p>
        </div>
        <Button
          variant="secondary"
          disabled={open.isPending}
          aria-busy={open.isPending || undefined}
          onClick={() => void openMissing()}
        >
          Profili olmayan mezunlara profil aç
        </Button>
      </header>
      <ServerDataTable
        list={list}
        rows={rows}
        total={profiles.data?.meta.total ?? 0}
        sortable={NO_SORT}
        columns={columns}
        filters={filters}
        mobileColumns={MOBILE}
        caption="Mezun profilleri"
        empty="Henüz mezun profili yok."
        emptyFiltered="Bu seçimle eşleşen mezun yok."
        loading={profiles.isPending}
        fetching={profiles.isFetching && !profiles.isPending}
        error={
          profiles.error ? (
            <QueryError error={profiles.error} onRetry={() => void profiles.refetch()} />
          ) : undefined
        }
      />
      {openId !== null ? (
        <ProfileLoader profileId={openId} onClose={() => setOpenId(null)} />
      ) : null}
    </section>
  )
}

function ProfileLoader({ profileId, onClose }: { profileId: string; onClose: () => void }) {
  const detail = useAlumniProfile(profileId)
  if (detail.data) return <ProfileModal profile={detail.data.data} onClose={onClose} />
  return (
    <Modal open onOpenChange={(next) => (next ? undefined : onClose())} title="Mezun profili">
      {detail.error ? (
        <QueryError error={detail.error} onRetry={() => void detail.refetch()} />
      ) : (
        <p className="text-sm">Yükleniyor…</p>
      )}
    </Modal>
  )
}

type Step = 'consent' | 'withdraw' | null

function ProfileModal({ profile, onClose }: { profile: AlumniProfileDetail; onClose: () => void }) {
  const command = useAlumniProfileCommand()
  const [step, setStep] = useState<Step>(null)
  const given = profile.consent.status === 'given'
  const guardianName =
    profile.guardians.find((guardian) => guardian.parentId === profile.consent.guardianParentId)
      ?.name ?? null
  return (
    <Modal
      open
      size="wide"
      onOpenChange={(next) => (next ? undefined : onClose())}
      title={`${profile.studentName ?? 'Mezun'} · Mezun profili`}
      description={`Rıza: ${ALUMNI_CONSENT_STATUS_LABELS[profile.consent.status]}`}
      footer={
        <Button variant="secondary" onClick={onClose}>
          Kapat
        </Button>
      }
    >
      <Facts items={profileFacts(profile, guardianName)} />
      {step === null ? (
        <div className="mt-4 flex flex-wrap gap-2">
          {given ? (
            <Button size="sm" variant="secondary" onClick={() => setStep('withdraw')}>
              Rızayı geri al
            </Button>
          ) : (
            <Button size="sm" onClick={() => setStep('consent')}>
              Rızayı kaydet
            </Button>
          )}
        </div>
      ) : null}
      {step === 'consent' ? <ConsentForm profile={profile} onDone={() => setStep(null)} /> : null}
      {step === 'withdraw' ? (
        <WithdrawForm
          busy={command.isPending}
          onCancel={() => setStep(null)}
          onConfirm={async () => {
            const outcome = await command.submit({
              action: 'withdraw',
              profileId: profile.id,
              version: profile.version,
            })
            if (outcome.status === 'success') {
              notify.success('Rıza geri alındı; iletişim ve profil bilgileri silindi.')
              setStep(null)
            }
          }}
        />
      ) : null}
      {given ? (
        <ProfileFieldsForm
          key={profile.version}
          profile={profile}
          busy={command.isPending}
          submit={(body, setError) =>
            command.submit(
              { action: 'update', profileId: profile.id, version: profile.version, body },
              { setError },
            )
          }
        />
      ) : (
        <p className="mt-4 text-sm text-muted-foreground">
          Rıza olmadan iletişim ve profil bilgileri kaydedilmez; profil yalnız mezuniyet bilgisini
          taşır.
        </p>
      )}
    </Modal>
  )
}

function ConsentForm({ profile, onDone }: { profile: AlumniProfileDetail; onDone: () => void }) {
  const command = useAlumniProfileCommand()
  const guardians = consentGuardians(profile.guardians)
  const byGuardian = profile.consentGiver === 'guardian'
  const [parentId, setParentId] = useState('')
  const [shown, setShown] = useState(false)
  const [error, setError] = useState<string | undefined>()
  async function submit() {
    if (!shown) {
      setError('Aydınlatma metnini gösterip rızayı aldığınızı işaretleyin.')
      return
    }
    if (byGuardian && parentId === '') {
      setError('Rızayı veren veliyi seçin.')
      return
    }
    const outcome = await command.submit(
      {
        action: 'consent',
        profileId: profile.id,
        version: profile.version,
        body: {
          givenBy: profile.consentGiver,
          guardianParentId: byGuardian ? parentId : null,
          privacyNoticeVersion: ALUMNI_CONSENT_NOTICE_VERSION,
        },
      },
      { setError: (_name: string, issue: { message: string }) => setError(issue.message) },
    )
    if (outcome.status === 'success') {
      notify.success('Mezun rızası kaydedildi.')
      onDone()
    }
  }
  return (
    <form
      noValidate
      aria-label="Mezun rızası"
      className="mt-4 grid gap-3 rounded-lg border p-4"
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
    >
      <p className="text-sm">{ALUMNI_CONSENT_TEXT}</p>
      <p className="text-xs text-muted-foreground">
        Aydınlatma metni sürümü: {ALUMNI_CONSENT_NOTICE_VERSION}. Rızayı veren:{' '}
        {ALUMNI_CONSENT_GIVER_LABELS[profile.consentGiver]}
        {byGuardian ? ' (mezun 18 yaşından küçük ya da yaşı kayıtlı değil)' : ''}.
      </p>
      {byGuardian ? (
        <FormField
          id="mezun-riza-veli"
          label="Rızayı veren veli"
          description="Yalnız velayeti olan ve iletişim kısıtı bulunmayan veliler listelenir."
        >
          {(control) => (
            <NativeSelect
              {...control}
              value={parentId}
              onChange={(event) => setParentId(event.target.value)}
              className="w-full"
            >
              <NativeSelectOption value="">
                {guardians.length === 0 ? 'Uygun veli yok' : 'Veli seçin'}
              </NativeSelectOption>
              {guardians.map((guardian) => (
                <NativeSelectOption key={guardian.parentId} value={guardian.parentId}>
                  {guardian.name ?? 'Adı kayıtlı değil'}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          )}
        </FormField>
      ) : null}
      <label className="flex items-start gap-2 text-sm" htmlFor="mezun-riza-gosterildi">
        <Checkbox
          id="mezun-riza-gosterildi"
          checked={shown}
          onCheckedChange={(checked) => setShown(checked === true)}
          className="mt-0.5 size-5"
        />
        Aydınlatma metni gösterildi; açık rıza alındı
      </label>
      <RootError message={error} />
      <span className="flex flex-wrap gap-2">
        <Button
          type="submit"
          size="sm"
          disabled={command.isPending}
          aria-busy={command.isPending || undefined}
        >
          Rızayı kaydet
        </Button>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          onClick={onDone}
          disabled={command.isPending}
        >
          Vazgeç
        </Button>
      </span>
    </form>
  )
}
