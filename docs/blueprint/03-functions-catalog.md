# 03 — สารบัญฟังก์ชันและโมดูลระบบ (Functions & Modules Catalog)

เอกสารนี้สรุปโครงสร้างโมดูล Controllers, Services, Guards และ UI Components ที่มีอยู่จริงในโค้ดของ WorkSync (อัปเดตมาตรฐาน **v2.20.0**)

---

## 1. Backend Modules & Services (`api/src/`)

| โมดูล / ไฟล์ | หน้าที่หลัก (Responsibility) | Business Rules / Guards สำคัญ |
| :--- | :--- | :--- |
| `main.ts` | Bootstrap NestJS, Static `/uploads`, CORS Allowlist, Body Limit, Security Headers | CORS Allowlist (`CORS_ORIGINS`), JSON Body Cap `2MB`, Security Headers + `no-store` Auth, No Body/Secret Logging, บล็อก `.html/.svg/.js/.php` ใน `/uploads` |
| `common/ip.util.ts` | เก็บค่า `CIAM_FRAMEWORK_VERSION` (`2.20.0`) และสกัด Client/Origin IP | อ่าน `cf-connecting-ip` → `x-forwarded-for` (ตัวแรก) → `x-real-ip` → `socket`; Fallback `'127.0.0.1 (SYSTEM)'` |
| `common/event-taxonomy.util.ts` | แปลง Event เป็น Windows-Aligned Event ID (`4624`–`5603`), Severity และ Redact ความลับ | `resolveEventMetadata()`, `redactSecretsForLog()`, `toCefSeverity()` |
| `common/safe-fetch.util.ts` | ป้องกัน SSRF, Unsafe Consumption, HTML Injection และ Timing Attack | `validateOutboundUrl` (บล็อก `169.254.0.0/16`, `metadata.google.internal`, `fd00:ec2::254`, Embedded Credentials), `safeFetch` (`redirect: 'manual'`), `escapeHtml`, `constantTimeEqual` |
| `common/rate-limit.guard.ts` & `rate-limit.module.ts` | Sliding-Window Rate Limiter กลางแบบ `@RateLimit()` (Scope `ip` หรือ `user`) | คืน `429` + `Retry-After` และบันทึก `transaction_logs` เมื่อเกินกำหนดบน SSO, Refresh, AI Chat, Test Email/Telegram, Announce, Blueprint Export |
| `common/all-exceptions.filter.ts` | Global Exception Filter คุมการคืน Error HTTP 500 | บันทึก Stack Trace เฉพาะฝั่ง Server และซ่อนรายละเอียด DB/Stack จาก Response 500 |
| `auth/roles.guard.ts` & `jwt-auth.guard.ts` | ตรวจ Role-Based Access และบังคับ `AUDITOR` Read-Only ระดับ Global | ปฏิเสธ `AUDITOR` ด้วย `403` บนทุกคำขอ Mutating (`POST/PUT/PATCH/DELETE` ยกเว้น `/auth/logout` & `/auth/session/ping`) |
| `auth/auth.controller.ts` & `auth.service.ts` | Login (Local / AD / PIN), Refresh, Change Password, Ping, Logout | ตรวจ 90 วัน, แนบ `auth_provider` ใน JWT, ตรวจ Signature ใน `/auth/logout`, บล็อก `ADMIN` ใช้ PIN + Lockout 5 ครั้ง/15 นาที, ลบ Hardcoded `AD_SECRET_KEY` |
| `auth/bot-defense.service.ts` | ระบบป้องกันบอท 3 ชั้น (Rate Limit, Honeypot, Server-Signed HMAC Challenge) | 10 req/60s (ยกเว้น Corporate Whitelist), Honeypot (`corporate_fax`, `security_honey`), HMAC Delta ≥ 350ms (`timingSafeEqual`) |
| `auth/ciam-sso.controller.ts` & `ciam-sso.service.ts` | OIDC PKCE S256 Authorize URL (`prompt=login`), Callback, Break-Glass | RateLimit `authorize-url`, `safeFetch` แลก Token/JWKS, ตรวจ RS256 JWKS (`iss`, `aud`, `exp`), Break-Glass `503`, Inactive `403`, Least Privilege `Role.USER` |
| `auth/jwt.strategy.ts` & `session-activity.service.ts` | ตรวจสอบ JWT, จัดการ Dual-Timer Session และบังคับ Idle Timeout | ส่ง Header `X-Session-Expired: idle_timeout` และบันทึก `TO-01` เมื่อไม่มีการใช้งานเกิน `ciam_idle_timeout_minutes` |
| `auth/password-policy.ts` | ตรวจสอบความซับซ้อนรหัสผ่าน 6 ข้อ และคำนวณวันหมดอายุ 90 วัน | ความยาว 8–16 ตัวอักษร, `A-Z`, `a-z`, `0-9`, อักขระพิเศษ, ห้ามมี Username ปะปน |
| `directory/ciam-m2m.guard.ts` & `directory.service.ts` | ช่องทาง M2M Group C ให้ Central IAM ดึงบัญชี, Provision และ Offboard | ตรวจ `X-Management-API-Key` ด้วย `constantTimeEqual`, Origin IP Whitelist, `X-Request-Timestamp` (±300s), ป้องกันบัญชีฉุกเฉิน (`admin` ฯลฯ) |
| `settings/settings.controller.ts` & `settings.service.ts` | จัดการ Dynamic Config (`central_iam`, `email`, `ciam_app_code`, `ciam_log_shipping_enabled`) พร้อม In-Memory Cache | Masking Secrets, `validateOutboundUrl` บน URL ที่บันทึก/ทดสอบ, `safeFetch` ทดสอบ OIDC/JWKS, RateLimit SMTP Test, Invalidates Log Shipper Cache |
| `ai/ai.controller.ts` & `ai.service.ts` | WorkSync Copilot (Multi-Provider + Fallback) | Strict Read-Only 100%, RateLimit 15/min/user, SSRF URL Guard, Data Minimization (`GET /api/ai/status` คืน `{ enabled }` เท่านั้น) |
| `blueprint/blueprint.controller.ts` & `blueprint.service.ts` | อ่านและส่งออกเอกสารพิมพ์เขียวระบบจาก `docs/blueprint/*.md` | Admin/Auditor-Only RBAC (`403` สำหรับ User), RateLimit Export, บันทึก Audit Log พร้อม Client IP (`5105` / `5602`) |
| `transaction-logs/transaction-logs.service.ts` & `transaction-logs.controller.ts` | ศูนย์บันทึก ISO 27001 Security Audit Trail, Multi-Filter Query & Export (`CSV`/`JSON ECS 8.11`/`CEF`) | บังคับ `ipAddress`, Event ID/Severity, Secret Redaction, `GET /api/v1/audit-logs` & `/export` (Admin/Auditor-Only + RateLimit) |
| `transaction-logs/ciam-log-shipper.service.ts` | ส่ง Security Audit Logs ไปยัง Central IAM (`/api/v1/logs/ingest`) แบบ Non-blocking | Micro-Batch (`2.5s`/50 items, cap 100/req), Queue cap `500`, Circuit Breaker (5 fail → 60s), `safeFetch` (`timeoutMs: 2500`, `redirect: 'manual'`), ไม่ Inject `SettingsService` |
| `tasks/tasks.controller.ts` & `tasks.service.ts` | บริหารภารกิจ, Subtasks, Likes, Reads, File Upload และ Real-Time SSE Stream | SSE Protected (`JwtAuthGuard`), Pagination Cap `<= 100`, Upload Ownership + Safe Extension Filter, HTML Escape ใน Telegram |
| `comments/comments.controller.ts` & `comments.service.ts` | ความคิดเห็นภารกิจ & `@Mention` | `JwtAuthGuard` ทุก Route, Derive Author จาก `req.user` (ห้าม Spoof), Ownership/Admin Check ตอน Delete, Pagination Cap `<= 100`, HTML Escape |
| `users/users.controller.ts` & `users.service.ts` | จัดการผู้ใช้, โปรไฟล์, Avatar, Broadcast Announce | `JwtAuthGuard` บน `GET /users` + Pagination Cap `<= 100`, Anti-Mass Assignment Allowlist ใน `PATCH`, บล็อก PIN สำหรับ `ADMIN`, RateLimit Announce + HTML Escape |
| `login-logs/`, `notifications/`, `email/`, `telegram/` | ประวัติ Login, แจ้งเตือน In-App, Daily Email Digest, Telegram Bot | Login Logs อนุญาต `ADMIN`/`AUDITOR` + Pagination Cap `<= 100`; Email & Telegram ใช้ `escapeHtml` และ `safeFetch` + RateLimit Test |

