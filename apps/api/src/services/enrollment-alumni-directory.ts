import {
  ALUMNI_DIRECTORY_EXPORT_MAX,
  alumniDirectoryAccess,
  alumniDirectoryCsv,
  alumniDirectoryEntry,
  canExportAlumniDirectory,
  isAlumniListed,
  type AlumniDirectorySource,
} from '@kampus/school-core/lib/enrollment-alumni-directory.ts'
import { alumniConsentGiver } from '@kampus/school-core/lib/enrollment-alumni-profiles.ts'
import { dayKey } from '@kampus/school-core/lib/format.ts'
import type { LearnerAgeFacts } from '@kampus/school-core/lib/notifications.ts'

import type { Database } from '../db/client.ts'
import {
  listAlumniDirectory,
  type AlumniDirectoryQuery,
  type StoredAlumniProfile,
} from '../db/enrollment-alumni-profiles.ts'
import { auditLog } from '../db/schema/audit-log.ts'
import { AppError, ForbiddenError, NotFoundError } from '../errors.ts'
import type { ServiceContext } from '../plugins/authenticate.ts'
import { consentOf, directoryPreferenceOf, selfProfile } from './enrollment-alumni-profiles.ts'
import { learnerFactsOf } from './learner-age.ts'

/**
 * Mezun dizini (docs/domain/kayit-ve-crm.md DOM-KAY-050; ON-253, K-574…K-576). Kim görür ve hangi
 * alanın döneceği core `lib/enrollment-alumni-directory.ts`'tedir; servis görünen profilleri
 * veritabanında süzer, sayfadaki mezunların yaşını yükleyip core'a karar verdirir. Okuma denetime
 * yazılmaz (alanları mezun kendisi açmıştır); yöneticinin CSV dökümü yazılır (K-576).
 */

const sourceOf = (
  profile: StoredAlumniProfile,
  facts: ReadonlyMap<string, LearnerAgeFacts>,
  today: string,
): AlumniDirectorySource => ({
  consent: consentOf(profile),
  minor: alumniConsentGiver(facts.get(profile.studentId) ?? {}, today) === 'guardian',
  directory: directoryPreferenceOf(profile),
})

/**
 * Görünen kayıtlar; personel satırı profil kimliği ve okul numarasını da taşır, alan kapsamını rota
 * şeması daraltır. Tercih yalnız reşit mezunca açılır; reşitlik yine de sayfa satırlarında
 * denetlenir (doğum tarihi sonradan düzeltilebilir). shortcut: düşen satır `total`'da sayılır;
 * yaş kaynağı (kimlik kaydı + kesin kayıt) SQL birleşimine taşınınca sayı da kesinleşir.
 */
async function directoryEntries(db: Database, ctx: ServiceContext, query: AlumniDirectoryQuery) {
  const { items, total } = await listAlumniDirectory(db, ctx.institutionId, query)
  const facts = await learnerFactsOf(
    db,
    ctx.institutionId,
    items.map((profile) => profile.studentId),
  )
  const today = dayKey(ctx.now)
  const entries = items.flatMap((profile) => {
    const entry = alumniDirectoryEntry(sourceOf(profile, facts, today), {
      name: profile.studentName,
      graduationYear: profile.graduationYear,
      occupation: profile.occupation,
      currentSchool: profile.currentSchool,
      city: profile.city,
      contactEmail: profile.contactEmail,
    })
    return entry === null
      ? []
      : [
          {
            ...entry,
            profileId: profile.id,
            studentId: profile.studentId,
            schoolNumber: profile.schoolNumber,
          },
        ]
  })
  return { items: entries, total }
}

/** Personel (yönetici, ön büro): dizindeki bütün görünen kayıtlar. */
export function listAlumniDirectoryFor(ctx: ServiceContext, query: AlumniDirectoryQuery) {
  return directoryEntries(ctx.db, ctx, query)
}

/**
 * Mezunun gördüğü dizin: yalnız kendisi dizinde görünüyorsa diğer görünen mezunlar. Mezun profili
 * olmayan hesap 404, dizinde görünmeyen mezun 403 `alumni_directory_not_listed`.
 */
export async function listOwnAlumniDirectoryFor(ctx: ServiceContext, query: AlumniDirectoryQuery) {
  const own = await selfProfile(ctx.db, ctx)
  if (own === null) throw new NotFoundError()
  const facts = await learnerFactsOf(ctx.db, ctx.institutionId, [own.studentId])
  const listed = isAlumniListed(sourceOf(own, facts, dayKey(ctx.now)))
  if (alumniDirectoryAccess({ role: ctx.actor.role, listed }) === 'none')
    throw new AppError(
      403,
      'alumni_directory_not_listed',
      'Mezun dizinini görmek için önce dizinde görünmeyi seçin.',
    )
  return directoryEntries(ctx.db, ctx, query)
}

/**
 * Yöneticinin dizin dökümü (K-576): ekrandaki süzgeçle, yalnız görünen alanlar, en çok 10.000 satır.
 * Diğer roller 403; denetim `alumni_directory.export` (alan adı yok, satır sayısı yok).
 */
export async function alumniDirectoryCsvFor(
  ctx: ServiceContext,
  query: Omit<AlumniDirectoryQuery, 'page' | 'pageSize'>,
) {
  if (!canExportAlumniDirectory(ctx.actor.role)) throw new ForbiddenError()
  const { items } = await directoryEntries(ctx.db, ctx, {
    ...query,
    page: 1,
    pageSize: ALUMNI_DIRECTORY_EXPORT_MAX,
  })
  await ctx.db.insert(auditLog).values({
    institutionId: ctx.institutionId,
    actorUserId: ctx.actor.userId,
    actorRole: ctx.actor.role,
    action: 'alumni_directory.export',
    entityType: 'alumni_profiles',
    entityId: ctx.institutionId,
    changes: { fields: [] },
    createdAt: ctx.now,
  })
  return alumniDirectoryCsv(items)
}
