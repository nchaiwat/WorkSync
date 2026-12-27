# 05 — บันทึกการตัดสินใจทางสถาปัตยกรรมและข้อควรระวัง (ADRs & Gotchas)

---

## 1. Architecture Decision Records (ADRs)

1. **Mode A (Cloud Two-Way Integration):** WorkSync ติดตั้งบน VPS ที่มี Public Domain (`worksync.windowasia.com`) จึงเชื่อมต่อผ่าน **Group A + B + C** โดยเปิด Inbound Directory API ให้ Central IAM เรียกซิงก์และสั่ง 1-Click Offboarding ได้ตรง (ไม่ต้องใช้ Outbound Agent ของ Mode C)
2. **Zero `.env` Runtime Settings:** ค่าเชื่อมโยง Central IAM, Idle Timeout, AI Copilot และ SMTP เก็บใน PostgreSQL (`system_settings`) พร้อม In-Memory Cache เพื่อให้แก้ค่าจากหน้า Admin และมีผลทันทีโดยไม่ต้อง Restart Container
3. **Entry-Origin-Aware Logout & Strict Local Isolation (`v2.19.0`):**
   - บันทึก `app_auth_provider` (`'sso'` | `'local'`) และ `app_launch_origin` (`'portal'` | `'direct'`) ตามเซสชันปัจจุบัน (และแนบใน JWT payload) โดยใช้หลัก **Positive-Check Only** (ห้ามใช้ `else -> ciamPortalUrl` หรืออนุมานจาก `ciam_enabled`):
   - `local` / PIN / Break-Glass → กลับ `/login` (หรือ `/login?reason=idle_timeout`) ของ WorkSync เท่านั้น
   - `sso` + `direct` (หรือ Idle Timeout) → เรียก `${ciam_base_url}/api/v1/oauth/logout?full_logout=1[&reason=idle_timeout]&post_logout_redirect_uri=<spoke_/login>` เพื่อล้าง CIAM Session แล้วกลับมาหยุดที่ `/login` ของ WorkSync
   - `sso` + `portal` (เปิดผ่าน `?launch=portal` จาก CIAM Portal) + Manual Logout → เรียก `${ciam_base_url}/api/v1/oauth/logout?return_to_portal=1&post_logout_redirect_uri=<spoke_/login>`
