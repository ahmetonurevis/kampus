import { useState } from 'react'
import { isApiError } from '@kampus/api-client/errors.ts'
import {
  useOwnAlumniProfile,
  useOwnAlumniProfileCommand,
} from '@kampus/react-shared/use-enrollment-alumni-profiles.ts'
import { QueryError } from '@/components/QueryError.tsx'
import { Button } from '@/components/ui/button'
import { notify } from '@/lib/notify.ts'
import {
  Facts,
  ProfileFieldsForm,
  WithdrawForm,
  profileFacts,
} from './EnrollmentAlumniProfileParts.tsx'
import { EnrollmentAlumniOwnDirectory } from './EnrollmentAlumniOwnDirectory.tsx'

/**
 * Mezun hesabının kendi profili (K-573): öğrenci "Ödemelerim" sayfasında, belgesinin yanında. Profil
 * yoksa ya da modül kapalıysa hiçbir şey çizilmez; mezunun diğer erişimi değişmez (DOM-KAY-022).
 */
export function EnrollmentAlumniOwnProfile() {
  const own = useOwnAlumniProfile()
  const command = useOwnAlumniProfileCommand()
  const [withdrawing, setWithdrawing] = useState(false)
  if (isApiError(own.error) && own.error.status === 403) return null
  if (own.error) return <QueryError error={own.error} onRetry={() => void own.refetch()} />
  const profile = own.data?.data
  if (!profile) return null
  const given = profile.consent.status === 'given'
  return (
    <section
      aria-labelledby="mezun-profilim"
      className="panel mt-6 rounded-card border bg-surface p-6"
    >
      <h2 id="mezun-profilim" className="text-lg font-semibold">
        Mezun profilim
      </h2>
      <p className="mb-4 text-sm text-muted-foreground">
        {given
          ? 'İletişim ve profil bilgileriniz rızanızla tutulur; rızanızı istediğiniz zaman geri alabilirsiniz.'
          : 'Mezun iletişimi ve profil bilgileri için rızanız yok; rıza vermek isterseniz okulunuzla iletişime geçin.'}
      </p>
      <Facts items={profileFacts(profile, null)} />
      {given ? (
        <>
          <ProfileFieldsForm
            key={profile.version}
            profile={profile}
            busy={command.isPending}
            submit={(body, setError) =>
              command.submit({ action: 'update', version: profile.version, body }, { setError })
            }
          />
          {withdrawing ? (
            <WithdrawForm
              busy={command.isPending}
              onCancel={() => setWithdrawing(false)}
              onConfirm={async () => {
                const outcome = await command.submit({
                  action: 'withdraw',
                  version: profile.version,
                })
                if (outcome.status === 'success') {
                  notify.success('Rızanız geri alındı; iletişim ve profil bilgileriniz silindi.')
                  setWithdrawing(false)
                }
              }}
            />
          ) : (
            <Button
              className="mt-4"
              size="sm"
              variant="secondary"
              onClick={() => setWithdrawing(true)}
            >
              Rızamı geri al
            </Button>
          )}
          <EnrollmentAlumniOwnDirectory profile={profile} />
        </>
      ) : null}
    </section>
  )
}
