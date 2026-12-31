import { sql } from 'drizzle-orm'
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'

import {
  OPEN_DAY_CAPACITY_MAX,
  OPEN_DAY_CAPACITY_MIN,
  OPEN_DAY_REGISTRATION_STATUSES,
  type OpenDayRegistrationStatus,
} from '@kampus/school-core/lib/prospect-open-days.ts'

import { institutions } from './auth.ts'
import { oneOf, requiredColumns } from './columns.ts'
import { schoolCalendarEvents } from './finance-school-calendar.ts'

const n = (value: number) => sql.raw(String(value))

/**
 * Tanıtım günü (docs/domain/kayit-ve-crm.md DOM-KAY-046; ON-135; K-559…K-561). Başlık, gün, saat,
 * yer ve durum okul takvimi etkinliğindedir (`school_calendar_events`, DOM-FIN-163); bu tablo
 * etkinliğe kontenjanı ekler. Bir etkinlik en çok bir tanıtım gününe bağlanır. Silme yoktur:
 * etkinlik takvimden iptal edilir.
 */
export const openDays = pgTable(
  'open_days',
  {
    institutionId: text('institution_id')
      .notNull()
      .references(() => institutions.id),
    id: uuid('id').notNull(),
    calendarEventId: uuid('calendar_event_id').notNull(),
    capacity: integer('capacity').notNull(),
    // kvkk: K
    createdByUserId: text('created_by_user_id').notNull(),
    ...requiredColumns(),
  },
  (table) => [
    primaryKey({ name: 'open_days_pkey', columns: [table.institutionId, table.id] }),
    foreignKey({
      name: 'open_days_calendar_event_fkey',
      columns: [table.institutionId, table.calendarEventId],
      foreignColumns: [schoolCalendarEvents.institutionId, schoolCalendarEvents.id],
    }).onDelete('restrict'),
    // Yabancı anahtarın indeksi de budur; arşiv yolu olmadığı için kısmi değildir.
    uniqueIndex('open_days_calendar_event_key').on(table.institutionId, table.calendarEventId),
    check(
      'open_days_capacity_check',
      sql`${table.capacity} between ${n(OPEN_DAY_CAPACITY_MIN)} and ${n(OPEN_DAY_CAPACITY_MAX)}`,
    ),
  ],
)

/**
 * Tanıtım günü kaydı (DOM-KAY-046). Mevcut aday yalnız kimliğiyle (`prospect_id`, `records`
 * adayı; aday `records`'ta olduğu için yabancı anahtar yok) bağlanır, iletişim verisi kopyalanmaz.
 * Ziyaretçi adı, telefonu, isteğe bağlı e-postası, ilgisi, gösterilen aydınlatma sürümü ve kanal
 * bazında ticari ileti izni (varsayılan kapalı) burada tutulur. Ziyaretçi adaya dönüşünce aday
 * kimliği yazılır ve iletişim verisi silinir; aydınlatma kanıtı kalır (K-560). Aynı aday ya da
 * aynı telefon bir etkinlikte iptal edilmemiş tek kayıt taşır.
 */
export const openDayRegistrations = pgTable(
  'open_day_registrations',
  {
    institutionId: text('institution_id')
      .notNull()
      .references(() => institutions.id),
    id: uuid('id').notNull(),
    openDayId: uuid('open_day_id').notNull(),
    prospectId: text('prospect_id'),
    // kvkk: K
    fullName: text('full_name'),
    // kvkk: K
    phone: text('phone'),
    // kvkk: K
    email: text('email'),
    interest: text('interest'),
    privacyNoticeVersion: text('privacy_notice_version'),
    privacyNoticeShownAt: timestamp('privacy_notice_shown_at', { withTimezone: true }),
    marketingSms: boolean('marketing_sms').notNull().default(false),
    marketingEmail: boolean('marketing_email').notNull().default(false),
    marketingCall: boolean('marketing_call').notNull().default(false),
    status: text('status').$type<OpenDayRegistrationStatus>().notNull().default('registered'),
    attendanceMarkedAt: timestamp('attendance_marked_at', { withTimezone: true }),
    // kvkk: K
    attendanceMarkedByUserId: text('attendance_marked_by_user_id'),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    convertedAt: timestamp('converted_at', { withTimezone: true }),
    // kvkk: K
    convertedByUserId: text('converted_by_user_id'),
    // kvkk: K
    createdByUserId: text('created_by_user_id').notNull(),
    ...requiredColumns(),
  },
  (table) => [
    primaryKey({ name: 'open_day_registrations_pkey', columns: [table.institutionId, table.id] }),
    foreignKey({
      name: 'open_day_registrations_open_day_fkey',
      columns: [table.institutionId, table.openDayId],
      foreignColumns: [openDays.institutionId, openDays.id],
    }).onDelete('restrict'),
    check(
      'open_day_registrations_status_check',
      oneOf(table.status, OPEN_DAY_REGISTRATION_STATUSES),
    ),
    // Ziyaretçi (aday kimliği yok) iletişim, ilgi ve aydınlatmayı taşır; aday kaydında iletişim yok.
    check(
      'open_day_registrations_person_check',
      sql`case when ${table.prospectId} is null
        then ${table.fullName} is not null and ${table.phone} is not null
          and ${table.interest} is not null and ${table.privacyNoticeVersion} is not null
        else ${table.fullName} is null and ${table.phone} is null and ${table.email} is null
          and ${table.interest} is null
        end`,
    ),
    check(
      'open_day_registrations_notice_check',
      sql`(${table.privacyNoticeVersion} is null) = (${table.privacyNoticeShownAt} is null)`,
    ),
    check(
      'open_day_registrations_consent_check',
      sql`${table.prospectId} is null or not (${table.marketingSms} or ${table.marketingEmail} or ${table.marketingCall})`,
    ),
    check(
      'open_day_registrations_attendance_check',
      sql`(${table.attendanceMarkedAt} is null) = (${table.attendanceMarkedByUserId} is null)
        and (${table.status} not in ('attended', 'no_show') or ${table.attendanceMarkedAt} is not null)`,
    ),
    check(
      'open_day_registrations_cancelled_check',
      sql`(${table.status} = 'cancelled') = (${table.cancelledAt} is not null)`,
    ),
    check(
      'open_day_registrations_converted_check',
      sql`(${table.convertedAt} is null) = (${table.convertedByUserId} is null)
        and (${table.convertedAt} is null or (${table.prospectId} is not null and ${table.status} = 'attended'))`,
    ),
    uniqueIndex('open_day_registrations_prospect_key')
      .on(table.institutionId, table.openDayId, table.prospectId)
      .where(
        sql`${table.prospectId} is not null and ${table.status} <> 'cancelled' and ${table.archivedAt} is null`,
      ),
    uniqueIndex('open_day_registrations_phone_key')
      .on(table.institutionId, table.openDayId, table.phone)
      .where(
        sql`${table.phone} is not null and ${table.status} <> 'cancelled' and ${table.archivedAt} is null`,
      ),
    // Yabancı anahtar ve etkinliğin kayıt listesi.
    index('open_day_registrations_open_day_idx').on(table.institutionId, table.openDayId),
    // Aday kartındaki katılım listesi (DOM-KAY-046).
    index('open_day_registrations_prospect_idx').on(table.institutionId, table.prospectId),
  ],
)
