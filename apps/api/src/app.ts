import cookie from '@fastify/cookie'
import cors from '@fastify/cors'
import helmet from '@fastify/helmet'
import multipart from '@fastify/multipart'
import rateLimit from '@fastify/rate-limit'
import swagger from '@fastify/swagger'
import swaggerUi from '@fastify/swagger-ui'
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify'
import {
  jsonSchemaTransform,
  jsonSchemaTransformObject,
  serializerCompiler,
  validatorCompiler,
} from 'fastify-type-provider-zod'
import { z } from 'zod'

import { createAuth, type Auth } from './auth.ts'
import { isDevelopmentLike, publicUrl, type Config } from './config.ts'
import type { Database } from './db/client.ts'
import { InlineScanScheduler } from './jobs/file-scan.ts'
import { InlineTranscodeScheduler, inlineTranscodeScheduler } from './jobs/media-transcode.ts'
import { registerAuthenticate } from './plugins/authenticate.ts'
import { registerBetterAuth } from './plugins/better-auth.ts'
import { registerCsrfGuard } from './plugins/csrf.ts'
import { registerErrorHandler } from './plugins/error-handler.ts'
import { registerModuleGuard } from './plugins/modules.ts'
import { genRequestId, registerRequestContext } from './plugins/request-context.ts'
import { registerPlatformLateRoutes, registerPlatformRoutes } from './routes/platform-routes.ts'
import { requireMarkedHeaders } from './routes/commands.schemas.ts'
// Onur: kayıt ve finans
import { registerEnrollmentImportRoutes } from './routes/enrollment-imports.ts'
import { registerEnrollmentEokulImportRoutes } from './routes/enrollment-eokul-imports.ts'
import { registerEnrollmentCertificateRoutes } from './routes/enrollment-certificates.ts'
import { registerEnrollmentDocumentRoutes } from './routes/enrollment-documents.ts'
import { registerEnrollmentFunnelRoutes } from './routes/enrollment-funnel.ts'
import { registerFeeTariffRoutes } from './routes/fee-tariffs.ts'
import { registerFinanceBoardReportRoutes } from './routes/finance-board-report.ts'
import { registerFinanceBankMatchingRoutes } from './routes/finance-bank-matching.ts'
import { registerFinanceContractRoutes } from './routes/finance-contracts.ts'
import { registerFinanceBudgetRoutes } from './routes/finance-budget.ts'
import { registerFinanceBudgetActualsRoutes } from './routes/finance-budget-actuals.ts'
import { registerFinanceCorporateRoutes } from './routes/finance-corporate.ts'
import { registerFinanceCostReportRoutes } from './routes/finance-cost-reports.ts'
import { registerFinanceEOzelRoutes } from './routes/finance-e-ozel.ts'
import { registerFinanceEventTicketRoutes } from './routes/finance-event-tickets.ts'
import { registerFinanceDayClosingRoutes } from './routes/finance-day-closings.ts'
import { registerFinanceExportRoutes } from './routes/finance-exports.ts'
import { registerFinanceFixedAssetAssignmentRoutes } from './routes/finance-fixed-asset-assignments.ts'
import { registerFinanceFixedAssetCountRoutes } from './routes/finance-fixed-asset-counts.ts'
import { registerFinanceFixedAssetRoutes } from './routes/finance-fixed-assets.ts'
import { registerFinanceForecastRoutes } from './routes/finance-forecasts.ts'
import { registerFinanceFreeTuitionRoutes } from './routes/finance-free-tuition.ts'
import { registerFinanceDonationRoutes } from './routes/finance-donations.ts'
import { registerFinanceHrReportRoutes } from './routes/finance-hr-reports.ts'
import { registerFinanceInstallmentImportRoutes } from './routes/finance-installment-imports.ts'
import { registerFinanceChemicalRoutes } from './routes/finance-chemicals.ts'
import { registerFinanceInventoryRoutes } from './routes/finance-inventory.ts'
import { registerFinanceMaintenancePlanRoutes } from './routes/finance-maintenance-plans.ts'
import { registerFinanceMaintenanceRequestRoutes } from './routes/finance-maintenance-requests.ts'
import { registerFinanceMedicalReportRoutes } from './routes/finance-medical-reports.ts'
import { registerFinancePayRateRoutes } from './routes/finance-pay-rates.ts'
import { registerFinanceStaffLeaveRoutes } from './routes/finance-staff-leave.ts'
import { registerFinanceLeaveCalendarRoutes } from './routes/finance-leave-calendar.ts'
import { registerFinanceLeaveRequestRoutes } from './routes/finance-leave-requests.ts'
import { registerFinanceStaffDocumentRoutes } from './routes/finance-staff-documents.ts'
import { registerFinanceStaffRetentionRoutes } from './routes/finance-staff-retention.ts'
import { registerFinanceStaffOnboardingRoutes } from './routes/finance-staff-onboarding.ts'
import { registerFinanceSeveranceRoutes } from './routes/finance-severance.ts'
import { registerFinancePayrollParameterRoutes } from './routes/finance-payroll-parameters.ts'
import { registerFinanceStaffDeductionRoutes } from './routes/finance-staff-deductions.ts'
import { registerFinancePayrollPeriodRoutes } from './routes/finance-payroll-periods.ts'
import { registerFinanceBudgetDraftRoutes } from './routes/finance-budget-drafts.ts'
import { registerEnrollmentAlumniDocumentRoutes } from './routes/enrollment-alumni-documents.ts'
import { registerEnrollmentAlumniDirectoryRoutes } from './routes/enrollment-alumni-directory.ts'
import { registerEnrollmentAlumniProfileRoutes } from './routes/enrollment-alumni-profiles.ts'
import { registerFinanceMaterialSetRoutes } from './routes/finance-material-sets.ts'
import { registerFinancePaidActivityRoutes } from './routes/finance-paid-activities.ts'
import { registerFinancePayrollExportRoutes } from './routes/finance-payroll-exports.ts'
import { registerFinanceStockCountRoutes } from './routes/finance-stock-counts.ts'
import { registerFinanceOpeningWatchRoutes } from './routes/finance-opening-watch.ts'
import { registerFinanceReferralRoutes } from './routes/finance-referrals.ts'
import { registerFinanceRefundInvoiceRoutes } from './routes/finance-refund-invoices.ts'
import { registerFinancePackageRoutes } from './routes/finance-packages.ts'
import { registerFinancePayerChildrenRoutes } from './routes/finance-payer-children.ts'
import { registerFinanceReminderRoutes } from './routes/finance-reminders.ts'
import { registerFinanceRenewalRoutes } from './routes/finance-renewals.ts'
import { registerFinanceScholarshipFundRoutes } from './routes/finance-scholarship-funds.ts'
import { registerScholarshipRevocationRoutes } from './routes/finance-scholarship-revocation.ts'
import { registerFinanceScholarshipRoutes } from './routes/finance-scholarships.ts'
import { registerFinanceScholarshipOfferRoutes } from './routes/finance-scholarship-offers.ts'
import { registerFinancePurchaseOrderRoutes } from './routes/finance-purchase-orders.ts'
import { registerFinancePurchaseQuoteRoutes } from './routes/finance-purchase-quotes.ts'
import { registerFinancePurchaseReceiptRoutes } from './routes/finance-purchase-receipts.ts'
import { registerFinancePurchaseReportRoutes } from './routes/finance-purchase-report.ts'
import { registerFinancePurchaseApprovalRoutes } from './routes/finance-purchase-approvals.ts'
import { registerFinancePurchaseRequestRoutes } from './routes/finance-purchase-requests.ts'
import { registerFinanceSupplierLedgerRoutes } from './routes/finance-supplier-ledger.ts'
import { registerFinanceSupplierRoutes } from './routes/finance-suppliers.ts'
import { registerFinanceSupplyRequestRoutes } from './routes/finance-supply-requests.ts'
import { registerFinanceStakeholderRoutes } from './routes/finance-stakeholders.ts'
import { registerFinanceStaffCertificateRoutes } from './routes/finance-staff-certificates.ts'
import { registerFinanceStaffCostRoutes } from './routes/finance-staff-costs.ts'
import { registerFinanceTripPlanRoutes } from './routes/finance-trip-plans.ts'
import { registerPaymentRoutes } from './routes/payments.ts'
import { registerWithdrawalRoutes } from './routes/withdrawals.ts'
import { registerProspectRoutes } from './routes/prospects.ts'
import { registerProspectCampaignRoutes } from './routes/prospect-campaigns.ts'
import { registerProspectOpenDayRoutes } from './routes/prospect-open-days.ts'
import { registerProspectScholarshipExamRoutes } from './routes/prospect-scholarship-exams.ts'
import { registerProspectReminderRoutes } from './routes/prospect-reminders.ts'
import { registerProspectDocumentRoutes } from './routes/prospect-documents.ts'
import { registerProspectSeasonWatchRoutes } from './routes/prospect-season-watch.ts'
import { registerFinanceSgkPreparationRoutes } from './routes/finance-sgk-preparation.ts'
import { registerFinanceWorkPermitRoutes } from './routes/finance-work-permits.ts'
import { registerFinancePayrollRunRoutes } from './routes/finance-payroll-runs.ts'
import { registerFinancePayrollPayslipRoutes } from './routes/finance-payroll-payslips.ts'
import { registerFinanceLessonHourApprovalRoutes } from './routes/finance-lesson-hour-approvals.ts'
import { registerFinanceStaffSeparationRoutes } from './routes/finance-staff-separations.ts'
import { registerFinancePerformanceRoutes } from './routes/finance-performance.ts'
import { registerFinancePolicyAcknowledgementRoutes } from './routes/finance-policy-acknowledgements.ts'
import { registerFinanceStaffingPlanRoutes } from './routes/finance-staffing-plans.ts'
import { registerFinanceProfessionalDevelopmentRoutes } from './routes/finance-professional-development.ts'
import { registerFinanceSelfEvaluationRoutes } from './routes/finance-self-evaluations.ts'
import { registerFinanceOrgChartRoutes } from './routes/finance-org-chart.ts'
import { registerFinanceJobPostingRoutes } from './routes/finance-job-postings.ts'
import { registerFinanceDepartmentMeetingRoutes } from './routes/finance-department-meetings.ts'
import { registerFinanceLessonObservationRoutes } from './routes/finance-lesson-observations.ts'
import { registerFinanceObservationDebriefRoutes } from './routes/finance-observation-debriefs.ts'
import { registerFinanceStaffFeedbackRoutes } from './routes/finance-staff-feedback.ts'
import { registerFinancePerformanceReportRoutes } from './routes/finance-performance-reports.ts'
import { registerFinanceTeacherMentorshipRoutes } from './routes/finance-teacher-mentorships.ts'
import { registerFinancePersonnelFileRoutes } from './routes/finance-personnel-files.ts'
import { registerFinanceObservationPlanRoutes } from './routes/finance-observation-plans.ts'
import { registerFinanceVisitorRoutes } from './routes/finance-visitors.ts'
import { registerFinanceLostItemRoutes } from './routes/finance-lost-items.ts'
import { registerFinanceCandidateInterviewRoutes } from './routes/finance-candidate-interviews.ts'
import { registerFinanceStaffSurveyRoutes } from './routes/finance-staff-surveys.ts'
import { registerFinanceIncidentRoutes } from './routes/finance-incidents.ts'
import { registerFinanceProfessionalDevelopmentHoursRoutes } from './routes/finance-professional-development-hours.ts'
import { registerFinanceTransportRoutes } from './routes/finance-transport.ts'
import { registerFinanceClubRoutes } from './routes/finance-clubs.ts'
import { registerFinanceTransportRosterRoutes } from './routes/finance-transport-roster.ts'
import { registerFinanceTransportTripRoutes } from './routes/finance-transport-trips.ts'
import { registerFinanceTransportDocumentRoutes } from './routes/finance-transport-documents.ts'
import { registerFinanceClubSelectionRoutes } from './routes/finance-club-selection.ts'
import { registerFinanceMealMenuRoutes } from './routes/finance-meal-menus.ts'
import { registerFinanceInfirmaryRoutes } from './routes/finance-infirmary.ts'
import { registerFinanceInfirmaryScheduleRoutes } from './routes/finance-infirmary-schedule.ts'
import { registerFinanceEmergencySummaryRoutes } from './routes/finance-emergency-summaries.ts'
import { registerFinanceHealthAccessRoutes } from './routes/finance-health-access.ts'
import { registerFinanceTripDayRoutes } from './routes/finance-trip-day.ts'
import { registerFinanceHealthScreeningRoutes } from './routes/finance-health-screenings.ts'
import { registerFinanceTeacherFeedbackRoutes } from './routes/finance-teacher-feedback.ts'
import { registerFinanceSocialActivityRoutes } from './routes/finance-social-activities.ts'
import { registerFinanceEarlyDismissalRoutes } from './routes/finance-early-dismissals.ts'
import { registerFinanceTripReportRoutes } from './routes/finance-trip-reports.ts'
import { registerFinanceMealAllergyCheckRoutes } from './routes/finance-meal-allergy-checks.ts'
import { registerFinanceSchoolCalendarRoutes } from './routes/finance-school-calendar.ts'
import { registerFinanceMealSubscriptionRoutes } from './routes/finance-meal-subscriptions.ts'
import { registerFinanceLessonHourSuggestionRoutes } from './routes/finance-lesson-hour-suggestions.ts'
import { registerFinanceStaffSelfServiceRoutes } from './routes/finance-staff-self-service.ts'
import { registerFinanceHourlyLessonPayoutRoutes } from './routes/finance-hourly-lesson-payouts.ts'
// Onur: kayıt ve finans sonu
import { createFfmpegTranscoder, type AudioTranscoder } from './services/audio-transcoder.ts'
import { MAX_UPLOAD_BYTES } from './services/files.ts'
import type { Mailer } from './services/mailer.ts'
import type { FileScanRuntime, FileScanScheduler } from './services/file-scan.ts'
import { createFileScanner, type FileScanner } from './services/file-scanner.ts'
import type { MediaRuntime, MediaTranscodeScheduler } from './services/media-transcode.ts'
import { InlineStaffLinkScheduler, type StaffLinkRuntime } from './services/staff-password-links.ts'
import { createStorage } from './storage/create.ts'
import type { DiskStorage } from './storage/disk.ts'

