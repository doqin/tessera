# apps/chat-module — Chat/Prompt module (Module Federation remote)

Next.js 13.5.11 (App Router). Remote của Module Federation: expose `./ChatModule`
(`components/ChatModule.tsx`) cho Shell nạp lúc runtime. Vẫn chạy độc lập để dev/test riêng.

```bash
npm run dev -w chat-module   # http://localhost:3001 (trang độc lập)
npm run build -w chat-module # sinh .next/static/chunks/remoteEntry.js
```

- Cấu hình Module Federation + workaround: `next.config.js`.
- Tổ chức MVVM: `components/` (View), `hooks/` (ViewModel), `services/` (Model — gọi `/api/chat`, route handler proxy Groq giữ `GROQ_API_KEY` phía server; xem `.env.local.example`).
- Tool chạy client-side trong `services/tools.ts` (API công khai, có CORS): `get_weather`
  (Open-Meteo), `search_wikipedia`, `get_exchange_rate` (open.er-api.com), `get_crypto_price`
  (CoinGecko), `define_word` (dictionaryapi.dev). Kết quả được gửi ngược lại cho model (tool loop,
  tối đa 4 vòng — `services/toolRounds.ts`); chi tiết ở `specs/002-chat-module/spec.md` §9.
- Xem `apps/README.md`, `specs/002-chat-module/plan.md` và
  `docs/findings/R2-module-federation-nextjs-approuter.md` §13.
