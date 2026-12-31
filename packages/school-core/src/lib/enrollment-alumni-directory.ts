import { z } from 'zod'

import { csvCell, CSV_SEPARATOR } from './csv.ts'
import {
  ALUMNI_PROFILE_ROLES,
  type AlumniConsentGiver,
  type AlumniConsentStatus,
} from './enrollment-alumni-profiles.ts'
import { DomainError } from './errors.ts'

/**
 * Mezun dizini (docs/domain/kayit-ve-crm.md DOM-KAY-050; ON-253, K-574…K-576).
 *
 * - Dizinde görünmek mezun profilinden (DOM-KAY-049) ayrı bir tercihtir ve varsayılan kapalıdır.
 *   Asgari görünen bilgi ad-soyad ve mezuniyet yılıdır; meslek/okul, şehir ve e-posta alan alan
 *   ayrıca açılır (telefon dizinde hiç görünmez).
 * - Tercih rızaya bağımlıdır: geçerli mezun rızası yoksa ya da geri alınırsa kayıt dizinde görünmez
 *   (geri almada tercih de sıfırlanır). 18 yaş altı ya da yaşı bilinmeyen mezun dizinde hiç görünmez
 *   ve tercihi kaydedilmez (K-574, çocukla iletişim IST-070).
 * - Dizini yönetici ve ön büro bütünüyle, dizinde görünen mezun yalnız diğer görünen mezunları
 *   görür; her iki durumda da yalnız mezunun açtığı alanlar döner. Dışa aktarım yalnız yöneticidedir
 *   (K-576).
 *
 * Fonksiyonlar saftır.
 */

z.config(z.locales.tr())

/** Dizini bütünüyle gören roller (mezun profili rolleri; K-572). */
export const ALUMNI_DIRECTORY_STAFF_ROLES = ALUMNI_PROFILE_ROLES
/** Dizini CSV olarak dışa aktaran rol (taze oturumla; K-576). */
export const ALUMNI_DIRECTORY_EXPORT_ROLES = ['yonetici'] as const
/** Tek CSV dökümündeki en çok satır. */
export const ALUMNI_DIRECTORY_EXPORT_MAX = 10_000

/** Ad-soyad ve mezuniyet yılının dışında mezunun ayrıca açtığı alanlar (etiket mezunun ağzından). */
export const ALUMNI_DIRECTORY_FIELDS = ['showOccupation', 'showCity', 'showEmail'] as const
export type AlumniDirectoryField = (typeof ALUMNI_DIRECTORY_FIELDS)[number]
export const ALUMNI_DIRECTORY_FIELD_LABELS: Readonly<Record<AlumniDirectoryField, string>> = {
  showOccupation: 'Mesleğim ve okulum',
  showCity: 'Şehrim',
  showEmail: 'E-posta adresim',
}

export const alumniDirectoryPreferenceSchema = z.strictObject({
  listed: z.boolean('Dizinde görünüp görünmeyeceğinizi seçin.'),
  showOccupation: z.boolean().default(false),
  showCity: z.boolean().default(false),
  showEmail: z.boolean().default(false),
})
export type AlumniDirectoryPreference = z.output<typeof alumniDirectoryPreferenceSchema>

/** Varsayılan ve sıfırlanmış tercih: dizinde yok, hiçbir alan açık değil. */
export const ALUMNI_DIRECTORY_OFF: Readonly<AlumniDirectoryPreference> = Object.freeze({
  listed: false,
  showOccupation: false,
  showCity: false,
  showEmail: false,
})

const ruleError = (code: string, message: string, path?: string) =>
  new DomainError(code, message, path === undefined ? {} : { path: [path] })

/**
 * Dizin tercihi (DOM-KAY-050). Dizinden çıkmak her zaman serbesttir ve alan seçimlerini de kapatır.
 * Dizinde görünmek geçerli rıza ve reşit mezun ister (`giver` rıza kuralının sonucu: `self` reşit
 * mezundur; K-574, K-575).
 */
