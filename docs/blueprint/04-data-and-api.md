# 04 — โครงสร้างข้อมูลและ API Matrix (Data Schema & APIs)

---

## 1. Entity Relationship Diagram (Prisma Schema)

```mermaid
erDiagram
    User ||--o{ TaskLike : "likes"
    User ||--o{ TaskRead : "reads"
    Task ||--o{ Comment : "has"
    Task ||--o{ TaskLike : "receives"
    Task ||--o{ TaskRead : "tracked_by"
    Task ||--o{ TaskActivity : "logs"

    User {
        string id PK
        string username UK
        string email UK
        enum role "ADMIN | AUDITOR | USER"
        string status
        boolean isAdAuth
        datetime passwordChangedAt
        boolean mustChangePassword
        boolean emailDigestEnabled
    }

    Task {
        string id PK
        string title
        string status
        string priority
        int progress
        datetime deadline
        string assignee
        string manager
        boolean isArchived
        json subtasks
    }

    SystemSetting {
        int id PK
        string key UK
        string value
        string category
        string dataType
        datetime updatedAt
    }

    TransactionLog {
        int id PK
        string category
        string action
        int eventId "Windows-Aligned 4624-5603"
        string severity "INFO | LOW | MEDIUM | HIGH | CRITICAL"
        string status
        string ipAddress
        string message
        string triggeredBy
        datetime createdAt
    }

    Notification {
        string id PK
        string userId
        string title
        boolean isRead
        datetime createdAt
    }

    LoginLog {
        string id PK
        string username
        string authType
        string ipAddress
        string status
        datetime createdAt
    }
```

---

## 2. รายการคีย์มาตรฐานใน `system_settings` (Key Catalog — Zero Secrets)

- **หมวด `central_iam`:** `ciam_base_url`, `ciam_client_id`, `ciam_client_secret`, `ciam_m2m_key`, `ciam_app_code`, `ciam_log_shipping_enabled`, `ciam_sso_enabled`, `ciam_break_glass_active`, `ciam_ad_gateway_url`, `ciam_auto_provision_group`, `ciam_session_ttl_minutes`, `ciam_idle_timeout_minutes`, `ciam_idle_warning_seconds`
- **หมวด `ai_copilot`:** `ai_copilot_enabled`, `ai_provider`, `ai_model`, `ai_api_key`, `ai_base_url`, `ai_system_prompt`, `ai_allow_mcp_tools`
- **หมวด `email`:** `smtp_host`, `smtp_port`, `smtp_sender_email`, `smtp_password`

---

## 3. Complete API Inventory & RBAC Matrix (OWASP API9:2023)

> **กฎการบังคับสิทธิ์ Global:** บัญชี `AUDITOR` ถูกจำกัดสิทธิ์เป็น **Read-Only 100%** (ถูกปฏิเสธด้วย `403` บนคำขอ `POST`/`PUT`/`PATCH`/`DELETE` ทุกเส้นทาง ยกเว้น `/auth/logout` และ `/auth/session/ping`)

