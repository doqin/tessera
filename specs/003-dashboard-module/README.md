# 003-dashboard-module

Thư mục SDD của Tool-Invocation/Dashboard module — remote Module Federation thứ hai
(`apps/dashboard-module`, :3002), được Shell nạp ở route `/dashboard`.

## Trạng thái

- **Giai đoạn:** đã hoàn thành (`spec.md` Status: Implemented). Tất cả task T001–T016 trong
  [`tasks.md`](./tasks.md) đã xong, gồm parse `parameters`/`result`, trạng thái "đang xử lý",
  coverage ≥70%, integration test Shell ⇄ Dashboard và đo NFR trên môi trường deploy.

## Tài liệu

| File                     | Nội dung                                                                |
| ------------------------ | ----------------------------------------------------------------------- |
| [`spec.md`](./spec.md)   | WHAT + WHY: user story, FR/NFR, acceptance criteria, edge case, Clarify |
| [`plan.md`](./plan.md)   | HOW: kiến trúc MVVM, cấu hình remote Module Federation                  |
| [`tasks.md`](./tasks.md) | DO: task atomic có thứ tự và trạng thái                                 |

Thứ tự bắt buộc theo SDD: `spec.md` → `plan.md` → `tasks.md` → code
(`.specify/constitution.md` §8).

## Ghi chú

- Checklist §10 trong `spec.md` vẫn chưa được tick; chưa rà soát lại sau khi viết plan và tasks.
- Mô hình remote MF dùng chung với Chat module: `specs/002-chat-module/plan.md` §2 và
  `docs/findings/R2-module-federation-nextjs-approuter.md` §13.
