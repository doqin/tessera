# apps/shell — Application Shell (Module Federation host)

Next.js 13.5.11 (App Router). Host của Module Federation. Route:

- `/chat` — nạp remote `chat_module/ChatModule` từ `apps/chat-module`.
- `/dashboard` — nạp remote `dashboard_module/DashboardModule` từ `apps/dashboard-module`.
- `/overview` — sơ đồ kiến trúc 3 lớp; `/settings` — theme sáng/tối và ngôn ngữ VI/EN.

```bash
npm run dev -w shell       # http://localhost:3000 (cần chat-module :3001 / dashboard-module :3002 cho /chat, /dashboard)
npm run build -w shell
```

Hoặc chạy cả 3 app: `npm run dev:all` ở thư mục gốc.

- `NEXT_PUBLIC_CHAT_MODULE_URL` / `NEXT_PUBLIC_DASHBOARD_MODULE_URL` — URL gốc của chat-module /
  dashboard-module (mặc định `http://localhost:3001` / `http://localhost:3002`); đọc lúc build.
- Cấu hình Module Federation + workaround: `next.config.js`; runtime plugin báo lỗi nạp remote:
  `mf/errorRemotePlugin.js`.
- Xem `apps/README.md`, `specs/001-shell-app/plan.md` và
  `docs/findings/R2-module-federation-nextjs-approuter.md` §13.
