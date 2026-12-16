# NEX-GOV-003 — ثبت خط مبنای اجرایی NEXIRA

**شناسه:** NEX-GOV-003  
**نسخه:** 1.0  
**وضعیت:** ثبت اولیه — مرحله صفر  
**تاریخ ثبت:** 2026-12-16  
**مسیر:** `docs/NEX-GOV-003-baseline-record.md`  
**پروتکل حاکم:** [NEX-GOV-002 — پروتکل نهایی تعیین تکلیف و بستن شکاف‌ها](./NEX-GOV-002-gap-closure-protocol.md)

---

## 1. دامنه و اعتبار این ثبت

این سند خروجی اولیه مرحله صفر NEX-GOV-002 است. اطلاعات زیر از وضعیت واقعی GitHub مخزن، Workflow، Jobها، لاگ‌ها و Artifactها در تاریخ ثبت استخراج شده‌اند.

این ثبت، ممیزی کامل محصول یا تأیید آمادگی انتشار نیست. مواردی که هنوز بررسی نشده‌اند، «نامشخص/در انتظار بررسی» محسوب می‌شوند و نباید سالم یا معیوب فرض شوند.

## 2. خط مبنای مخزن

| مورد | مقدار ثبت‌شده |
|---|---|
| مخزن | `iniya-studio/App-Nexira-` |
| شاخه مرجع | `main` |
| آخرین SHA شاخه main هنگام شروع ثبت | `2affbc54595bf61a0739089ace55e3b93838af55` |
| عنوان آخرین commit هنگام شروع ثبت | `docs(governance): define final gap-closure protocol` |
| commit فنی برنامه مبنای آخرین Workflow بررسی‌شده | `0de30231928419b0774be0b38f749bf02b911644` |
| commit قبلی حذف مسیرهای Offline | `9bf7ca998f07fc22ba29e40852e88d61276ffa1b` |
| سیاست شاخه | فقط `main`؛ ایجاد شاخه جدید فقط با تأیید صریح مالک محصول |

**تفکیک مهم:** commit شماره `2affbc5` فقط سند حاکمیتی NEX-GOV-002 را اضافه کرده است. آخرین commit فنی برنامه در زمان این ثبت `0de3023` است. این دو نباید با یکدیگر اشتباه شوند.

## 3. خط مبنای GitHub Actions

| فیلد | مقدار |
|---|---|
| Workflow | `NEXIRA Android APK` |
| GitHub Actions Run number | `1066` |
| Run ID | `49772549794` |
| Commit متصل به Run | `0de30231928419b0774be0b38f749bf02b911644` |
| نتیجه کلی Run | **failure** |
| لینک | https://github.com/iniya-studio/App-Nexira-/actions/runs/49772549794 |

### 3.1 Job ساخت APK

**نتیجه: موفق**

- نصب وابستگی‌ها موفق.
- اجرای تست‌های Frontend و Match Engine موفق.
- آماده‌سازی کلید امضای Debug موفق.
- ساخت Web و Android موفق.
- اعتبارسنجی وجود APK موفق.
- بارگذاری Artifact موفق.

### 3.2 Job آزمون Android Keystore

**نتیجه: ناموفق — آزمون رمزنگاری هنوز اثبات نشده است.**

- مراحل Checkout، نصب Node و Java، آماده‌سازی Android SDK، نصب وابستگی‌ها و Sync دارایی‌های Web موفق شدند.
- در مرحله اجرای Instrumentation، Emulator با شناسه `emulator-5554` در دسترس قرار نگرفت.
- لاگ نهایی خطای `Timeout waiting for emulator to boot` را ثبت کرده است.
- خطا پیش از اثبات اجرای تست Instrumentation رخ داده است.
- در این Run هیچ مدرکی برای موفق یا ناموفق بودن منطق رمزنگاری Android Keystore به دست نیامده است.
- Artifact تشخیصی مورد انتظار نیز به دلیل پیدا نشدن فایل‌های خروجی بارگذاری نشد.

**طبقه‌بندی اولیه:** مانع محیط آزمون/راه‌اندازی Emulator؛ نه نقص اثبات‌شده در پیاده‌سازی رمزنگاری. این مورد باید در دفتر شکاف‌ها با معیار پذیرش «اجرای واقعی تست Instrumentation و مشاهده نتیجه موفق تست» ثبت شود.


### 3.3 Backend CI

**نتیجه: موفق**

