# 02 — กระบวนการทำงานหลัก (Business & Security Flows)

เอกสารนี้แสดงลำดับการทำงาน (Flows) สำคัญของระบบ WorkSync ตามมาตรฐาน **Central IAM v2.17.0**

---

## 1. SP-Initiated SSO & RFC 9700 Portal Launch (`/auth/start`)

```mermaid
sequenceDiagram
    actor User as Employee Browser
    participant Web as WorkSync Web (/login or /auth/start)
    participant API as WorkSync API (/api/auth/sso)
    participant CIAM as Central IAM (IdP)

    User->>Web: เปิด /auth/start หรือกดปุ่ม SSO บน /login
    Web->>API: POST /api/auth/sso/authorize-url (redirect_uri, prompt?, reason?)
    API-->>Web: authorize_url + code_verifier + state
    Web->>Web: เก็บ sso_code_verifier & sso_state ใน sessionStorage
    Web->>CIAM: Redirect ไปยัง /oauth/authorize (S256 PKCE)
    CIAM-->>Web: 302 Redirect พร้อม code & state ที่ /auth/callback
    Web->>API: POST /api/auth/sso/callback (code, code_verifier, state)
    API->>CIAM: POST /api/v1/oauth/token (แลก Authorization Code)
    CIAM-->>API: id_token (RS256) + X-CIAM-Origin-IP
    API->>CIAM: GET /.well-known/jwks.json (Cache 10 นาที)
    API->>API: ตรวจลายเซ็น RS256 + iss/aud/exp + Auto-Provision/Inactive Guard
    API-->>Web: access_token + refresh_token + ciam_base_url + user
```

---

## 2. Zero-Trust Cross-App Idle Timeout & Coordinated SSO Logout (`v2.17.0`)

```mermaid
sequenceDiagram
    actor User as User Browser
    participant Guard as SessionSecurityGuard
    participant API as WorkSync API
    participant CIAM as Central IAM (/api/v1/oauth/logout)

    Note over Guard: จับ Activity (throttle 1.5s + sync ข้ามแท็บ)
    Guard->>Guard: เหลือเวลาตาม ciam_idle_warning_seconds -> แสดง Warning Modal
    alt ผู้ใช้กด "ขยายเวลาใช้งาน"
        Guard->>API: POST /auth/session/ping
        API-->>Guard: รีเซ็ต Sliding Timer ฝั่ง Server & Client
    else ไม่มีการโต้ตอบจนครบ ciam_idle_timeout_minutes
        Guard->>API: POST /auth/logout (reason: idle_timeout)
        API->>API: Revoke Session + บันทึก TO-01 (session_idle_timeout)
        Guard->>Guard: ล้าง Cookies & Auth Storage
        Guard->>CIAM: Redirect GET /api/v1/oauth/logout?full_logout=1&reason=idle_timeout&post_logout_redirect_uri=...
        CIAM->>CIAM: เพิกถอน Session กลางที่ Central IAM
        CIAM-->>User: Redirect กลับ /login?reason=idle_timeout
        Note over User: เมื่อกดปุ่ม SSO รอบถัดไป Web จะแนบ prompt=login&reason=idle_timeout เสมอ
    end
```

---

## 3. 3-Layer In-App Bot Defense with Server-Signed HMAC Challenge (`v2.16.0`)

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

## 4. Break-Glass Emergency Mode & 90-Day Local Password Rotation

- **Break-Glass Emergency:** Admin กดสลับโหมดผ่าน `POST /api/auth/sso/break-glass-toggle` → บันทึก Audit Log `BG-01`, แจ้งเตือน Telegram ทีมผู้บริหาร IT ทันที, ปิด SSO ชั่วคราว (`503` ที่ SSO endpoints), และเปิดให้ล็อกอินตรงผ่าน AD Gateway (`ciam_ad_gateway_url`) พร้อมบันทึก `BG-02`
- **90-Day Password Rotation:** บัญชี Local (`is_ad_auth = false`) ที่รหัสผ่านมีอายุ ≥ 90 วัน หรือ `must_change_password = true` จะถูก `SessionSecurityGuard` และหน้า Login บังคับเปิด `ForcedPasswordChangeModal` (ห้ามข้าม) เพื่อตั้งรหัสผ่านใหม่ตามเกณฑ์ 6 ข้อ
- **Real-Time Task Sync & Daily Digest:** การแก้ไขงานกระจาย Event ผ่าน SSE (`/items/tasks/stream`) และระบบ Cron ภายในส่งอีเมล Daily Email Digest ตามเวลาที่ผู้ใช้กำหนดผ่าน SMTP Config ในฐานข้อมูล