// Şemada özel mesajı olmayan Zod hataları da Türkçe döner.
z.config(z.locales.tr())

export const API_VERSION = '0.1.0'

/** Sağlık ve acil bilgi içeriğinin alan adları (`healthProfileContentSchema`) ve şifreli paketi. */
const HEALTH_FIELDS = [
  'allergies',
  'chronicConditions',
  'medications',
  'supportNeeds',
  'emergencyInstructions',
  'contentCiphertext',
] as const

/**
 * Logda asla görünmemesi gereken alanlar (docs/muhendislik/kod-yazim.md §6,
 * guvenlik-kvkk.md §13). Yeni hassas alan aynı committe buraya eklenir.
 */
export const REDACTED_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'res.headers["set-cookie"]',
  'headers.authorization',
  'headers.cookie',
  'password',
  '*.password',
  'currentPassword',
  '*.currentPassword',
  'newPassword',
  '*.newPassword',
  'token',
  '*.token',
  '*.accessToken',
  '*.refreshToken',
  '*.idToken',
  'email',
  '*.email',
  // kvkk: K — aday veya velisinin telefonu ve 18 yaş altı adayın veli adı (DOM-KAY-003, -009).
  'phone',
  '*.phone',
  'guardianName',
  '*.guardianName',
  // kvkk: K — vazgeçen adayın tercih ettiği kurum, serbest metin (DOM-KAY-005).
  'lostToInstitution',
  '*.lostToInstitution',
  // kvkk: Ç — kesin kayıtta öğrencinin kimliği, kimlik numarası ve doğum tarihi (DOM-KAY-012).
  'identity',
  '*.identity',
  'identityNumber',
  '*.identityNumber',
  'nationalId',
  '*.nationalId',
  'birthDate',
  '*.birthDate',
  // kvkk: Ç — pilot aktarım ve e-Okul listesi dosyası (IST-007, IST-134): içerik hiçbir koşulda
  // loglanmaz.
  'fileBase64',
  '*.fileBase64',
  // Finans: dekont/havale referansı, iade IBAN'ı ve hesap sahibi, nakil okulu, iptal gerekçesi.
  'reference',
  '*.reference',
  'iban',
  '*.iban',
  'accountHolder',
  '*.accountHolder',
  'targetSchool',
  '*.targetSchool',
  'reversalReason',
  '*.reversalReason',
  // kvkk: Ç — kapatılmış günü yeniden açma gerekçesi (DOM-FIN-036); kapanış açıklaması `note`'tadır.
  'reopenReason',
  '*.reopenReason',
  // kvkk: Ç — banka ekstresi açıklaması, gönderen adı ve yoksayma gerekçesi (DOM-FIN-069).
  'statementDescription',
  '*.statementDescription',
  'counterpartyName',
  '*.counterpartyName',
  'ignoreReason',
  '*.ignoreReason',
  // kvkk: K — tedarikçinin vergi numarası (şahısta TCKN), yetkili iletişimi ve adresi
  // (DOM-FIN-070); IBAN yukarıda `iban`. Talep gerekçesi serbest metindir (DOM-FIN-071).
  'taxNumber',
  '*.taxNumber',
  // kvkk: K — bağış makbuzuna kopyalanan bağışçı adı ve kimlik numarası (DOM-FIN-097); bağışçı
  // kaydının kimlik numarası, iletişimi ve adresi `identityNumber`, `phone`, `email`, `address`.
  'donorName',
  '*.donorName',
  'donorIdentityNumber',
  '*.donorIdentityNumber',
  'contactName',
  '*.contactName',
  'contactPhone',
  '*.contactPhone',
  'contactEmail',
  '*.contactEmail',
  'address',
  '*.address',
  'justification',
  '*.justification',
  // kvkk: K — mezun belge talebinde talep edenin ve vekilin adı, teslim e-postası ve adresi,
  // hazırlayanın notu ve teslimde kimlik doğrulama notu (DOM-KAY-044); ret gerekçesi `reason`.
  'requesterName',
  '*.requesterName',
  'proxyName',
  '*.proxyName',
  'deliveryEmail',
  '*.deliveryEmail',
  'deliveryAddress',
  '*.deliveryAddress',
  'manualNote',
  '*.manualNote',
  'identityCheckNote',
  '*.identityCheckNote',
  // kvkk: K — mezun profilinin meslek, devam ettiği okul ve şehir alanları (DOM-KAY-049); güncel
  // iletişim `contactEmail`, `contactPhone` ile gizlenir.
  'occupation',
  '*.occupation',
  'currentSchool',
  '*.currentSchool',
  'city',
  '*.city',
  // kvkk: K — sözleşmenin imza yetkilisi ve ödeyici adı; ek protokol gerekçesi serbest metindir.
  'signatory',
  '*.signatory',
  'payerName',
  '*.payerName',
  // Ayrılışta iade kararı ve gerekçesi (K-12).
  'payerDecision',
  '*.payerDecision',
  'amendmentReason',
  '*.amendmentReason',
  'cancelReason',
  '*.cancelReason',
  // kvkk: K — gezi katılımında izni veren velinin adı (DOM-FIN-112, K-370).
  'grantorName',
  '*.grantorName',
  // kvkk: K — ziyaretçinin adı soyadı ve amaç açıklaması (DOM-FIN-141, K-478); telefonu `phone`.
  'visitorName',
  '*.visitorName',
  'purposeNote',
  '*.purposeNote',
  // kvkk: K — kayıp eşyayı teslim alanın adı ve bağış/imha gerekçesi (DOM-FIN-145, K-490);
  // gerekçe gövdede `reason` adıyla gelir.
  'recipientName',
  '*.recipientName',
  'disposalReason',
  '*.disposalReason',
  'consentGrantorName',
  '*.consentGrantorName',
  // kvkk: K — sözleşme satırının imza yetkilisi adı ve kesin kayıtta yeni velinin adı
  // (DOM-KAY-009); veli telefonu `*.phone` ile gizlenir.
  'signatoryName',
  '*.signatoryName',
  'guardian.name',
  '*.guardian.name',
  // Aday `interest` ve imza yetkilisi ucunun üst düzey `name` alanı yalnız istek gövdesinde gelir;
  // gövde loglanmadığından maske yok, genel `name` de başka kayıtların adıdır (ON-315, testte).
  // Paket uzatma ve kullanılan saat düzeltmesi (ON-300, DOM-DIL-051), ek protokol, tahsilat ters
  // kaydı ve gün sonu yeniden açma gövdesindeki gerekçe `reason` adıyla gelir: aşağıdaki
  // `reason`/`*.reason` gizler (finance-log-redaction.test.ts).
  // pino `*.x` yalnız ikinci düzeyi yakalar; üst düzey alan ayrıca yazılır. Daha derin yol
  // (ör. `a.b.note`) desenle yakalanmaz: kayıt verisi ve gövde loga hiç verilmez.
  // kvkk: Ç — izin/mazeret gerekçe kategorisi (DOM-ILT-053).
  'reasonCategory',
  '*.reasonCategory',
  // kvkk: Ç — randevu görüşme konusu ve red/iptal gerekçesi; gerekçe durum geçmişinde de
  // durur (DOM-ILT-100, DOM-ILT-102).
  'note',
  '*.note',
  'reason',
  '*.reason',
  'history[*].reason',
  '*.history[*].reason',
  // kvkk: Ç — ders iptali ve yedek görevlendirme gerekçesi (DOM-YTK-068).
  'cancelReason',
  '*.cancelReason',
  'substitutions',
  '*.substitutions',
  // kvkk: Ç — öğrenci sorusunun ilk yanıtı ve ek yanıtları (DOM-ILT-092). Soru başlığı ve metni
  // (`title`, `text`) başka koleksiyonlarla ortak adlardır; gövde zaten loglanmaz.
  'answer',
  '*.answer',
  'followUps',
  '*.followUps',
  // kvkk: K — aday kartı notları (ön büro görüşme notu, DOM-KAY-032). Not metni (`text`) başka
  // koleksiyonlarla ortak addır; aday kaydı loglanırsa `notes` dizisi bütünüyle gizlenir.
  'notes',
  '*.notes',
  // kvkk: Ç — öğretmenin ödev teslimine geri bildirimi (DOM-AKD-073); teslim metni `note`
  // yukarıda.
  'feedback',
  '*.feedback',
  // kvkk: Ç — seviye ve kur sonu kararının gerekçesi ile ret gerekçesi; çoğu zaman reşit olmayan
  // kursiyerin ölçme yorumudur (DOM-BEC-034, DOM-DIL-070; `cefr.ts` tabloları).
  'rationale',
  '*.rationale',
  'rejectionReason',
  '*.rejectionReason',
  // kvkk: K — gözlem planının erteleme gerekçesi (DOM-FIN-139); iptal gerekçesi ve not
  // yukarıdaki `cancelReason`, `note` ile gizlenir.
  'postponeReason',
  '*.postponeReason',
  // kvkk: K — toplu personel aktarımının CSV içeriği: ad ve e-posta satırları (IST-007).
  'csv',
  '*.csv',
  // kvkk: K — kurum başarı belgesinin doğrulama kodu, iptal gerekçesi ve MEBBİS belge numarası
  // (DOM-DIL-080, DOM-DIL-082); kod kimliksiz doğrulama yolunda da gizlenir (`req` aşağıda).
  'verificationCode',
  '*.verificationCode',
  'cancellationReason',
  '*.cancellationReason',
  'certificateNumber',
  '*.certificateNumber',
  // kvkk: K — gezi günü yoklamasında eksikle devam gerekçesi (DOM-FIN-154).
  'missingReason',
  '*.missingReason',
  // kvkk: K — yemek menüsünün geçmiş gün düzeltme gerekçesi (DOM-FIN-157, ON-149).
  'correctionReason',
  '*.correctionReason',
  // kvkk: K — gezi raporunun olay notu, fotoğraf açıklaması ve katılımcı değerlendirmesi yorumu
  // (DOM-FIN-158); özet ve kazanım metni gövdede gelir (gövde loglanmaz), iade gerekçesi `reason`.
  'incidentNote',
  '*.incidentNote',
  'outcomeNote',
  '*.outcomeNote',
  'caption',
  '*.caption',
  'comment',
  '*.comment',
  // kvkk: Ö — acil durum özetinin acil eylem metni (DOM-FIN-155, ON-165).
  'actionText',
  '*.actionText',
  'draftText',
  '*.draftText',
  'publishedText',
  '*.publishedText',
  'profileInstructions',
  '*.profileInstructions',
  // kvkk: K — erken çıkışta teslim alanın adı, kimliğinin son dört hanesi ve neden açıklaması
  // (DOM-FIN-161, ON-168); ret ve iptal gerekçesi `reason`, `rejectionReason`, `cancelReason` ile.
  'pickupName',
  '*.pickupName',
  'pickupIdLast4',
  '*.pickupIdLast4',
  'idLast4',
  '*.idLast4',
  'reasonNote',
  '*.reasonNote',
  'releasedToName',
  '*.releasedToName',
  // kvkk: Ç — "diğer" diyetin kısa açıklaması (DOM-FIN-164, ON-150); serbest metin.
  'dietNote',
  '*.dietNote',
  // kvkk: K — bursluluk sınavına girenin adı ve öneriden farklı program gerekçesi (DOM-FIN-168,
  // ON-137); serbest metin.
  'candidateName',
  '*.candidateName',
  'overrideReason',
  '*.overrideReason',
  // kvkk: K — bursluluk sınavı başvurusu (DOM-KAY-047, ON-136): öğrenci ve veli adı, veli telefonu
  // ve e-postası; `email`, `phone`, `guardianName` yukarıda.
  'studentName',
  '*.studentName',
  'guardianPhone',
  '*.guardianPhone',
  'guardianEmail',
  '*.guardianEmail',
  // kvkk: K/Ç — personel self-servisi değişiklik talebi (DOM-FIN-166, ON-189): acil durum kişileri,
  // önerilen değerler, ret gerekçesi ve maskeli IBAN; tam IBAN, adres ve telefon yukarıda `iban`,
  // `address`, `phone`, hesap sahibi `accountHolder`.
  'emergencyContacts',
  '*.emergencyContacts',
  'proposal',
  '*.proposal',
  'rejectionReason',
  '*.rejectionReason',
  'ibanMasked',
  '*.ibanMasked',
  // kvkk: Ö — öğrencinin sağlık ve acil bilgisi (IST-020, DOM-ILT-035) ve şifreli paketi.
  'allergies',
  '*.allergies',
  'chronicConditions',
  '*.chronicConditions',
  'medications',
  '*.medications',
  'supportNeeds',
  '*.supportNeeds',
  'emergencyInstructions',
  '*.emergencyInstructions',
  'contentCiphertext',
  '*.contentCiphertext',
  // Sağlık alanları iç içe nesnede de maskelenir (ör. `profile.content.allergies`,
  // `req.body.allergies`, `data.profile.content.allergies`).
  ...HEALTH_FIELDS.flatMap((field) => [`*.*.${field}`, `*.*.*.${field}`]),
  '*.cookie',
  '*.authorization',
]

