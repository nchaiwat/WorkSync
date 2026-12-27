# WorkSync — Handover & Continuation Guide (HANDOFF.md)
**อัปเดตล่าสุด:** 27 ธันวาคม 2026  
**สถานะโปรเจกต์:** Production Ready / Central IAM Enterprise Integration Specification v2.20.0 Full Compliance  
**Git Branch:** `main` (Synced with `origin/main` — Base Commit `e65545a`)

---

## 📌 1. ภาพรวมโปรเจกต์ (Project Overview)

**WorkSync** คือระบบบริหารจัดการภารกิจและติดตามงาน (Task Tracking & Enterprise Collaboration Platform) แบบ Real-time ที่พัฒนาขึ้นเพื่อตอบโจทย์การทำงานในองค์กร Window Asia รองรับการใช้งานเต็มรูปแบบทั้งบน **Desktop Web** และ **Mobile PWA (Progressive Web App)** 

ระบบเชื่อมต่อกับระบบยืนยันตัวตนกลาง **Window Asia Central IAM (Mode A: Cloud Two-Way)** อย่างสมบูรณ์แบบตามข้อกำหนดมาตรฐานกลาง **v2.20.0** ผ่าน OAuth 2.0 (PKCE S256) และ RS256 JWKS มีระบบกู้คืนฉุกเฉิน (Break-Glass Mode), ระบบป้องกันบอท 3 ชั้นพร้อม Server-Signed HMAC Challenge (`GET /api/v1/auth/login-challenge`), ระบบหมุนเวียนรหัสผ่านท้องถิ่น 90 วัน, ระบบจัดการเซสชันและออกจากระบบตามต้นทาง (**Entry-Origin-Aware Logout & Strict Local Logout Isolation** + Dual-Timer Idle Timeout + `prompt=login`), มาตรการความปลอดภัย **OWASP API Security Top 10 (2023)** ครบทั้ง 10 ข้อ, **Strict Admin-Only Settings & `AUDITOR` Read-Only Isolation** (`/audit-logs`), **Windows-Aligned Numeric Event IDs** (`4624`–`5603`) พร้อม **Severity**, การส่ง Audit Logs แบบ Non-blocking Micro-Batch ไปยัง Central IAM (`POST /api/v1/logs/ingest` + Circuit Breaker), **Expandable Audit Log Explorer & Multi-Format Export** (`CSV`, `JSON ECS 8.11`, `CEF`), เอกสารพิมพ์เขียวระบบในแอป (**System Blueprint Docs-as-Code**), การบังคับบันทึก **Client IP Address** ใน `transaction_logs` ทุกเหตุการณ์, ผู้ช่วยอัจฉริยะ **WorkSync Copilot (In-App AI)** แบบ Multi-Provider และระบบสรุปงานประจำวันผ่านอีเมล (Daily Email Digest)

### 🛠️ เทคโนโลยีหลักในระบบ (Tech Stack)
- **Backend API:** NestJS 10/11 (TypeScript), Prisma ORM v5.22.0
- **Database:** PostgreSQL 16
- **Frontend:** Next.js 14 (App Router, React 18, TypeScript, Tailwind CSS, Recharts, SheetJS `xlsx`, `react-markdown`, `remark-gfm`, `mermaid`)
- **Real-Time Engine:** Server-Sent Events (SSE) Stream + Visibility-Aware Window Focus Sync
- **Email Engine:** Nodemailer + SMTP Config (Zero `.env` Dynamic Settings ผ่านฐานข้อมูล)
- **Audio & Visual FX:** Web Audio API Sound Synthesizer + HTML5 Canvas Confetti (Zero External Audio Assets)
- **Authentication & Security:**
  - Window Asia Central IAM (OIDC / OAuth 2.0 PKCE + RS256 JWKS, Framework Handshake `2.20.0`)
  - รองรับทั้ง **SP-Initiated SSO** และ **IdP-Initiated Portal Launch** (RFC 9700 Compliant Bounce via `/auth/start`) พร้อมบังคับ `prompt=login&reason=idle_timeout` หลังเซสชันหมดอายุ
  - Dual-Timer Session Security + Coordinated SSO Logout (Hard Limit `ciam_session_ttl_minutes` + Sliding Idle Timeout `ciam_idle_timeout_minutes` + Warning Countdown `ciam_idle_warning_seconds` + เคลียร์ Session กลางที่ `${ciam_base_url}/api/v1/oauth/logout`)
  - Local Database Credentials (JWT) พร้อม 90-Day Forced Password Rotation & Global Guard
  - 3-Layer In-App Bot Defense (Rate Limiter 10 req/min + Honeypot Decoy + Clock-Skew-Proof Server-Signed HMAC Timing Challenge & Password Manager `autoComplete`)
  - System Blueprint Docs-as-Code (`docs/blueprint/*.md` + Admin API `GET /api/v1/system/blueprint` & `/export` + Mermaid Viewer)
  - Active Directory Gateway (Fallback สำหรับ Break-Glass Mode)
  - 6-Digit PIN Code สำหรับ Quick Authentication บน Mobile (เฉพาะ Non-Admin + Account Lockout 5 ครั้ง / 15 นาที + Audit IP)
  - Mandatory Audit Trail Client IP Logging (`transaction_logs.ip_address`), Windows-Aligned Event IDs (`4624`–`5603`) & Centralized Non-blocking CIAM Log Ingestion (`POST /api/v1/logs/ingest`)
  - Strict Admin-Only Settings Visibility & `AUDITOR` Read-Only Isolation (`/audit-logs` + Expandable Drawer + `CSV` / `JSON ECS 8.11` / `CEF` Export)
- **AI Engine:** WorkSync Copilot Module (Strict Read-Only 100%, Zero-Training Headers + `store: false`, Multi-Provider: `google`, `openai`, `anthropic`, `ollama`, `custom` + Local Rule-based Intelligence Fallback)
- **Notifications:** In-App Notification Center, `@Mention` System, Telegram Bot API
- **Infrastructure:** Docker & Docker Compose, Traefik Reverse Proxy (บน Hostinger VPS)

---

## 🏗️ 2. สถาปัตยกรรมระบบและเน็ตเวิร์ก (Architecture & Constraints)

### ☁️ Production บน VPS (Hostinger)
```
[User Browser]
       │ HTTPS (:443)
       ▼
[Traefik Proxy] (Hostinger จัดการ ครอบพอร์ต 80 และ 443 ทั้งหมด)
       │ HTTP (:3000) ผ่าน labels: Host(`worksync.windowasia.com`)
       ▼
[worksync-nextjs :3000]  (อยู่บน worksync-network + root_default)
       │ Next.js Rewrites Proxy → http://worksync-api:4000
       ▼
[worksync-api :4000]     (อยู่บน worksync-network เท่านั้น)
       │ Prisma ORM (:5432)
       ▼
[worksync-postgres :5432] (อยู่บน worksync-network เท่านั้น)
```

