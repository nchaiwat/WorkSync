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
        enum role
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

- **หมวด `central_iam`:** `ciam_base_url`, `ciam_client_id`, `ciam_client_secret`, `ciam_m2m_key`, `ciam_sso_enabled`, `ciam_break_glass_active`, `ciam_ad_gateway_url`, `ciam_auto_provision_group`, `ciam_session_ttl_minutes`, `ciam_idle_timeout_minutes`, `ciam_idle_warning_seconds`
- **หมวด `ai_copilot`:** `ai_copilot_enabled`, `ai_provider`, `ai_model`, `ai_api_key`, `ai_base_url`, `ai_system_prompt`, `ai_allow_mcp_tools`
- **หมวด `email`:** `smtp_host`, `smtp_port`, `smtp_sender_email`, `smtp_password`

---

## 3. API Endpoints & RBAC Matrix

| หมวด | Method & Path | สิทธิ์ (RBAC / Guard) | หน้าที่การทำงาน |
| :--- | :--- | :--- | :--- |
| **Auth / Bot Defense** | `GET /api/v1/auth/login-challenge` | Public | ออก Server-Signed HMAC Challenge (`no-store`) |
| **Auth / Bot Defense** | `POST /auth/login`, `POST /auth/login-pin`, `POST /auth/refresh` | Public + BotDefense / RateLimit | ยืนยันตัวตน Local/AD/PIN และ Refresh Token พร้อมเช็ก Idle Timeout |
| **Auth / Session** | `POST /auth/session/ping`, `POST /auth/logout` | JWT / Public | ขยายเวลา Sliding Session และทำลาย Session พร้อมบันทึก `TO-01` |
| **Auth / Password** | `POST /auth/local/change-password` | JWT (`JwtAuthGuard`) | เปลี่ยนรหัสผ่าน Local พร้อมตรวจความซับซ้อน 6 ข้อ |
| **SSO (Group B)** | `GET /api/auth/sso/config` | Public | คืนสถานะ SSO, Idle Config และ `framework_version: 2.17.0` |
| **SSO (Group B)** | `POST /api/auth/sso/authorize-url` | Public | สร้าง PKCE S256 และรองรับ `prompt=login&reason=idle_timeout` |
| **SSO (Group B)** | `POST /api/auth/sso/callback` | Public + RateLimit | แลก Token, ตรวจ RS256 JWKS, Provision หรือคืน `403` หากถูกระงับ |
| **SSO (Group B)** | `POST /api/auth/sso/break-glass-toggle` | JWT + `ADMIN` | สลับโหมดฉุกเฉิน Break-Glass + Telegram Alert |
| **Directory (Group C)** | `GET/POST /api/v1/directory/accounts`, `PATCH .../status` | `CiamM2mGuard` | M2M Inventory (`2.17.0`), Provisioning (AD/Local) และ 1-Click Offboard |
| **Settings (Group A)** | `GET/PUT /api/settings/ciam-sso`, `POST .../test-connection`, `GET .../logs` | JWT + `ADMIN` | จัดการค่า CIAM, ทดสอบ Discovery/JWKS และดู Audit Logs |
| **Settings (SMTP)** | `GET/PUT /api/settings/smtp`, `POST /api/settings/smtp/test` | JWT + `ADMIN` | ตั้งค่าและทดสอบส่งอีเมลผ่านฐานข้อมูล |
| **AI Copilot (Group E)** | `GET /api/ai/status`, `POST /api/ai/chat` | JWT (RBAC Scoped) | ตรวจสถานะ Widget และสนทนา Read-Only |
| **AI Admin (Group E)** | `GET/PUT /api/settings/ai`, `POST /api/settings/ai/test` | JWT + `ADMIN` | ตั้งค่าและทดสอบ AI Provider |
| **Blueprint (Group I)** | `GET /api/v1/system/blueprint`, `GET /api/v1/system/blueprint/export` | JWT + `ADMIN` / `AUDITOR` | อ่านและดาวน์โหลดเอกสารพิมพ์เขียวระบบ (User ทั่วไปได้ `403`) |
| **Tasks & Users** | `/items/tasks/*`, `/items/task_comments/*`, `/users/*`, `/notifications/*` | JWT (`JwtAuthGuard`) | บริหารงาน, คอมเมนต์, SSE Stream, ผู้ใช้งาน และการแจ้งเตือน |