/** Uygulama logunda IP'nin son okteti sıfırlanır (guvenlik-kvkk.md §13). */
export function maskIp(ip: string | undefined): string | undefined {
  if (!ip) return ip
  if (/^(\d{1,3}\.){3}\d{1,3}$/.test(ip)) return ip.replace(/\.\d{1,3}$/, '.0')
  const v4 = /^::ffff:((\d{1,3}\.){3})\d{1,3}$/i.exec(ip)
  if (v4) return `::ffff:${v4[1]}0`
  // IPv6: ilk dört grup (/64) korunur.
  const groups = ip.split(':')
  return groups.length > 4 ? `${groups.slice(0, 4).join(':')}::` : ip
}

/** Kimliksiz doğrulama yolundaki belge kodu loglanmaz (DOM-DIL-082). */
const CERTIFICATE_VERIFICATION_PATH = /^(\/api\/v1\/certificate-verifications\/)[^/]+/

function maskCertificateCode(url: string): string {
  return url.replace(CERTIFICATE_VERIFICATION_PATH, '$1[gizli]')
}

function loggerOptions(config: Config, stream?: NodeJS.WritableStream) {
  return {
    level: config.LOG_LEVEL,
    redact: { paths: REDACTED_PATHS, censor: '[gizli]' },
    serializers: {
      // Varsayılan serileştirici yerine: sorgu dizesi ve tam IP loglanmaz.
      req(request: FastifyRequest) {
        return {
          method: request.method,
          url: maskCertificateCode(request.url.split('?')[0] ?? ''),
          remoteAddress: maskIp(request.ip),
        }
      },
    },
    ...(stream ? { stream } : {}),
  }
}

