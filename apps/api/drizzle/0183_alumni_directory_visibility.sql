ALTER TABLE "alumni_profiles" ADD COLUMN "directory_listed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "alumni_profiles" ADD COLUMN "directory_show_occupation" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "alumni_profiles" ADD COLUMN "directory_show_city" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "alumni_profiles" ADD COLUMN "directory_show_email" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX "alumni_profiles_directory_idx" ON "alumni_profiles" USING btree ("institution_id","graduation_year") WHERE "alumni_profiles"."directory_listed_at" is not null and "alumni_profiles"."archived_at" is null;--> statement-breakpoint
ALTER TABLE "alumni_profiles" ADD CONSTRAINT "alumni_profiles_directory_check" CHECK (("alumni_profiles"."directory_listed_at" is null and not "alumni_profiles"."directory_show_occupation"
          and not "alumni_profiles"."directory_show_city" and not "alumni_profiles"."directory_show_email")
        or ("alumni_profiles"."directory_listed_at" is not null and "alumni_profiles"."consent_given_at" is not null
          and "alumni_profiles"."consent_withdrawn_at" is null));--> statement-breakpoint
COMMENT ON COLUMN "alumni_profiles"."directory_listed_at" IS 'Mezunun dizinde görünmeyi seçtiği an (DOM-KAY-050; ON-253); boşsa dizinde görünmez (varsayılan). Yalnız geçerli rızayla dolu olabilir; rıza geri alınınca boşalır.';
--> statement-breakpoint
COMMENT ON COLUMN "alumni_profiles"."directory_show_occupation" IS 'Dizinde meslek ve devam edilen okul görünsün mü (varsayılan kapalı; dizin dışında kapalı).';
--> statement-breakpoint
COMMENT ON COLUMN "alumni_profiles"."directory_show_city" IS 'Dizinde şehir görünsün mü (varsayılan kapalı; dizin dışında kapalı).';
--> statement-breakpoint
COMMENT ON COLUMN "alumni_profiles"."directory_show_email" IS 'Dizinde güncel e-posta görünsün mü (varsayılan kapalı; telefon dizinde hiç görünmez).';
--> statement-breakpoint
COMMENT ON INDEX "alumni_profiles_directory_idx" IS 'Mezun dizini sorgusu: yalnız dizinde görünen, arşivlenmemiş profiller; mezuniyet yılı süzgeci ve sıralaması.';