| หมวด | Method & Path | สิทธิ์ขั้นต่ำ / Guard | Rate Limit / Cap | สถานะ | หน้าที่การทำงาน |
| :--- | :--- | :--- | :--- | :---: | :--- |
| **Health** | `GET /`, `GET /server/health` | Public | — | `ACTIVE` | ตรวจสถานะ API Service |
| **Auth / Bot Defense** | `GET /api/v1/auth/login-challenge` (alias `/api/auth/login-challenge`, `/auth/login-challenge`) | Public | `no-store` | `ACTIVE` | ออก Server-Signed HMAC Challenge |
| **Auth / Bot Defense** | `POST /auth/login` (alias `/api/auth/login`) | Public + BotDefense 3 ชั้น | `10 req/min/IP` | `ACTIVE` | ยืนยันตัวตน Local/AD + 90-Day Check + JWT (`auth_provider`) |
| **Auth / PIN** | `POST /auth/login-pin` | Non-Admin (`USER`/`AUDITOR`) + Device Token | `10 req/min/IP` + Lockout `5/15m` | `ACTIVE` | ยืนยันตัวตนด้วย PIN (ห้าม `ADMIN`) + Audit Log |
| **Auth / Token** | `POST /auth/refresh` | Valid Refresh Token | `20 req/min/IP` | `ACTIVE` | ต่ออายุ Token พร้อมตรวจ Idle Timeout |
| **Auth / Session** | `POST /auth/session/ping` | `JwtAuthGuard` | — | `ACTIVE` | ขยายเวลา Sliding Session |
| **Auth / Session** | `POST /auth/logout` (alias `/api/auth/logout`, `/auth/sso/logout`) | Verified JWT (Optional/IgnoreExp) | — | `ACTIVE` | ทำลาย Session บน Server และบันทึก `TO-01` |
| **Auth / Password** | `POST /auth/local/change-password` (alias `/auth/change-password`) | `JwtAuthGuard` (Non-Auditor) | — | `ACTIVE` | เปลี่ยนรหัสผ่าน Local ตามเกณฑ์ 6 ข้อ |
| **Auth / Profile** | `GET /users/me` | `JwtAuthGuard` | — | `ACTIVE` | ดึงโปรไฟล์ผู้ใช้ปัจจุบันและสถานะรหัสผ่าน |
| **Auth / Logs** | `GET /auth/login-logs` | `ADMIN`, `AUDITOR` | `limit <= 100` | `ACTIVE` | ดูประวัติ Login Logs แบบแบ่งหน้า |
| **SSO (Group B)** | `GET /api/auth/sso/config` (alias `/auth/sso/config`) | Public | — | `ACTIVE` | คืนสถานะ SSO, Idle Config และ `framework_version: 2.20.0` |
| **SSO (Group B)** | `POST /api/auth/sso/authorize-url` (alias `/auth/sso/authorize-url`) | Public | `20 req/min/IP` | `ACTIVE` | สร้าง PKCE S256 และรองรับ `prompt=login&reason=idle_timeout` |
| **SSO (Group B)** | `POST /api/auth/sso/callback` (alias `/auth/sso/callback`) | Public | `10 req/min/IP` | `ACTIVE` | แลก Token (`safeFetch`), ตรวจ RS256 JWKS, Provision หรือ `403` |
| **SSO (Group B)** | `POST /api/auth/sso/break-glass-toggle` | `ADMIN` | — | `ACTIVE` | สลับโหมดฉุกเฉิน Break-Glass + Telegram Alert |
| **Directory (Group C)** | `GET /api/v1/directory/accounts` (+ `/v1/...`, `/api/directory/...`) | `CiamM2mGuard` (`timingSafeEqual` + IP + Timestamp) | — | `ACTIVE` | M2M Inventory (`framework_version: 2.20.0`) & Ping |
| **Directory (Group C)** | `POST /api/v1/directory/accounts`, `PATCH .../accounts/:username/status` | `CiamM2mGuard` | — | `ACTIVE` | Provisioning (AD/Local) & 1-Click Offboarding |
| **Settings (Group A)** | `GET/PUT /api/settings/ciam-sso`, `POST .../test-connection` | `ADMIN` | SSRF Guard | `ACTIVE` | จัดการค่า CIAM (`validateOutboundUrl`) และทดสอบ Discovery/JWKS (`safeFetch`) |
| **Settings (Logs)** | `GET /api/settings/ciam-sso/logs` | `ADMIN`, `AUDITOR` | `limit <= 100` | `ACTIVE` | ดู `transaction_logs` (Backward-compatible + Multi-Filter) |
| **Audit Logs (Group K)** | `GET /api/v1/audit-logs` (+ `/api/audit-logs`, `/audit-logs`) | `ADMIN`, `AUDITOR` | `limit <= 100` | `ACTIVE` | ค้นหา/กรอง Audit Logs ตาม `event_id`, `category`, `severity`, `status`, `date_from`, `date_to`, `search` |
| **Audit Export (Group K)** | `GET /api/v1/audit-logs/export?format=csv|json|cef` | `ADMIN`, `AUDITOR` | `10 req/min/user` | `ACTIVE` | ส่งออก Audit Logs (UTF-8 CSV / ECS 8.11 JSON / CEF) พร้อมบันทึก `5602` |
| **Settings (SMTP)** | `GET/PUT /api/settings/smtp`, `POST /api/settings/smtp/test` | `ADMIN` | Test `5 req/min/user` | `ACTIVE` | ตั้งค่าและทดสอบส่งอีเมล SMTP |
| **AI Copilot (Group E)** | `GET /api/ai/status`, `POST /api/ai/chat` | `JwtAuthGuard` (RBAC Scoped) | Chat `15 req/min/user` | `ACTIVE` | ตรวจสถานะ Widget (`{ enabled }` เท่านั้น) และสนทนา Read-Only (`safeFetch` + DLP) |
| **AI Admin (Group E)** | `GET/PUT /api/settings/ai`, `POST /api/settings/ai/test` | `ADMIN` | SSRF Guard | `ACTIVE` | ตั้งค่า (`validateOutboundUrl`) และทดสอบ AI Provider |
| **Blueprint (Group I)** | `GET /api/v1/system/blueprint`, `GET /api/v1/system/blueprint/export` | `ADMIN`, `AUDITOR` | Export `10 req/min/user` | `ACTIVE` | อ่านและดาวน์โหลดเอกสารพิมพ์เขียวระบบ (`403` สำหรับ `USER`) |
| **Users** | `GET /users` | `JwtAuthGuard` | `limit <= 100` | `ACTIVE` | ดึงรายชื่อผู้ใช้แบบแบ่งหน้า |
| **Users** | `POST /users`, `DELETE /users/:id`, `POST /users/announce` | `ADMIN` | Announce `5 req/min/user` | `ACTIVE` | สร้าง/ลบผู้ใช้ และประกาศ Telegram (HTML Escaped) |
| **Users** | `PATCH /users/:id`, `POST /users/:id/avatar` | `ADMIN` หรือ Self (Non-Auditor) | Avatar `2MB` | `ACTIVE` | แก้ไขโปรไฟล์ (Allowlist แยก User/Admin; ห้าม `ADMIN` ตั้ง PIN) |
| **Tasks** | `GET /items/tasks`, `GET /items/tasks/:id`, `GET /items/tasks/stream` | `JwtAuthGuard` | `limit <= 100` | `ACTIVE` | ดึงรายการงานและ Real-Time SSE Stream |
| **Tasks** | `POST/PATCH/DELETE /items/tasks*`, `POST .../upload` | `JwtAuthGuard` (Non-Auditor + Ownership) | Upload `10MB` + Ext Filter | `ACTIVE` | จัดการภารกิจ, Like/Read, อัปโหลดไฟล์ปลอดภัย |
| **Comments** | `GET/POST/DELETE /items/task_comments*` | `JwtAuthGuard` (Non-Auditor + Ownership) | `limit <= 100` | `ACTIVE` | อ่าน/เพิ่ม (`req.user` Author)/ลบ (Owner หรือ `ADMIN`) คอมเมนต์ |
| **Notifications & Telegram** | `GET/PATCH/POST /notifications*`, `POST /admin/telegram/test` | `JwtAuthGuard` / `ADMIN` | Test `5 req/min/user` | `ACTIVE` | จัดการแจ้งเตือน In-App และทดสอบ Telegram |
| **Legacy Directus Lookup** | `POST /api/auth/lookup-email` (Next.js Route เดิม) | — | — | `DEPRECATED` | ถอดออกจากระบบแล้วใน `v2.19.0` (OWASP API9 Cleanup) |
