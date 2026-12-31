CREATE TABLE "open_day_registrations" (
	"institution_id" text NOT NULL,
	"id" uuid NOT NULL,
	"open_day_id" uuid NOT NULL,
	"prospect_id" text,
	"full_name" text,
	"phone" text,
	"email" text,
	"interest" text,
	"privacy_notice_version" text,
	"privacy_notice_shown_at" timestamp with time zone,
	"marketing_sms" boolean DEFAULT false NOT NULL,
	"marketing_email" boolean DEFAULT false NOT NULL,
	"marketing_call" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'registered' NOT NULL,
	"attendance_marked_at" timestamp with time zone,
	"attendance_marked_by_user_id" text,
	"cancelled_at" timestamp with time zone,
	"converted_at" timestamp with time zone,
	"converted_by_user_id" text,
	"created_by_user_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "open_day_registrations_pkey" PRIMARY KEY("institution_id","id"),
	CONSTRAINT "open_day_registrations_status_check" CHECK ("open_day_registrations"."status" in ('registered', 'attended', 'no_show', 'cancelled')),
	CONSTRAINT "open_day_registrations_person_check" CHECK (case when "open_day_registrations"."prospect_id" is null
        then "open_day_registrations"."full_name" is not null and "open_day_registrations"."phone" is not null
          and "open_day_registrations"."interest" is not null and "open_day_registrations"."privacy_notice_version" is not null
        else "open_day_registrations"."full_name" is null and "open_day_registrations"."phone" is null and "open_day_registrations"."email" is null
          and "open_day_registrations"."interest" is null
        end),
	CONSTRAINT "open_day_registrations_notice_check" CHECK (("open_day_registrations"."privacy_notice_version" is null) = ("open_day_registrations"."privacy_notice_shown_at" is null)),
	CONSTRAINT "open_day_registrations_consent_check" CHECK ("open_day_registrations"."prospect_id" is null or not ("open_day_registrations"."marketing_sms" or "open_day_registrations"."marketing_email" or "open_day_registrations"."marketing_call")),
	CONSTRAINT "open_day_registrations_attendance_check" CHECK (("open_day_registrations"."attendance_marked_at" is null) = ("open_day_registrations"."attendance_marked_by_user_id" is null)
        and ("open_day_registrations"."status" not in ('attended', 'no_show') or "open_day_registrations"."attendance_marked_at" is not null)),
	CONSTRAINT "open_day_registrations_cancelled_check" CHECK (("open_day_registrations"."status" = 'cancelled') = ("open_day_registrations"."cancelled_at" is not null)),
	CONSTRAINT "open_day_registrations_converted_check" CHECK (("open_day_registrations"."converted_at" is null) = ("open_day_registrations"."converted_by_user_id" is null)
        and ("open_day_registrations"."converted_at" is null or ("open_day_registrations"."prospect_id" is not null and "open_day_registrations"."status" = 'attended')))
);
--> statement-breakpoint
CREATE TABLE "open_days" (
	"institution_id" text NOT NULL,
	"id" uuid NOT NULL,
	"calendar_event_id" uuid NOT NULL,
	"capacity" integer NOT NULL,
	"created_by_user_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "open_days_pkey" PRIMARY KEY("institution_id","id"),
	CONSTRAINT "open_days_capacity_check" CHECK ("open_days"."capacity" between 1 and 500)
);
--> statement-breakpoint
ALTER TABLE "open_day_registrations" ADD CONSTRAINT "open_day_registrations_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "open_day_registrations" ADD CONSTRAINT "open_day_registrations_open_day_fkey" FOREIGN KEY ("institution_id","open_day_id") REFERENCES "public"."open_days"("institution_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "open_days" ADD CONSTRAINT "open_days_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "open_days" ADD CONSTRAINT "open_days_calendar_event_fkey" FOREIGN KEY ("institution_id","calendar_event_id") REFERENCES "public"."school_calendar_events"("institution_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "open_day_registrations_prospect_key" ON "open_day_registrations" USING btree ("institution_id","open_day_id","prospect_id") WHERE "open_day_registrations"."prospect_id" is not null and "open_day_registrations"."status" <> 'cancelled' and "open_day_registrations"."archived_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "open_day_registrations_phone_key" ON "open_day_registrations" USING btree ("institution_id","open_day_id","phone") WHERE "open_day_registrations"."phone" is not null and "open_day_registrations"."status" <> 'cancelled' and "open_day_registrations"."archived_at" is null;--> statement-breakpoint
CREATE INDEX "open_day_registrations_open_day_idx" ON "open_day_registrations" USING btree ("institution_id","open_day_id");--> statement-breakpoint
CREATE INDEX "open_day_registrations_prospect_idx" ON "open_day_registrations" USING btree ("institution_id","prospect_id");--> statement-breakpoint
CREATE UNIQUE INDEX "open_days_calendar_event_key" ON "open_days" USING btree ("institution_id","calendar_event_id");--> statement-breakpoint
COMMENT ON TABLE "open_days" IS 'Tanıtım günü ve açık kapı etkinliği (DOM-KAY-046, ON-135): okul takvimi etkinliğine (school_calendar_events, DOM-FIN-163) kişi kontenjanı ekler. Başlık, gün, saat, yer ve durum (taslak, yayımlandı, iptal) takvim etkinliğindedir ve takvim uçlarıyla düzenlenir; ikinci bir takvim tutulmaz (K-559). Yönetici ve ön büro yönetir; silme yoktur, etkinlik takvimden iptal edilir.';--> statement-breakpoint
COMMENT ON COLUMN "open_days"."institution_id" IS 'Kurum; bütün sorgular bu kolonla kapsanır.';--> statement-breakpoint
COMMENT ON COLUMN "open_days"."id" IS 'Tanıtım günü kimliği.';--> statement-breakpoint
COMMENT ON COLUMN "open_days"."calendar_event_id" IS 'Bağlı okul takvimi etkinliği (aynı kurumda; open_days_calendar_event_fkey, silme kısıtlı). Etkinlik mevcut other türünde, tüm kurum hedefli, tek günlük ve saatli açılır; bir etkinlik en çok bir tanıtım gününe bağlanır (open_days_calendar_event_key).';--> statement-breakpoint
COMMENT ON COLUMN "open_days"."capacity" IS 'Kişi kontenjanı (1–500). İptal edilmemiş kayıtlar yer tutar; kontenjan dolunca kayıt reddedilir, bekleme listesi yoktur (K-559). Kayıtlı kişi sayısının altına indirilemez.';--> statement-breakpoint
COMMENT ON COLUMN "open_days"."created_by_user_id" IS 'Tanıtım gününü tanımlayan kullanıcı (Better Auth users.id).';--> statement-breakpoint
COMMENT ON COLUMN "open_days"."created_at" IS 'Kaydın oluşturulma anı (UTC).';--> statement-breakpoint
COMMENT ON COLUMN "open_days"."updated_at" IS 'Son değişiklik anı (UTC).';--> statement-breakpoint
COMMENT ON COLUMN "open_days"."archived_at" IS 'Arşiv anı; arşiv yolu yoktur, sorgular yine de arşivliyi dışlar.';--> statement-breakpoint
COMMENT ON COLUMN "open_days"."version" IS 'İyimser kilit sürümü; kontenjan değişikliğinde If-Match ile karşılaştırılır.';--> statement-breakpoint
COMMENT ON TABLE "open_day_registrations" IS 'Tanıtım günü kaydı (DOM-KAY-046, ON-135): mevcut aday (prospect_id) ya da yeni ziyaretçi (ad, telefon, isteğe bağlı e-posta, ilgi). Aynı aday ya da aynı telefon bir etkinlikte iptal edilmemiş tek kayıt taşır. Katılım etkinlik günü işaretlenir; katılan ziyaretçi tek işlemle aday kaydına dönüşür, iletişim verisi aday kartına taşınır ve buradan silinir (K-560). Dönüşmeyen ziyaretçi verisinin saklama süresi H-123 sorusundadır.';--> statement-breakpoint
COMMENT ON COLUMN "open_day_registrations"."institution_id" IS 'Kurum; bütün sorgular bu kolonla kapsanır.';--> statement-breakpoint
COMMENT ON COLUMN "open_day_registrations"."id" IS 'Kayıt kimliği.';--> statement-breakpoint
COMMENT ON COLUMN "open_day_registrations"."open_day_id" IS 'Tanıtım günü (open_days; aynı kurumda, silme kısıtlı).';--> statement-breakpoint
COMMENT ON COLUMN "open_day_registrations"."prospect_id" IS 'Aday kaydı (records prospects kimliği; adaylar records''ta olduğu için yabancı anahtar yok). Mevcut adayın kaydında baştan, ziyaretçide adaya dönüşünce dolar. Doluyken iletişim kolonları boştur.';--> statement-breakpoint
COMMENT ON COLUMN "open_day_registrations"."full_name" IS 'Ziyaretçinin adı soyadı (kişisel veri, K); 18 yaş altı aday için velidir. Adaya dönüşünce silinir; loglanmaz.';--> statement-breakpoint
COMMENT ON COLUMN "open_day_registrations"."phone" IS 'Ziyaretçinin telefonu (kişisel veri, K; 0XXXXXXXXXX). Etkinlikte iptal edilmemiş kayıtlar arasında tekil (open_day_registrations_phone_key). Adaya dönüşünce silinir; loglanmaz.';--> statement-breakpoint
COMMENT ON COLUMN "open_day_registrations"."email" IS 'Ziyaretçinin isteğe bağlı e-postası (kişisel veri, K). Adaya dönüşünce silinir; loglanmaz.';--> statement-breakpoint
COMMENT ON COLUMN "open_day_registrations"."interest" IS 'İlgilenilen sınıf, düzey ya da seviye (2–200); adaya dönüşünce adayın ilgisi olur ve buradan silinir.';--> statement-breakpoint
COMMENT ON COLUMN "open_day_registrations"."privacy_notice_version" IS 'Ziyaretçiye kayıtta gösterilen aydınlatma metninin sürümü (DOM-KAY-003, KVKK md. 10); ziyaretçi kaydında zorunlu, dönüşümden sonra kanıt olarak kalır.';--> statement-breakpoint
COMMENT ON COLUMN "open_day_registrations"."privacy_notice_shown_at" IS 'Aydınlatma metninin gösterildiği an (UTC); sürümle birlikte dolar.';--> statement-breakpoint
COMMENT ON COLUMN "open_day_registrations"."marketing_sms" IS 'SMS ile ticari ileti izni (DOM-KAY-004); varsayılan kapalı, aydınlatmadan ayrıdır. Dönüşümde adaya taşınır ve burada kapanır.';--> statement-breakpoint
COMMENT ON COLUMN "open_day_registrations"."marketing_email" IS 'E-posta ile ticari ileti izni; varsayılan kapalı, e-postasız verilemez. Dönüşümde adaya taşınır.';--> statement-breakpoint
COMMENT ON COLUMN "open_day_registrations"."marketing_call" IS 'Arama ile ticari ileti izni; varsayılan kapalı. Dönüşümde adaya taşınır.';--> statement-breakpoint
COMMENT ON COLUMN "open_day_registrations"."status" IS 'registered (kayıtlı), attended (katıldı), no_show (gelmedi), cancelled (kaydı iptal; kontenjanda yer tutmaz). Katılım etkinlik günü işaretlenir ve düzeltilebilir.';--> statement-breakpoint
COMMENT ON COLUMN "open_day_registrations"."attendance_marked_at" IS 'Katılımın son işaretlendiği an (UTC).';--> statement-breakpoint
COMMENT ON COLUMN "open_day_registrations"."attendance_marked_by_user_id" IS 'Katılımı son işaretleyen kullanıcı (Better Auth users.id).';--> statement-breakpoint
COMMENT ON COLUMN "open_day_registrations"."cancelled_at" IS 'Kaydın iptal anı; yalnız katılımı işaretlenmemiş kayıt iptal edilir.';--> statement-breakpoint
COMMENT ON COLUMN "open_day_registrations"."converted_at" IS 'Ziyaretçinin aday kaydına dönüştüğü an (UTC); doluysa prospect_id doludur ve durum attended''dır.';--> statement-breakpoint
COMMENT ON COLUMN "open_day_registrations"."converted_by_user_id" IS 'Dönüşümü yapan kullanıcı (Better Auth users.id).';--> statement-breakpoint
COMMENT ON COLUMN "open_day_registrations"."created_by_user_id" IS 'Kaydı alan kullanıcı (Better Auth users.id).';--> statement-breakpoint
COMMENT ON COLUMN "open_day_registrations"."created_at" IS 'Kayıt anı (UTC).';--> statement-breakpoint
COMMENT ON COLUMN "open_day_registrations"."updated_at" IS 'Son değişiklik anı (UTC).';--> statement-breakpoint
COMMENT ON COLUMN "open_day_registrations"."archived_at" IS 'Arşiv anı; arşiv yolu yoktur, tekillik ve sorgular arşivliyi dışlar.';--> statement-breakpoint
COMMENT ON COLUMN "open_day_registrations"."version" IS 'İyimser kilit sürümü; katılım, iptal ve dönüşümde If-Match ile karşılaştırılır.';