### 🚨 กฎเหล็กข้อห้ามเรื่อง Network & Ports บน VPS (ตาม AGENTS.md):
1. **ห้ามแมปพอร์ต 80, 443 หรือ 5432 ใน `docker-compose.yml` หลัก** เพราะจะชนกับ Traefik และ PostgreSQL ของ Hostinger
2. ในเน็ตเวิร์ก `root_default` มีคอนเทนเนอร์ชื่อ `api` และ `postgres` ของ Hostinger รันอยู่แล้ว **ห้าม** ใช้ Hostname สั้นว่า `http://api:4000` เด็ดขาด **ต้องใช้ชื่อ `http://worksync-api:4000` เสมอ!**
3. **หลัง Rebuild API Container ต้อง Restart `nextjs-app` เสมอ** เพื่อล้าง DNS Cache เก่าใน Next.js Connection Pool ป้องกันปัญหา `ECONNREFUSED`
4. **ห้ามลบ ทำลาย หรือรีเซ็ตข้อมูลใน Database โดยเด็ดขาด** การปรับโครงสร้างต้องใช้ `npx prisma db push` เท่านั้น ห้ามใช้ `migrate reset` หรือ `down -v`

### 💻 Local Development
- Next.js ถูกแมปพอร์ต **`80:3000`** ผ่านไฟล์ `docker-compose.override.yml` เพื่อให้เปิดทดสอบด้วย `http://localhost` โดยตรง
- ไฟล์ `docker-compose.override.yml` อยู่ใน `.gitignore` เรียบร้อยแล้ว ไม่ถูกส่งขึ้น VPS

---

## 🚀 3. ฟังก์ชันและมาตรฐานที่ได้พัฒนาเสร็จสมบูรณ์ (Implemented Features)

### 1. 🔐 Central IAM v2.20.0 (Mode A: Cloud Two-Way) & Directory Governance
- **Framework Version Handshake (`2.20.0`):** ส่ง `"framework_version": "2.20.0"` และ Header `X-CIAM-Framework-Version: 2.20.0` ใน `GET /api/auth/sso/config` และ `GET /api/v1/directory/accounts`
- **OIDC PKCE S256 & RS256 JWKS:** แลกเปลี่ยน Token และตรวจสอบลายเซ็น ID Token จาก Public Keys ของ Central IAM (`https://ciam.windowasia.com/.well-known/jwks.json`) แบบ Dynamic Caching พร้อมบังคับตรวจสอบ `iss` และ `aud` อย่างเข้มงวด และคืน `403 Forbidden` ทันทีสำหรับบัญชีที่ถูกระงับสิทธิ์ (SSO Callback Inactive Guard)
- **Callback Break-Glass & Origin IP Guard:** บล็อก Callback ด้วย HTTP `503` หากปิด SSO หรือเปิด Break-Glass Mode, แยกบันทึก `ciam_origin_ip` (จาก Claims / Header `X-CIAM-Origin-IP`) คู่กับ `browser_ip` และ `client_ip`
- **Username & Claims Mapping + Case-Insensitive Resolution:** ให้ความสำคัญกับ `preferred_username` ก่อน `sub` และค้นหาบัญชีด้วย `mode: Prisma.QueryMode.insensitive` ทั้ง Username และ Email
- **Least Privilege Auto-Provisioning:** สร้างบัญชีอัตโนมัติในระดับสิทธิ์ต่ำสุด (`Role.USER`) พร้อมดักจับ Race Condition และไม่ปลดล็อกบัญชีที่ถูกระงับสิทธิ์คืนโดยอัตโนมัติ (Inactive Account Guard)
- **Group C Inbound Directory & M2M Hardening:**
  - รองรับทั้ง `/api/v1/directory/*`, `/v1/directory/*` และ Fallback `/api/directory/*`
  - ตรวจสอบ `X-Management-API-Key`, ลำดับ Origin IP (`x-ciam-origin-ip` → `x-origin-ip` → `x-forwarded-for`) และ `X-Request-Timestamp` (±300 วินาที ป้องกัน Replay Attack)
  - รองรับฟิลด์ `password` และ `must_change_password` สำหรับการสร้าง Local Account (`use_ad_auth: false`) จาก Central IAM โดย Hash ด้วย `bcrypt` ลงฐานข้อมูลจริง
  - ป้องกันบัญชีผู้ดูแลระบบฉุกเฉิน (`admin`, `superadmin`, `emergency_admin`, `local_admin`) จากคำสั่งปิดใช้งาน และ Revoke Active Sessions (`SessionActivityService.revokeUserSessions`), `devices`, `pinCode` ทันทีเมื่อระงับสิทธิ์

### 2. ⚡ RFC 9700 Seamless SSO Bounce (`/auth/start`)
- รองรับการเปิดแอปจากการ์ดใน Central IAM Portal หรือระบบภายนอก โดยเด้งผ่าน `/auth/start` เพื่อสร้าง PKCE (`code_verifier`, `code_challenge`, `state`) บันทึกลง Client Session และ Redirect ไปยัง Central IAM อัตโนมัติ พร้อม `useRef` ป้องกัน React StrictMode ยิง Callback ซ้ำ 2 รอบ

### 3. 🔒 Enterprise Local Password Policy & 90-Day Forced Rotation (หมวด G)
- กำหนดความซับซ้อน 6 ประการ: ความยาว 8-16 ตัว, อักษรใหญ่ (`A-Z`), อักษรเล็ก (`a-z`), ตัวเลข (`0-9`), อักขระพิเศษ (`!@#$%^&*...`), ห้ามมี Username ปะปน
- ยกเว้นบัญชี AD/SSO (`is_ad_auth = true`) จากกฎ 90 วัน
- ติดตามผ่าน `password_changed_at` และ `must_change_password` พร้อมแสดงผล `ForcedPasswordChangeModal` ทั้งตอน Login และในระดับ Global App Shell ผ่าน `SessionSecurityGuard` รวมถึงบังคับใช้เกณฑ์ 6 ข้อเดียวกันในหน้าแก้ไขโปรไฟล์ผู้ใช้ (`web/src/app/page.tsx`)