---

## 2. Frontend Pages & Components (`web/src/`)

| เส้นทาง / คอมโพเนนต์ | หน้าที่หลัก |
| :--- | :--- |
| `next.config.js` | Rewrites (`/api/items/*`, `/api/notifications/*`, `/api/ai/*`, `/api/system/*`), Security Headers และไม่ส่ง Secret Env ลง Client Bundle |
| `app/login/page.tsx` | Responsive Login UI, PIN 6 หลัก (บันทึก `app_auth_provider='local'` + `app_launch_origin='direct'`), Honeypot + HMAC Challenge, `autoComplete` |
| `app/auth/start/page.tsx` | RFC 9700 Seamless SSO Bounce Endpoint (อ่าน `?launch=portal` บันทึก `app_pending_launch_origin`, รองรับ `prompt=login`) |
| `app/auth/callback/page.tsx` | รับ OAuth Callback พร้อม `useRef` StrictMode Guard และบันทึก `app_auth_provider='sso'` + `app_launch_origin` (`portal`/`direct`) |
| `app/admin/settings/page.tsx` | หน้าผู้ดูแลระบบ (`ADMIN` เท่านั้น) สำหรับตั้งค่า Central IAM, Log Shipping, Idle Timeout, Break-Glass, AI Copilot, SMTP, Audit Explorer และ System Blueprint |
| `app/audit-logs/page.tsx` | หน้า Security Audit Log Explorer & Blueprint แยกเฉพาะสำหรับ `ADMIN` และ `AUDITOR` (Read-Only; ซ่อนเมนู Settings/Users/Announce จาก `AUDITOR` 100%) |
| `components/AuditLogExplorer.tsx` | ตาราง Audit Log แบบคลิกขยายแถว (Expandable Drawer), Multi-Filter (Event ID/Category/Severity/Status/Date/Search) และปุ่ม Export `CSV`/`JSON (ECS)`/`CEF` |
| `app/admin/users/page.tsx` | หน้าจัดการผู้ใช้ รองรับกำหนดสิทธิ์ `USER`, `AUDITOR` (Read-Only), `ADMIN` |
| `app/page.tsx` | หน้าหลัก Dashboard, Command Palette, Live Sync SSE (`/api/items/tasks/stream`), Profile, ซ่อนปุ่มตั้งค่า PIN จากบัญชี Admin |
| `components/SessionSecurityGuard.tsx` | ดักจับ Activity ข้ามแท็บ, แสดง Countdown Warning Modal, ปุ่มขยายเวลา (`pingSession`), Coordinated Logout และบังคับ Modal เปลี่ยนรหัส 90 วัน |
| `components/ForcedPasswordChangeModal.tsx` | Modal เปลี่ยนรหัสผ่านแบบ Real-Time Checklist 6 ข้อ |
| `components/WorkSyncCopilotWidget.tsx` | Floating AI Chat Widget (เช็ก `/api/ai/status` และซ่อน 100% เมื่อปิดสวิตช์) |
| `components/SystemBlueprintViewer.tsx` | หน้าแสดงเอกสาร `docs/blueprint/*.md` พร้อมสารบัญ, ค้นหา, Mermaid Renderer, Export `.md` และ Print/PDF |
| `lib/auth.ts` & `lib/api.ts` | Positive-Check Entry-Origin-Aware `logout()`/`logoutIdleTimeout()`, Global 401 Interceptor, Auto-Paging (`limit=100`), Canvas Image Compression |
