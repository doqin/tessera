# UIT.SE.66 — Micro Frontend AI Agent UI (PoC)

Tìm hiểu kiến trúc Micro Frontend & ứng dụng với Next.js xây dựng UI Interactive cho AI Agent.
Đồ án 1 (SE) — Nguyễn Tuấn Khang, GVHD: ThS. Nguyễn Công Hoan.

## Tóm tắt

PoC gồm 1 Application Shell (Next.js App Router) + 2 Micro Frontend module (Chat/Prompt,
Tool-Invocation/Dashboard) độc lập triển khai, ghép lại thành 1 giao diện thống nhất qua Module
Federation. Chi tiết đầy đủ: xem `docs/reference/`.

## Quy trình phát triển: AI Coding Agent + Spec-Driven Development (SDD)

Đồ án dùng Claude Code làm Agent triển khai chính, kết hợp SDD để giữ specification làm nguồn
tham chiếu duy nhất trước khi viết code. Xem `CLAUDE.md` và `.specify/constitution.md`.

```
spec.md   → WHAT + WHY
plan.md   → HOW
tasks.md  → DO
```

## Cấu trúc repository

```
.specify/constitution.md   # nguyên tắc bất biến của đồ án
specs/                      # Spec Kit — 1 thư mục / 1 module
  001-shell-app/spec.md
  002-chat-module/spec.md
  003-dashboard-module/
  004-ui-ux-redesign/       # giao diện & tính năng trình diễn cho báo cáo
apps/                       # Next.js apps độc lập (shell, chat-module, dashboard-module)
packages/shared-ui/         # Design system dùng chung (dqcss — `@doqin/dqcss`)
tools/llm-trial/            # Script thử kết nối LLM API bằng dữ liệu mẫu
docs/reference/             # Project Charter, D1–D3, Tech Stack
tests/                      # Integration test giữa shell và module
e2e/                        # E2E Playwright (Shell nạp remote thật)
```

## Giao diện (spec 004)

- **Sáng/tối** và **VI/EN** ở trang `/settings`; lựa chọn được lưu và áp cho cả Shell lẫn remote
  (qua Integration Layer, không cần reload).
- **Ctrl/Cmd+K** hoặc ô tìm kiếm giữa top bar mở command palette: điều hướng, đổi theme, đổi ngôn
  ngữ, xoá lịch sử tool.
- **Chat**: gợi ý prompt, render Markdown (đậm/code/danh sách/link), sao chép – tạo lại – thử lại,
  dừng stream, timestamp + thời gian xử lý + badge tool, kết quả tool hiện ngay trong transcript và
  xuất hội thoại ra `.md`.
- **Dashboard**: KPI (lượt gọi, tỷ lệ thành công, độ trễ TB, số tool), timeline, tìm kiếm/lọc,
  panel chi tiết có sao chép JSON.
- **/overview**: sơ đồ kiến trúc 3 lớp + luồng Chat → store → Dashboard, dùng cho phần thuyết trình.

## Tech Stack đã chốt

Next.js **13.5.11** (App Router) + TypeScript · **Module Federation**
(`@module-federation/nextjs-mf`; Next.js Multi-Zones là phương án dự phòng) — hạ từ Next.js 15 vì
Module Federation chưa chạy được ở bản mới hơn, xem
`docs/findings/R2-module-federation-nextjs-approuter.md` · dqcss (`@doqin/dqcss`) · Zustand ·
Axios · ESLint + Prettier · Jest + React Testing Library · Playwright (E2E) · GitHub Actions · Vercel. Chi tiết:
`docs/reference/UIT.SE.66 - Tech Stack.xlsx`.

## Bắt đầu

```bash
npm install
npm run lint --workspaces --if-present
npm test --workspaces --if-present
```

### Chạy toàn bộ service cục bộ

Shell (`:3000`), Chat module (`:3001`), Dashboard module (`:3002`) — mở <http://localhost:3000>.

```bash
# Cách 1: Node (cần `npm install` trước). Ctrl+C dừng tất cả; `-- --only=shell,chat` để chạy một phần.
npm run dev:all

# Cách 2: Docker (không cần cài Node/npm trên máy host)
docker compose up --build
docker compose down
```

Remote được trình duyệt nạp trực tiếp qua `localhost`, nên 3 cổng trên phải rảnh. Đổi URL remote bằng
`NEXT_PUBLIC_CHAT_MODULE_URL` / `NEXT_PUBLIC_DASHBOARD_MODULE_URL` (Shell).

Thử kết nối LLM API (dữ liệu mẫu, không dùng dữ liệu thật — xem `tools/llm-trial/README.md`):

```bash
node tools/llm-trial/test-llm-connection.mjs
```
