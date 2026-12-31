import { randomUUID } from 'node:crypto'

import {
  ALUMNI_OPEN_BATCH_MAX,
  ALUMNI_OPTIONAL_FIELDS,
  alumniConsentGiver,
  alumniConsentStatus,
  openAlumniProfilesSchema,
  planAlumniConsent,
  planAlumniConsentWithdraw,
  planAlumniProfileOpen,
  planAlumniProfileUpdate,
  recordAlumniConsentSchema,
  visibleAlumniValues,
  type AlumniOptionalValues,
} from '@kampus/school-core/lib/enrollment-alumni-profiles.ts'
import {
  ALUMNI_DIRECTORY_OFF,
  planAlumniDirectoryPreference,
  type AlumniDirectoryPreference,
} from '@kampus/school-core/lib/enrollment-alumni-directory.ts'
import { dayKey } from '@kampus/school-core/lib/format.ts'

import type { Database } from '../db/client.ts'
import { loadGuardianBonds } from '../db/enrollment-alumni-documents.ts'
import {
  findAlumniProfile,
  findAlumniProfilesByStudents,
  insertAlumniProfiles,
  listAlumniProfiles,
  listStudentsWithoutProfile,
  updateAlumniProfile,
  type AlumniProfileQuery,
  type AlumniProfileUpdate,
  type NewAlumniProfile,
  type StoredAlumniProfile,
} from '../db/enrollment-alumni-profiles.ts'
import { findRecord } from '../db/records.ts'
import { ConflictError, NotFoundError } from '../errors.ts'
import type { ServiceContext } from '../plugins/authenticate.ts'
import { describeStudents, recordNames, type AlumniStudent } from './enrollment-alumni-documents.ts'
import { learnerFactsOf } from './learner-age.ts'
import { listActorLinks } from './memberships.ts'
import { runCommand, type CommandResponse, type IdempotencyRequest } from './operation-runner.ts'
import { auditWork } from './task-work.ts'

/**
 * Mezun profili ve mezun rızası (docs/domain/kayit-ve-crm.md DOM-KAY-049; ON-252). Kural core
 * `lib/enrollment-alumni-profiles.ts`'tedir. Servis kurum kilidi altında öğrencinin kayıt durumunu
 * (mezuniyet), yaşını (`learner-age`) ve veli bağını yükler, core'a karar verdirir, aynı
 * transaction'da yazar ve denetim kaydına yalnız alan adlarını bırakır. Profili, rızayı ve alanları
 * personel (yönetici, ön büro) yürütür; öğrenci bağlantılı mezun hesabı kendi profilini görür,
 * isteğe bağlı alanlarını düzenler ve rızasını geri alır (`self` hedefi). Yetki ve modül rotadadır.
 */

const ENTITY = 'alumni_profiles'
const iso = (value: Date | null) => (value === null ? null : value.toISOString())

/** İşlemin hedefi: personel profil kimliğiyle, mezun kendi hesabının öğrenci bağlantısıyla. */
export type AlumniProfileTarget = { kind: 'staff'; profileId: string } | { kind: 'self' }

const optionalValues = (profile: StoredAlumniProfile): AlumniOptionalValues => ({
  contactEmail: profile.contactEmail,
  contactPhone: profile.contactPhone,
  occupation: profile.occupation,
  currentSchool: profile.currentSchool,
  city: profile.city,
})

export const consentOf = (profile: StoredAlumniProfile) =>
  alumniConsentStatus({ givenAt: profile.consentGivenAt, withdrawnAt: profile.consentWithdrawnAt })

/** Mezun dizini tercihi (DOM-KAY-050). */
export const directoryPreferenceOf = (profile: StoredAlumniProfile): AlumniDirectoryPreference => ({
  listed: profile.directoryListedAt !== null,
  showOccupation: profile.directoryShowOccupation,
  showCity: profile.directoryShowCity,
  showEmail: profile.directoryShowEmail,
})

const DIRECTORY_COLUMNS = {
  listed: 'directoryListedAt',
  showOccupation: 'directoryShowOccupation',
  showCity: 'directoryShowCity',
  showEmail: 'directoryShowEmail',
} as const satisfies Record<keyof AlumniDirectoryPreference, keyof AlumniProfileUpdate>

