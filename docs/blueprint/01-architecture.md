# 01 — สถาปัตยกรรมระบบ (System Architecture)

**แอปพลิเคชัน:** WorkSync (Task Tracking & Enterprise Collaboration Platform)  
**องค์กร:** บริษัท วินโดว์ เอเชีย จำกัด (มหาชน)  
**มาตรฐานความปลอดภัย:** Window Asia Central IAM Enterprise Integration Specification **v2.17.0** (Mode A: Cloud Two-Way)

---

## 1. Tech Stack หลัก

| ชั้นระบบ (Layer) | เทคโนโลยีและไลบรารี | หมายเหตุ |
| :--- | :--- | :--- |
| **Frontend Web / PWA** | Next.js 14 (App Router), React 18, TypeScript, Tailwind CSS | `output: 'standalone'`, Rewrites proxy ไปยัง `worksync-api:4000` |
| **Visualization & Export** | Recharts, SheetJS (`xlsx`), React Markdown (`react-markdown`, `remark-gfm`), Mermaid | แดชบอร์ด 4 มิติ, Gantt, Excel Export, System Blueprint |
| **Backend API** | NestJS 11 (TypeScript), Passport JWT, `bcrypt`, Nodemailer | Listen ที่ `0.0.0.0:4000` |
| **ORM & Database** | Prisma ORM v5.22.0 + PostgreSQL 16 | อัปเดตโครงสร้างด้วย `npx prisma db push` เท่านั้น |
| **Real-Time & Audio** | Server-Sent Events (SSE) + Web Audio API + HTML5 Canvas | Live Task Sync & Client-side Image Compression |
| **Reverse Proxy (VPS)** | Traefik (จัดการโดย Hostinger บน `root_default`) | ครอบพอร์ต 80/443 และ Terminate TLS สำหรับ `worksync.windowasia.com` |

---

## 2. แผนผังสถาปัตยกรรมและเครือข่าย (Topology Diagram)

```mermaid
flowchart TD
    User["User Browser / Mobile PWA"] -->|"HTTPS :443 (worksync.windowasia.com)"| Traefik["Traefik Reverse Proxy (Hostinger)"]
    Traefik -->|"HTTP :3000 via root_default"| NextJS["worksync-nextjs (:3000)"]
    NextJS -->|"Next.js Rewrites -> http://worksync-api:4000"| Api["worksync-api (:4000)"]
    Api -->|"Prisma ORM (:5432)"| Postgres["worksync-postgres (:5432)"]
    Api -->|"OIDC PKCE S256 / RS256 JWKS / OAuth Logout"| CIAM["Window Asia Central IAM (ciam.windowasia.com)"]
    CIAM -->|"M2M Group C (/api/v1/directory/*)"| NextJS
    Api -->|"Break-Glass Fallback"| ADGW["Internal AD Gateway"]
    Api -->|"SMTP / Daily Digest"| SMTP["SMTP Server"]
    Api -->|"Alerts & Task Notify"| Telegram["Telegram Bot API"]
    Api -->|"Read-Only + Zero-Training Headers"| LLM["External / Local LLM Providers"]
```

---

## 3. คอนเทนเนอร์ พอร์ต และเครือข่าย (Containers, Ports & Networks)

| Service / Container | Port ภายใน | Networks | ข้อกำหนดเครือข่ายสำคัญ |
| :--- | :---: | :--- | :--- |
| `worksync-nextjs` | `3000` | `worksync-network`, `root_default` | บน Local ใช้ `docker-compose.override.yml` map `80:3000`; บน VPS ห้าม map พอร์ต 80/443 ในไฟล์หลัก |
| `worksync-api` | `4000` | `worksync-network` | Bind `0.0.0.0:4000`, Next.js ต้องอ้างอิงผ่าน `http://worksync-api:4000` เท่านั้น (ห้ามใช้ `http://api:4000`) |
| `worksync-postgres` | `5432` | `worksync-network` | ห้าม map พอร์ต `5432` ออกสู่ Host บน VPS (ชนกับ Hostinger Postgres) |

---

## 4. การพึ่งพาระบบภายนอกและตัวแปรสภาพแวดล้อม (External Dependencies & Zero-Secrets Config)

- **การตั้งค่าแบบ Dynamic (Zero `.env` Dependency):** ค่าคอนฟิกของ Central IAM, Idle Timeout, AI Copilot และ SMTP ถูกจัดเก็บในตาราง `system_settings` เพื่อให้ปรับเปลี่ยนได้ทันทีโดยไม่ต้อง Rebuild Container
- **Environment Variables ที่ใช้ระดับ Container:** `DATABASE_URL`, `JWT_SECRET`, `PORT`, `NEXT_PUBLIC_API_URL`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `TELEGRAM_API_BASE_URL`, `AD_GATEWAY_URL`, `AD_APP_ID`, `AD_SECRET_KEY`, `BLUEPRINT_DIR` *(ไม่มีการเก็บค่า Secret จริงในเอกสารนี้)*