export function planAlumniDirectoryPreference(
  input: unknown,
  facts: { consent: AlumniConsentStatus; giver: AlumniConsentGiver },
): AlumniDirectoryPreference {
  const data = alumniDirectoryPreferenceSchema.parse(input)
  if (!data.listed) return { ...ALUMNI_DIRECTORY_OFF }
  if (facts.consent !== 'given')
    throw ruleError(
      'alumni_consent_required',
      'Mezun rızası olmadan dizinde görünülemez.',
      'listed',
    )
  if (facts.giver !== 'self')
    throw ruleError(
      'alumni_directory_minor',
      '18 yaşından küçük ya da yaşı kayıtlı olmayan mezun dizinde görünmez.',
      'listed',
    )
  return data
}

export interface AlumniDirectorySource {
  consent: AlumniConsentStatus
  /** Bugün 18 yaş altında ya da yaşı bilinmiyor mu (`alumniConsentGiver(...) === 'guardian'`). */
  minor: boolean
  directory: AlumniDirectoryPreference
}

/** Kayıt dizinde görünür mü: tercih açık, rıza geçerli ve mezun reşit. */
export function isAlumniListed(source: AlumniDirectorySource): boolean {
  return source.directory.listed && source.consent === 'given' && !source.minor
}

export type AlumniDirectoryAccess = 'all' | 'peers' | 'none'

/**
 * Dizini kim görür (DOM-KAY-050): yönetici ve ön büro bütün görünen kayıtları; dizinde görünen
 * mezun (öğrenci bağlantılı hesap) diğer görünen mezunları; mezun olmayan öğrenci, dizinde
 * görünmeyen mezun, veli ve diğer roller hiçbirini.
 */
export function alumniDirectoryAccess(viewer: {
  role: string
  listed: boolean
}): AlumniDirectoryAccess {
  if (ALUMNI_DIRECTORY_STAFF_ROLES.some((role) => role === viewer.role)) return 'all'
  return viewer.role === 'ogrenci' && viewer.listed ? 'peers' : 'none'
}

export const canExportAlumniDirectory = (role: string) =>
  ALUMNI_DIRECTORY_EXPORT_ROLES.some((allowed) => allowed === role)

export interface AlumniDirectoryValues {
  name: string | null
  graduationYear: number
  occupation: string | null
  currentSchool: string | null
  city: string | null
  contactEmail: string | null
}

export interface AlumniDirectoryEntry {
  name: string | null
  graduationYear: number
  occupation: string | null
  currentSchool: string | null
  city: string | null
  email: string | null
}

/**
 * Dizin satırı: görünmeyen kayıt `null`; görünen kayıtta yalnız mezunun açtığı alanlar dolu,
 * kapalı alan boş (`null`) döner. Telefon hiç dönmez.
 */
export function alumniDirectoryEntry(
  source: AlumniDirectorySource,
  values: AlumniDirectoryValues,
): AlumniDirectoryEntry | null {
  if (!isAlumniListed(source)) return null
  const { showOccupation, showCity, showEmail } = source.directory
  return {
    name: values.name,
    graduationYear: values.graduationYear,
    occupation: showOccupation ? values.occupation : null,
    currentSchool: showOccupation ? values.currentSchool : null,
    city: showCity ? values.city : null,
    email: showEmail ? values.contactEmail : null,
  }
}

const CSV_COLUMNS = ['Ad soyad', 'Mezuniyet yılı', 'Meslek', 'Okul', 'Şehir', 'E-posta']

/** Dizin CSV'si (`;`, formül kaçışı); yalnız görünen alanlar, kapalı alan boş hücre. */
export function alumniDirectoryCsv(entries: readonly AlumniDirectoryEntry[]): string {
  const lines = entries.map((entry) => [
    csvCell(entry.name ?? ''),
    csvCell(entry.graduationYear),
    csvCell(entry.occupation ?? ''),
    csvCell(entry.currentSchool ?? ''),
    csvCell(entry.city ?? ''),
    csvCell(entry.email ?? ''),
  ])
  return [CSV_COLUMNS.map(csvCell), ...lines].map((line) => line.join(CSV_SEPARATOR)).join('\r\n')
}
