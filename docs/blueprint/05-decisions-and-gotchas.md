# 05 — บันทึกการตัดสินใจทางสถาปัตยกรรมและข้อควรระวัง (ADRs & Gotchas)

---

## 1. Architecture Decision Records (ADRs)

1. **Mode A (Cloud Two-Way Integration):** WorkSync ติดตั้งบน VPS ที่มี Public Domain (`worksync.windowasia.com`) จึงเชื่อมต่อผ่าน **Group A + B + C** โดยเปิด Inbound Directory API ให้ Central IAM เรียกซิงก์และสั่ง 1-Click Offboarding ได้ตรง (ไม่ต้องใช้ Outbound Agent ของ Mode C)
2. **Zero `.env` Runtime Settings:** ค่าเชื่อมโยง Central IAM, Idle Timeout, AI Copilot และ SMTP เก็บใน PostgreSQL (`system_settings`) พร้อม In-Memory Cache เพื่อให้แก้ค่าจากหน้า Admin และมีผลทันทีโดยไม่ต้อง Restart Container
3. **Dual-Timer Session + Coordinated SSO Logout (`v2.17.0`):** คุมอายุเซสชันสูงสุดด้วย `ciam_session_ttl_minutes` ควบคู่ Sliding Idle Timeout (`ciam_idle_timeout_minutes`) ทั้งฝั่ง Client และ Server และเมื่อเกิด Idle Timeout จะสั่ง Logout ทั้งฝั่ง WorkSync และ Central IAM (`/api/v1/oauth/logout?full_logout=1`) พร้อมบังคับ `prompt=login` ในการเข้าสู่ระบบรอบถัดไป
4. **Clock-Skew-Proof Bot Timing Guard (`v2.16.0`):** เปลี่ยนจาก `Date.now() - form_render_ts` เป็น Server-Signed HMAC Challenge (`GET /api/v1/auth/login-challenge`) เพื่อเทียบเวลาฝั่ง Server อย่างเดียว ป้องกันปัญหาเครื่องผู้ใช้เวลาไม่ตรงแล้วถูกบล็อกเมื่อใช้ Password Manager
5. **Strict Read-Only AI Copilot:** ล็อกนโยบาย Read-Only ทั้งใน Code Level (Mutation Keyword Guard + Immutable System Policy Append) และไม่สร้าง Tool ที่แก้ไข DB พร้อมแนบ Zero-Training Headers และ DLP Scrubber เสมอ

---

## 2. ข้อควรระวังสำคัญของระบบ (Critical Gotchas)

- **ห้ามใช้ `http://api:4000` ใน Next.js:** `worksync-nextjs` เชื่อมกับทั้ง `worksync-network` และ `root_default` ซึ่งมีคอนเทนเนอร์ชื่อ `api` ของ Hostinger อยู่แล้ว ต้องใช้ `http://worksync-api:4000` เสมอ
- **ต้อง Restart `nextjs-app` หลัง Rebuild `api` ทุกครั้ง:** เพื่อล้าง DNS Cache ใน Connection Pool ของ Next.js ป้องกัน `ECONNREFUSED`
- **ห้าม Map Ports `80`, `443`, `5432` ใน `docker-compose.yml` หลัก:** พอร์ตเหล่านั้นถูก Traefik และ Hostinger Postgres ใช้งานอยู่บน VPS (สำหรับการรัน Local บนพอร์ต 80 ให้ใช้ `docker-compose.override.yml` ซึ่งถูก gitignore ไว้)
- **ห้ามใช้ `prisma migrate reset` หรือ `docker compose down -v`:** ใช้ `npx prisma db push` เท่านั้นเพื่อความปลอดภัยของข้อมูล Production
- **Mount เอกสาร Blueprint:** `docker-compose.yml` ต้อง mount `./docs/blueprint:/app/docs/blueprint:ro` เข้า service `api` เพื่อให้ Endpoint `/api/v1/system/blueprint` อ่านไฟล์ล่าสุดได้บน Production

---

## 3. Pre-Commit Checklist (No Doc, No Done)

- [ ] ทดสอบ Build ฝั่ง Backend (`cd api && npm run build`) และ Frontend (`cd web && npm run build`) ผ่าน 100%
- [ ] ตรวจสอบว่าไม่มี Secret / Password / Token จริงหลุดเข้าไปใน `docs/blueprint/*.md`
- [ ] หากมีการเพิ่ม/แก้ API Route, Model, Service หรือ Flow ให้อัปเดต `docs/blueprint/*.md` ให้ตรงกับโค้ดจริงก่อน Commit
- [ ] ตรวจสอบ `git status` ให้แน่ใจว่าไม่มีไฟล์ `.env` หรือ `docker-compose.override.yml` ถูก Track