/** Tercihin sütunları; görünme anı ilk seçimde konur, tercih düzenlenince korunur. */
function directoryChanges(
  profile: StoredAlumniProfile,
  next: AlumniDirectoryPreference,
  now: Date,
): { changes: AlumniProfileUpdate; fields: string[] } {
  const current = directoryPreferenceOf(profile)
  const keys = Object.keys(DIRECTORY_COLUMNS) as (keyof AlumniDirectoryPreference)[]
  return {
    changes: {
      directoryListedAt: next.listed ? (profile.directoryListedAt ?? now) : null,
      directoryShowOccupation: next.showOccupation,
      directoryShowCity: next.showCity,
      directoryShowEmail: next.showEmail,
    },
    fields: keys.filter((key) => next[key] !== current[key]).map((key) => DIRECTORY_COLUMNS[key]),
  }
}

function profileView(profile: StoredAlumniProfile) {
  const status = consentOf(profile)
  return {
    id: profile.id,
    studentId: profile.studentId,
    studentName: profile.studentName,
    schoolNumber: profile.schoolNumber,
    graduationYear: profile.graduationYear,
    graduationDate: profile.graduationDate,
    lastClassName: profile.lastClassName,
    consent: {
      status,
      givenAt: iso(profile.consentGivenAt),
      givenBy: profile.consentGivenBy,
      guardianParentId: profile.consentGuardianParentId,
      noticeVersion: profile.consentNoticeVersion,
      withdrawnAt: iso(profile.consentWithdrawnAt),
    },
    ...visibleAlumniValues(status, optionalValues(profile)),
    directory: { ...directoryPreferenceOf(profile), listedAt: iso(profile.directoryListedAt) },
    openedAt: profile.createdAt.toISOString(),
    version: profile.version,
  }
}

/** Personel ayrıntısı: profil, rızayı kimin vereceği ve öğrenciye bağlı veliler. */
async function staffDetail(db: Database, ctx: ServiceContext, profile: StoredAlumniProfile) {
  const [facts, bonds] = await Promise.all([
    learnerFactsOf(db, ctx.institutionId, [profile.studentId]),
    loadGuardianBonds(db, ctx.institutionId, [profile.studentId]),
  ])
  const names = await recordNames(
    db,
    ctx.institutionId,
    'parents',
    bonds.map((bond) => bond.parentId),
  )
  return {
    ...profileView(profile),
    consentGiver: alumniConsentGiver(facts.get(profile.studentId) ?? {}, dayKey(ctx.now)),
    guardians: bonds
      .map((bond) => ({
        parentId: bond.parentId,
        name: names.get(bond.parentId) ?? null,
        custody: bond.custody,
        contactRestricted: bond.contactRestricted,
      }))
      .sort((left, right) => (left.name ?? '').localeCompare(right.name ?? '', 'tr')),
  }
}

/** Mezun hesabının profili: öğrenci bağlantılarından birinin arşivlenmemiş profili. */
export async function selfProfile(
  db: Database,
  ctx: ServiceContext,
): Promise<StoredAlumniProfile | null> {
  const links = await listActorLinks(db, ctx.institutionId, ctx.actor.membershipId)
  const studentIds = links.filter((link) => link.kind === 'student').map((link) => link.recordId)
  const [profile] = await findAlumniProfilesByStudents(db, ctx.institutionId, studentIds)
  return profile ?? null
}

async function targetProfile(
  db: Database,
  ctx: ServiceContext,
  target: AlumniProfileTarget,
): Promise<StoredAlumniProfile> {
  const profile =
    target.kind === 'self'
      ? await selfProfile(db, ctx)
      : await findAlumniProfile(db, ctx.institutionId, target.profileId)
  if (profile === null) throw new NotFoundError()
  return profile
}

async function targetView(db: Database, ctx: ServiceContext, target: AlumniProfileTarget) {
  const profile = await targetProfile(db, ctx, target)
  return target.kind === 'self' ? profileView(profile) : staffDetail(db, ctx, profile)
}