### 4. 🛡️ 3-Layer In-App Bot Defense (หมวด F — v2.16.0)
- **Layer 1 (Rate Limit):** Sliding-Window 10 requests/min ต่อ IP คืน Header `Retry-After` พร้อม Bypass IP องค์กร (`127.0.0.1`, `192.168.*`, `10.*`, `172.16-31.*`) ครอบคลุมทั้ง `/auth/login`, `/auth/login-pin`, `/auth/sso/callback` และอ่าน `CF-Connecting-IP` เป็นลำดับแรก
- **Layer 2 (Decoy Honeypots):** ฟิลด์กับดัก `corporate_fax` และ `security_honey` ซ่อนด้วย CSS `left: -9999px` และ `aria-hidden="true"`
- **Layer 3 (Clock-Skew-Proof Timing Velocity):** ใช้ Server-Signed HMAC Challenge (`GET /api/v1/auth/login-challenge`) เทียบเวลาฝั่ง Server (`>= 350ms`, `<= 24h`) พร้อม Header `X-Challenge-Expired: 1` และระบุ `autoComplete="username"` / `autoComplete="current-password"` รองรับ Google Password Manager

### 5. 📱 Responsive Login UI (หมวด 5.2) & Seamless Logout (หมวด 5.3)
- **Desktop:** แสดงปุ่ม SSO ขนาดกะทัดรัดด้านบน คั่นด้วย `— หรือเข้าสู่ระบบด้วยชื่อผู้ใช้งาน —` ตามด้วยฟอร์ม Username & Password
- **Mobile:** แสดงฟอร์ม Username & Password ดั้งเดิมเด่นชัด 100% เป็น Primary CTA และมีปุ่ม SSO ขนาดย่อมด้านล่างสุด
- **Seamless Logout & Entry-Origin-Aware Isolation (v2.19.0):** ใช้หลัก Positive-Check Only แยก 3 กรณีชัดเจน: (1) Local/PIN ➔ กลับ `/login` ของ WorkSync เท่านั้น, (2) เข้าตรงแล้วกด SSO (`direct`) ➔ ล้าง CIAM Session ผ่าน `/api/v1/oauth/logout?full_logout=1` แล้วหยุดที่ `/login` ของ WorkSync, (3) เปิดจาก CIAM Portal (`?launch=portal`) ➔ Manual Logout ผ่าน `/api/v1/oauth/logout?return_to_portal=1` และ `fetchJSON`/`getMe` จัดการ Header `X-Session-Expired: idle_timeout` เพื่อพาไป `/login?reason=idle_timeout&redirect_uri=...`

### 5.1 🛡️ OWASP API Security Top 10 (2023) Baseline (หมวด J — v2.18.0)
- **Authorization & Token Hygiene (API1/API2/API3/API5):** บังคับ `JwtAuthGuard` บน `GET /users`, `GET/POST/DELETE /items/task_comments`, และ `@Sse('stream')`; Anti-Mass Assignment Allowlist ใน `PATCH /users/:id`; Role `AUDITOR` Read-Only Global Guard; `constantTimeEqual` ใน M2M Guard; Verify JWT ใน `/auth/logout`; ปิดกั้น `ADMIN` จาก PIN Login + Lockout 5 ครั้ง/15 นาที
- **Rate Limits, Pagination & SSRF/XSS Protection (API4/API6/API7/API10):** ขยาย RateLimit Guard (`sso/authorize-url`, `auth/refresh`, `ai/chat`, `smtp/test`, `telegram/test`, `users/announce`, `blueprint/export`); Pagination Cap `<= 100` พร้อม Auto-Paging ฝั่ง Frontend; Body Limit `2MB`; `validateOutboundUrl` + `safeFetch` (`redirect: 'manual'`) บล็อก Cloud Metadata; `escapeHtml` สำหรับ Email/Telegram และ Safe Extension Filter ใน Task Upload
- **Production Hardening & Cleanup (API8/API9):** Strict CORS Allowlist (`CORS_ORIGINS`), Security Headers (Backend + Next.js + Traefik), Safe HTTP 500 Filter, No Body/Secret Logging, ลบ Dead Route `/api/auth/lookup-email` และไม่ส่ง Secret Env ลง Next.js Client Bundle

### 6. 🤖 WorkSync Copilot (In-App AI Assistant) (หมวด E)
- วิดเจ็ต AI Floating Button มุมขวาล่าง (`WorkSyncCopilotWidget`) ตรวจสอบสถานะผ่าน `GET /api/ai/status` (คืนเฉพาะ `{ enabled }` ตามหลัก Data Minimization) และซ่อน Widget 100% เมื่อปิด `ai_copilot_enabled` (ผ่าน Next.js Rewrite `/api/ai/:path*`)
- ทำงานภายใต้นโยบาย **Strict Read-Only 100%** และ RBAC Scoped Parity (ห้ามเพิ่ม/แก้ไข/ลบข้อมูล)
- Privacy Guard: ส่ง Headers ห้ามเก็บและห้ามนำไปเทรน (`X-No-Model-Training: true`, `X-Data-Retention: none`, `X-OpenAI-Data-Usage-Opt-Out: true`, `Cache-Control: no-store...`, `"store": false`) พร้อม DLP Scrubber (`sanitizeContextForPrivacy`)
- รองรับ Multi-Provider จริง (`google`, `openai`, `anthropic`, `ollama`, `custom`) พร้อมโหมด **Local Rule-Based Intelligence** Fallback
- หน้า `/admin/settings` ปรับแต่ง AI Provider, Model, API Key (Masked), Base URL, MCP Tools Toggle และ System Prompt ได้ทันที (บันทึกในหมวด `ai_copilot`)

### 7. 📊 Multi-Perspective Dashboard & Task Management
- แดชบอร์ดผู้บริหาร 4 มิติ (แผนก, โครงการ, ภาระงานทีม, กำหนดส่ง & เสี่ยง)
- แยกมุมมองงานเด็ดขาด: ภาพรวม, งานฉัน, งานที่ฉันมอบหมาย, งานที่เกี่ยวข้อง, Roadmap (Gantt Chart 14/30 วัน)
- Real-Time Live Sync ผ่าน SSE (`/api/items/tasks/stream`) พร้อม Visibility-Aware Window Focus
- Quick Command Palette (`Cmd + K` / `Ctrl + K`) ค้นหาภารกิจ สมาชิก และคำสั่งด่วน
- ส่งออกรายงานเป็นไฟล์ Excel แท้ (`.xlsx`) ผ่าน SheetJS
- บีบอัดรูปภาพด้วย HTML5 Canvas ก่อนอัปโหลด (ลดขนาดรูปจาก 10MB เหลือ ~300KB)

### 8. ✉️ SMTP Config & Daily Email Digest
- ตั้งค่า SMTP แบบ Zero `.env` ใน `/admin/settings` (Host, Port, Sender, Password) พร้อมปุ่มทดสอบส่งอีเมลทันที
- สมาชิกเลือกเปิด/ปิดรับ Daily Email Digest กำหนดเวลา (เช่น `08:30` น.) และเลือกประเภทงานได้ใน Modal โปรไฟล์

