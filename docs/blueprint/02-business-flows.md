# 02 — กระบวนการทำงานหลัก (Business & Security Flows)

เอกสารนี้แสดงลำดับการทำงาน (Flows) สำคัญของระบบ WorkSync ตามมาตรฐาน **Central IAM v2.20.0** และ **OWASP API Security Top 10 (2023)**

---

## 1. SP-Initiated SSO & RFC 9700 Portal Launch (`/auth/start`)

```mermaid
sequenceDiagram
    actor User as Employee Browser
    participant Web as WorkSync Web (/login or /auth/start)
    participant API as WorkSync API (/api/auth/sso)
    participant CIAM as Central IAM (IdP)

    User->>Web: เปิด /auth/start?launch=portal หรือกดปุ่ม SSO บน /login
    Web->>Web: บันทึก app_pending_launch_origin (portal หรือ direct)
    Web->>API: POST /api/auth/sso/authorize-url (RateLimit 20/min, redirect_uri, prompt?, reason?)
    API-->>Web: authorize_url + code_verifier + state
    Web->>Web: เก็บ sso_code_verifier & sso_state ใน sessionStorage
    Web->>CIAM: Redirect ไปยัง /oauth/authorize (S256 PKCE)
    CIAM-->>Web: 302 Redirect พร้อม code & state ที่ /auth/callback
    Web->>API: POST /api/auth/sso/callback (code, code_verifier, state)
    API->>CIAM: POST /api/v1/oauth/token (safeFetch, redirect: manual)
    CIAM-->>API: id_token (RS256) + X-CIAM-Origin-IP
    API->>CIAM: GET /.well-known/jwks.json (Cache 10 นาที, SSRF Guard)
    API->>API: ตรวจ RS256 + iss/aud/exp + Auto-Provision/Inactive 403 Guard
    API-->>Web: access_token (auth_provider='sso') + refresh_token + ciam_base_url + user
    Web->>Web: บันทึก app_auth_provider='sso' & app_launch_origin ('portal'|'direct')
```

---

## 2. Entry-Origin-Aware Logout & Strict Local Logout Isolation (`v2.19.0`)

```mermaid
sequenceDiagram
    actor User as User Browser
    participant Web as WorkSync Web (auth.ts)
    participant API as WorkSync API (/auth/logout)
    participant CIAM as Central IAM (/api/v1/oauth/logout)

    User->>Web: กด Logout เอง หรือ Idle Timeout / 401
    Web->>Web: อ่าน app_auth_provider & app_launch_origin ก่อนล้าง Storage
    Web->>API: POST /auth/logout (ตรวจ Verify JWT + บันทึก TO-01 เมื่อ idle_timeout)
    Web->>Web: ล้าง Cookies, Tokens, app_auth_provider & app_launch_origin
    alt Case 1: Local / PIN / Break-Glass (auth_provider != 'sso')
        Web-->>User: Redirect ไปยัง /login (หรือ /login?reason=idle_timeout) ของ WorkSync เท่านั้น
    else Case 2: เข้าตรงแล้วกด SSO (direct) หรือโดน Idle Timeout
        Web->>CIAM: GET /api/v1/oauth/logout?full_logout=1[&reason=idle_timeout]&post_logout_redirect_uri=<spoke_/login>
        CIAM-->>User: ล้าง Session กลาง แล้วหยุดที่ /login ของ WorkSync
    else Case 3: เปิดจาก CIAM Portal (launch_origin == 'portal') & Manual Logout
        Web->>CIAM: GET /api/v1/oauth/logout?return_to_portal=1&post_logout_redirect_uri=<spoke_/login>
        CIAM-->>User: กลับ /portal (เฉพาะเมื่อ CIAM Session ยัง Active ไม่งั้นกลับ /login)
    end
```

---

## 3. Zero-Trust Cross-App Idle Timeout Enforcement (`v2.17.0` – `v2.19.0`)

```mermaid
sequenceDiagram
    actor User as User Browser
    participant Guard as SessionSecurityGuard
    participant API as WorkSync API

    Note over Guard: จับ Activity (throttle 1.5s + sync ข้ามแท็บ)
    Guard->>Guard: เหลือเวลาตาม ciam_idle_warning_seconds -> แสดง Warning Modal
    alt ผู้ใช้กด "ขยายเวลาใช้งาน"
        Guard->>API: POST /auth/session/ping
        API-->>Guard: รีเซ็ต Sliding Timer ฝั่ง Server & Client
    else ไม่มีการโต้ตอบจนครบ ciam_idle_timeout_minutes
        Guard->>Guard: เรียก logoutIdleTimeout() ตามกฎ Entry-Origin-Aware v2.19.0
    end
```

