# Quant Terminal Cloud

Biểu đồ kiểu TradingView, tin tức tác động **Vàng / BTC / Dầu**, quản lý **copy trade MT5** (1 master → nhiều receiver).
Stack: **Supabase** (Postgres, Auth, Realtime, Edge Functions) · **Vercel** (Next.js) · **GitHub** (CI/CD).

Thiết kế đầy đủ: [docs/THIET-KE-HE-THONG.md](docs/THIET-KE-HE-THONG.md). Dựa trên Quant Terminal (MIT), xem `LICENSE`, `NOTICE`.

## Cấu trúc

```
apps/web/            Next.js 16 (App Router) → Vercel. Đăng nhập Supabase, dashboard
packages/core/       Chỉ báo, resample, backtest, quant checks (JS thuần, 140 test)
packages/shared/     Schema sự kiện copy trade, quy tắc tính lot/ánh xạ symbol, schema chấm tin (zod)
supabase/
  migrations/        Schema + RLS + RPC (create_mt5_account, ct_append_events, ct_pull…)
  functions/health/  Edge Function kiểm tra sống
  tests/smoke.sql    Kiểm tra RLS và RPC copy trade (chạy trong CI)
  seed.sql           Nguồn tin mặc định
mql5/                EA Master/Receiver (Giai đoạn 3)
.github/workflows/   ci.yml (mọi PR), deploy-supabase.yml (merge main)
```

## Chạy cục bộ

```bash
npm install
```

```bash
npm test
```

```bash
cp apps/web/.env.example apps/web/.env.local
```

Điền URL và publishable key của Supabase vào `apps/web/.env.local`, rồi:

```bash
npm run dev
```

Mở http://localhost:3000. Muốn chạy Supabase cục bộ (cần Docker): `npx supabase start`, rồi lấy URL/key mà lệnh in ra.

## Thiết lập lần đầu (làm một lần)

**1. Supabase**
1. Tạo project (khuyến nghị vùng Singapore nếu VPS MT5 ở châu Á).
2. Authentication → URL Configuration: Site URL = domain Vercel; Redirect URLs thêm `https://<domain>/auth/callback` và `https://*-<team>.vercel.app/auth/callback` (preview).
3. Lấy `Project ref`, `Publishable key`, mật khẩu DB.

**2. GitHub**
1. Tạo repo, push mã này lên nhánh `main`.
2. Settings → Secrets and variables → Actions: `SUPABASE_ACCESS_TOKEN` (từ supabase.com/dashboard/account/tokens), `SUPABASE_DB_PASSWORD`, `SUPABASE_PROJECT_ID`.
3. Settings → Environments → `production`: thêm người duyệt bắt buộc (migration chạm DB thật).
4. Settings → Branches: bảo vệ `main`, bắt buộc CI xanh + review.

**3. Vercel**
1. Import repo GitHub, **Root Directory = `apps/web`** (Vercel tự nhận npm workspaces).
2. Environment Variables: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (Production + Preview).
3. Kiểm tra: `https://<domain>/api/health` trả `"supabase":"configured"`.

**4. Tạo tài khoản admin.** Đăng ký tự do đã đóng: chỉ email có trong danh sách admin mới tạo được tài khoản.

1. SQL Editor của Supabase, thêm email của bạn vào danh sách (chỉ lưu mã băm):

   ```sql
   insert into private.admin_emails values (encode(extensions.digest(lower('<email của bạn>'), 'sha256'), 'hex')) on conflict do nothing;
   ```
2. Authentication → Users → Add user: nhập đúng email đó và mật khẩu, bật Auto Confirm User. Tài khoản có quyền admin ngay.
3. Vào web tại `/login?mode=email`.

Quên mật khẩu: bấm "Quên mật khẩu?" ở trang đó, rồi mở liên kết trong email bằng đúng trình duyệt vừa gửi yêu cầu. Địa chỉ web phải có trong Authentication → URL Configuration. Khi chưa cài SMTP riêng, Supabase chỉ gửi email tới thành viên của tổ chức Supabase và chỉ vài email mỗi giờ.

## Thành viên dùng mã

Thành viên vào app bằng một mã dạng `QT-XXXX-XXXX-XXXX-XXXX`, không phải cho biết tên, email hay số điện thoại.

- **Tạo mã:** ⚙ Quản trị → Thành viên dùng mã: chọn số mã, hạn dùng, số thiết bị, ghi chú. Mã chỉ hiện một lần, hãy chép ngay.
- **Gia hạn, khoá, cấp lại, xoá:** cũng ở trang đó, theo số thành viên (M-0001, M-0002…). Cấp lại mã giữ nguyên dữ liệu.
- **Thành viên thấy:** Biểu đồ, Thống kê, Backtest, Radar. Không có Dashboard, Tài khoản MT5, Copy Trading.
- **Cách hoạt động:** mỗi mã là một tài khoản Supabase ẩn danh; địa chỉ và mật khẩu đăng nhập là hai mã băm của mã (`packages/shared/src/member-code.js`), nên không nơi nào lưu mã. Edge Function `member-codes` tạo tài khoản, migration `*_member_codes.sql` giữ hạn dùng và số thiết bị.
- **Nói với thành viên:** "không yêu cầu thông tin cá nhân", đừng viết "không thu thập gì": Supabase và Vercel vẫn ghi địa chỉ IP và loại trình duyệt trong nhật ký máy chủ.

## Luồng phát hành

PR → CI (test, lint, typecheck, build, migration + smoke SQL trên Postgres sạch) → Vercel Preview → merge `main` → `deploy-supabase` (cần duyệt) + Vercel Production.

## Trạng thái

- [x] Giai đoạn 0 — monorepo, core + shared có test, schema + RLS, Auth, CI/CD
- [x] Nâng cấp theo tài liệu MT5 Copy Trading ([phân tích](docs/PHAN-TICH-NANG-CAP.md)): copy group, Pause/Stop/Emergency/Close All, risk limits, app shell tối, Dashboard, MT5 Accounts, Copy Trading, cấu hình Receiver
- [x] Giai đoạn 1 — biểu đồ cloud: /charts (Lightweight Charts, 7 khung TG, ~70 chỉ báo từ packages/core, đường giá, watchlist, layout lưu Supabase), /api/bars (broker M1 → Binance → Coinbase → Yahoo)
- [ ] Giai đoạn 2 — tin tức tác động
- [x] Giai đoạn 3 — copy trade MT5: Edge Functions ct-heartbeat/ct-ingest/ct-pull/ct-ack/ct-bars (ký HMAC, có test end-to-end), EA Master/Receiver + QT_SelfTest (xem mql5/README.md). Chưa chạy thử trên MT5 thật

Không phải khuyến nghị đầu tư.