4. **Dual-Timer Session + `prompt=login` (`v2.17.0`):** คุมอายุเซสชันสูงสุดด้วย `ciam_session_ttl_minutes` ควบคู่ Sliding Idle Timeout (`ciam_idle_timeout_minutes`) ทั้งฝั่ง Client และ Server และเมื่อเกิด Idle Timeout ของเซสชัน SSO จะบังคับ `prompt=login` ในการเข้าสู่ระบบรอบถัดไป
5. **Clock-Skew-Proof Bot Timing Guard (`v2.16.0`):** ใช้ Server-Signed HMAC Challenge (`GET /api/v1/auth/login-challenge`) เพื่อเทียบเวลาฝั่ง Server อย่างเดียว ป้องกันปัญหาเครื่องผู้ใช้เวลาไม่ตรงแล้วถูกบล็อกเมื่อใช้ Password Manager
6. **Strict Read-Only AI Copilot:** ล็อกนโยบาย Read-Only ทั้งใน Code Level (Mutation Keyword Guard + Immutable System Policy Append) และแนบ Zero-Training Headers + DLP Scrubber + SSRF `validateOutboundUrl` เสมอ
7. **OWASP API Security Top 10 (2023) Controls (`v2.18.0`):** บังคับ Object Ownership (`CommentsController`, `TasksController` Upload), Anti-Mass Assignment Allowlist (`UsersController`), `AUDITOR` Read-Only Role Guard, Global Rate Limiting + Pagination Cap (`<= 100`), Body Limit `2MB`, SSRF Metadata Block + `redirect: 'manual'` (`safeFetch`), `escapeHtml` สำหรับ Email/Telegram, Strict CORS Allowlist, Safe HTTP 500 Filter, และ No Body/Secret Logging
8. **Operational PIN Exception & Risk Acceptance (`v2.18.0` API2 #4):**
   - **เหตุผลทางธุรกิจ:** พนักงานฝ่ายปฏิบัติการทั่วไปที่ใช้งานบน Mobile PWA ต้องการความสะดวกในการปลดล็อกเข้าดู/อัปเดตภารกิจอย่างรวดเร็วผ่าน PIN 6 หลักบนอุปกรณ์ที่ลงทะเบียนไว้ (`device_token`)
   - **ขอบเขตและมาตรการชดเชยความเสี่ยง (Compensating Controls):**
     1. **Admin Exclusion:** บัญชีผู้ดูแลระบบ (`ADMIN`) **ถูกห้ามโดยเด็ดขาด** ไม่ให้ตั้งค่าหรือใช้ PIN Login ทั้งระดับ UI, `PATCH /users/:id` และ `POST /auth/login-pin`
     2. **Cryptographic & Device Binding:** PIN ถูก Hash ด้วย `bcrypt` (Salt Rounds 10) และต้องตรงกับ `device_token` ที่ผูกไว้
     3. **Lockout & Rate Limit:** กรอก PIN ผิด 5 ครั้งติดต่อกัน → ล็อกบัญชีชั่วคราว 15 นาที ควบคู่ IP Rate Limit (10 req/min)
     4. **Audit Trail:** บันทึกทุกความพยายาม (`PIN_LOGIN_SUCCESS`, `PIN_LOGIN_FAILED`, `PIN_LOCKED`, `PIN_ADMIN_FORBIDDEN`) พร้อม `ip_address` ลงตาราง `transaction_logs`
9. **Windows-Aligned Event IDs, Non-Blocking Log Shipping & Strict Admin-Only Settings (`v2.20.0` หมวด K):**
   - **Additive Schema:** เพิ่มเฉพาะคอลัมน์ `event_id` (Nullable `Int`) และ `severity` (`String`, default `'INFO'`) พร้อม Indexes บน `transaction_logs` เพื่อไม่กระทบข้อมูลเดิมบน Production
   - **Non-Blocking Micro-Batch Shipper:** `CiamLogShipperService` ส่ง Log ไปยัง `POST {ciam_base_url}/api/v1/logs/ingest` แบบ Fire-and-Forget (Micro-Batch `2.5s` / `50` items, สูงสุด `100`/batch, Queue cap `500`), ทำ Secret Redaction ซ้ำก่อนส่ง, ใช้ `safeFetch` (`timeoutMs: 2500`, `redirect: 'manual'`), และมี Circuit Breaker (5 failures → 60s cooldown) พร้อมสวิตช์เปิด/ปิด `ciam_log_shipping_enabled` แบบ Zero-Restart
   - **Avoid Circular DI:** `CiamLogShipperService` อ่านคอนฟิกจาก `PrismaService` โดยตรง (ไม่ Inject `SettingsService`) และให้ `SettingsService.refreshCache()` เรียก `invalidateConfigCache()` แบบทางเดียว
   - **Strict Admin-Only Settings & Auditor Isolation:** แยกหน้า `/audit-logs` (พร้อมแท็บ System Blueprint) สำหรับ `ADMIN` + `AUDITOR` โดยไม่เรียก `/api/settings/*` และซ่อนเมนู Settings/Users/Announce จาก `AUDITOR` 100% รวมถึงลดข้อมูลจาก `GET /api/ai/status` ให้เหลือเฉพาะ `{ enabled }`

---

## 2. ข้อควรระวังสำคัญของระบบ (Critical Gotchas)

- **ห้ามใช้ `http://api:4000` ใน Next.js:** `worksync-nextjs` เชื่อมกับทั้ง `worksync-network` และ `root_default` ซึ่งมีคอนเทนเนอร์ชื่อ `api` ของ Hostinger อยู่แล้ว ต้องใช้ `http://worksync-api:4000` เสมอ
- **ต้อง Restart `nextjs-app` หลัง Rebuild `api` ทุกครั้ง:** เพื่อล้าง DNS Cache ใน Connection Pool ของ Next.js ป้องกัน `ECONNREFUSED`
- **ห้าม Map Ports `80`, `443`, `5432` ใน `docker-compose.yml` หลัก:** พอร์ตเหล่านั้นถูก Traefik และ Hostinger Postgres ใช้งานอยู่บน VPS (สำหรับการรัน Local บนพอร์ต 80 ให้ใช้ `docker-compose.override.yml` ซึ่งถูก gitignore ไว้)
- **ห้ามใช้ `prisma migrate reset` หรือ `docker compose down -v`:** ใช้ `npx prisma db push` เท่านั้นเพื่อความปลอดภัยของข้อมูล Production (เช่น การเพิ่ม `AUDITOR` ใน `enum Role`)
- **Mount เอกสาร Blueprint:** `docker-compose.yml` ต้อง mount `./docs/blueprint:/app/docs/blueprint:ro` เข้า service `api` เพื่อให้ Endpoint `/api/v1/system/blueprint` อ่านไฟล์ล่าสุดได้บน Production
- **Pagination `limit <= 100`:** API รายการหลัก (`GET /items/tasks`, `GET /users`, `GET /auth/login-logs`, `GET /items/task_comments`) บังคับ `limit` ไม่เกิน `100` ต่อคำขอ ฝั่ง Frontend ใช้ Auto-Paging วนดึงจนครบเพื่อไม่ให้ข้อมูลขาดหาย

---

## 3. Pre-Commit Checklist (No Doc, No Done)

- [ ] ทดสอบ Build ฝั่ง Backend (`cd api && npx prisma generate && npm run build`) และ Frontend (`cd web && npm run build`) ผ่าน 100%
- [ ] ตรวจสอบว่าไม่มี Secret / Password / Token จริงหลุดเข้าไปใน `docs/blueprint/*.md` หรือ `web/next.config.js`
- [ ] หากมีการเพิ่ม/แก้ API Route, Model, Service หรือ Flow ให้อัปเดต `docs/blueprint/*.md` ให้ตรงกับโค้ดจริงก่อน Commit
- [ ] ตรวจสอบ `git status` ให้แน่ใจว่าไม่มีไฟล์ `.env` หรือ `docker-compose.override.yml` ถูก Track