export async function listAlumniProfilesFor(ctx: ServiceContext, query: AlumniProfileQuery) {
  const { items, total } = await listAlumniProfiles(ctx.db, ctx.institutionId, query)
  return { items: items.map(profileView), total }
}

export async function getAlumniProfileFor(ctx: ServiceContext, profileId: string) {
  return staffDetail(ctx.db, ctx, await targetProfile(ctx.db, ctx, { kind: 'staff', profileId }))
}

/** Mezunun kendi profili; hesabın mezun profili yoksa `null`. */
export async function getOwnAlumniProfileFor(ctx: ServiceContext) {
  const profile = await selfProfile(ctx.db, ctx)
  return profile === null ? null : profileView(profile)
}

// --- Profil açma ---------------------------------------------------------------------------------

function newProfile(student: AlumniStudent, classNames: ReadonlyMap<string, string>, now: Date) {
  const day = student.leftDate ?? dayKey(now)
  return {
    id: randomUUID(),
    studentId: student.id,
    graduationYear: Number(day.slice(0, 4)),
    graduationDate: student.leftDate,
    lastClassName:
      student.lastClassId === null ? null : (classNames.get(student.lastClassId) ?? null),
  } satisfies NewAlumniProfile
}

async function openProfiles(
  tx: Database,
  ctx: ServiceContext,
  students: readonly AlumniStudent[],
): Promise<{ created: string[]; skipped: number }> {
  const existing = new Set(
    (
      await findAlumniProfilesByStudents(
        tx,
        ctx.institutionId,
        students.map((student) => student.id),
      )
    ).map((profile) => profile.studentId),
  )
  const opening = students.filter(
    (student) =>
      planAlumniProfileOpen({ status: student.status, hasProfile: existing.has(student.id) }) ===
      'open',
  )
  const classNames = await recordNames(
    tx,
    ctx.institutionId,
    'classes',
    opening.map((student) => student.lastClassId),
  )
  const profiles = opening.map((student) => newProfile(student, classNames, ctx.now))
  const created = await insertAlumniProfiles(tx, ctx.institutionId, {
    profiles,
    userId: ctx.actor.userId,
    now: ctx.now,
  })
  for (const id of created)
    await auditWork(tx, ctx, 'alumni_profile.open', { type: ENTITY, id }, [
      'studentId',
      'graduationYear',
      'graduationDate',
      'lastClassName',
    ])
  return { created, skipped: students.length - created.length }
}

/**
 * Mezun profili aç (DOM-KAY-049): verilen öğrenciler mezun olmalıdır (olmayan ya da başka kurumun
 * öğrencisi 404, mezun olmayan 422); öğrenci verilmezse profili olmayan bütün mezunlar (en çok
 * 500; ayrılmış öğrenci atlanır). Profili olan öğrenci atlanır (öğrenci başına tek profil).
 */
export function openAlumniProfilesCommand(
  ctx: ServiceContext,
  input: unknown,
  idempotency: IdempotencyRequest | null,
): Promise<CommandResponse> {
  let body: unknown
  return runCommand(
    ctx,
    {
      action: 'alumni_profile.open',
      collections: [],
      entity: { type: ENTITY, id: ctx.institutionId },
      load: async (tx) => {
        // Biçim hatası `run`'da 400 olur; burada yalnız yüklenecek öğrenciler okunur.
        const parsed = openAlumniProfilesSchema.safeParse(input)
        const studentIds = parsed.success ? parsed.data.studentIds : []
        let students: AlumniStudent[]
        if (studentIds === undefined) {
          const rows = await listStudentsWithoutProfile(
            tx,
            ctx.institutionId,
            ALUMNI_OPEN_BATCH_MAX,
          )
          students = (await describeStudents(tx, ctx.institutionId, rows)).filter(
            (student) => student.status === 'graduated',
          )
        } else {
          const rows = []
          for (const id of new Set(studentIds)) {
            // Olmayan, arşivlenmiş ya da başka kurumun öğrencisi aynı 404 (varlık sızmaz).
            const row = await findRecord(tx, ctx.institutionId, 'students', id)
            if (row === null) throw new NotFoundError()
            rows.push(row)
          }
          students = await describeStudents(tx, ctx.institutionId, rows)
        }
        return {
          run: () => {
            openAlumniProfilesSchema.parse(input)
            return students
          },
        }
      },
      after: async (tx, students) => {
        const { created, skipped } = await openProfiles(tx, ctx, students)
        body = { data: { created: created.length, skipped, profileIds: created } }
      },
    },
    () => ({ statusCode: 200, body }),
    idempotency,
  )
}

