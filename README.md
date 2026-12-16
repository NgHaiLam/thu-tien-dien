# Ứng dụng Thu Tiền Điện Nội Bộ (v2.0)

Ứng dụng Web App chuẩn Responsive & PWA hỗ trợ cả **Cloud 24/7 (Supabase PostgreSQL + GitHub Pages HTTPS)** và **Tự host nội bộ (Node.js + SQLite WAL)**.

## 🌐 Phiên bản Online 24/7 (HTTPS - dùng được 4G & Zalo Share Sheet)
* **Trang Web App:** https://nghailam.github.io/thu-tien-dien/
* **Backend API + CSDL PostgreSQL:** Supabase Singapore (`oqeljwbdcwozuczfruga`) — lưu dữ liệu vĩnh viễn, miễn phí 24/7, bật RLS mặc định bảo vệ toàn bộ bảng dữ liệu.

## 1. Tài khoản mặc định (Hãy đổi PIN sau khi đăng nhập)
| Vai trò | Tên đăng nhập | Mật khẩu / Mã PIN |
| :--- | :--- | :--- |
| Kế toán / Quản trị viên | `ketoan` | `123456` |
| Nhân viên thu tiền 1 | `nhanvien1` | `1111` |
| Nhân viên thu tiền 2 | `nhanvien2` | `2222` |

## 2. Chạy ứng dụng trên máy tính văn phòng

### Chế độ vận hành chính thức (1 cổng duy nhất `3001`)
```powershell
npm run build
npm start
```
Mở trình duyệt tại: `http://localhost:3001`

### Chế độ lập trình (Development)
Mở 2 cửa sổ terminal:
```powershell
npm run dev:server
npm run dev:client
```

### Chạy kiểm thử tự động (Unit Tests công nợ & Excel)
```powershell
npm test
```

## 3. Cho điện thoại đi thu ngoài đường (4G) & Mở khóa HTTPS cho Zalo/Clipboard
Trình duyệt điện thoại yêu cầu **HTTPS** để nút *Chuẩn bị gửi Zalo + QR* tự động sao chép tin nhắn và mở bảng chia sẻ ảnh QR sang Zalo.

Cách nhanh & miễn phí nhất bằng **Cloudflare Tunnel** (không cần mở port modem):
1. Tải `cloudflared` (Windows): `winget install Cloudflare.cloudflared`
2. Khi ứng dụng đang chạy ở cổng `3001`, mở thêm 1 cửa sổ terminal chạy:
   ```powershell
   cloudflared tunnel --url http://localhost:3001
   ```
3. Copy đường dẫn `https://....trycloudflare.com` (hoặc gắn tên miền cố định trên Cloudflare Zero Trust miễn phí) gửi cho nhân viên mở trên điện thoại và chọn **"Thêm vào màn hình chính" (PWA)**.

## 4. Sao lưu dữ liệu SQLite
* File cơ sở dữ liệu chính: `data/thu-tien-dien.sqlite` (chế độ `WAL`).
* Hệ thống **tự động sao lưu mỗi ngày** vào thư mục `data/backups/` (giữ tối đa 30 bản gần nhất).
* Kế toán có thể vào tab **Cài đặt -> Sao lưu CSDL** để tạo bản sao lưu tức thì và tải về lưu trữ dự phòng.