/**
 * Hop sayısı `proxy-addr`'ın sayı davranışıyla aynı işleve çevrilir (Fastify tipleri sayıyı
 * kabul etmez): istemciye en yakın `hops` vekil güvenilir, `X-Forwarded-For`'un geri kalanı yok
 * sayılır.
 */
function trustProxyOption(value: Config['TRUST_PROXY']) {
  if (typeof value !== 'number') return value
  return (_address: string, hop: number) => hop < value
}

/** Saat kaynağı; testler sabit bir an verir. */
export type Clock = () => Date

declare module 'fastify' {
  interface FastifyInstance {
    auth: Auth
    db: Database
    config: Config
    clock: Clock
    /** Ses dönüştürücü ve dönüşüm kuyruğu; kuyruk açılınca `scheduler` değişir (`startJobs`). */
    media: MediaRuntime
    /** Dosya tarayıcısı ve tarama kuyruğu (`null`: tarama kapalı); kuyruk açılınca değişir. */
    fileScan: FileScanRuntime
    /** Personel davetinin parola bağlantıları; kuyruk açılınca `scheduler` değişir (`startJobs`). */
    staffLinks: StaffLinkRuntime
  }
}

export interface BuildAppOptions {
  config: Config
  db: Database
  clock?: Clock
  /** Dosya deposu; verilmezse ortamdan kurulur (`STORAGE_DRIVER`, `STORAGE_DIR`). */
  storage?: DiskStorage
  /** Testlerde log çıktısını yakalamak için. */
  logStream?: NodeJS.WritableStream
  /** Parola sıfırlama iletisi; verilmezse ortamın varsayılanı (testte bellek kutusu). */
  mailer?: Mailer
  /** Sıfırlama iletisi yanıttan sonra gönderilir (varsayılan `true`); `false` iletiyi bekler. */
  backgroundMail?: boolean
  /**
   * Ses dönüşümü (ADR 0003 karar 10). Verilmezse dönüştürücü ortamdaki `ffmpeg`/`ffprobe`'dur
   * (`FFMPEG_PATH`, `FFPROBE_PATH`) ve kuyruk açılana kadar dönüşüm süreç içinde çalışır.
   */
  media?: { transcoder?: AudioTranscoder; scheduler?: MediaTranscodeScheduler }
  /**
   * Dosya taraması (ADR 0003 karar 8). Verilmezse tarayıcı ortamdandır (`FILE_SCANNER`; testte
   * `off`); `scanner: null` taramayı kapatır. Tarayıcı varken kuyruk açılana kadar tarama süreç
   * içinde çalışır. Testte sahte tarayıcı buradan verilir.
   */
  fileScan?: { scanner?: FileScanner | null; scheduler?: FileScanScheduler }
}

