import {
  useCancelProspectReminder,
  useProspectReminders,
} from '@kampus/react-shared/use-prospect-reminders.ts'
import { dateTimeLabel } from '@kampus/react-shared/prospect-model.ts'
import { QueryError } from '@/components/QueryError.tsx'
import { StatusBadge } from '@/components/StatusBadge.tsx'
import { Button } from '@/components/ui/button'
import { notify } from '@/lib/notify.ts'
import {
  REMINDER_STATUS_TONES,
  reminderReasonLabel,
  reminderStatusLabel,
  reminderStepLabel,
} from './prospect-reminder-forms.ts'

/**
 * Aday kartındaki hatırlatma zaman çizelgesi (DOM-KAY-048; ON-138): planlanmış, gönderilmiş,
 * atlanmış (neden) ve iptal edilmiş adımlar doldurulmuş metinle. Planlanmış adım tek tek iptal
 * edilir. Adım yoksa bölüm görünmez.
 */
export function ProspectReminderTimeline({ prospectId }: { prospectId: string }) {
  const reminders = useProspectReminders(prospectId)
  const cancel = useCancelProspectReminder()
  const items = reminders.data?.data ?? []
  if (reminders.error)
    return <QueryError error={reminders.error} onRetry={() => void reminders.refetch()} />
  if (items.length === 0) return null
  return (
    <section
      aria-labelledby="aday-hatirlatmalar"
      className="panel rounded-card border bg-surface p-6"
    >
      <h2 id="aday-hatirlatmalar" className="text-lg font-semibold">
        Hatırlatmalar
      </h2>
      <p className="mb-4 text-sm text-muted-foreground">
        Hatırlatma dizilerinin bu aday için planladığı iletiler.
      </p>
      <ol className="grid gap-3">
        {items.map((item) => {
          const reason = reminderReasonLabel(item)
          const label = `${item.sequenceName}, adım ${String(item.stepIndex + 1)}`
          return (
            <li
              key={item.id}
              aria-label={label}
              className="grid gap-1.5 border-b pb-3 text-sm last:border-b-0 last:pb-0"
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{label}</span>
                <span className="text-muted-foreground">
                  {reminderStepLabel(item)} · {dateTimeLabel(item.sentAt ?? item.scheduledAt)}
                </span>
                <StatusBadge
                  text={reminderStatusLabel(item.status)}
                  tone={REMINDER_STATUS_TONES[item.status]}
                />
                {reason ? <span className="text-muted-foreground">{reason}</span> : null}
              </div>
              <p className="wrap-anywhere">{item.message}</p>
              {item.status === 'scheduled' ? (
                <div>
                  <Button
                    size="sm"
                    variant="outline"
                    aria-label={`${label} iptal et`}
                    disabled={cancel.isPending}
                    onClick={() =>
                      void cancel
                        .submit({ prospectId, reminderId: item.id, version: item.version })
                        .then((outcome) => {
                          if (outcome.status === 'success') notify.success('Adım iptal edildi.')
                        })
                    }
                  >
                    İptal et
                  </Button>
                </div>
              ) : null}
            </li>
          )
        })}
      </ol>
    </section>
  )
}
