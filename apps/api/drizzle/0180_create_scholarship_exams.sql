CREATE TABLE "scholarship_exam_applications" (
	"institution_id" text NOT NULL,
	"id" uuid NOT NULL,
	"exam_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"application_no" integer NOT NULL,
	"prospect_id" text,
	"applicant_key" text NOT NULL,
	"grade_level" integer NOT NULL,
	"student_name" text,
	"guardian_name" text,
	"guardian_phone" text,
	"guardian_email" text,
	"privacy_notice_version" text,
	"privacy_notice_shown_at" timestamp with time zone,
	"marketing_sms" boolean DEFAULT false NOT NULL,
	"marketing_email" boolean DEFAULT false NOT NULL,
	"marketing_call" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"cancelled_at" timestamp with time zone,
	"created_by_user_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "scholarship_exam_applications_pkey" PRIMARY KEY("institution_id","id"),
	CONSTRAINT "scholarship_exam_applications_status_check" CHECK ("scholarship_exam_applications"."status" in ('active', 'cancelled')),
	CONSTRAINT "scholarship_exam_applications_grade_check" CHECK ("scholarship_exam_applications"."grade_level" between 1 and 12),
	CONSTRAINT "scholarship_exam_applications_no_check" CHECK ("scholarship_exam_applications"."application_no" >= 1),
	CONSTRAINT "scholarship_exam_applications_person_check" CHECK (case when "scholarship_exam_applications"."prospect_id" is null
        then "scholarship_exam_applications"."student_name" is not null and "scholarship_exam_applications"."guardian_name" is not null
          and "scholarship_exam_applications"."guardian_phone" is not null and "scholarship_exam_applications"."privacy_notice_version" is not null
        else "scholarship_exam_applications"."student_name" is null and "scholarship_exam_applications"."guardian_name" is null
          and "scholarship_exam_applications"."guardian_phone" is null and "scholarship_exam_applications"."guardian_email" is null
          and "scholarship_exam_applications"."privacy_notice_version" is null
          and not ("scholarship_exam_applications"."marketing_sms" or "scholarship_exam_applications"."marketing_email" or "scholarship_exam_applications"."marketing_call")
        end),
	CONSTRAINT "scholarship_exam_applications_notice_check" CHECK (("scholarship_exam_applications"."privacy_notice_version" is null) = ("scholarship_exam_applications"."privacy_notice_shown_at" is null)),
	CONSTRAINT "scholarship_exam_applications_cancelled_check" CHECK (("scholarship_exam_applications"."status" = 'cancelled') = ("scholarship_exam_applications"."cancelled_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "scholarship_exam_sessions" (
	"institution_id" text NOT NULL,
	"id" uuid NOT NULL,
	"exam_id" uuid NOT NULL,
	"calendar_event_id" uuid NOT NULL,
	"capacity" integer NOT NULL,
	"grade_levels" integer[] NOT NULL,
	"application_deadline" date NOT NULL,
	"created_by_user_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "scholarship_exam_sessions_pkey" PRIMARY KEY("institution_id","id"),
	CONSTRAINT "scholarship_exam_sessions_capacity_check" CHECK ("scholarship_exam_sessions"."capacity" between 1 and 1000),
	CONSTRAINT "scholarship_exam_sessions_grades_check" CHECK (cardinality("scholarship_exam_sessions"."grade_levels") between 1 and 12
        and 1 <= all("scholarship_exam_sessions"."grade_levels")
        and 12 >= all("scholarship_exam_sessions"."grade_levels"))
);
--> statement-breakpoint
CREATE TABLE "scholarship_exams" (
	"institution_id" text NOT NULL,
	"id" uuid NOT NULL,
	"name" text NOT NULL,
	"academic_year" integer NOT NULL,
	"created_by_user_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "scholarship_exams_pkey" PRIMARY KEY("institution_id","id")
);
--> statement-breakpoint
ALTER TABLE "scholarship_exam_results" ALTER COLUMN "application_id" SET DATA TYPE uuid USING "application_id"::uuid;--> statement-breakpoint
ALTER TABLE "scholarship_exam_applications" ADD CONSTRAINT "scholarship_exam_applications_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scholarship_exam_applications" ADD CONSTRAINT "scholarship_exam_applications_exam_fkey" FOREIGN KEY ("institution_id","exam_id") REFERENCES "public"."scholarship_exams"("institution_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scholarship_exam_applications" ADD CONSTRAINT "scholarship_exam_applications_session_fkey" FOREIGN KEY ("institution_id","session_id") REFERENCES "public"."scholarship_exam_sessions"("institution_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scholarship_exam_sessions" ADD CONSTRAINT "scholarship_exam_sessions_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scholarship_exam_sessions" ADD CONSTRAINT "scholarship_exam_sessions_exam_fkey" FOREIGN KEY ("institution_id","exam_id") REFERENCES "public"."scholarship_exams"("institution_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scholarship_exam_sessions" ADD CONSTRAINT "scholarship_exam_sessions_calendar_event_fkey" FOREIGN KEY ("institution_id","calendar_event_id") REFERENCES "public"."school_calendar_events"("institution_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scholarship_exams" ADD CONSTRAINT "scholarship_exams_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "scholarship_exam_applications_no_key" ON "scholarship_exam_applications" USING btree ("institution_id","application_no");--> statement-breakpoint
CREATE UNIQUE INDEX "scholarship_exam_applications_applicant_key" ON "scholarship_exam_applications" USING btree ("institution_id","exam_id","applicant_key") WHERE "scholarship_exam_applications"."status" = 'active' and "scholarship_exam_applications"."archived_at" is null;--> statement-breakpoint
CREATE INDEX "scholarship_exam_applications_exam_idx" ON "scholarship_exam_applications" USING btree ("institution_id","exam_id","application_no");--> statement-breakpoint
CREATE INDEX "scholarship_exam_applications_session_idx" ON "scholarship_exam_applications" USING btree ("institution_id","session_id");--> statement-breakpoint
CREATE UNIQUE INDEX "scholarship_exam_sessions_calendar_event_key" ON "scholarship_exam_sessions" USING btree ("institution_id","calendar_event_id");--> statement-breakpoint
CREATE INDEX "scholarship_exam_sessions_exam_idx" ON "scholarship_exam_sessions" USING btree ("institution_id","exam_id");--> statement-breakpoint
CREATE INDEX "scholarship_exams_year_idx" ON "scholarship_exams" USING btree ("institution_id","academic_year");--> statement-breakpoint
ALTER TABLE "scholarship_exam_results" ADD CONSTRAINT "scholarship_exam_results_application_fkey" FOREIGN KEY ("institution_id","application_id") REFERENCES "public"."scholarship_exam_applications"("institution_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "scholarship_exam_results_application_key" ON "scholarship_exam_results" USING btree ("institution_id","application_id") WHERE "scholarship_exam_results"."application_id" is not null and "scholarship_exam_results"."archived_at" is null;
--> statement-breakpoint
COMMENT ON TABLE "scholarship_exams" IS 'Bursluluk sınavı (DOM-KAY-047, ON-136, K-565…K-567): ad ve bursun geçerli olacağı eğitim yılı. Yalnız yönetici tanımlar; oturumlar scholarship_exam_sessions''tadır. Silme yolu yoktur. Sınavın ücretsiz olması ve valilik izni DOM-FIN-025''tedir; izin kaydı bu dilimde tutulmaz (H-127).';--> statement-breakpoint
COMMENT ON COLUMN "scholarship_exams"."institution_id" IS 'Kurum; bütün sorgular bu kolonla kapsanır.';--> statement-breakpoint
COMMENT ON COLUMN "scholarship_exams"."id" IS 'Sınav kimliği.';--> statement-breakpoint
COMMENT ON COLUMN "scholarship_exams"."name" IS 'Sınav adı (2–120); oturumların okul takvimindeki başlığıdır (oturum açılırken kopyalanır).';--> statement-breakpoint
COMMENT ON COLUMN "scholarship_exams"."academic_year" IS 'Bursun geçerli olacağı eğitim yılının başladığı yıl (2027 = 2027–2028). Sonuç girişinde başvurunun yılı sonucun yılıyla aynı olmalıdır (K-567).';--> statement-breakpoint
COMMENT ON COLUMN "scholarship_exams"."created_by_user_id" IS 'Sınavı tanımlayan kullanıcı (Better Auth users.id).';--> statement-breakpoint
COMMENT ON COLUMN "scholarship_exams"."created_at" IS 'Kaydın oluşturulma anı (UTC).';--> statement-breakpoint
COMMENT ON COLUMN "scholarship_exams"."updated_at" IS 'Son değişiklik anı (UTC).';--> statement-breakpoint
COMMENT ON COLUMN "scholarship_exams"."archived_at" IS 'Arşiv anı; arşiv yolu yoktur, sorgular yine de arşivliyi dışlar.';--> statement-breakpoint
COMMENT ON COLUMN "scholarship_exams"."version" IS 'İyimser kilit sürümü.';--> statement-breakpoint
COMMENT ON TABLE "scholarship_exam_sessions" IS 'Bursluluk sınavı oturumu (DOM-KAY-047, K-566): okul takvimi etkinliğine (school_calendar_events, DOM-FIN-163; mevcut other türü, tüm kurum hedefli, saatli) kontenjan, başvurulabilir sınıf düzeyleri ve son başvuru günü ekler. Gün, saat, yer/salon ve durum (taslak, yayımlandı, iptal) takvim etkinliğindedir ve takvim uçlarıyla düzenlenir. Başvuru yalnız yayımlanmış oturuma, son başvuru günü ve oturum günü geçmeden alınır. Yalnız yönetici tanımlar ve değiştirir.';--> statement-breakpoint
COMMENT ON COLUMN "scholarship_exam_sessions"."institution_id" IS 'Kurum; bütün sorgular bu kolonla kapsanır.';--> statement-breakpoint
COMMENT ON COLUMN "scholarship_exam_sessions"."id" IS 'Oturum kimliği.';--> statement-breakpoint
COMMENT ON COLUMN "scholarship_exam_sessions"."exam_id" IS 'Oturumun sınavı (scholarship_exams; aynı kurumda, silme kısıtlı).';--> statement-breakpoint
COMMENT ON COLUMN "scholarship_exam_sessions"."calendar_event_id" IS 'Bağlı okul takvimi etkinliği (aynı kurumda, silme kısıtlı); bir etkinlik en çok bir oturuma bağlanır (scholarship_exam_sessions_calendar_event_key).';--> statement-breakpoint
COMMENT ON COLUMN "scholarship_exam_sessions"."capacity" IS 'Kişi kontenjanı (1–1000). İptal edilmemiş başvurular yer tutar; dolunca başvuru reddedilir, bekleme listesi yoktur. Başvuru sayısının altına indirilemez.';--> statement-breakpoint
COMMENT ON COLUMN "scholarship_exam_sessions"."grade_levels" IS 'Başvurulabilir sınıf düzeyleri (1–12, sıralı ve tekil; öğrencinin başvurudaki sınıfı). Başvurusu olan düzey listeden çıkarılamaz.';--> statement-breakpoint
COMMENT ON COLUMN "scholarship_exam_sessions"."application_deadline" IS 'Son başvuru günü (dahil, Europe/Istanbul); oturum gününden sonra olamaz.';--> statement-breakpoint
COMMENT ON COLUMN "scholarship_exam_sessions"."created_by_user_id" IS 'Oturumu tanımlayan kullanıcı (Better Auth users.id).';--> statement-breakpoint
COMMENT ON COLUMN "scholarship_exam_sessions"."created_at" IS 'Kaydın oluşturulma anı (UTC).';--> statement-breakpoint
COMMENT ON COLUMN "scholarship_exam_sessions"."updated_at" IS 'Son değişiklik anı (UTC).';--> statement-breakpoint
COMMENT ON COLUMN "scholarship_exam_sessions"."archived_at" IS 'Arşiv anı; arşiv yolu yoktur, oturum takvimden iptal edilir.';--> statement-breakpoint
COMMENT ON COLUMN "scholarship_exam_sessions"."version" IS 'İyimser kilit sürümü; kontenjan, sınıf düzeyi ve son gün değişikliğinde If-Match ile karşılaştırılır.';--> statement-breakpoint
COMMENT ON TABLE "scholarship_exam_applications" IS 'Bursluluk sınavı başvurusu (DOM-KAY-047, K-565): yönetici ya da ön büro mevcut aday (prospect_id) ya da yeni başvurucu (öğrenci, veli, telefon, isteğe bağlı e-posta) için alır. Başvuru numarası kurumda sıralı ve tekildir; aynı öğrenci bir sınavda iptal edilmemiş tek başvuru taşır. Oturum değiştirilebilir ve iptal edilebilir; sonucu girilmiş başvuru değişmez. Sonuç scholarship_exam_results.application_id ile bağlanır (K-567). Adaya dönüşmeyen başvurucunun verisinin saklama süresi H-127 sorusundadır.';--> statement-breakpoint
COMMENT ON COLUMN "scholarship_exam_applications"."institution_id" IS 'Kurum; bütün sorgular bu kolonla kapsanır.';--> statement-breakpoint
COMMENT ON COLUMN "scholarship_exam_applications"."id" IS 'Başvuru kimliği.';--> statement-breakpoint
COMMENT ON COLUMN "scholarship_exam_applications"."exam_id" IS 'Başvurunun sınavı (scholarship_exams; aynı kurumda, silme kısıtlı). Oturumun bu sınavdan olması servis kuralıdır.';--> statement-breakpoint
COMMENT ON COLUMN "scholarship_exam_applications"."session_id" IS 'Seçilen oturum (scholarship_exam_sessions; aynı kurumda ve sınavda, silme kısıtlı). Oturum değiştirmede güncellenir.';--> statement-breakpoint
COMMENT ON COLUMN "scholarship_exam_applications"."application_no" IS 'Başvuru numarası: kurumda 1''den sıralı ve tekil (scholarship_exam_applications_no_key), kurum kilidi altında verilir; iptalde boşalmaz, yeniden kullanılmaz. Sınav giriş belgesinde ve sonuç CSV''sinde (başvuru no) kullanılır.';--> statement-breakpoint
COMMENT ON COLUMN "scholarship_exam_applications"."prospect_id" IS 'Mevcut aday kaydı (records prospects kimliği; yabancı anahtar yok). Doluyken kişi ve izin kolonları boştur, ad ve iletişim aday kartından okunur.';--> statement-breakpoint
COMMENT ON COLUMN "scholarship_exam_applications"."applicant_key" IS 'Tekillik anahtarı (kişisel veri, K): adayda "prospect:<kimlik>", yeni başvurucuda "applicant:<veli telefonu>:<Türkçe harf duyarsız öğrenci adı>". Sınavda etkin başvurular arasında tekil (scholarship_exam_applications_applicant_key); loglanmaz.';--> statement-breakpoint
COMMENT ON COLUMN "scholarship_exam_applications"."grade_level" IS 'Öğrencinin başvurudaki sınıf düzeyi (1–12); oturumun düzeylerinde olmalıdır.';--> statement-breakpoint
COMMENT ON COLUMN "scholarship_exam_applications"."student_name" IS 'Yeni başvurucuda sınava girecek öğrencinin adı soyadı (kişisel veri, K; çoğunlukla çocuk); loglanmaz.';--> statement-breakpoint
COMMENT ON COLUMN "scholarship_exam_applications"."guardian_name" IS 'Yeni başvurucuda velinin adı soyadı (kişisel veri, K); loglanmaz.';--> statement-breakpoint
COMMENT ON COLUMN "scholarship_exam_applications"."guardian_phone" IS 'Yeni başvurucuda veli telefonu (kişisel veri, K; 0XXXXXXXXXX); loglanmaz.';--> statement-breakpoint
COMMENT ON COLUMN "scholarship_exam_applications"."guardian_email" IS 'Yeni başvurucuda isteğe bağlı veli e-postası (kişisel veri, K); loglanmaz.';--> statement-breakpoint
COMMENT ON COLUMN "scholarship_exam_applications"."privacy_notice_version" IS 'Veliye başvuruda gösterilen aydınlatma metninin sürümü (DOM-KAY-003, KVKK md. 10); yeni başvurucuda zorunlu.';--> statement-breakpoint
COMMENT ON COLUMN "scholarship_exam_applications"."privacy_notice_shown_at" IS 'Aydınlatma metninin gösterildiği an (UTC); sürümle birlikte dolar.';--> statement-breakpoint
COMMENT ON COLUMN "scholarship_exam_applications"."marketing_sms" IS 'SMS ile ticari ileti izni (DOM-KAY-004); varsayılan kapalı, aydınlatmadan ayrıdır. Aday başvurusunda daima kapalıdır (izin aday kartındadır).';--> statement-breakpoint
COMMENT ON COLUMN "scholarship_exam_applications"."marketing_email" IS 'E-posta ile ticari ileti izni; varsayılan kapalı, e-postasız verilemez.';--> statement-breakpoint
COMMENT ON COLUMN "scholarship_exam_applications"."marketing_call" IS 'Arama ile ticari ileti izni; varsayılan kapalı.';--> statement-breakpoint
COMMENT ON COLUMN "scholarship_exam_applications"."status" IS 'active (başvurdu; kontenjanda yer tutar) ya da cancelled (iptal; yer boşalır, tekillik dışında kalır).';--> statement-breakpoint
COMMENT ON COLUMN "scholarship_exam_applications"."cancelled_at" IS 'İptal anı (UTC); yalnız cancelled durumunda dolu.';--> statement-breakpoint
COMMENT ON COLUMN "scholarship_exam_applications"."created_by_user_id" IS 'Başvuruyu alan kullanıcı (Better Auth users.id).';--> statement-breakpoint
COMMENT ON COLUMN "scholarship_exam_applications"."created_at" IS 'Başvuru anı (UTC).';--> statement-breakpoint
COMMENT ON COLUMN "scholarship_exam_applications"."updated_at" IS 'Son değişiklik anı (UTC).';--> statement-breakpoint
COMMENT ON COLUMN "scholarship_exam_applications"."archived_at" IS 'Arşiv anı; arşiv yolu yoktur, tekillik ve sorgular arşivliyi dışlar.';--> statement-breakpoint
COMMENT ON COLUMN "scholarship_exam_applications"."version" IS 'İyimser kilit sürümü; oturum değiştirme ve iptalde If-Match ile karşılaştırılır.';--> statement-breakpoint
COMMENT ON COLUMN "scholarship_exam_results"."application_id" IS 'Bursluluk sınavı başvurusu (scholarship_exam_applications, ON-136, K-567; aynı kurumda, silme kısıtlı). Elle girişte başvurudan, CSV''de başvuru numarasından bağlanır; ad ve mevcut aday bağı başvurudan gelir. Başvuru başına tek sonuç (scholarship_exam_results_application_key). Başvurusuz sonuçta boştur.';
