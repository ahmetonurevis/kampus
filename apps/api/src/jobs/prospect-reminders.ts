import { sendDueProspectReminders } from '../services/prospect-reminders.ts'
import { HOUR_SECONDS, type InstitutionJob } from './types.ts'

/**
 * Aday hatırlatma adımlarının gönderimi (DOM-KAY-048; ON-138): her saat başının 15. dakikasında
 * Europe/Istanbul kurum başına çalışır; kural ve yazma `sendDueProspectReminders`'tadır. Yük yalnız
 * kurum kimliğidir. Sessiz saatte (DOM-ILT-021, 21:00–08:00) ve `crm` kapalıyken hiçbir şey okunmaz
 * ya da yazılmaz; adım sonraki 08:15 çalıştırmasında gider. Gönderilen adım `sent` olur, ikinci
 * çalıştırma onu yeniden göndermez. Kaçırılan çalıştırma zararsızdır: zamanı geçmiş adımlar ilk
 * çalıştırmada gider.
 */
// TODO(aday-iletisim-kayit): iş `jobs/registry.ts` `INSTITUTION_JOBS` listesine eklenince
// zamanlanır; dosya Oğuzhan'ın alanındadır, o satır gelene kadar gönderim otomatik çalışmaz.
export const prospectRemindersJob: InstitutionJob<{
  prospects: number
  sent: number
  skipped: number
  cancelled: number
  reason: string | null
}> = {
  name: 'prospect-reminders.send',
  cron: '15 * * * *',
  slotSeconds: HOUR_SECONDS,
  run: ({ db, log }, { institutionId }, now) =>
    sendDueProspectReminders({ db, institutionId, now, log }),
}