/**
 * Mezuniyet uygulanınca profili aç (DOM-KAY-049): yenileme kaydı uygulanmış mezuniyetse öğrencinin
 * profili açılır, varsa dokunulmaz. Mezuniyet geçişi kendi işleminde yazılmıştır; bu ayrı işlemdir.
 * shortcut: geçiş ile aynı transaction'da değil (geçiş Oğuzhan'ın iş akışı köprüsündedir); profil
 * açılamazsa uyarı loglanır ve toplu "profili olmayan mezunlar" işlemi tamamlar. Köprüye `after`
 * kancası gelince aynı transaction'a taşınır.
 */
export async function openProfileAfterGraduation(ctx: ServiceContext, renewalId: string) {
  try {
    const renewal = await findRecord(ctx.db, ctx.institutionId, 'renewals', renewalId)
    const data = (renewal?.data ?? {}) as Record<string, unknown>
    if (data.mode !== 'graduate' || data.status !== 'Mezun' || typeof data.studentId !== 'string')
      return
    const studentId = data.studentId
    await ctx.db.transaction(async (tx) => {
      const row = await findRecord(tx, ctx.institutionId, 'students', studentId)
      if (row === null) return
      const students = await describeStudents(tx, ctx.institutionId, [row])
      await openProfiles(
        tx,
        ctx,
        students.filter((student) => student.status === 'graduated'),
      )
    })
  } catch (error) {
    ctx.log.warn({ err: error, renewalId }, 'alumni profile open after graduation failed')
  }
}

// --- Rıza ve alanlar -----------------------------------------------------------------------------

function commandOn(
  ctx: ServiceContext,
  target: AlumniProfileTarget,
  action: string,
  expectedVersion: number,
  idempotency: IdempotencyRequest | null,
  plan: (
    tx: Database,
    profile: StoredAlumniProfile,
  ) => Promise<{ run: () => { changes: AlumniProfileUpdate; fields: string[] } }>,
): Promise<CommandResponse> {
  let body: unknown
  let profileId = target.kind === 'staff' ? target.profileId : ''
  return runCommand(
    ctx,
    {
      action,
      collections: [],
      entity: () => ({ type: ENTITY, id: profileId }),
      load: async (tx) => {
        const profile = await targetProfile(tx, ctx, target)
        if (profile.version !== expectedVersion) throw new ConflictError()
        profileId = profile.id
        return plan(tx, profile)
      },
      after: async (tx, { changes, fields }) => {
        const saved = await updateAlumniProfile(tx, ctx.institutionId, {
          id: profileId,
          expectedVersion,
          changes,
          now: ctx.now,
        })
        if (!saved) throw new ConflictError()
        await auditWork(tx, ctx, action, { type: ENTITY, id: profileId }, fields)
        body = { data: await targetView(tx, ctx, target) }
      },
    },
    () => ({ statusCode: 200, body }),
    idempotency,
  )
}

