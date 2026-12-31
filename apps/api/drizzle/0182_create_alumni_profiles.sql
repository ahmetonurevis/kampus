CREATE TABLE "alumni_profiles" (
	"institution_id" text NOT NULL,
	"id" uuid NOT NULL,
	"student_id" text NOT NULL,
	"graduation_year" integer NOT NULL,
	"graduation_date" date,
	"last_class_name" text,
	"opened_by_user_id" text NOT NULL,
	"consent_given_at" timestamp with time zone,
	"consent_given_by" text,
	"consent_guardian_parent_id" text,
	"consent_notice_version" text,
	"consent_recorded_by_user_id" text,
	"consent_withdrawn_at" timestamp with time zone,
	"contact_email" text,
	"contact_phone" text,
	"occupation" text,
	"current_school" text,
	"city" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "alumni_profiles_pkey" PRIMARY KEY("institution_id","id"),
	CONSTRAINT "alumni_profiles_graduation_year_check" CHECK ("alumni_profiles"."graduation_year" between 1900 and 2200),
	CONSTRAINT "alumni_profiles_consent_given_by_check" CHECK ("alumni_profiles"."consent_given_by" is null or "alumni_profiles"."consent_given_by" in ('self', 'guardian')),
	CONSTRAINT "alumni_profiles_consent_check" CHECK (("alumni_profiles"."consent_given_at" is null) = ("alumni_profiles"."consent_given_by" is null)
        and ("alumni_profiles"."consent_given_at" is null) = ("alumni_profiles"."consent_notice_version" is null)
        and ("alumni_profiles"."consent_given_at" is null) = ("alumni_profiles"."consent_recorded_by_user_id" is null)
        and ("alumni_profiles"."consent_given_by" is distinct from 'guardian') = ("alumni_profiles"."consent_guardian_parent_id" is null)
        and ("alumni_profiles"."consent_withdrawn_at" is null or "alumni_profiles"."consent_given_at" is not null)
        and ("alumni_profiles"."consent_notice_version" is null or char_length("alumni_profiles"."consent_notice_version") between 1 and 40)),
	CONSTRAINT "alumni_profiles_consent_fields_check" CHECK (("alumni_profiles"."consent_given_at" is not null and "alumni_profiles"."consent_withdrawn_at" is null)
        or ("alumni_profiles"."contact_email" is null and "alumni_profiles"."contact_phone" is null and "alumni_profiles"."occupation" is null
          and "alumni_profiles"."current_school" is null and "alumni_profiles"."city" is null)),
	CONSTRAINT "alumni_profiles_text_check" CHECK (("alumni_profiles"."contact_email" is null or char_length("alumni_profiles"."contact_email") <= 254)
        and ("alumni_profiles"."contact_phone" is null or "alumni_profiles"."contact_phone" ~ '^0[0-9]{10}$')
        and ("alumni_profiles"."occupation" is null or char_length("alumni_profiles"."occupation") between 2 and 120)
        and ("alumni_profiles"."current_school" is null or char_length("alumni_profiles"."current_school") between 2 and 120)
        and ("alumni_profiles"."city" is null or char_length("alumni_profiles"."city") between 2 and 120))
);
--> statement-breakpoint
ALTER TABLE "alumni_profiles" ADD CONSTRAINT "alumni_profiles_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "alumni_profiles_student_key" ON "alumni_profiles" USING btree ("institution_id","student_id") WHERE "alumni_profiles"."archived_at" is null;--> statement-breakpoint
CREATE INDEX "alumni_profiles_graduation_year_idx" ON "alumni_profiles" USING btree ("institution_id","graduation_year");--> statement-breakpoint
COMMENT ON TABLE "alumni_profiles" IS 'Mezun profili (DOM-KAY-049; ON-252). Mezun olan öğrencinin kurumdaki tek profili; öğrenci kaydının kopyası değildir. Mezuniyet bilgisi rızadan bağımsızdır; iletişim ve isteğe bağlı alanlar yalnız geçerli mezun rızasıyla doludur, rıza geri alınınca boşaltılır.';
--> statement-breakpoint
COMMENT ON COLUMN "alumni_profiles"."institution_id" IS 'Kurum; her sorgu ve indeksin ilk kolonu.';
--> statement-breakpoint
COMMENT ON COLUMN "alumni_profiles"."id" IS 'Profil kimliği (UUID).';
--> statement-breakpoint
COMMENT ON COLUMN "alumni_profiles"."student_id" IS 'Mezun öğrencinin records (students) kimliği; arşivlenmemiş profiller arasında kurumda tekildir (alumni_profiles_student_key).';
--> statement-breakpoint
COMMENT ON COLUMN "alumni_profiles"."graduation_year" IS 'Mezuniyet yılı (Europe/Istanbul mezuniyet günü yılı); mezun dizini ve liste süzgeci bu kolonu kullanır.';
--> statement-breakpoint
COMMENT ON COLUMN "alumni_profiles"."graduation_date" IS 'Mezuniyet geçişinin uygulandığı gün (Europe/Istanbul); eski kayıtta bilinmiyorsa boş.';
--> statement-breakpoint
COMMENT ON COLUMN "alumni_profiles"."last_class_name" IS 'Mezuniyet anındaki son sınıf/şube adı; sonradan sınıf adı değişse de değişmez.';
--> statement-breakpoint
COMMENT ON COLUMN "alumni_profiles"."opened_by_user_id" IS 'Profili açan kullanıcı (yönetici, ön büro ya da mezuniyeti uygulayan personel).';
--> statement-breakpoint
COMMENT ON COLUMN "alumni_profiles"."consent_given_at" IS 'Mezun rızasının son verildiği an (UTC); rıza hiç verilmediyse boş.';
--> statement-breakpoint
COMMENT ON COLUMN "alumni_profiles"."consent_given_by" IS 'Rızayı veren: self (18 yaşını doldurmuş mezun) ya da guardian (18 yaş altı ya da yaşı bilinmeyen mezunun velisi; K-571).';
--> statement-breakpoint
COMMENT ON COLUMN "alumni_profiles"."consent_guardian_parent_id" IS 'Veli rızasında rızayı veren veli kaydı (records parents); yalnız guardian rızasında dolu.';
--> statement-breakpoint
COMMENT ON COLUMN "alumni_profiles"."consent_notice_version" IS 'Rıza anında gösterilen mezun aydınlatma ve rıza metninin sürümü.';
--> statement-breakpoint
COMMENT ON COLUMN "alumni_profiles"."consent_recorded_by_user_id" IS 'Rızayı kaydeden personel.';
--> statement-breakpoint
COMMENT ON COLUMN "alumni_profiles"."consent_withdrawn_at" IS 'Rızanın geri alındığı an; doluysa rıza geçersizdir ve isteğe bağlı alanlar boştur. Rıza yeniden verilince boşalır.';
--> statement-breakpoint
COMMENT ON COLUMN "alumni_profiles"."contact_email" IS 'Mezunun güncel e-postası (kişisel veri; yalnız geçerli rızayla).';
--> statement-breakpoint
COMMENT ON COLUMN "alumni_profiles"."contact_phone" IS 'Mezunun güncel telefonu, 0 ile başlayan 11 hane (kişisel veri; yalnız geçerli rızayla).';
--> statement-breakpoint
COMMENT ON COLUMN "alumni_profiles"."occupation" IS 'Meslek (serbest metin, 2–120 karakter; yalnız geçerli rızayla).';
--> statement-breakpoint
COMMENT ON COLUMN "alumni_profiles"."current_school" IS 'Devam ettiği okul ya da üniversite (serbest metin, 2–120 karakter; yalnız geçerli rızayla).';
--> statement-breakpoint
COMMENT ON COLUMN "alumni_profiles"."city" IS 'Yaşadığı şehir (2–120 karakter; yalnız geçerli rızayla).';
--> statement-breakpoint
COMMENT ON COLUMN "alumni_profiles"."created_at" IS 'Profilin açıldığı an (UTC).';
--> statement-breakpoint
COMMENT ON COLUMN "alumni_profiles"."updated_at" IS 'Son değişiklik anı (UTC).';
--> statement-breakpoint
COMMENT ON COLUMN "alumni_profiles"."archived_at" IS 'Arşiv anı; arşiv yolu yoktur, arşivli profil tekillikten düşer.';
--> statement-breakpoint
COMMENT ON COLUMN "alumni_profiles"."version" IS 'İyimser kilit sürümü; rıza, geri alma ve alan düzenlemesinde If-Match ile karşılaştırılır.';
