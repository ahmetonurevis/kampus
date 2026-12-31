CREATE TABLE "prospect_reminder_sequences" (
	"institution_id" text NOT NULL,
	"id" uuid NOT NULL,
	"name" text NOT NULL,
	"trigger_kind" text NOT NULL,
	"trigger_stage" text,
	"trigger_days_before" integer,
	"steps" jsonb NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_by_user_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "prospect_reminder_sequences_pkey" PRIMARY KEY("institution_id","id"),
	CONSTRAINT "prospect_reminder_sequences_name_check" CHECK (char_length("prospect_reminder_sequences"."name") between 2 and 80),
	CONSTRAINT "prospect_reminder_sequences_trigger_kind_check" CHECK ("prospect_reminder_sequences"."trigger_kind" in ('stage_entered', 'meeting_held', 'offer_deadline')),
	CONSTRAINT "prospect_reminder_sequences_trigger_stage_check" CHECK (("prospect_reminder_sequences"."trigger_kind" = 'stage_entered') = ("prospect_reminder_sequences"."trigger_stage" is not null) and ("prospect_reminder_sequences"."trigger_stage" is null or "prospect_reminder_sequences"."trigger_stage" in ('Yeni aday', 'İletişime geçildi', 'Görüşme planlandı', 'Teklif verildi'))),
	CONSTRAINT "prospect_reminder_sequences_trigger_days_check" CHECK (("prospect_reminder_sequences"."trigger_kind" = 'offer_deadline') = ("prospect_reminder_sequences"."trigger_days_before" is not null) and ("prospect_reminder_sequences"."trigger_days_before" is null or "prospect_reminder_sequences"."trigger_days_before" between 1 and 30)),
	CONSTRAINT "prospect_reminder_sequences_steps_check" CHECK (jsonb_typeof("prospect_reminder_sequences"."steps") = 'array' and jsonb_array_length("prospect_reminder_sequences"."steps") between 1 and 5)
);
--> statement-breakpoint
CREATE TABLE "prospect_reminders" (
	"institution_id" text NOT NULL,
	"id" uuid NOT NULL,
	"sequence_id" uuid NOT NULL,
	"prospect_id" text NOT NULL,
	"trigger_kind" text NOT NULL,
	"trigger_key" text NOT NULL,
	"step_index" integer NOT NULL,
	"channel" text NOT NULL,
	"category" text NOT NULL,
	"template" text NOT NULL,
	"reference_at" timestamp with time zone NOT NULL,
	"scheduled_at" timestamp with time zone NOT NULL,
	"status" text NOT NULL,
	"skip_reason" text,
	"cancel_reason" text,
	"sent_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"cancelled_by_user_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "prospect_reminders_pkey" PRIMARY KEY("institution_id","id"),
	CONSTRAINT "prospect_reminders_trigger_kind_check" CHECK ("prospect_reminders"."trigger_kind" in ('stage_entered', 'meeting_held', 'offer_deadline')),
	CONSTRAINT "prospect_reminders_step_index_check" CHECK ("prospect_reminders"."step_index" between 0 and 4),
	CONSTRAINT "prospect_reminders_channel_check" CHECK ("prospect_reminders"."channel" in ('sms', 'email')),
	CONSTRAINT "prospect_reminders_category_check" CHECK ("prospect_reminders"."category" in ('service', 'commercial')),
	CONSTRAINT "prospect_reminders_status_check" CHECK ("prospect_reminders"."status" in ('scheduled', 'sent', 'skipped', 'cancelled')),
	CONSTRAINT "prospect_reminders_skip_check" CHECK (("prospect_reminders"."status" = 'skipped') = ("prospect_reminders"."skip_reason" is not null) and ("prospect_reminders"."skip_reason" is null or "prospect_reminders"."skip_reason" in ('no_marketing_consent', 'contact_missing', 'after_deadline'))),
	CONSTRAINT "prospect_reminders_cancel_check" CHECK (("prospect_reminders"."status" = 'cancelled') = ("prospect_reminders"."cancel_reason" is not null and "prospect_reminders"."cancelled_at" is not null) and ("prospect_reminders"."cancel_reason" is null or "prospect_reminders"."cancel_reason" in ('stage_changed', 'meeting_changed', 'offer_closed', 'prospect_closed', 'sequence_inactive', 'sequence_changed', 'manual'))),
	CONSTRAINT "prospect_reminders_sent_check" CHECK (("prospect_reminders"."status" = 'sent') = ("prospect_reminders"."sent_at" is not null))
);
--> statement-breakpoint
ALTER TABLE "prospect_reminder_sequences" ADD CONSTRAINT "prospect_reminder_sequences_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prospect_reminders" ADD CONSTRAINT "prospect_reminders_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prospect_reminders" ADD CONSTRAINT "prospect_reminders_sequence_fkey" FOREIGN KEY ("institution_id","sequence_id") REFERENCES "public"."prospect_reminder_sequences"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "prospect_reminders_occurrence_key" ON "prospect_reminders" USING btree ("institution_id","sequence_id","prospect_id","trigger_key","step_index");--> statement-breakpoint
CREATE INDEX "prospect_reminders_prospect_idx" ON "prospect_reminders" USING btree ("institution_id","prospect_id");--> statement-breakpoint
CREATE INDEX "prospect_reminders_due_idx" ON "prospect_reminders" USING btree ("institution_id","scheduled_at") WHERE "prospect_reminders"."status" = 'scheduled';--> statement-breakpoint
COMMENT ON TABLE "prospect_reminder_sequences" IS 'Aday hatırlatma dizisi (DOM-KAY-048, ON-138, K-568…K-570): kurumun aşama, görüşme ya da burs teklifi son günü tetikleyicisine bağlı sıralı ileti adımları. Silinmez, kapatılır (is_active); kapanan dizinin bekleyen adımları iptal olur.';
--> statement-breakpoint
COMMENT ON COLUMN "prospect_reminder_sequences"."institution_id" IS 'Kurum; birincil anahtarın ve her indeksin ilk kolonu.';
--> statement-breakpoint
COMMENT ON COLUMN "prospect_reminder_sequences"."id" IS 'Dizi kimliği (UUID).';
--> statement-breakpoint
COMMENT ON COLUMN "prospect_reminder_sequences"."name" IS 'Dizinin adı (2–80 karakter); yalnız kurum içinde gösterilir.';
--> statement-breakpoint
COMMENT ON COLUMN "prospect_reminder_sequences"."trigger_kind" IS 'Tetikleyici: stage_entered (aday açık bir aşamaya girdi), meeting_held (tanışma görüşmesi bitti), offer_deadline (gönderilmiş burs teklifinin son gününe trigger_days_before gün kaldı).';
--> statement-breakpoint
COMMENT ON COLUMN "prospect_reminder_sequences"."trigger_stage" IS 'stage_entered tetikleyicisinin aşaması (açık aşamalardan biri); diğer tetikleyicilerde boş.';
--> statement-breakpoint
COMMENT ON COLUMN "prospect_reminder_sequences"."trigger_days_before" IS 'offer_deadline tetikleyicisinde teklifin son gününden kaç gün önce (1–30, saat 10:00 Europe/Istanbul); diğerlerinde boş.';
--> statement-breakpoint
COMMENT ON COLUMN "prospect_reminder_sequences"."steps" IS 'Sıralı adımlar (1–5), core reminderStepSchema ile doğrulanmış JSON: delayDays, delayHours, channel (sms|email), category (service|commercial), template ({aday}, {kurum}, {tarih} değişkenli metin). Düzeltme yalnız sonraki planlara uygulanır.';
--> statement-breakpoint
COMMENT ON COLUMN "prospect_reminder_sequences"."is_active" IS 'Dizi açık mı; kapalı dizi plan üretmez.';
--> statement-breakpoint
COMMENT ON COLUMN "prospect_reminder_sequences"."created_by_user_id" IS 'Diziyi tanımlayan kullanıcı (Better Auth users.id).';
--> statement-breakpoint
COMMENT ON COLUMN "prospect_reminder_sequences"."created_at" IS 'Oluşturulma anı (UTC); bu andan önce gerçekleşen olaya geriye dönük plan yapılmaz (K-569).';
--> statement-breakpoint
COMMENT ON COLUMN "prospect_reminder_sequences"."updated_at" IS 'Son değişiklik anı (UTC).';
--> statement-breakpoint
COMMENT ON COLUMN "prospect_reminder_sequences"."archived_at" IS 'Arşiv anı; arşiv yolu yoktur, sorgular arşivliyi dışlar.';
--> statement-breakpoint
COMMENT ON COLUMN "prospect_reminder_sequences"."version" IS 'İyimser kilit sürümü (If-Match); her düzeltmede 1 artar.';
--> statement-breakpoint
COMMENT ON TABLE "prospect_reminders" IS 'Aday için planlanmış tek hatırlatma adımı (DOM-KAY-048): scheduled → sent, skipped ya da cancelled. Aynı dizi, aday, olay (trigger_key) ve adım için tek satır vardır; aynı tetikleyici mükerrer plan üretmez. Ticari adım izinsizse skipped yazılır (DOM-ILT-022). Gönderim saatlik işle (prospect-reminders.send) yapılır.';
--> statement-breakpoint
COMMENT ON COLUMN "prospect_reminders"."institution_id" IS 'Kurum; birincil anahtarın ve her indeksin ilk kolonu.';
--> statement-breakpoint
COMMENT ON COLUMN "prospect_reminders"."id" IS 'Adım kimliği (UUID).';
--> statement-breakpoint
COMMENT ON COLUMN "prospect_reminders"."sequence_id" IS 'Adımı üreten dizi (prospect_reminder_sequences).';
--> statement-breakpoint
COMMENT ON COLUMN "prospect_reminders"."prospect_id" IS 'Aday kaydının records kimliği (prospects koleksiyonu); yabancı anahtar değildir.';
--> statement-breakpoint
COMMENT ON COLUMN "prospect_reminders"."trigger_kind" IS 'Planlandığı andaki tetikleyici türü; dizinin türü değişirse bekleyen adım iptal olur.';
--> statement-breakpoint
COMMENT ON COLUMN "prospect_reminders"."trigger_key" IS 'Olay anahtarı: stage:<aşama>:<giriş anı>, meeting:<görüşme anı> ya da offer:<teklif kimliği>. Kişisel veri taşımaz.';
--> statement-breakpoint
COMMENT ON COLUMN "prospect_reminders"."step_index" IS 'Dizideki adım sırası (0–4).';
--> statement-breakpoint
COMMENT ON COLUMN "prospect_reminders"."channel" IS 'Kanal: sms (adayın ya da velinin telefonu) ya da email.';
--> statement-breakpoint
COMMENT ON COLUMN "prospect_reminders"."category" IS 'service (hizmet iletisi, izin gerektirmez) ya da commercial (ticari ileti, kanal bazında ticari ileti izni gerekir; DOM-KAY-004).';
--> statement-breakpoint
COMMENT ON COLUMN "prospect_reminders"."template" IS 'Planlandığı andaki ileti şablonu (kişisel veri içermez); dizinin sonraki düzeltmesi planlanmış adımı değiştirmez.';
--> statement-breakpoint
COMMENT ON COLUMN "prospect_reminders"."reference_at" IS '{tarih} değişkeninin anı: aşamaya giriş, görüşme başlangıcı ya da teklifin son günü.';
--> statement-breakpoint
COMMENT ON COLUMN "prospect_reminders"."scheduled_at" IS 'Gönderim anı (UTC); sessiz saate (21:00–08:00 Europe/Istanbul) düşen an 08:00 saatine kayar.';
--> statement-breakpoint
COMMENT ON COLUMN "prospect_reminders"."status" IS 'scheduled (planlandı), sent (gönderildi), skipped (atlandı), cancelled (iptal edildi).';
--> statement-breakpoint
COMMENT ON COLUMN "prospect_reminders"."skip_reason" IS 'Atlanma nedeni: no_marketing_consent, contact_missing, after_deadline; yalnız skipped satırda dolu.';
--> statement-breakpoint
COMMENT ON COLUMN "prospect_reminders"."cancel_reason" IS 'İptal nedeni: stage_changed, meeting_changed, offer_closed, prospect_closed, sequence_inactive, sequence_changed, manual; yalnız cancelled satırda dolu.';
--> statement-breakpoint
COMMENT ON COLUMN "prospect_reminders"."sent_at" IS 'Gönderim anı; yalnız sent satırda dolu. Dış SMS/e-posta sağlayıcısı bağlanana kadar teslim yalnız loga yazılır.';
--> statement-breakpoint
COMMENT ON COLUMN "prospect_reminders"."cancelled_at" IS 'İptal anı; yalnız cancelled satırda dolu.';
--> statement-breakpoint
COMMENT ON COLUMN "prospect_reminders"."cancelled_by_user_id" IS 'Adımı elle iptal eden kullanıcı; kendiliğinden iptalde boş.';
--> statement-breakpoint
COMMENT ON COLUMN "prospect_reminders"."created_at" IS 'Planlanma anı (UTC).';
--> statement-breakpoint
COMMENT ON COLUMN "prospect_reminders"."updated_at" IS 'Son durum değişikliği anı (UTC).';
--> statement-breakpoint
COMMENT ON COLUMN "prospect_reminders"."archived_at" IS 'Arşiv anı; arşiv yolu yoktur.';
--> statement-breakpoint
COMMENT ON COLUMN "prospect_reminders"."version" IS 'İyimser kilit sürümü; elle iptalde If-Match ile karşılaştırılır.';
