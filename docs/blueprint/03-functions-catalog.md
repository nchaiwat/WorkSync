# 03 — สารบัญฟังก์ชันและโมดูลระบบ (Functions & Modules Catalog)

เอกสารนี้สรุปโครงสร้างโมดูล Controllers, Services, Guards และ UI Components ที่มีอยู่จริงในโค้ดของ WorkSync

---

## 1. Backend Modules & Services (`api/src/`)

| โมดูล / ไฟล์ | หน้าที่หลัก (Responsibility) | Business Rules / Guards สำคัญ |
| :--- | :--- | :--- |
| `common/ip.util.ts` | เก็บค่า `CIAM_FRAMEWORK_VERSION` (`2.17.0`) และสกัด Client/Origin IP | อ่าน `cf-connecting-ip` → `x-forwarded-for` (ตัวแรก) → `x-real-ip` → `socket`; Fallback `'127.0.0.1 (SYSTEM)'` |
| `auth/auth.controller.ts` & `auth.service.ts` | Login (Local / AD Gateway / PIN), Refresh Token, Change Password, Session Ping & Logout | ตรวจ Password Rotation 90 วัน, ออก JWT ตาม `ciam_session_ttl_minutes`, อัปเดต `lastAccess` |
| `auth/bot-defense.service.ts` | ระบบป้องกันบอท 3 ชั้น (Rate Limit, Honeypot, Server-Signed HMAC Challenge) | 10 req/60s (ยกเว้น Corporate Whitelist), Honeypot (`corporate_fax`, `security_honey`), HMAC Delta ≥ 350ms |
| `auth/ciam-sso.controller.ts` & `ciam-sso.service.ts` | OIDC PKCE S256 Authorize URL (รองรับ `prompt=login`), Callback แลก Token, Break-Glass | ตรวจ RS256 JWKS (`iss`, `aud`, `exp`), Break-Glass `503` Guard, Inactive Account `403` Guard, Least Privilege `Role.USER` |
| `auth/jwt.strategy.ts` & `session-activity.service.ts` | ตรวจสอบ JWT, จัดการ Dual-Timer Session ใน Memory และบังคับ Idle Timeout | ส่ง Header `X-Session-Expired: idle_timeout` และบันทึก `TO-01` เมื่อไม่มีการใช้งานเกิน `ciam_idle_timeout_minutes` |
| `auth/password-policy.ts` | ตรวจสอบความซับซ้อนรหัสผ่าน 6 ข้อ และคำนวณวันหมดอายุ 90 วัน | ความยาว 8–16 ตัวอักษร, `A-Z`, `a-z`, `0-9`, อักขระพิเศษ, ห้ามมี Username ปะปน |
| `directory/ciam-m2m.guard.ts` & `directory.service.ts` | ช่องทาง M2M Group C ให้ Central IAM ดึงบัญชี, สร้าง Local/AD Account, และ 1-Click Offboard | ตรวจ `X-Management-API-Key`, Origin IP Whitelist, `X-Request-Timestamp` (±300s), ป้องกันบัญชีฉุกเฉิน (`admin` ฯลฯ) |
| `settings/settings.controller.ts` & `settings.service.ts` | จัดการ Dynamic Config (`central_iam`, `email`) พร้อม In-Memory Cache | Masking Secrets, ล้าง Cache ทันทีเมื่อแก้ไข, ทดสอบ OIDC Discovery/JWKS และ SMTP |
| `ai/ai.controller.ts` & `ai.service.ts` | WorkSync Copilot (Multi-Provider: `google`, `openai`, `anthropic`, `ollama`, `custom` + Fallback) | Strict Read-Only 100%, Immutable Policy + Mutation Guard, RBAC Scoped, DLP Scrubber + Zero-Training Headers |
| `blueprint/blueprint.controller.ts` & `blueprint.service.ts` | อ่านและส่งออกเอกสารพิมพ์เขียวระบบจาก `docs/blueprint/*.md` | Admin/Auditor-Only RBAC (`403` สำหรับ User ทั่วไป), บันทึก Audit Log พร้อม Client IP |
| `transaction-logs/transaction-logs.service.ts` | ศูนย์บันทึก ISO 27001 Security Audit Trail ลง `transaction_logs` | บังคับ `ipAddress` ไม่เป็นค่าว่างเสมอ (`127.0.0.1 (SYSTEM)` สำหรับงานระบบ) |
| `tasks/tasks.controller.ts` & `tasks.service.ts` | บริหารภารกิจ, Subtasks, Likes, Reads, File Upload และ Real-Time SSE Stream | อัปเดตความคืบหน้า, บันทึก `TaskActivity`, กระจายสถานะผ่าน SSE |
| `users/`, `comments/`, `notifications/`, `email/`, `telegram/`, `login-logs/` | จัดการผู้ใช้, ความคิดเห็น & `@Mention`, การแจ้งเตือน, Daily Email Digest, Telegram Bot และ Login History | Daily Email Digest ตามตารางเวลาของผู้ใช้แต่ละคน |

---

## 2. Frontend Pages & Components (`web/src/`)

| เส้นทาง / คอมโพเนนต์ | หน้าที่หลัก |
| :--- | :--- |
| `app/login/page.tsx` | หน้า Login แบบ Responsive (Desktop Compact SSO ด้านบน / Mobile Classic Form ด้านล่าง), PIN 6 หลัก, Honeypot + HMAC Challenge, `autoComplete` |
| `app/auth/start/page.tsx` | RFC 9700 Seamless SSO Bounce Endpoint (รองรับ `prompt=login` & `reason=idle_timeout`) |
| `app/auth/callback/page.tsx` | รับ OAuth Callback พร้อม `useRef` StrictMode Guard และเก็บ `app_ciam_base_url` แบบไดนามิก |
| `app/admin/settings/page.tsx` | หน้าผู้ดูแลระบบสำหรับตั้งค่า Central IAM, Idle Timeout, Break-Glass, AI Copilot, SMTP, Audit Logs และแท็บ System Blueprint |
| `components/SessionSecurityGuard.tsx` | ดักจับ Activity ข้ามแท็บ, แสดง Countdown Warning Modal, ปุ่มขยายเวลา (`pingSession`), Coordinated SSO Logout และบังคับ Modal เปลี่ยนรหัส 90 วัน |
| `components/ForcedPasswordChangeModal.tsx` | Modal เปลี่ยนรหัสผ่านแบบReal-Time Checklist 6 ข้อ (ห้ามปิดจนกว่าจะเปลี่ยนสำเร็จ) |
| `components/WorkSyncCopilotWidget.tsx` | Floating AI Chat Widget (เช็ก `/api/ai/status` และซ่อน 100% เมื่อปิดสวิตช์) |
| `components/SystemBlueprintViewer.tsx` | หน้าแสดงเอกสาร `docs/blueprint/*.md` พร้อมสารบัญ, ค้นหา, Mermaid Renderer, Export `.md` และ Print/PDF |
| `components/DashboardView.tsx`, `GanttView.tsx`, `KanbanView.tsx`, `TaskList.tsx`, `CommandPalette.tsx` | มุมมองงานผู้บริหาร 4 มิติ, Gantt Chart, Kanban, ตารางงาน และ Command Palette (`Cmd/Ctrl + K`) |
