import { and, asc, count, desc, eq, isNull, ne, sql, type SQL } from 'drizzle-orm'

import type { SchoolEventStatus } from '@kampus/school-core/lib/finance-school-calendar.ts'
import type {
  OpenDayRegistrationStatus,
  PlannedRegistration,
} from '@kampus/school-core/lib/prospect-open-days.ts'

import type { Database } from './client.ts'
import { schoolCalendarEvents } from './schema/finance-school-calendar.ts'
import { openDayRegistrations, openDays } from './schema/prospect-open-days.ts'
import { foldSearch, foldSql } from './text-search.ts'

/**
 * Tanıtım günü deposu (DOM-KAY-046; ON-135). Kurum kapsamlıdır: ilk parametre `institutionId`.
 * Başlık, gün, saat, yer ve durum bağlı takvim etkinliğinden okunur (K-559); kural core
 * `lib/prospect-open-days.ts`'tedir, depo yalnız okur ve yazar.
 */

const live = (institutionId: string) =>
  and(
    eq(openDays.institutionId, institutionId),
    isNull(openDays.archivedAt),
    isNull(schoolCalendarEvents.archivedAt),
  )

const counted = (statuses: SQL) =>
  sql<number>`(select count(*)::int from ${openDayRegistrations} r
    where r.institution_id = ${openDays.institutionId} and r.open_day_id = ${openDays.id}
      and r.archived_at is null and ${statuses})`

const COLUMNS = {
  id: openDays.id,
  calendarEventId: openDays.calendarEventId,
  capacity: openDays.capacity,
  version: openDays.version,
  createdAt: openDays.createdAt,
  updatedAt: openDays.updatedAt,
  title: schoolCalendarEvents.title,
  date: schoolCalendarEvents.startDate,
  startTime: schoolCalendarEvents.startTime,
  endTime: schoolCalendarEvents.endTime,
  location: schoolCalendarEvents.location,
  status: schoolCalendarEvents.status,
  cancelReason: schoolCalendarEvents.cancelReason,
  calendarVersion: schoolCalendarEvents.version,
  seated: counted(sql`r.status <> 'cancelled'`),
  attended: counted(sql`r.status = 'attended'`),
}

export interface StoredOpenDay {
  id: string
  calendarEventId: string
  capacity: number
  version: number
  createdAt: Date
  updatedAt: Date
  title: string
  date: string
  startTime: string | null
  endTime: string | null
  location: string | null
  status: SchoolEventStatus
  cancelReason: string | null
  calendarVersion: number
  seated: number
  attended: number
}

const joined = (db: Database) =>
  db
    .select(COLUMNS)
    .from(openDays)
    .innerJoin(
      schoolCalendarEvents,
      and(
        eq(schoolCalendarEvents.institutionId, openDays.institutionId),
        eq(schoolCalendarEvents.id, openDays.calendarEventId),
      ),
    )

export async function findOpenDay(
  db: Database,
  institutionId: string,
  id: string,
): Promise<StoredOpenDay | null> {
  const [row] = await joined(db)
    .where(and(live(institutionId), eq(openDays.id, id)))
    .limit(1)
  return row ?? null
}

export interface OpenDayQuery {
  page: number
  pageSize: number
  q?: string | undefined
  status?: SchoolEventStatus | undefined
  /** `upcoming`: bugün ve sonrası, `past`: bugünden önce (Europe/Istanbul günü). */
  when?: 'upcoming' | 'past' | undefined
  today: string
}

/** Tanıtım günleri: yaklaşanlar en yakın gün önce, geçmişler en yeni önce; sonra başlığa göre. */
export async function listOpenDays(
  db: Database,
  institutionId: string,
  query: OpenDayQuery,
): Promise<{ items: StoredOpenDay[]; total: number }> {
  const search = query.q === undefined ? undefined : foldSearch(query.q)
  const where = and(
    live(institutionId),
    search === undefined
      ? undefined
      : sql`strpos(${foldSql(schoolCalendarEvents.title)}, ${search}) > 0`,
    query.status === undefined ? undefined : eq(schoolCalendarEvents.status, query.status),
    query.when === 'upcoming'
      ? sql`${schoolCalendarEvents.startDate} >= ${query.today}`
      : query.when === 'past'
        ? sql`${schoolCalendarEvents.startDate} < ${query.today}`
        : undefined,
  )
  const [totalRow] = await db
    .select({ total: count() })
    .from(openDays)
    .innerJoin(
      schoolCalendarEvents,
      and(
        eq(schoolCalendarEvents.institutionId, openDays.institutionId),
        eq(schoolCalendarEvents.id, openDays.calendarEventId),
      ),
    )
    .where(where)
  const rows = await joined(db)
    .where(where)
    .orderBy(
      query.when === 'upcoming'
        ? asc(schoolCalendarEvents.startDate)
        : desc(schoolCalendarEvents.startDate),
      asc(schoolCalendarEvents.startTime),
      asc(schoolCalendarEvents.title),
    )
    .limit(query.pageSize)
    .offset((query.page - 1) * query.pageSize)
  return { items: rows, total: totalRow?.total ?? 0 }
}

