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
