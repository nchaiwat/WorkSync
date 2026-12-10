# WorkSync — AI Agent Governance & Docs-as-Code Rules

> สำหรับกฎการ Deploy, Docker Network (`worksync-api:4000`), Port Constraints และ Database Safety ฉบับเต็ม โปรดอ่าน [`.agents/AGENTS.md`](./.agents/AGENTS.md) ควบคู่กันทุกครั้ง

## 1. Session Startup Protocol (บังคับทุกครั้ง)
ก่อนตอบคำถามเกี่ยวกับโครงสร้างระบบหรือแก้ไขโค้ด AI Agent ต้องอ่านไฟล์ใน `docs/blueprint/*.md` และ `HANDOFF.md` ก่อนเสมอ:
- `docs/blueprint/01-architecture.md`
- `docs/blueprint/02-business-flows.md`
- `docs/blueprint/03-functions-catalog.md`
- `docs/blueprint/04-data-and-api.md`
- `docs/blueprint/05-decisions-and-gotchas.md`

## 2. Post-Modification Rule (No Doc, No Done)
ทุกครั้งที่มีการเพิ่ม/แก้ไข API Route, Database Model, Service, Function หรือ Business Flow:
- ต้องอัปเดตไฟล์ที่เกี่ยวข้องใน `docs/blueprint/*.md` ให้ตรงกับโค้ดจริง 100% ก่อน `git commit`
- ห้ามใส่ Secret Key, Password, API Key, Connection String หรือ Token จริงลงใน `docs/blueprint/` เด็ดขาด (ISO 27001 Zero-Secrets Rule)
- ทดสอบ Build ทั้ง `api/` และ `web/` ให้ผ่านก่อน `git push origin main` เสมอ
