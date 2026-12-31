CREATE TABLE "scholarship_exam_results" (
	"institution_id" text NOT NULL,
	"id" uuid NOT NULL,
	"academic_year" integer NOT NULL,
	"exam_name" text NOT NULL,
	"exam_date" date NOT NULL,
	"candidate_name" text NOT NULL,
	"score" numeric(7, 2) NOT NULL,
	"rank" integer,
	"subject_kind" text,
	"subject_id" text,
	"source" text NOT NULL,
	"application_id" text,
	"recorded_by_user_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "scholarship_exam_results_pkey" PRIMARY KEY("institution_id","id"),
	CONSTRAINT "scholarship_exam_results_subject_kind_check" CHECK ("scholarship_exam_results"."subject_kind" is null or "scholarship_exam_results"."subject_kind" in ('prospect', 'student')),
	CONSTRAINT "scholarship_exam_results_subject_check" CHECK (("scholarship_exam_results"."subject_kind" is null) = ("scholarship_exam_results"."subject_id" is null)),
	CONSTRAINT "scholarship_exam_results_source_check" CHECK ("scholarship_exam_results"."source" in ('manual', 'csv')),
	CONSTRAINT "scholarship_exam_results_score_check" CHECK ("scholarship_exam_results"."score" >= 0),
	CONSTRAINT "scholarship_exam_results_rank_check" CHECK ("scholarship_exam_results"."rank" is null or "scholarship_exam_results"."rank" >= 1)
);
--> statement-breakpoint
CREATE TABLE "scholarship_offers" (
	"institution_id" text NOT NULL,
	"id" uuid NOT NULL,
	"result_id" uuid NOT NULL,
	"program_id" uuid NOT NULL,
	"suggested_program_id" uuid,
	"override_reason" text,
	"valid_until_date" date NOT NULL,
	"status" text NOT NULL,
	"sent_date" date,
	"decided_date" date,
	"decision_channel" text,
	"decided_by_user_id" text,
	"created_by_user_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "scholarship_offers_pkey" PRIMARY KEY("institution_id","id"),
	CONSTRAINT "scholarship_offers_status_check" CHECK ("scholarship_offers"."status" in ('draft', 'sent', 'accepted', 'rejected')),
	CONSTRAINT "scholarship_offers_channel_check" CHECK ("scholarship_offers"."decision_channel" is null or "scholarship_offers"."decision_channel" in ('in_person', 'phone', 'email', 'written')),
	CONSTRAINT "scholarship_offers_sent_check" CHECK (("scholarship_offers"."status" = 'draft') = ("scholarship_offers"."sent_date" is null)),
	CONSTRAINT "scholarship_offers_decision_check" CHECK (("scholarship_offers"."status" in ('accepted', 'rejected')) = ("scholarship_offers"."decided_date" is not null and "scholarship_offers"."decision_channel" is not null and "scholarship_offers"."decided_by_user_id" is not null))
);
--> statement-breakpoint
ALTER TABLE "scholarship_programs" ADD COLUMN "exam_min_score" numeric(7, 2);--> statement-breakpoint
ALTER TABLE "scholarship_programs" ADD COLUMN "exam_max_rank" integer;--> statement-breakpoint
ALTER TABLE "scholarship_exam_results" ADD CONSTRAINT "scholarship_exam_results_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scholarship_offers" ADD CONSTRAINT "scholarship_offers_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scholarship_offers" ADD CONSTRAINT "scholarship_offers_result_fkey" FOREIGN KEY ("institution_id","result_id") REFERENCES "public"."scholarship_exam_results"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scholarship_offers" ADD CONSTRAINT "scholarship_offers_program_fkey" FOREIGN KEY ("institution_id","program_id") REFERENCES "public"."scholarship_programs"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scholarship_offers" ADD CONSTRAINT "scholarship_offers_suggested_program_fkey" FOREIGN KEY ("institution_id","suggested_program_id") REFERENCES "public"."scholarship_programs"("institution_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "scholarship_exam_results_year_idx" ON "scholarship_exam_results" USING btree ("institution_id","academic_year");--> statement-breakpoint
CREATE INDEX "scholarship_offers_result_idx" ON "scholarship_offers" USING btree ("institution_id","result_id");--> statement-breakpoint
CREATE INDEX "scholarship_offers_program_idx" ON "scholarship_offers" USING btree ("institution_id","program_id");--> statement-breakpoint
CREATE INDEX "scholarship_offers_suggested_program_idx" ON "scholarship_offers" USING btree ("institution_id","suggested_program_id");--> statement-breakpoint
ALTER TABLE "scholarship_programs" ADD CONSTRAINT "scholarship_programs_exam_threshold_check" CHECK (("scholarship_programs"."exam_min_score" is null and "scholarship_programs"."exam_max_rank" is null) or ("scholarship_programs"."percent_basis_points" is not null and ("scholarship_programs"."exam_min_score" is null or "scholarship_programs"."exam_min_score" >= 0) and ("scholarship_programs"."exam_max_rank" is null or "scholarship_programs"."exam_max_rank" >= 1)));
--> statement-breakpoint
COMMENT ON TABLE "scholarship_exam_results" IS 'Bursluluk sınavı sonucu (DOM-FIN-168, ON-137, K-562): yönetici elle ya da CSV ile girer. Sonuçtan burs programı önerisi okumada hesaplanır, saklanmaz. Teklifi olan sonuç silinmez (arşivlenmez).';
--> statement-breakpoint
COMMENT ON COLUMN "scholarship_exam_results"."institution_id" IS 'Kurum; birincil anahtarın ve her indeksin ilk kolonu.';
--> statement-breakpoint
COMMENT ON COLUMN "scholarship_exam_results"."id" IS 'Sonuç kimliği (UUID).';
--> statement-breakpoint
COMMENT ON COLUMN "scholarship_exam_results"."academic_year" IS 'Bursun verileceği eğitim yılının başlangıç yılı; öneri yalnız bu yılın programlarından yapılır.';
--> statement-breakpoint
COMMENT ON COLUMN "scholarship_exam_results"."exam_name" IS 'Sınavın adı (ör. "2027 Bursluluk Sınavı").';
--> statement-breakpoint
COMMENT ON COLUMN "scholarship_exam_results"."exam_date" IS 'Sınav günü (YYYY-MM-DD).';
--> statement-breakpoint
COMMENT ON COLUMN "scholarship_exam_results"."candidate_name" IS 'Sınava girenin adı (kişisel veri, K). Aday ya da öğrenci seçildiyse girişte kayıttan kopyalanır; teklif mektubunda kullanılır.';
--> statement-breakpoint
COMMENT ON COLUMN "scholarship_exam_results"."score" IS 'Sınav puanı, en çok iki ondalık; programın exam_min_score eşiğiyle karşılaştırılır.';
--> statement-breakpoint
COMMENT ON COLUMN "scholarship_exam_results"."rank" IS 'Sınav sıralaması (1 en iyi); boşsa sıra eşikli program önerilmez.';
--> statement-breakpoint
COMMENT ON COLUMN "scholarship_exam_results"."subject_kind" IS 'Bağlı kurum kaydının türü: prospect (aday) ya da student (öğrenci); dışarıdan katılan için boş.';
--> statement-breakpoint
COMMENT ON COLUMN "scholarship_exam_results"."subject_id" IS 'Bağlı aday ya da öğrencinin records kimliği; yabancı anahtar değildir. subject_kind ile birlikte dolu ya da boş.';
--> statement-breakpoint
COMMENT ON COLUMN "scholarship_exam_results"."source" IS 'Sonucun kaynağı: manual (elle) ya da csv (toplu aktarım); ON-136 başvurusu gelince application eklenecek.';
--> statement-breakpoint
COMMENT ON COLUMN "scholarship_exam_results"."application_id" IS 'ON-136 bursluluk sınavı başvurusunun kimliği; başvuru akışı gelene kadar boştur.';
--> statement-breakpoint
COMMENT ON COLUMN "scholarship_exam_results"."recorded_by_user_id" IS 'Sonucu giren kullanıcı.';
--> statement-breakpoint
COMMENT ON COLUMN "scholarship_exam_results"."created_at" IS 'Oluşturulma anı (UTC).';
--> statement-breakpoint
COMMENT ON COLUMN "scholarship_exam_results"."updated_at" IS 'Son değişiklik anı (UTC).';
--> statement-breakpoint
COMMENT ON COLUMN "scholarship_exam_results"."archived_at" IS 'Silme (arşiv) anı; dolu satır listelenmez.';
--> statement-breakpoint
COMMENT ON COLUMN "scholarship_exam_results"."version" IS 'İyimser kilit sürümü (If-Match); her yazmada 1 artar.';
--> statement-breakpoint
COMMENT ON TABLE "scholarship_offers" IS 'Burs teklifi (DOM-FIN-168, K-563, K-564): sınav sonucuna bir burs programıyla süreli teklif. Durum draft → sent → accepted ya da rejected; gönderilmiş ve valid_until_date geçmiş teklif "süresi doldu" sayılır (saklanmaz) ve kabul edilemez. Kabul bursu atamaz: atama kesin kayıtta ya da yenilemede aynı programdan yapılır (DOM-FIN-025), indirim tavanına girmez.';
--> statement-breakpoint
COMMENT ON COLUMN "scholarship_offers"."institution_id" IS 'Kurum; birincil anahtarın ve her indeksin ilk kolonu.';
--> statement-breakpoint
COMMENT ON COLUMN "scholarship_offers"."id" IS 'Teklif kimliği (UUID).';
--> statement-breakpoint
COMMENT ON COLUMN "scholarship_offers"."result_id" IS 'Teklifin dayandığı sınav sonucu (scholarship_exam_results). Sonucun aynı anda tek açık (taslak, süresi sürmekte olan gönderilmiş ya da kabul edilmiş) teklifi olur; kurum kilidi altında denetlenir.';
--> statement-breakpoint
COMMENT ON COLUMN "scholarship_offers"."program_id" IS 'Teklif edilen burs programı (scholarship_programs); oran ya da tutar programdan gelir.';
--> statement-breakpoint
COMMENT ON COLUMN "scholarship_offers"."suggested_program_id" IS 'Teklif anında sonuçtan önerilen program; öneri yoksa boş.';
--> statement-breakpoint
COMMENT ON COLUMN "scholarship_offers"."override_reason" IS 'Öneriden farklı (ya da önerisiz) program seçiminin gerekçesi (5–500 karakter, kişisel veri K); öneriyle aynıysa boş. Logda gizlenir.';
--> statement-breakpoint
COMMENT ON COLUMN "scholarship_offers"."valid_until_date" IS 'Teklifin geçerlilik son günü (dahil, Europe/Istanbul); oluşturmada bugünden en çok 90 gün sonra.';
--> statement-breakpoint
COMMENT ON COLUMN "scholarship_offers"."status" IS 'Saklanan durum: draft, sent, accepted, rejected.';
--> statement-breakpoint
COMMENT ON COLUMN "scholarship_offers"."sent_date" IS 'Gönderim günü; taslakta boş.';
--> statement-breakpoint
COMMENT ON COLUMN "scholarship_offers"."decided_date" IS 'Veli ya da adayın kabul/ret günü; yönetici onun adına kaydeder.';
--> statement-breakpoint
COMMENT ON COLUMN "scholarship_offers"."decision_channel" IS 'Kararın bildirildiği kanal: in_person, phone, email, written.';
--> statement-breakpoint
COMMENT ON COLUMN "scholarship_offers"."decided_by_user_id" IS 'Kararı kaydeden kullanıcı.';
--> statement-breakpoint
COMMENT ON COLUMN "scholarship_offers"."created_by_user_id" IS 'Teklifi oluşturan kullanıcı.';
--> statement-breakpoint
COMMENT ON COLUMN "scholarship_offers"."created_at" IS 'Oluşturulma anı (UTC).';
--> statement-breakpoint
COMMENT ON COLUMN "scholarship_offers"."updated_at" IS 'Son değişiklik anı (UTC).';
--> statement-breakpoint
COMMENT ON COLUMN "scholarship_offers"."archived_at" IS 'Taslağın silinme (arşiv) anı; yalnız taslak arşivlenir.';
--> statement-breakpoint
COMMENT ON COLUMN "scholarship_offers"."version" IS 'İyimser kilit sürümü (If-Match); her yazmada 1 artar.';
--> statement-breakpoint
COMMENT ON COLUMN "scholarship_programs"."exam_min_score" IS 'Bursluluk sınavı en az puan eşiği (DOM-FIN-168, K-562); yalnız oranlı programda, boşsa puan eşiği yok.';
--> statement-breakpoint
COMMENT ON COLUMN "scholarship_programs"."exam_max_rank" IS 'Bursluluk sınavı en geç sıra eşiği (1 en iyi); yalnız oranlı programda, boşsa sıra eşiği yok. Eşiksiz program öneriye girmez.';