/** Mezun rızasını kaydet (K-571): kimin vereceği yaştan, velinin yetkisi veli bağından okunur. */
export function recordAlumniConsentCommand(
  ctx: ServiceContext,
  profileId: string,
  input: unknown,
  expectedVersion: number,
  idempotency: IdempotencyRequest | null,
): Promise<CommandResponse> {
  return commandOn(
    ctx,
    { kind: 'staff', profileId },
    'alumni_profile.consent_give',
    expectedVersion,
    idempotency,
    async (tx, profile) => {
      const parsed = recordAlumniConsentSchema.safeParse(input)
      const parentId = parsed.success ? parsed.data.guardianParentId : null
      const [facts, bonds] = await Promise.all([
        learnerFactsOf(tx, ctx.institutionId, [profile.studentId]),
        loadGuardianBonds(tx, ctx.institutionId, [profile.studentId]),
      ])
      const bond = bonds.find((item) => item.parentId === parentId)
      return {
        run: () => {
          const data = planAlumniConsent(input, {
            consent: consentOf(profile),
            requiredGiver: alumniConsentGiver(facts.get(profile.studentId) ?? {}, dayKey(ctx.now)),
            guardianBond: bond
              ? { custody: bond.custody, contactRestricted: bond.contactRestricted }
              : null,
          })
          return {
            changes: {
              consentGivenAt: ctx.now,
              consentGivenBy: data.givenBy,
              consentGuardianParentId: data.guardianParentId,
              consentNoticeVersion: data.privacyNoticeVersion,
              consentRecordedByUserId: ctx.actor.userId,
              consentWithdrawnAt: null,
            },
            fields: [
              'consentGivenBy',
              'consentNoticeVersion',
              ...(data.guardianParentId === null ? [] : ['consentGuardianParentId']),
            ],
          }
        },
      }
    },
  )
}

/**
 * Rızayı geri al: isteğe bağlı alanlar boşaltılır ve dizin tercihi sıfırlanır (DOM-KAY-050, K-575);
 * denetime silinen alanların ve değişen tercihin adı yazılır.
 */
export function withdrawAlumniConsentCommand(
  ctx: ServiceContext,
  target: AlumniProfileTarget,
  expectedVersion: number,
  idempotency: IdempotencyRequest | null,
): Promise<CommandResponse> {
  return commandOn(
    ctx,
    target,
    'alumni_profile.consent_withdraw',
    expectedVersion,
    idempotency,
    (_tx, profile) =>
      Promise.resolve({
        run: () => {
          const { cleared } = planAlumniConsentWithdraw({
            consent: consentOf(profile),
            values: optionalValues(profile),
          })
          const directory = directoryChanges(profile, ALUMNI_DIRECTORY_OFF, ctx.now)
          return {
            changes: {
              consentWithdrawnAt: ctx.now,
              ...Object.fromEntries(ALUMNI_OPTIONAL_FIELDS.map((field) => [field, null])),
              ...directory.changes,
            },
            fields: ['consentWithdrawnAt', ...cleared, ...directory.fields],
          }
        },
      }),
  )
}

/** İsteğe bağlı alanları düzenle: yalnız geçerli rızayla; `null` alanı boşaltır. */
export function updateAlumniProfileCommand(
  ctx: ServiceContext,
  target: AlumniProfileTarget,
  input: unknown,
  expectedVersion: number,
  idempotency: IdempotencyRequest | null,
): Promise<CommandResponse> {
  return commandOn(
    ctx,
    target,
    'alumni_profile.update',
    expectedVersion,
    idempotency,
    (_tx, profile) =>
      Promise.resolve({
        run: () => {
          const changes = planAlumniProfileUpdate(input, consentOf(profile))
          return { changes, fields: Object.keys(changes) }
        },
      }),
  )
}

/**
 * Mezunun kendi dizin tercihi (DOM-KAY-050; K-574, K-575): dizinde görünmek geçerli rıza ve reşit
 * mezun ister (yaş bugüne göre, rıza kuralıyla aynı kaynaktan); dizinden çıkmak serbesttir ve alan
 * seçimlerini kapatır. Denetim `alumni_profile.directory_update` (değişen tercih alanlarının adı).
 */
export function updateOwnAlumniDirectoryCommand(
  ctx: ServiceContext,
  input: unknown,
  expectedVersion: number,
  idempotency: IdempotencyRequest | null,
): Promise<CommandResponse> {
  return commandOn(
    ctx,
    { kind: 'self' },
    'alumni_profile.directory_update',
    expectedVersion,
    idempotency,
    async (tx, profile) => {
      const facts = await learnerFactsOf(tx, ctx.institutionId, [profile.studentId])
      return {
        run: () => {
          const next = planAlumniDirectoryPreference(input, {
            consent: consentOf(profile),
            giver: alumniConsentGiver(facts.get(profile.studentId) ?? {}, dayKey(ctx.now)),
          })
          return directoryChanges(profile, next, ctx.now)
        },
      }
    },
  )
}