### 9. ⏱️ Configurable Idle Session Timeout, Coordinated SSO Logout & Mandatory Audit IP Logging (v2.14.0 – v2.17.0)
- **Dual-Timer Session Architecture:** Hard Limit ตาม `ciam_session_ttl_minutes` (480 นาที = 8 ชม.) ควบคู่ Sliding Idle Limit ตาม `ciam_idle_timeout_minutes` (ค่าเริ่มต้น 30 นาที, ปรับได้ 1–1440 นาที) และ `ciam_idle_warning_seconds` (ค่าเริ่มต้น 60 วินาที, ปรับได้ 10–300 วินาที) ตั้งค่าได้ใน `/admin/settings`
- **Coordinated SSO Logout & `prompt=login` (v2.17.0):** เมื่อเกิด Idle Timeout ระบบจะล้าง Session ฝั่ง WorkSync และนำทางผ่าน `${ciam_base_url}/api/v1/oauth/logout?full_logout=1&reason=idle_timeout&post_logout_redirect_uri=...` เพื่อเพิกถอน Session กลางที่ Central IAM และเมื่อผู้ใช้กดปุ่ม SSO จากหน้า Login ที่มี `?reason=idle_timeout` จะแนบ `&prompt=login&reason=idle_timeout` บังคับยืนยันรหัสผ่านใหม่เสมอ
- **Full-Stack Idle Enforcement:** `SessionSecurityGuard` ฝั่ง Frontend (ดัก Activity Events แบบ throttle 1.5s + ซิงก์ข้ามแท็บผ่าน `localStorage` + Warning Countdown Modal + ปุ่ม **[ขยายเวลาใช้งาน]** เรียก `POST /auth/session/ping`) และ `SessionActivityService` + `JwtStrategy` ฝั่ง Backend (Header `X-Session-Expired: idle_timeout` + `POST /auth/logout` + Event Log **TO-01** `session_idle_timeout`)
- **Mandatory Audit IP (`transaction_logs.ip_address`):** บังคับบันทึก Client IP จริงทุกธุรกรรมผ่าน `extractClientIp` / `extractCiamOriginIp` (หรือ `'127.0.0.1 (SYSTEM)'` สำหรับงานระบบ) พร้อม Index `idx_trans_logs_ip` และแสดงคอลัมน์ **Client IP** ในตาราง Audit Logs หน้า `/admin/settings`

### 10. 📐 In-App System Blueprint & AI Docs-as-Code (หมวด I — v2.16.0)
- **Docs-as-Code (`docs/blueprint/*.md`):** 5 หมวดมาตรฐาน (Architecture, Business Flows, Functions Catalog, Data & API, ADRs & Gotchas) พร้อม Mermaid Diagrams และ Zero-Secrets 100% (Mount read-only เข้า `worksync-api` ใน `docker-compose.yml`)
- **Admin-Only Blueprint API & Viewer:** `GET /api/v1/system/blueprint` และ `GET /api/v1/system/blueprint/export` (RBAC เฉพาะ Admin/Auditor พร้อม Audit Log) และแท็บ **System Blueprint (Admin)** ใน `/admin/settings` รองรับค้นหา, Mermaid SVG, Export `.md`, และพิมพ์/Save PDF
- **AI Rule ("No Doc, No Done"):** กำหนดใน `AGENTS.md` และ `.agents/AGENTS.md` ให้ AI อ่านและอัปเดต `docs/blueprint/*.md` ทุกครั้งที่แก้ไขโค้ด

### 11. 🛡️ Admin-Only Settings, Windows Event IDs, Centralized Log Ingestion & Expandable Audit Explorer (หมวด K — v2.20.0)
- **Strict Admin-Only Settings & `AUDITOR` Read-Only Isolation (ข้อ 17.1):** API ตั้งค่าทั้งหมดจำกัดเฉพาะ `Role.ADMIN` (`403` สำหรับ `AUDITOR`/`USER`), หน้า `/audit-logs` และ `/admin/login-logs` เปิดให้ `AUDITOR` เข้าดูแบบ Read-Only คู่กับ System Blueprint โดยไม่เรียก `/api/settings/*` และซ่อนเมนู Settings / Users / Announce จาก `AUDITOR` 100% พร้อมลดข้อมูลใน `GET /api/ai/status` เหลือเฉพาะ `{ enabled }`
- **Windows-Aligned Event ID Taxonomy & Secret Redaction (ข้อ 17.2):** `api/src/common/event-taxonomy.util.ts` แมปเหตุการณ์เป็นรหัสตัวเลขมาตรฐาน (`4624`, `4625`, `4634`, `4647`, `4648`, `4719`, `4720`–`4740`, `5105`, `5501`–`5502`, `5601`–`5603`) พร้อมระดับ `severity` (`INFO` / `LOW` / `MEDIUM` / `HIGH` / `CRITICAL`) และ `redactSecretsForLog()` ปิดบัง `password`/`token`/`secret`/`api_key`/`cookie`/`m2m_key` ก่อนบันทึกและส่งออก
- **Centralized Non-Blocking Spoke-to-CIAM Log Shipper (ข้อ 17.3–17.4):** `CiamLogShipperService` ส่ง Log แบบ Fire-and-Forget (Micro-Batch `2.5s` / `50` items, สูงสุด `100`/request, Queue cap `500`, Circuit Breaker 5 fail → พัก `60s`, `safeFetch` `timeoutMs: 2500` & `redirect: 'manual'`, Idempotent `external_event_id: worksync-tx-<id>`) ไปยัง `POST {ciam_base_url}/api/v1/logs/ingest` และควบคุมเปิด/ปิดได้ทันทีแบบ Zero-Restart ผ่าน `ciam_log_shipping_enabled` & `ciam_app_code`
- **Audit Logs API, Multi-Format Export & Expandable Explorer (ข้อ 17.5):** `GET /api/v1/audit-logs`, `GET /api/v1/audit-logs/export?format=csv|json|cef` (`UTF-8 CSV`, `ECS 8.11 JSON`, `CEF` พร้อม Rate Limit `10 req/min/user` และ Audit Log `5602`), และ UI `AuditLogExplorer.tsx` แบบ Expandable Drawer + Multi-Filter (`event_id`, `category`, `severity`, `status`, `date_from`, `date_to`, `search`) ทั้งใน `/audit-logs` และ `/admin/settings`

---

## 🗄️ 4. โครงสร้างฐานข้อมูล (Database Schema)