export async function insertOpenDay(
  tx: Database,
  institutionId: string,
  input: {
    id: string
    calendarEventId: string
    capacity: number
    createdByUserId: string
    now: Date
  },
): Promise<void> {
  const { now, ...fields } = input
  await tx.insert(openDays).values({ ...fields, institutionId, createdAt: now, updatedAt: now })
}

/** Kontenjanı sürüm koşuluyla değiştirir; tutmazsa `false` (409). */
export async function updateOpenDayCapacity(
  tx: Database,
  institutionId: string,
  input: { id: string; expectedVersion: number; capacity: number; now: Date },
): Promise<boolean> {
  const rows = await tx
    .update(openDays)
    .set({ capacity: input.capacity, updatedAt: input.now, version: input.expectedVersion + 1 })
    .where(
      and(
        eq(openDays.institutionId, institutionId),
        isNull(openDays.archivedAt),
        eq(openDays.id, input.id),
        eq(openDays.version, input.expectedVersion),
      ),
    )
    .returning({ id: openDays.id })
  return rows.length === 1
}

// --- Kayıtlar ------------------------------------------------------------------------------------

const REGISTRATION_COLUMNS = {
  id: openDayRegistrations.id,
  openDayId: openDayRegistrations.openDayId,
  prospectId: openDayRegistrations.prospectId,
  fullName: openDayRegistrations.fullName,
  phone: openDayRegistrations.phone,
  email: openDayRegistrations.email,
  interest: openDayRegistrations.interest,
  privacyNoticeVersion: openDayRegistrations.privacyNoticeVersion,
  privacyNoticeShownAt: openDayRegistrations.privacyNoticeShownAt,
  marketingSms: openDayRegistrations.marketingSms,
  marketingEmail: openDayRegistrations.marketingEmail,
  marketingCall: openDayRegistrations.marketingCall,
  status: openDayRegistrations.status,
  attendanceMarkedAt: openDayRegistrations.attendanceMarkedAt,
  convertedAt: openDayRegistrations.convertedAt,
  createdAt: openDayRegistrations.createdAt,
  version: openDayRegistrations.version,
}

export interface StoredRegistration {
  id: string
  openDayId: string
  prospectId: string | null
  fullName: string | null
  phone: string | null
  email: string | null
  interest: string | null
  privacyNoticeVersion: string | null
  privacyNoticeShownAt: Date | null
  marketingSms: boolean
  marketingEmail: boolean
  marketingCall: boolean
  status: OpenDayRegistrationStatus
  attendanceMarkedAt: Date | null
  convertedAt: Date | null
  createdAt: Date
  version: number
}

const registrationsOf = (institutionId: string, openDayId: string) =>
  and(
    eq(openDayRegistrations.institutionId, institutionId),
    eq(openDayRegistrations.openDayId, openDayId),
    isNull(openDayRegistrations.archivedAt),
  )

/**
 * Etkinliğin bütün kayıtları, eskiden yeniye. Kontenjan en çok 500 olduğundan liste küçüktür;
 * arama ve sayfalama serviste yapılır (aday adları `records`'tan çözülür).
 */
export async function loadRegistrations(
  db: Database,
  institutionId: string,
  openDayId: string,
): Promise<StoredRegistration[]> {
  return db
    .select(REGISTRATION_COLUMNS)
    .from(openDayRegistrations)
    .where(registrationsOf(institutionId, openDayId))
    .orderBy(asc(openDayRegistrations.createdAt), asc(openDayRegistrations.id))
}

export async function findRegistration(
  db: Database,
  institutionId: string,
  openDayId: string,
  id: string,
): Promise<StoredRegistration | null> {
  const [row] = await db
    .select(REGISTRATION_COLUMNS)
    .from(openDayRegistrations)
    .where(and(registrationsOf(institutionId, openDayId), eq(openDayRegistrations.id, id)))
    .limit(1)
  return row ?? null
}

