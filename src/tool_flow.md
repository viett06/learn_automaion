[Bắt đầu hàm main()]
       │
       ▼ (Duyệt qua mảng tài khoản)
[Gọi hàm processAccount(email)]
       │
       ├─► 1. Gọi module 'fs' cấp phát 1 thư mục rác duy nhất tại hệ thống (/var/folders/...)
       ├─► 2. Bật Chrome bám chặt vào thư mục rác đó + Kích hoạt '--disable-blink-features' tàng hình
       │
       ▼ (Mở trang Meta AI)
[Thực thi hành động đầu tiên]
       │
       └─► Gọi bộ máy 'retryWithBackoff' ôm lấy nút "Sign up"
             ├─ Lần 1: Lỗi? Chờ 1.5s -> Nhân đôi thời gian chờ -> Chạy lại lần 2
             └─ Thành công? Chuyển tiếp ngay lập tức
       │
       ▼ (Giai đoạn Form Login/Signup)
[Kích hoạt hàm quét đa điểm 'waitForAnyXPath']
       │
       ├─ Biến thể A: Thấy nút "Use email" -> Click bằng sự kiện mô phỏng chuột vật lý (Block 2)
       └─ Biến thể B: Thấy ô input luôn -> Bỏ qua nút đệm, đi thẳng vào ô điền dữ liệu
       │
       ▼
[Gọi hàm typeText()]
       │
       └─ Mô phỏng cơ ngón tay: Gõ chữ 'l' -> Chờ 82ms -> Gõ chữ 'e' -> Chờ 110ms -> Điền xong
       │
       ▼ (Submit & Hoàn thành)
[Khối lệnh 'finally' luôn được gọi]
       │
       ├─ Ra lệnh browser.close() để cắt giải phóng hoàn toàn RAM của Chrome đang chiếm giữ
       └─ Gọi fs.rmSync() quét bay thư mục rác vừa sinh ra -> Trả ổ cứng về trạng thái nguyên vẹn