ไฟล์ Schema: [`api/prisma/schema.prisma`](file:///d:/Python/WorkSync/api/prisma/schema.prisma)

### ฟิลด์และตารางสำคัญ:
- **`users`**:
  - `passwordChangedAt` (DateTime @map("password_changed_at"))
  - `mustChangePassword` (Boolean @default(false) @map("must_change_password"))
  - `isAdAuth` (Boolean @default(false) @map("is_ad_auth"))
  - `emailDigestEnabled`, `emailDigestTime`, `emailDigestTypes`, `lastDigestSentAt`
  - ข้อมูลทั่วไป: `username`, `email`, `role`, `department`, `position`, `status`, `pinCode`, `telegramId`
- **`tasks`**: ภารกิจหลัก, สถานะ (todo, in_progress, review, done), ความคืบหน้า, ผู้รับผิดชอบ, กำหนดส่ง, Checklist (`subtasks`), ความคิดเห็น
- **`notifications`**: การแจ้งเตือน In-App และ Mention (`@username`)
- **`system_settings`**: จัดเก็บ Dynamic Config:
  - Central IAM (`central_iam`): `ciam_base_url`, `ciam_client_id`, `ciam_client_secret`, `ciam_sso_enabled`, `ciam_break_glass_active`, `ciam_ad_gateway_url`, `ciam_m2m_key`, `ciam_app_code`, `ciam_log_shipping_enabled`, `ciam_auto_provision_group`, `ciam_session_ttl_minutes`, `ciam_idle_timeout_minutes`, `ciam_idle_warning_seconds`
  - In-App AI Copilot (`ai_copilot`): `ai_copilot_enabled`, `ai_provider`, `ai_model`, `ai_api_key`, `ai_base_url`, `ai_system_prompt`, `ai_allow_mcp_tools`
  - SMTP Email (`email`): `smtp_host`, `smtp_port`, `smtp_sender_email`, `smtp_password`
- **`transaction_logs`**: บันทึก Audit Log ความปลอดภัยระดับองค์กร (ISO 27001)
  - มีคอลัมน์บังคับ `ipAddress` (`ip_address VARCHAR(50) NOT NULL DEFAULT '127.0.0.1 (SYSTEM)'`) + Index `idx_trans_logs_ip`
  - มีคอลัมน์ `eventId` (`event_id INT`, Nullable) + Index `idx_trans_logs_event_id` และ `severity` (`severity VARCHAR(20) NOT NULL DEFAULT 'INFO'`) + Index `idx_trans_logs_severity`
  - รองรับ Windows-Aligned Event IDs (`4624`–`4740`, `5105`, `5501`–`5502`, `5601`–`5603`) และ Event Codes: `SSO-01`..`SSO-04`, `BG-01`..`BG-02`, `CFG-01`, `TO-01` (`session_idle_timeout`), `security_bot` (`IP_RATE_LIMITED`, `BOT_HONEYPOT_DETECTED`, `BOT_TIMING_VIOLATION`), `security_password`, `identity`, `system_alert`, `audit_logs`, `system_blueprint` (`VIEW_SYSTEM_BLUEPRINT`, `EXPORT_SYSTEM_BLUEPRINT`)

---

## 📁 5. แผนผังไฟล์สำคัญ (Key Files Map)

```
WorkSync/
├── AGENTS.md                              # AI Governance & "No Doc, No Done" Startup Rules
├── .agents/
│   └── AGENTS.md                          # กฎระเบียบ, Network Constraints และ Deployment Guide (Mandatory Rules)
├── docs/
│   └── blueprint/                         # เอกสารพิมพ์เขียวระบบ Docs-as-Code (ISO 27001 Zero-Secrets)
│       ├── 01-architecture.md             # สถาปัตยกรรม, Ports, Docker Networks, Dependencies
│       ├── 02-business-flows.md           # Sequence Diagrams (SSO, Idle Logout, Bot Defense, Break-Glass)
│       ├── 03-functions-catalog.md        # สารบัญ Backend Modules/Services และ Frontend Components
│       ├── 04-data-and-api.md             # Prisma ER Diagram, API Matrix & RBAC Permission Matrix
│       └── 05-decisions-and-gotchas.md    # ADRs, ข้อควรระวัง DNS/Docker และ Pre-Commit Checklist
├── api/
│   ├── prisma/
│   │   ├── schema.prisma                  # Database Schema (รวม ip_address บน transaction_logs)
│   │   └── seed.js                        # ค่าตั้งต้นระบบ (CIAM + Idle Timeout, AI Copilot, SMTP)
│   └── src/
│       ├── main.ts                        # Bootstrap, 2MB Body Cap, Strict CORS, Security Headers, No Body Log, AllExceptionsFilter
│       ├── common/
│       │   ├── ip.util.ts                 # CIAM_FRAMEWORK_VERSION ('2.20.0') & IP Extraction Utilities (CF-Connecting-IP -> XFF)
│       │   ├── event-taxonomy.util.ts     # Windows-Aligned Event IDs (4624-5603), Severity, Secret Redaction & CEF Mapping
│       │   ├── safe-fetch.util.ts         # SSRF Guard (validateOutboundUrl, safeFetch redirect:manual), escapeHtml, constantTimeEqual
│       │   ├── rate-limit.guard.ts        # Sliding-Window Rate Limiter กลาง (@RateLimit scope ip/user)
│       │   ├── rate-limit.module.ts       # Global RateLimitModule
│       │   └── all-exceptions.filter.ts   # Global Exception Filter (Safe 500 Response)
│       ├── ai/                            # WorkSync Copilot Module (In-App AI)
│       │   ├── ai.controller.ts           # /api/settings/ai, /api/settings/ai/test, /api/ai/status, /api/ai/chat (+RateLimit)
│       │   ├── ai.module.ts
│       │   └── ai.service.ts              # Multi-provider (safeFetch/SSRF Guard) + Local Fallback + Read-Only Policy
│       ├── auth/                          # ระบบ Authentication & Security
│       │   ├── auth.controller.ts         # login-challenge, login, login-pin (Lockout/No-Admin), refresh, change-password, ping, logout (verify JWT)
│       │   ├── auth.service.ts            # formatUser (ADMIN/AUDITOR/USER), auth_provider JWT, AD/Local/PIN auth, password rotation
│       │   ├── bot-defense.service.ts     # 3-Layer Bot Defense + Server-Signed HMAC Timing Challenge
│       │   ├── ciam-sso.controller.ts     # SSO endpoints: config (+2.20.0), authorize-url (+RateLimit), callback, break-glass
│       │   ├── ciam-sso.service.ts        # PKCE, prompt=login, safeFetch JWKS/Token, 403 Inactive Guard, Dynamic ciam_base_url
│       │   ├── jwt-auth.guard.ts          # JWT Guard + Global AUDITOR Read-Only Enforcement
│       │   ├── jwt.strategy.ts            # JWT validation + Server-side Idle Timeout enforcement (TO-01)
│       │   ├── password-policy.ts         # 6-rule complexity & 90-day expiry calculator
│       │   ├── roles.decorator.ts         # @Roles(...) metadata decorator
│       │   ├── roles.guard.ts             # Role guard & assertNotAuditorWrite
│       │   └── session-activity.service.ts# In-memory Dual-Timer session tracking & instant revocation
│       ├── blueprint/                     # System Blueprint Docs-as-Code Module (หมวด I)
│       │   ├── blueprint.controller.ts    # GET /api/v1/system/blueprint & /export (Admin/Auditor-Only + RateLimit + Audit Log)
│       │   ├── blueprint.module.ts
│       │   └── blueprint.service.ts       # อ่านไฟล์ docs/blueprint/*.md และรวมไฟล์ส่งออก .md
│       ├── directory/                     # Mode A Inbound Directory Governance (Group C)
│       │   ├── ciam-m2m.guard.ts          # constantTimeEqual M2M Key + Origin IP Whitelist + X-Request-Timestamp Replay Guard
│       │   ├── directory.controller.ts    # /api/v1/directory & /api/directory fallback
│       │   ├── directory.module.ts
│       │   └── directory.service.ts       # Inventory (+2.20.0), Local password provisioning, Offboarding
│       ├── email/                         # ระบบส่งอีเมล SMTP และ Daily Email Digest (escapeHtml)
│       ├── notifications/                 # In-App Notification Center & Mention Engine
│       ├── settings/                      # Dynamic System Settings (SSRF Guard + RateLimit SMTP Test + AUDITOR logs)
│       ├── tasks/                         # Task CRUD, Upload Filter + Ownership, Protected SSE Stream, Pagination <= 100
│       ├── transaction-logs/
│       │   ├── transaction-logs.module.ts     # @Global() Module (จำเป็นสำหรับ RateLimitGuard & Audit ทั่วแอป)
│       │   ├── transaction-logs.service.ts    # Audit Trail Service, Event ID/Severity, Redaction, Multi-Filter & CSV/ECS/CEF Export
│       │   ├── transaction-logs.controller.ts # GET /api/v1/audit-logs & /export (Admin/Auditor-Only + RateLimit + 5602 Log)
│       │   └── ciam-log-shipper.service.ts    # Non-blocking Micro-Batch Log Shipper -> /api/v1/logs/ingest (+Circuit Breaker)
│       └── users/                         # User Profile (Allowlist + ห้าม Admin ตั้ง PIN), Pagination <= 100, RateLimit Announce
├── web/
│   ├── next.config.js                     # Rewrites (worksync-api:4000, /api/items/*, /api/notifications/*, /api/ai/*, /api/system/*) + Security Headers
│   ├── public/
│   │   ├── manifest.json                  # PWA Manifest
│   │   └── sw.js                          # Service Worker
│   └── src/
│       ├── app/
│       │   ├── admin/login-logs/page.tsx  # ประวัติการเข้าใช้งาน (ADMIN & AUDITOR Read-Only; ซ่อนเมนู Settings จาก AUDITOR)
│       │   ├── admin/settings/page.tsx    # Admin Settings เท่านั้น (CIAM + Log Shipping + Idle, AI, SMTP, Audit Explorer & Blueprint)
│       │   ├── admin/users/page.tsx       # Admin User Management (รองรับกำหนด Role USER / AUDITOR / ADMIN)
│       │   ├── audit-logs/page.tsx        # Security Audit Log Explorer & Blueprint แยกเฉพาะ (ADMIN & AUDITOR Read-Only)
│       │   ├── auth/callback/page.tsx     # SSO Callback Page (บันทึก app_auth_provider='sso' & app_launch_origin)
│       │   ├── auth/start/page.tsx        # RFC 9700 Seamless SSO Bounce Endpoint (อ่าน ?launch=portal & prompt=login)
│       │   ├── login/page.tsx             # Responsive Login UI + HMAC Challenge + Local/PIN origin tracking
│       │   ├── layout.tsx                 # Root Layout + SessionSecurityGuard + WorkSyncCopilotWidget
│       │   └── page.tsx                   # หน้าหลัก Dashboard, Live Sync SSE, Profile (ซ่อน PIN จาก Admin, ลิงก์ /audit-logs ให้ Auditor)
│       ├── components/
│       │   ├── AuditLogExplorer.tsx           # Expandable Drawer Audit Table, Multi-Filter & CSV/ECS/CEF Export
│       │   ├── ForcedPasswordChangeModal.tsx  # Modal บังคับเปลี่ยนรหัสผ่านเมื่อครบ 90 วัน
│       │   ├── SessionSecurityGuard.tsx       # Idle Timeout Hook + Warning Modal + Coordinated SSO Logout
│       │   ├── SystemBlueprintViewer.tsx      # Markdown + Mermaid Renderer, Search, Export .md & Print PDF
│       │   ├── WorkSyncCopilotWidget.tsx      # Floating AI Copilot Widget (ซ่อน 100% เมื่อปิดสวิตช์)
│       │   ├── CommandPalette.tsx         # ค้นหาด่วน & คำสั่งลัด (Cmd+K)
│       │   ├── DashboardView.tsx          # แดชบอร์ดผู้บริหาร 4 มิติ
│       │   ├── GanttView.tsx              # Gantt Chart / Roadmap View
│       │   ├── NotificationCenter.tsx     # กระดิ่งแจ้งเตือน & Unread Badge
│       │   └── TaskDetail.tsx             # รายละเอียดงาน & Checklist & Mention
│       └── lib/
│           ├── api.ts                     # API Client + Global 401 Interceptor + Auto-Paging (100/page) + Canvas Image Compression
│           ├── auth.ts                    # Entry-Origin-Aware Logout, getLoginChallenge, getAuditLogs/exportAuditLogs, Auto-Paging
│           └── effects.ts                 # Confetti, Web Audio Chime, Haptic Vibration
├── docker-compose.yml                     # Production Docker config (ปลอดพอร์ต 80/443, mount docs/blueprint:ro)
├── docker-compose.override.yml            # Local Docker config (map 80:3000 สำหรับ localhost)
├── HANDOFF.md                             # เอกสารส่งต่องานฉบับนี้
└── README.md                              # เอกสารภาพรวมและการติดตั้งโปรเจกต์
```

---

## 🔍 6. ประวัติการแก้ปัญหาและการอัปเกรดล่าสุด (Incident & Upgrade Log)

### 1.1 Upgrade v2.19.0 → v2.20.0 (27 ธันวาคม 2026 — Commit `e65545a`)
- **Phase 1 (Schema, Event Taxonomy & Missing Call Sites):** เพิ่ม `event_id` และ `severity` (+ Indexes) บน `transaction_logs` แบบ Additive, สร้าง `api/src/common/event-taxonomy.util.ts` (`resolveEventMetadata`, `redactSecretsForLog`, `toCefSeverity`), และเติม `recordLog()` ที่ขาด (`4624`/`4625` Local/AD Login, `4634` Manual Logout, `4625` SSO Inactive Denied, `4720`/`4722`/`4724`/`4725`/`4726`/`4728`/`4738` User Lifecycle, `5501` Daily Digest, `5502` Telegram Announce/Test)
- **Phase 2 (Centralized Spoke-to-CIAM Log Ingestion):** สร้าง `CiamLogShipperService` (Non-blocking Micro-Batch Queue + Circuit Breaker + Secret Redaction + SSRF `safeFetch` + `external_event_id` Idempotency) ส่งไปยัง `POST {ciam_base_url}/api/v1/logs/ingest` ควบคุมผ่าน `system_settings` (`ciam_app_code`, `ciam_log_shipping_enabled`)
- **Phase 3 (Expandable Audit Explorer, Export & Auditor Isolation):** สร้าง `TransactionLogsController` (`GET /api/v1/audit-logs`, `GET /api/v1/audit-logs/export?format=csv|json|cef`), `AuditLogExplorer.tsx` (Expandable Drawer + Multi-Filter + Export), หน้า `/audit-logs` แยกเฉพาะสำหรับ `ADMIN` + `AUDITOR` (ซ่อน Settings/Users/Announce จาก `AUDITOR` 100%), เปิด `/admin/login-logs` แบบ Read-Only ให้ `AUDITOR`, และลดข้อมูล `GET /api/ai/status` เหลือ `{ enabled }`
- **Phase 4 (Handshake & Docs-as-Code):** ปรับ `CIAM_FRAMEWORK_VERSION` เป็น `'2.20.0'` และอัปเดต `docs/blueprint/01..05.md` + `HANDOFF.md`

### 1.2 Upgrade v2.17.0 → v2.19.0 (16 ธันวาคม 2026 — Commits `fcd2da1`, `fc8467b`)
- **Entry-Origin-Aware Logout & Strict Local Logout Isolation (`v2.19.0`):** ปรับ `auth/start`, `login`, `auth/callback` และ `lib/auth.ts` ให้บันทึก `app_auth_provider` (`sso` | `local`) + `app_launch_origin` (`portal` | `direct`) พร้อมแนบใน JWT, ลบ `else -> ciamPortalUrl` และใช้ Positive-Check Routing ครบ 3 กรณีตามหมวด 5.3/10.6 และอัปเดต Handshake เป็น `"framework_version": "2.19.0"`
- **OWASP API Security Top 10 (2023) Hardening (`v2.18.0` / หมวด J):** เพิ่ม `safe-fetch.util.ts` (SSRF + `redirect: 'manual'` + `escapeHtml` + `constantTimeEqual`), `rate-limit.guard.ts`, `all-exceptions.filter.ts`, `roles.guard.ts` (`AUDITOR` Read-Only); ปิดช่องโหว่ BOLA/BOPLA/JWT ใน `UsersController`, `CommentsController`, `TasksController` (`@Sse` + Upload Filter), `CiamM2mGuard` และ `POST /auth/logout`; เพิ่ม PIN Lockout + ห้าม `ADMIN` ใช้ PIN; ตั้ง CORS Allowlist, Body Limit `2MB`, Pagination Cap `<= 100` (พร้อม Frontend Auto-Paging), Security Headers (NestJS + Next.js + Traefik), ถอด Dead Route `/api/auth/lookup-email` + Secret Env ใน `next.config.js` และถอด Hardcoded `AD_SECRET_KEY` Fallback (ต้องระบุใน `.env` หากใช้ Break-Glass AD)
- **Hotfix (`fc8467b`):** แก้ปัญหา NestJS `UnknownDependenciesException` ที่ทำให้ `worksync-api` คืน HTTP 500 ตอน Ping/Sync โดยเพิ่ม `@Global()` ให้ `TransactionLogsModule` เพื่อให้ `RateLimitGuard` Resolve `TransactionLogsService` ได้ทุกโมดูล และแยก `app.use('/uploads', ...)` ใน `main.ts` ออกเป็น 2 ชั้น

### 2. Upgrade v2.15.0 → v2.17.0 (10 ธันวาคม 2026 — Commit `b6f1fce`)
- **Zero-Trust Cross-App Idle Timeout & Coordinated SSO Logout (`v2.17.0`):** ปรับ `logoutIdleTimeout()` ให้ล้าง Session ของ WorkSync แล้วนำทางผ่าน `${ciam_base_url}/api/v1/oauth/logout?full_logout=1&reason=idle_timeout&post_logout_redirect_uri=...` และให้ `/login` / `/auth/start` ส่ง `&prompt=login&reason=idle_timeout` เมื่อผู้ใช้กด SSO หลัง Idle Timeout พร้อมอัปเดต Handshake เป็น `"framework_version": "2.17.0"`
- **Clock-Skew-Proof Bot Defense (`v2.16.0`):** เพิ่ม `GET /api/v1/auth/login-challenge` (Server-Signed HMAC-SHA256) แทนการนำเวลาเครื่อง Client มาลบกับ Server, รองรับ `X-Challenge-Expired: 1`, ใส่ `autoComplete="username"` / `"current-password"` บนหน้า Login, ขยาย Rate Limit ไปยัง `/auth/login-pin` และ `/auth/sso/callback`, และแก้ `POST /auth/refresh` ให้ตรวจ JWT + Idle Timeout จริง
- **In-App System Blueprint & Docs-as-Code (`v2.16.0`):** เพิ่ม `docs/blueprint/01..05.md` (Zero-Secrets), `BlueprintModule` (`/api/v1/system/blueprint`, `/export`), mount `./docs/blueprint:/app/docs/blueprint:ro` ใน `docker-compose.yml`, หน้าแท็บ **System Blueprint (Admin)** พร้อม Mermaid/Search/Export/PDF และกฎ **No Doc, No Done** ใน `AGENTS.md` / `.agents/AGENTS.md`
- **Security Hardening:** ลำดับ `CF-Connecting-IP` ใน `extractClientIp()`, คืน `403 Forbidden` เมื่อบัญชีถูกระงับใน SSO Callback, เก็บ `app_ciam_base_url` แบบไดนามิก และต่อท้าย `IMMUTABLE_READ_ONLY_SYSTEM_POLICY` ใน `AiService` เสมอ

### 3. Upgrade v2.12.0 → v2.15.0 (27 พฤศจิกายน 2026)
- **AI Copilot Widget & Rewrite Bugs Fixed:** เพิ่ม Next.js rewrite `/api/ai/:path*` และ Endpoint `GET /api/ai/status` พร้อมแก้บั๊กใน `WorkSyncCopilotWidget.tsx` ที่เคย fallback ให้ `enabled = true` แม้ปิดใช้งานใน Settings; แยกหมวดบันทึกตั้งค่าเป็น `ai_copilot` และเพิ่มการเชื่อมต่อจริงสำหรับ `openai`, `anthropic`, `ollama`, `custom`
- **Audit Logs UI & Client IP Compliance:** เพิ่ม `transaction_logs.ip_address` + Index `idx_trans_logs_ip`, แก้ตาราง Audit Logs ใน `/admin/settings` ให้รองรับ camelCase (`createdAt`, `triggeredBy`, `ipAddress`) และเพิ่มคอลัมน์ Client IP
- **API Fallback Hostname Fix:** แก้ fallback URL ใน `web/src/lib/auth.ts` และ `web/src/lib/api.ts` จาก `http://api:4000` เป็น `http://worksync-api:4000` ตามกฎของ `AGENTS.md`

### 4. Incident: กดเข้าจาก Central IAM SSO / Portal แล้วขึ้น "ยืนยันตัวตนไม่สำเร็จ — Internal server error"
- **การวินิจฉัย:**
  1. โครงสร้าง Database บน VPS ขาดคอลัมน์ `password_changed_at` และ `must_change_password`
  2. Next.js connection pool แคช IP เก่าของ `worksync-api` หลัง rebuild ทำให้เกิด `ECONNREFUSED`
  3. `claims` ใน ID Token จาก CIAM บางครั้งมี `sub` เป็น UUID แต่ชื่อผู้ใช้จริงอยู่ใน `preferred_username`
  4. บัญชีผู้ใช้ในระบบมีตัวพิมพ์เล็ก-ใหญ่ไม่ตรงกัน (Case-sensitivity)
- **การแก้ไข:** ดึง `preferred_username` ก่อน `sub`, ใช้ `Prisma.QueryMode.insensitive`, ครอบ try/catch ส่งข้อความ error ชัดเจน และยกเว้นบัญชี AD/SSO จากการบังคับเปลี่ยนรหัสผ่าน 90 วัน

---

## ☁️ 7. คำสั่ง Deploy บนเซิร์ฟเวอร์หลัก (VPS Production)

เมื่อเชื่อมต่อ SSH เข้าสู่ VPS ให้รันคำสั่งเหล่านี้ตามลำดับ:

```bash
# 1. เข้าสู่โฟลเดอร์โปรเจกต์
cd /var/www/Worksync

# 2. ดึงโค้ดล่าสุดจาก Git main
git pull origin main

# 3. Rebuild API Container และอัปเดตโครงสร้าง Database (ข้อมูลเดิมไม่สูญหาย)
docker compose up --build -d api
docker compose exec api npx prisma db push

# 4. Rebuild Frontend Container
docker compose up --build -d nextjs-app

# 5. ⚠️ สำคัญมาก: Restart Next.js เพื่อล้าง DNS Cache ไปยัง api container ใหม่
docker compose restart nextjs-app
```

---

## 🗺️ 8. สิ่งที่ต้องทำต่อ / แผนการพัฒนาในอนาคต (Roadmap & Next Steps)

เมื่อกลับมาพัฒนาต่อ ให้โฟกัสในประเด็นดังต่อไปนี้:

1. **ทดสอบมาตรฐาน Central IAM v2.20.0 บน Production จริง:**
   - ตรวจสอบ `GET /api/auth/sso/config` และ `GET /api/v1/directory/accounts` ว่าแสดง `"framework_version": "2.20.0"`
   - ตรวจสอบการส่ง Log ขึ้น Central IAM (`POST {ciam_base_url}/api/v1/logs/ingest`) ว่าได้รับ Event IDs (`4624`, `4625`, `4634`, `4647`, `4648`, `4719`–`4740`, `5105`, `5501`–`5502`, `5601`–`5602`) พร้อม Deduplication ด้วย `external_event_id` และ Redact ความลับครบถ้วน
   - ทดสอบหน้า `/audit-logs` (**Expandable Audit Log Explorer**) และการส่งออก `CSV`, `JSON (ECS 8.11)`, `CEF`
   - ตรวจสอบสิทธิ์ `AUDITOR`: เข้าดู `/audit-logs`, `/admin/login-logs` และ System Blueprint ได้แบบ Read-Only แต่ไม่เห็นเมนู Settings/Users/Announce และ API ตั้งค่าคืน `403`, รวมถึง `GET /api/ai/status` คืนเฉพาะ `{ enabled }`
   - ทดสอบ **Entry-Origin-Aware Logout 3 กรณี:** (1) Local/PIN Logout & Idle Timeout ➔ หยุดที่ `/login` เท่านั้น, (2) Direct SSO Logout ➔ ผ่าน `/api/v1/oauth/logout?full_logout=1` แล้วหยุดที่ `/login`, (3) Portal Launch (`/auth/start?launch=portal`) Manual Logout ➔ ผ่าน `/api/v1/oauth/logout?return_to_portal=1` กลับ `/portal`
   - ทดสอบ **OWASP API Security Controls:** ตรวจว่า `ADMIN` ถูกบล็อกไม่ให้ใช้/ตั้ง PIN, `AUDITOR` ถูกบล็อก `403` บนคำขอเขียน, `GET /users` / `/items/task_comments` / `/items/tasks/stream` ปฏิเสธเมื่อไม่มี JWT, และ Rate Limit/Security Headers ทำงานครบถ้วน
2. **ตั้งค่า In-App AI Copilot กับ External LLM / Local Ollama:**
   - เข้าหน้า `/admin/settings` หัวข้อ **"🤖 3. ผู้ช่วยอัจฉริยะส่วนตัว (In-App AI Copilot)"**
   - ทดสอบเชื่อมต่อกับ Provider ที่องค์กรเลือกใช้ (`google`, `openai`, `anthropic`, `ollama`, `custom`)
   - *(ต่อยอดในอนาคต)* เชื่อมต่อ **Central IAM Core MCP Server** (`https://ciam.windowasia.com/api/v1/mcp/sse`) เมื่อต้องการให้ AI Copilot ดึงสถานะความปลอดภัยข้ามระบบ
3. **ระบบ Push Notification สำหรับ Mobile PWA:**
   - พิจารณาเพิ่ม Web Push Notification ผ่าน Service Worker เพื่อแจ้งเตือนพนักงานผ่านหน้าจอมือถือเมื่อมีงานใหม่ถูก Assign หรือถูก `@Mention`
4. **ระบบการมอบหมายงานแบบ Subtask Assignee:**
   - ปัจจุบัน Subtasks มีเพียงข้อความและ Checkbox สามารถต่อยอดให้แต่ละ Subtask มี Assignee รายบุคคลแยกย่อยได้