| فیلد | مقدار |
|---|---|
| Workflow | `Backend CI` |
| Run #1190 | `49773089528` |
| Commit | `0de30231928419b0774be0b38f749bf02b911644` |
| نتیجه | **success** |
| لینک | https://github.com/iniya-studio/App-Nexira-/actions/runs/49773089528 |

تمام مراحل کیفیت بک‌اند موفق شدند: Prisma format/validation/client generation، اعمال Migrationها روی PostgreSQL 16، NestJS production build، تست‌های واحد و یکپارچه PostgreSQL، ESLint، اعتبارسنجی staging Compose و ساخت staging Docker image.

شمارش مستقیم لاگ Jest:

- فایل‌های spec اجراشده: **63 از 63 موفق**
- تست‌ها: **428 از 428 موفق**
- تست ناموفق: **0**

پس از ثبت Baseline Record، اجرای مستنداتی Backend CI شماره #1192 نیز روی commit `ce65ecc3aa3f62efd899321f7d06282af4f0e3f2` با نتیجه success کامل شد: 63 فایل spec و 428 تست موفق، به‌همراه تمام مراحل کیفیت و ساخت Image. این commit فقط سند Baseline Record را اضافه کرد و کد برنامه را تغییر نداد.

**تفسیر:** Backend CI شماره #1190 روی همان commit فنی `0de3023` موفق است. Backend CI شماره #1192 نیز اجرای مستنداتی موفق روی کد بدون تغییر است. این نتایج، شکست جداگانه Android Instrumentation در Run #1066 را رفع یا جایگزین نمی‌کنند.

## 4. شواهد تست‌های خودکار

از لاگ Job ساخت APK:

| شاخص | نتیجه |
|---|---:|
| تست‌های اجراشده Node.js | 208 |
| موفق | 208 |
| ناموفق | 0 |
| لغوشده | 0 |
| ردشده (skipped) | 0 |

این نتیجه فقط مجموعه تست‌هایی را پوشش می‌دهد که با دستور `npm test` اجرا شده‌اند. آن را نباید معادل پوشش کامل بک‌اند، آزمون انتها‌به‌انتها با سرویس واقعی یا Instrumentation اندروید دانست.

## 5. خط مبنای APK و Artifact

| فیلد | مقدار |
|---|---|
| نام Artifact | `NEXIRA-Android-debug` |
| Artifact ID | `16986293192` |
| اندازه Artifact | `41,551,631 bytes` (حدود 41.55 MB) |
| تاریخ ایجاد | `2026-12-16T10:15:34Z` |
| تاریخ انقضا | `2026-12-30T10:15:33Z` |
| SHA-256 بسته Artifact | `eb6551b85e3026616b27f55d46c4e91373cb74da626b1eb1e5b3a1367b51e868` |
| لینک دانلود Artifact | https://github.com/iniya-studio/App-Nexira-/actions/runs/49772549794/artifacts/16986293192 |

**محدودیت شواهد:** SHA-256 بالا متعلق به بسته Artifact بارگذاری‌شده است؛ در این ثبت به‌عنوان هش مستقل فایل APK معرفی نمی‌شود. هش خود APK هنوز جداگانه ثبت نشده است.

## 6. وضعیت پیکربندی Backend در Build

لاگ Workflow نشان می‌دهد متغیر `API_BASE_URL` در زمان ساخت خالی بوده است. Workflow هشدار داده که این APK برای آزمون UI قابل استفاده است، اما قابلیت‌های وابسته به سرور از جمله حساب کاربری، پروفایل، Matchmaking و Quick Battle تا زمان استقرار Backend و تنظیم HTTPS API origin در دسترس عملیاتی نخواهند بود.

**طبقه‌بندی اولیه:** وابستگی عملیاتی بیرونی/پیکربندی محیط. خالی بودن این متغیر به‌تنهایی اثبات نمی‌کند که کد Backend ناقص است؛ معماری، پیاده‌سازی و تست‌های مستقل Backend باید جداگانه بررسی شوند.

## 7. مستندات موجود شناسایی‌شده برای مرحله تجمیع

فهرست زیر از ساختار پوشه `docs` در `main` استخراج شده و صرفاً ورودی مرحله اول است؛ محتوای همه این اسناد هنوز در این مرحله بازبینی و تطبیق داده نشده است.

