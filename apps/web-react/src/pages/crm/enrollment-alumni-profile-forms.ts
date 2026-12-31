// Mezun profili formları (DOM-KAY-049; ON-252): form değerleri metindir, gönderimde yalnız değişen
// alanlar API gövdesine çevrilir (boş metin alanı boşaltır). Kural sunucudadır (core
// `lib/enrollment-alumni-profiles.ts`); form yalnız biçimi denetler.
import { z } from 'zod'
import type {
  AlumniProfileDetail,
  AlumniProfileFieldsBody,
  AlumniProfileRow,
} from '@kampus/react-shared/use-enrollment-alumni-profiles.ts'
import {
  ALUMNI_CONSENT_STATUS_LABELS,
  ALUMNI_OPTIONAL_FIELDS,
  ALUMNI_TEXT_MAX,
  type AlumniConsentStatus,
  type AlumniOptionalField,
} from '@kampus/school-core/lib/enrollment-alumni-profiles.ts'
import { dateLabel } from '@kampus/school-core/lib/format.ts'
import type { BadgeTone } from '@/lib/badge-tone.ts'

export const ALUMNI_CONSENT_TONES = {
  none: 'gray',
  given: 'green',
  withdrawn: 'amber',
} as const satisfies Record<AlumniConsentStatus, BadgeTone>

const YEAR = { year: 'numeric' } as const

export interface AlumniProfileListRow extends Record<string, unknown> {
  id: string
  student: string
  number: string
  year: number
  lastClass: string
  consentStatus: AlumniConsentStatus
  consentLabel: string
  contact: string
}

export function alumniProfileListRow(row: AlumniProfileRow): AlumniProfileListRow {
  return {
    id: row.id,
    student: row.studentName ?? 'Adı kayıtlı değil',
    number: row.schoolNumber ?? '—',
    year: row.graduationYear,
    lastClass: row.lastClassName ?? '—',
    consentStatus: row.consent.status,
    consentLabel: ALUMNI_CONSENT_STATUS_LABELS[row.consent.status],
    contact: [row.contactEmail, row.contactPhone].filter(Boolean).join(' · ') || '—',
  }
}

/** Mezuniyet yılı süzgecinin seçenekleri: bu yıldan geriye 15 yıl. */
export function graduationYearOptions(today: string): { value: string; label: string }[] {
  const year = Number(today.slice(0, 4))
  return Array.from({ length: 15 }, (_, index) => String(year - index)).map((value) => ({
    value,
    label: value,
  }))
}

/** Rıza ayrıntısının satırı: kim, ne zaman, hangi aydınlatma sürümüyle. */
export function consentSummary(
  profile: Pick<AlumniProfileDetail, 'consent'>,
  guardianName: string | null,
): string {
  const { consent } = profile
  if (consent.givenAt === null || consent.givenBy === null) return 'Rıza kaydı yok.'
  const giver = consent.givenBy === 'self' ? 'Mezunun kendisi' : `Velisi (${guardianName ?? '—'})`
  const given = `${giver} · ${dateLabel(consent.givenAt, YEAR)} · ${consent.noticeVersion ?? '—'}`
  return consent.withdrawnAt === null
    ? given
    : `${given} · geri alındı ${dateLabel(consent.withdrawnAt, YEAR)}`
}

/** Veli rızası verebilecek veliler: velayeti olan ve iletişimi kısıtlı olmayan. */
export function consentGuardians(guardians: AlumniProfileDetail['guardians']) {
  return guardians.filter((guardian) => guardian.custody !== 'none' && !guardian.contactRestricted)
}

const optionalText = (label: string) =>
  z
    .string()
    .trim()
    .refine((value) => value === '' || value.length >= 2, `${label} en az 2 karakter olmalı.`)
    .refine((value) => value.length <= ALUMNI_TEXT_MAX, `${label} çok uzun.`)

export const alumniProfileFormSchema = z.object({
  contactEmail: z
    .string()
    .trim()
    .refine(
      (value) => value === '' || z.email().safeParse(value).success,
      'Geçerli bir e-posta adresi girin.',
    ),
  contactPhone: z
    .string()
    .trim()
    .refine(
      (value) => value === '' || /^0\d{10}$/.test(value),
      'Telefonu 05XXXXXXXXX biçiminde girin.',
    ),
  occupation: optionalText('Meslek'),
  currentSchool: optionalText('Okul adı'),
  city: optionalText('Şehir'),
})
export type AlumniProfileFormValues = z.infer<typeof alumniProfileFormSchema>

export function alumniProfileFormDefaults(
  profile: Record<AlumniOptionalField, string | null>,
): AlumniProfileFormValues {
  return Object.fromEntries(
    ALUMNI_OPTIONAL_FIELDS.map((field) => [field, profile[field] ?? '']),
  ) as AlumniProfileFormValues
}

/** Yalnız değişen alanlar; boş metin alanı boşaltır. Değişiklik yoksa `null`. */
export function alumniProfileBody(
  values: AlumniProfileFormValues,
  current: Record<AlumniOptionalField, string | null>,
): AlumniProfileFieldsBody | null {
  const changes: Partial<Record<AlumniOptionalField, string | null>> = {}
  for (const field of ALUMNI_OPTIONAL_FIELDS) {
    const next = values[field].trim() === '' ? null : values[field].trim()
    if (next !== current[field]) changes[field] = next
  }
  return Object.keys(changes).length === 0 ? null : changes
}

/** Sunucu iletisinin alan yolu forma aitse alan adı. */
export function alumniProfileFormField(name: string): AlumniOptionalField | null {
  return ALUMNI_OPTIONAL_FIELDS.find((field) => field === name) ?? null
}