export type App = FastifyInstance

/** Uygulama fabrikası: sunucu, testler ve OpenAPI üretimi aynısını kullanır. */
export async function buildApp(options: BuildAppOptions): Promise<App> {
  const { config, db } = options
  const clock = options.clock ?? (() => new Date())
  const base = publicUrl(config)

  const app: FastifyInstance = Fastify({
    logger: loggerOptions(config, options.logStream),
    trustProxy: trustProxyOption(config.TRUST_PROXY),
    genReqId: genRequestId,
    bodyLimit: 1024 * 1024,
  })
  if (config.fieldEncryptionKeyIsDevelopmentDefault && config.NODE_ENV !== 'test')
    app.log.warn(
      'FIELD_ENCRYPTION_KEY verilmedi: herkesçe bilinen geliştirme anahtarı kullanılıyor; gerçek veri için openssl rand -base64 32 ile anahtar üretin.',
    )
  app.setValidatorCompiler(validatorCompiler)
  app.setSerializerCompiler(serializerCompiler)

  const auth = createAuth(config, db, {
    log: app.log,
    ...(options.mailer ? { mailer: options.mailer } : {}),
    ...(options.backgroundMail === undefined ? {} : { background: options.backgroundMail }),
  })
  app.addHook('onClose', () => auth.flushBackground())
  app.decorate('auth', auth)
  app.decorate('db', db)
  app.decorate('config', config)
  app.decorate('clock', clock)
  const storage = options.storage ?? createStorage(config)
  const transcoder =
    options.media?.transcoder ??
    createFfmpegTranscoder({ ffmpegPath: config.FFMPEG_PATH, ffprobePath: config.FFPROBE_PATH })
  const scheduler =
    options.media?.scheduler ??
    inlineTranscodeScheduler({ db, storage, transcoder, log: app.log, clock })
  // Kuyruksuz dönüşümler kapanışta iptal edilir ve bitmeleri beklenir (veritabanı sonra kapanır).
  if (scheduler instanceof InlineTranscodeScheduler) app.addHook('onClose', () => scheduler.close())
  const media: MediaRuntime = { transcoder, scheduler }
  app.decorate('media', media)
  const scanner =
    options.fileScan?.scanner === undefined ? createFileScanner(config) : options.fileScan.scanner
  const scanScheduler =
    scanner === null
      ? null
      : (options.fileScan?.scheduler ??
        new InlineScanScheduler({ db, storage, scanner, log: app.log, clock }))
  // Kuyruksuz taramalar kapanışta iptal edilir; dosya `processing` kalır (açılışta yeniden).
  if (scanScheduler instanceof InlineScanScheduler)
    app.addHook('onClose', () => scanScheduler.close())
  const fileScan: FileScanRuntime = { scanner, scheduler: scanScheduler }
  app.decorate('fileScan', fileScan)

  // Kuyruksuz parola bağlantıları yanıttan sonra gider; kapanışta bitmeleri beklenir.
  const inlineLinks = new InlineStaffLinkScheduler({ db, auth, log: app.log })
  app.addHook('onClose', () => inlineLinks.close())
  const staffLinks: StaffLinkRuntime = { scheduler: inlineLinks, inline: inlineLinks }
  app.decorate('staffLinks', staffLinks)

  registerErrorHandler(app)
  registerRequestContext(app)

  await app.register(helmet)
  await app.register(cors, {
    origin: config.CORS_ORIGINS,
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'DELETE'],
    exposedHeaders: ['x-request-id', 'retry-after', 'idempotent-replayed'],
  })
  await app.register(cookie)
  await app.register(rateLimit, { global: true, max: 300, timeWindow: '1 minute' })
  // Dosya yükleme (ADR 0003 karar 2): gövde belleğe alınmaz, rota akışı depoya aktarır. Sınırlar
  // amaca göre rotada daraltılır; burada üst sınırdır.
  await app.register(multipart, {
    limits: { files: 1, fields: 2, parts: 3, fieldSize: 100, fileSize: MAX_UPLOAD_BYTES + 1 },
  })

  const docs = isDevelopmentLike(config)
  await app.register(swagger, {
    openapi: {
      openapi: '3.1.0',
      info: {
        title: 'Kampüs API',
        version: API_VERSION,
        description:
          'Kampüs okul–veli–öğrenci platformu API’si. Kimlik uçları (`/api/v1/auth/*`) Better Auth’undur ve bu belgede yer almaz.',
      },
      servers: [{ url: base }],
    },
    // Zorunlu `Idempotency-Key` belgede `required: true` görünür (`requireMarkedHeaders`).
    transform: (input) => requireMarkedHeaders(jsonSchemaTransform(input)),
    // `.meta({ id })` taşıyan şemalar `components.schemas` altında ortak tanım olur.
    transformObject: jsonSchemaTransformObject,
  })
  if (docs) {
    // Belge arayüzü yalnız açıkça geliştirme/test ortamında; kendi CSP başlığını kullanır.
    await app.register(swaggerUi, { routePrefix: '/api/docs', staticCSP: true })
    app.get('/api/v1/openapi.json', { schema: { hide: true } }, async () => app.swagger())
  }

  registerCsrfGuard(app, [...config.CORS_ORIGINS, new URL(base).origin])
  registerAuthenticate(app)
  registerModuleGuard(app)
  await registerBetterAuth(app, auth, base)
  // Rota kayıt sırası OpenAPI yol sırasıdır; platform uçları iki adımda, Onur bloğu arasında
  // (`routes/platform-routes.ts`). Bir kayıt fonksiyonu iki kaynakta bulunamaz.
  registerPlatformRoutes(app)
  // Onur: kayıt ve finans
  registerFeeTariffRoutes(app)
  registerFinanceContractRoutes(app)
  registerFinanceEOzelRoutes(app)
  registerFinanceDayClosingRoutes(app)
  registerFinanceExportRoutes(app)
  registerFinancePackageRoutes(app)
  registerFinanceReminderRoutes(app)
  registerFinanceRenewalRoutes(app)
  registerFinanceScholarshipRoutes(app)
  registerFinanceScholarshipOfferRoutes(app)
  registerScholarshipRevocationRoutes(app)
  registerFinanceScholarshipFundRoutes(app)
  registerFinanceFreeTuitionRoutes(app)
  registerFinanceReferralRoutes(app)
  registerPaymentRoutes(app)
  registerWithdrawalRoutes(app)
  registerProspectRoutes(app)
  registerEnrollmentImportRoutes(app)
  registerEnrollmentEokulImportRoutes(app)
  registerFinanceInstallmentImportRoutes(app)
  registerEnrollmentFunnelRoutes(app)
  registerProspectSeasonWatchRoutes(app)
  registerProspectCampaignRoutes(app)
  registerProspectOpenDayRoutes(app)
  registerProspectScholarshipExamRoutes(app)
  registerProspectReminderRoutes(app)
  registerProspectDocumentRoutes(app, storage)
  registerEnrollmentDocumentRoutes(app)
  registerEnrollmentCertificateRoutes(app)
  registerFinancePayerChildrenRoutes(app)
  registerFinanceCorporateRoutes(app)
  registerFinanceForecastRoutes(app)
  registerFinanceOpeningWatchRoutes(app)
  registerFinanceBudgetRoutes(app)
  registerFinanceBoardReportRoutes(app)
  registerFinanceBudgetActualsRoutes(app)
  registerFinanceCostReportRoutes(app)
  registerFinanceBankMatchingRoutes(app)
  registerFinanceSupplierRoutes(app)
  registerFinancePurchaseRequestRoutes(app)
  registerFinancePurchaseQuoteRoutes(app)
  registerFinancePurchaseOrderRoutes(app)
  registerFinancePurchaseReceiptRoutes(app)
  registerFinancePurchaseReportRoutes(app)
  registerFinanceSupplierLedgerRoutes(app)
  registerFinanceInventoryRoutes(app)
  registerFinanceFixedAssetRoutes(app)
  registerFinanceMaterialSetRoutes(app)
  registerFinanceStockCountRoutes(app)
  registerFinanceFixedAssetAssignmentRoutes(app)
  registerFinanceFixedAssetCountRoutes(app)
  registerFinanceChemicalRoutes(app)
  registerFinanceEventTicketRoutes(app)
  registerFinanceSupplyRequestRoutes(app)
  registerFinanceMaintenanceRequestRoutes(app)
  registerFinanceSeveranceRoutes(app)
  registerFinancePurchaseApprovalRoutes(app)
  registerFinanceMaintenancePlanRoutes(app)
  registerFinanceBudgetDraftRoutes(app)
  registerFinanceRefundInvoiceRoutes(app)
  registerFinancePayrollParameterRoutes(app)
  registerFinanceDonationRoutes(app)
  registerFinanceStakeholderRoutes(app)
  registerFinancePayRateRoutes(app)
  registerFinanceStaffLeaveRoutes(app)
  registerFinanceLeaveRequestRoutes(app)
  registerFinanceLeaveCalendarRoutes(app)
  registerFinancePaidActivityRoutes(app)
  registerEnrollmentAlumniDocumentRoutes(app)
  registerFinanceStaffDeductionRoutes(app)
  registerFinanceStaffCertificateRoutes(app)
  registerFinancePayrollExportRoutes(app)
  registerFinanceStaffCostRoutes(app)
  registerFinanceMedicalReportRoutes(app)
  registerFinancePayrollPeriodRoutes(app)
  registerFinanceSgkPreparationRoutes(app)
  registerFinanceWorkPermitRoutes(app)
  registerFinanceTripPlanRoutes(app)
  registerFinanceStaffDocumentRoutes(app, storage)
  registerFinancePayrollRunRoutes(app)
  registerFinancePayrollPayslipRoutes(app)
  registerFinanceHrReportRoutes(app)
  registerFinanceLessonHourApprovalRoutes(app)
  registerFinanceStaffSeparationRoutes(app)
  registerFinanceStaffRetentionRoutes(app)
  registerFinanceStaffOnboardingRoutes(app)
  registerFinancePerformanceRoutes(app)
  registerFinancePolicyAcknowledgementRoutes(app)
  registerFinanceStaffingPlanRoutes(app)
  registerFinanceProfessionalDevelopmentRoutes(app)
  registerFinanceSelfEvaluationRoutes(app)
  registerFinanceOrgChartRoutes(app)
  registerFinanceJobPostingRoutes(app)
  registerFinanceDepartmentMeetingRoutes(app)
  registerFinanceLessonObservationRoutes(app)
  registerFinanceObservationDebriefRoutes(app)
  registerFinanceStaffFeedbackRoutes(app)
  registerFinancePerformanceReportRoutes(app)
  registerFinanceTeacherMentorshipRoutes(app)
  registerFinancePersonnelFileRoutes(app)
  registerFinanceObservationPlanRoutes(app)
  registerFinanceVisitorRoutes(app)
  registerFinanceCandidateInterviewRoutes(app)
  registerFinanceStaffSurveyRoutes(app)
  registerFinanceIncidentRoutes(app)
  registerFinanceLostItemRoutes(app, storage)
  registerFinanceProfessionalDevelopmentHoursRoutes(app, storage)
  registerFinanceTransportRoutes(app)
  registerFinanceClubRoutes(app)
  registerFinanceTransportRosterRoutes(app)
  registerFinanceTransportTripRoutes(app)
  registerFinanceTransportDocumentRoutes(app, storage)
  registerFinanceClubSelectionRoutes(app)
  registerFinanceMealMenuRoutes(app)
  registerFinanceInfirmaryRoutes(app)
  registerFinanceInfirmaryScheduleRoutes(app)
  registerFinanceEmergencySummaryRoutes(app)
  registerFinanceHealthAccessRoutes(app)
  registerFinanceTripDayRoutes(app)
  registerFinanceHealthScreeningRoutes(app)
  registerFinanceTeacherFeedbackRoutes(app)
  registerFinanceSocialActivityRoutes(app)
  registerFinanceEarlyDismissalRoutes(app)
  registerFinanceTripReportRoutes(app, storage)
  registerFinanceMealAllergyCheckRoutes(app)
  registerFinanceSchoolCalendarRoutes(app)
  registerFinanceMealSubscriptionRoutes(app)
  registerFinanceLessonHourSuggestionRoutes(app)
  registerFinanceStaffSelfServiceRoutes(app, storage)
  registerFinanceHourlyLessonPayoutRoutes(app)
  registerEnrollmentAlumniProfileRoutes(app)
  registerEnrollmentAlumniDirectoryRoutes(app)
  // Onur: kayıt ve finans sonu
  registerPlatformLateRoutes(app, storage)

  return app
}