---

## 4. 3-Layer In-App Bot Defense with Server-Signed HMAC Challenge (`v2.16.0`)

```mermaid
sequenceDiagram
    actor Client as Browser / Client
    participant LoginUI as Login Page (/login)
    participant API as WorkSync API (/auth/login-challenge & /auth/login)

    LoginUI->>API: GET /api/v1/auth/login-challenge (Cache-Control: no-store)
    API-->>LoginUI: challenge_token (server_ts_ms.nonce.hmac_sha256)
    Client->>LoginUI: กรอก Username/Password (รองรับ Google Password Manager)
    LoginUI->>API: POST /auth/login (credentials + honeypots + login_challenge)
    API->>API: Layer 1 - IP Rate Limit (10 req/60s, Whitelist bypass)
    API->>API: Layer 2 - Decoy Honeypot (corporate_fax, security_honey)
    API->>API: Layer 3 - Verify HMAC & Server Delta (>= 350ms, <= 24h)
    alt ผ่านทุกด่าน & ตรวจสอบรหัสผ่านสำเร็จ
        API-->>LoginUI: access_token + must_change_password / password_expired
    else Challenge หมดอายุ (> 24 ชม.)
        API-->>LoginUI: HTTP 400 + Header X-Challenge-Expired: 1 (รีโหลด Challenge ใหม่)
    end
```

---

## 5. Break-Glass, 90-Day Local Password Rotation & Operational PIN Lockout

- **Break-Glass Emergency:** Admin กดสลับโหมดผ่าน `POST /api/auth/sso/break-glass-toggle` → บันทึก Audit Log `BG-01`, แจ้งเตือน Telegram ทีมผู้บริหาร IT ทันที (HTML Escaped), ปิด SSO ชั่วคราว (`503` ที่ SSO endpoints), และเปิดให้ล็อกอินตรงผ่าน AD Gateway (`ciam_ad_gateway_url` ผ่าน `safeFetch`) พร้อมบันทึก `BG-02`
- **90-Day Password Rotation:** บัญชี Local (`is_ad_auth = false`) ที่รหัสผ่านมีอายุ ≥ 90 วัน หรือ `must_change_password = true` จะถูก `SessionSecurityGuard` และหน้า Login บังคับเปิด `ForcedPasswordChangeModal` (ห้ามข้าม) เพื่อตั้งรหัสผ่านใหม่ตามเกณฑ์ 6 ข้อ
- **Operational PIN Guard (`POST /auth/login-pin`):** ห้ามบัญชี `ADMIN` ตั้งค่าและใช้ PIN เด็ดขาด; บัญชี `USER` ที่กรอก PIN ผิดครบ 5 ครั้งจะถูกล็อกชั่วคราว 15 นาที พร้อมบันทึก `transaction_logs` หมวด `security_pin` และ IP จริงทุกครั้ง
- **Real-Time Task Sync & Daily Digest:** การแก้ไขงานกระจาย Event ผ่าน SSE (`/items/tasks/stream` ป้องกันด้วย `JwtAuthGuard`) และระบบ Cron ภายในส่งอีเมล Daily Email Digest (HTML Escaped) ตามเวลาที่ผู้ใช้กำหนดผ่าน SMTP Config ในฐานข้อมูล

---

## 6. Centralized Spoke-to-CIAM Log Ingestion & External SIEM Flow (`v2.20.0`)

```mermaid
sequenceDiagram
    participant App as WorkSync Controllers / Services
    participant TxLog as TransactionLogsService
    participant DB as PostgreSQL (transaction_logs)
    participant Shipper as CiamLogShipperService (Micro-Batch)
    participant CIAM as Central IAM (/api/v1/logs/ingest)
    participant SIEM as External SIEM (Syslog/CEF/ECS/Splunk)

    App->>TxLog: recordLog(category, action, status, ipAddress, details, eventId?, severity?)
    TxLog->>TxLog: resolveEventMetadata() -> Windows Event ID (4624-5603) + Severity
    TxLog->>TxLog: redactSecretsForLog() (Mask password/token/secret/api_key/cookie)
    TxLog->>DB: INSERT transaction_logs (รวม event_id & severity)
    TxLog--)Shipper: enqueue() Fire-and-Forget (Queue <= 500, NO await)
    Note over Shipper: Flush ทุก 2.5s หรือครบ 50 รายการ (Batch <= 100) + Circuit Breaker (5 fail -> 60s)
    Shipper->>CIAM: POST /api/v1/logs/ingest (X-Spoke-App-Code, X-Management-API-Key, external_event_id)
    CIAM->>SIEM: Real-time Forward (RFC 5424 / CEF / ECS 8.11 / Splunk HEC)
```