### حاکمیت و محصول
- `docs/NEX-GOV-001-foundational-principles.md`
- `docs/NEX-GOV-002-gap-closure-protocol.md`
- `docs/NEXIRA-PRODUCT-DELIVERY-DEPENDENCIES.md)

### هویت، حساب و نشست
- `docs/NEX-BE-002-identity-access-contracts.md`
- `docs/NEX-BE-003-phase1-guest-session-foundation.md`
- `docs/NEX-BE-004-phase2-registered-authentication.md`
- `docs/NEX-BE-005-email-verification-delivery.md`
- `docs/NEX-BE-011-password-recovery-credential-lifecycle.md`
- `docs/NEX-BE-012-guest-conversion-recovery-contract.md`
- `docs/NEX-FE-002-profile-account-contract.md`
- `docs/NEX-FE-003-account-ui-android-acceptance.md)

### معماری، عملیات، بین‌المللی‌سازی و UI/UX
- `docs/architecture/NEX-FE-001-frontend-backend-integration-contract.md`
- `docs/architecture/NEX-QDB-001-offline-question-bank-architecture.md`
- `docs/architecture/NEX-V2-001-AI-Companion-Architecture.md`
- `docs/architecture/NEX-V2-002-Character-Appearance-System-Architecture.md`
- `docs/operations/NEX-BE-003-Distributed-Rate-Limiting-Hardening.md`
- `docs/LOCALIZATION_GLOBALIZATION_AUDIT.md`
- `docs/NEX-L10N-ADR-001-CROSS-LOCALE-1V1.md`
- `docs/uiux/nexira-design-system-v1.md`
- `docs/uiux/phase-01-home-screen.md`
- `docs/uiux/uiux-audit-v1.md`

**نکته برای مرحله اول:** سند معماری بانک آفلاین در فهرست موجود است، درحالی‌که commit `9bf7ca9` مسیرهای Offline را حذف کرده است. باید در مرحله تجمیع بررسی شود که سند مزبور تاریخی/منسوخ است یا هنوز بخشی از معماری فعال را توصیف می‌کند؛ صرف وجود فایل به معنی فعال بودن قابلیت نیست.

## 8. مواردی که هنوز در مرحله صفر اثبات نشده‌اند

موارد زیر در این ثبت عمداً نامشخص باقی می‌مانند تا در مرحله اول با بررسی مستقیم کد، مستندات و تست‌ها تعیین تکلیف شوند:

- وضعیت جامع صحت منطق مسابقه و نتایج در سمت سرور
- وضعیت فعلی همه مسیرهای 1v1، 1vAI و Quick Battle پس از تغییرات اخیر
- وضعیت کامل Backend، پایگاه داده، مهاجرت‌ها و امکان استقرار
- پوشش آزمون‌های یکپارچه، قراردادی و انتها‌به‌انتها
- وضعیت نصب و اجرای APK روی دستگاه Android واقعی در همین خط مبنا
- هش مستقل APK و جزئیات امضای آن
- تکمیل امنیت، مدیریت خطا، بازیابی، محدودسازی نرخ و پایداری
- تعیین اعتبار و وضعیت جاری همه یافته‌های ممیزی‌های قبلی

## 9. نتیجه مرحله صفر

مرحله صفر فقط به‌صورت **جزئی و مبتنی بر شواهد CI** تکمیل شده است. خط مبنای مخزن، Run، تست‌های Node.js، Artifact و دو مانع قابل مشاهده ثبت شده‌اند.

دو مورد مشخص برای ورود به دفتر شکاف‌ها در مرحله اول:

1. **Android Keystore Instrumentation:** Emulator بوت نشده؛ اجرای واقعی تست و صحت رمزنگاری هنوز تأیید نشده است.
2. **Backend API origin در Build:** `API_BASE_URL` خالی است؛ قابلیت‌های سرورمحور در این APK عملیاتی نیستند تا Backend مستقر و آدرس HTTPS پیکربندی شود.

این دو مورد فعلاً شناسه GAP نهایی دریافت نمی‌کنند؛ شناسه‌ها در دفتر واحد مرحله اول تخصیص می‌یابند تا از ایجاد رکوردهای موازی یا تکراری جلوگیری شود.

**گام بعدی طبق NEX-GOV-002:** مرحله اول — تجمیع ممیزی‌ها، بررسی اسناد و یافته‌های قبلی و ساخت Single Gap Register. تا آن زمان، تغییر کد صرفاً برای رفع مانع CI انجام نمی‌شود مگر آنکه یک نقص مستقل و اثبات‌شده نیازمند اقدام فوری باشد.
