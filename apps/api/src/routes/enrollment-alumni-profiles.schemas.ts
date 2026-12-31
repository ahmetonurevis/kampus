import { z } from 'zod'

import {
  ALUMNI_CONSENT_GIVERS,
  ALUMNI_CONSENT_STATUSES,
} from '@kampus/school-core/lib/enrollment-alumni-profiles.ts'
import { CUSTODY_KIND_KEYS } from '@kampus/school-core/lib/guardianship.ts'

import { dataResponse, pageMetaSchema, pageQuerySchema } from './common.schemas.ts'

/** Mezun profili şemaları (DOM-KAY-049; ON-252). */

const optional = (description: string) =>
  z.string().nullable().describe(`${description}; yalnız geçerli rızayla dolu`)

const profileSchema = z.object({
  id: z.string(),
  studentId: z.string(),
  studentName: z.string().nullable(),
  schoolNumber: z.string().nullable(),
  graduationYear: z.number().int().describe('Mezuniyet yılı (Europe/Istanbul)'),
  graduationDate: z.string().nullable().describe('Mezuniyet günü (`YYYY-MM-DD`)'),
  lastClassName: z.string().nullable().describe('Mezuniyet anındaki son sınıf/şube'),
  consent: z.object({
    status: z.enum(ALUMNI_CONSENT_STATUSES),
    givenAt: z.string().nullable().describe('Rızanın son verildiği an (UTC)'),
    givenBy: z.enum(ALUMNI_CONSENT_GIVERS).nullable(),
    guardianParentId: z.string().nullable().describe('Veli rızasında rızayı veren veli kaydı'),
    noticeVersion: z.string().nullable().describe('Rıza anında gösterilen aydınlatma sürümü'),
    withdrawnAt: z.string().nullable(),
  }),
  contactEmail: optional('Güncel e-posta'),
  contactPhone: optional('Güncel telefon'),
  occupation: optional('Meslek'),
  currentSchool: optional('Devam ettiği okul'),
  city: optional('Şehir'),
  directory: z
    .object({
      listed: z.boolean().describe('Mezun dizinde görünmeyi seçti mi (varsayılan kapalı)'),
      listedAt: z.string().nullable().describe('Dizinde görünmeyi seçtiği an (UTC)'),
      showOccupation: z.boolean().describe('Dizinde meslek ve okul açık mı'),
      showCity: z.boolean().describe('Dizinde şehir açık mı'),
      showEmail: z.boolean().describe('Dizinde e-posta açık mı'),
    })
    .describe('Mezun dizini tercihi (DOM-KAY-050); rıza geri alınınca sıfırlanır'),
  openedAt: z.string().describe('Profilin açıldığı an (UTC)'),
  version: z.number().int().describe('`If-Match` için kayıt sürümü'),
})

const detailSchema = profileSchema.extend({
  consentGiver: z
    .enum(ALUMNI_CONSENT_GIVERS)
    .describe('Rızayı bugün kim verir: reşit mezun kendisi, aksi hâlde velisi (K-571)'),
  guardians: z.array(
    z.object({
      parentId: z.string(),
      name: z.string().nullable(),
      custody: z.enum(CUSTODY_KIND_KEYS),
      contactRestricted: z.boolean(),
    }),
  ),
})

export const alumniProfileListQuery = z.strictObject({
  ...pageQuerySchema.shape,
  q: z.string().trim().min(2).max(100).optional().describe('Adda ya da okul numarasında arama'),
  graduationYear: z.coerce.number().int().min(1900).max(2200).optional(),
  consent: z.enum(ALUMNI_CONSENT_STATUSES).optional().describe('Rıza durumu'),
})
export const alumniProfileListResponse = z.object({
  data: z.array(profileSchema),
  meta: pageMetaSchema,
})
export const alumniProfileResponse = dataResponse(detailSchema)
export const ownAlumniProfileResponse = dataResponse(profileSchema.nullable())
export const ownAlumniProfileCommandResponse = dataResponse(profileSchema)
export const alumniProfileParams = z.object({ profileId: z.uuid('Profil geçersiz.') })
export const openAlumniProfilesResponse = dataResponse(
  z.object({
    created: z.number().int().describe('Açılan profil sayısı'),
    skipped: z.number().int().describe('Profili zaten olan öğrenci sayısı'),
    profileIds: z.array(z.string()),
  }),
)

// --- Mezun dizini (DOM-KAY-050; ON-253) ---------------------------------------------------------

const visible = (description: string) =>
  z.string().nullable().describe(`${description}; mezun açmadıysa boş`)

/** Mezunun gördüğü dizin satırı: kimlik yok, yalnız mezunun açtığı alanlar. */
const peerDirectoryEntrySchema = z.object({
  name: z.string().nullable().describe('Ad soyad'),
  graduationYear: z.number().int().describe('Mezuniyet yılı'),
  occupation: visible('Meslek'),
  currentSchool: visible('Devam ettiği okul'),
  city: visible('Şehir'),
  email: visible('Güncel e-posta'),
})
/** Personelin gördüğü dizin satırı: profile geçiş için kimlik ve okul numarası da. */
const staffDirectoryEntrySchema = peerDirectoryEntrySchema.extend({
  profileId: z.string(),
  studentId: z.string(),
  schoolNumber: z.string().nullable(),
})

const directoryText = (description: string) =>
  z.string().trim().min(2).max(100).optional().describe(description)

export const alumniDirectoryQuery = z.strictObject({
  ...pageQuerySchema.shape,
  q: directoryText('Adda arama'),
  graduationYear: z.coerce.number().int().min(1900).max(2200).optional(),
  city: directoryText('Şehirde arama (yalnız şehrini açan mezunlarda)'),
  occupation: directoryText('Meslekte ya da okulda arama (yalnız bunları açan mezunlarda)'),
})
export const staffAlumniDirectoryResponse = z.object({
  data: z.array(staffDirectoryEntrySchema),
  meta: pageMetaSchema,
})
export const peerAlumniDirectoryResponse = z.object({
  data: z.array(peerDirectoryEntrySchema),
  meta: pageMetaSchema,
})