/** Aynı aday ya da aynı telefon etkinlikte iptal edilmemiş kayıtla var mı. */
export async function hasSeatedRegistration(
  db: Database,
  institutionId: string,
  openDayId: string,
  person: { prospectId: string } | { phone: string },
): Promise<boolean> {
  const [row] = await db
    .select({ id: openDayRegistrations.id })
    .from(openDayRegistrations)
    .where(
      and(
        registrationsOf(institutionId, openDayId),
        ne(openDayRegistrations.status, 'cancelled'),
        'prospectId' in person
          ? eq(openDayRegistrations.prospectId, person.prospectId)
          : eq(openDayRegistrations.phone, person.phone),
      ),
    )
    .limit(1)
  return row !== undefined
}

export async function insertRegistration(
  tx: Database,
  institutionId: string,
  input: { id: string; openDayId: string; values: PlannedRegistration; userId: string; now: Date },
): Promise<void> {
  const { values } = input
  const person =
    values.kind === 'prospect'
      ? { prospectId: values.prospectId }
      : {
          fullName: values.fullName,
          phone: values.phone,
          email: values.email,
          interest: values.interest,
          privacyNoticeVersion: values.privacyNoticeVersion,
          privacyNoticeShownAt: input.now,
          marketingSms: values.marketingSms,
          marketingEmail: values.marketingEmail,
          marketingCall: values.marketingCall,
        }
  await tx.insert(openDayRegistrations).values({
    institutionId,
    id: input.id,
    openDayId: input.openDayId,
    ...person,
    createdByUserId: input.userId,
    createdAt: input.now,
    updatedAt: input.now,
  })
}

export type RegistrationChanges = Partial<{
  status: OpenDayRegistrationStatus
  attendanceMarkedAt: Date
  attendanceMarkedByUserId: string
  cancelledAt: Date
  prospectId: string
  fullName: null
  phone: null
  email: null
  interest: null
  marketingSms: false
  marketingEmail: false
  marketingCall: false
  convertedAt: Date
  convertedByUserId: string
}>

/** Kaydı sürüm koşuluyla günceller; tutmazsa `false` (409). */
export async function updateRegistration(
  tx: Database,
  institutionId: string,
  input: {
    openDayId: string
    id: string
    expectedVersion: number
    changes: RegistrationChanges
    now: Date
  },
): Promise<boolean> {
  const rows = await tx
    .update(openDayRegistrations)
    .set({ ...input.changes, updatedAt: input.now, version: input.expectedVersion + 1 })
    .where(
      and(
        registrationsOf(institutionId, input.openDayId),
        eq(openDayRegistrations.id, input.id),
        eq(openDayRegistrations.version, input.expectedVersion),
      ),
    )
    .returning({ id: openDayRegistrations.id })
  return rows.length === 1
}

/** Adayın tanıtım günü kayıtları (aday kartı), en yeni etkinlik önce. */
export async function registrationsOfProspect(
  db: Database,
  institutionId: string,
  prospectId: string,
) {
  return db
    .select({
      registrationId: openDayRegistrations.id,
      openDayId: openDays.id,
      title: schoolCalendarEvents.title,
      date: schoolCalendarEvents.startDate,
      startTime: schoolCalendarEvents.startTime,
      eventStatus: schoolCalendarEvents.status,
      status: openDayRegistrations.status,
      registeredAt: openDayRegistrations.createdAt,
      convertedAt: openDayRegistrations.convertedAt,
    })
    .from(openDayRegistrations)
    .innerJoin(
      openDays,
      and(
        eq(openDays.institutionId, openDayRegistrations.institutionId),
        eq(openDays.id, openDayRegistrations.openDayId),
      ),
    )
    .innerJoin(
      schoolCalendarEvents,
      and(
        eq(schoolCalendarEvents.institutionId, openDays.institutionId),
        eq(schoolCalendarEvents.id, openDays.calendarEventId),
      ),
    )
    .where(
      and(
        live(institutionId),
        eq(openDayRegistrations.institutionId, institutionId),
        eq(openDayRegistrations.prospectId, prospectId),
        isNull(openDayRegistrations.archivedAt),
      ),
    )
    .orderBy(desc(schoolCalendarEvents.startDate), desc(openDayRegistrations.createdAt))
}
