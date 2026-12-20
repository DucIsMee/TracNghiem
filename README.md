# ScriptLab — Hệ thống thi trắc nghiệm

Ứng dụng web phục vụ ôn tập môn **Ngôn ngữ kịch bản**, sử dụng Node.js thuần và giao diện HTML/CSS/JavaScript.

## Tính năng

- Ba đề thi mẫu về JavaScript căn bản, DOM và Node.js.
- Đăng ký, đăng nhập và đăng xuất tài khoản học viên.
- Phân quyền học viên/giáo viên; học viên chỉ xem được lịch sử thi của mình.
- Giáo viên tạo đề trắc nghiệm, thêm câu hỏi/lựa chọn và xóa đề.
- Tìm kiếm, lọc đề theo chủ đề.
- Đồng hồ đếm ngược, điều hướng câu hỏi và đánh dấu tiến độ.
- Chấm điểm phía máy chủ, xem đáp án sau khi nộp và tự động nộp khi hết giờ.
- Lưu tài khoản, đề thi và kết quả trong các tệp JSON ở `data/`.
- API kiểm tra câu trả lời; đáp án đúng không được gửi xuống trình duyệt trước khi nộp.

## Chạy ứng dụng

Cần Node.js 20 trở lên. Ứng dụng không cần cài package bên ngoài.

```bash
npm start
```

Mở [http://localhost:3000](http://localhost:3000). Để dùng cổng khác, thiết lập biến môi trường `PORT`.

### Tạo tài khoản giáo viên

Tài khoản đăng ký thông thường có quyền học viên. Để cấp quyền giáo viên an toàn, thiết lập mã bí mật trên máy chủ trước khi chạy ứng dụng:

PowerShell:

```powershell
$env:ADMIN_SETUP_KEY = "thay-bang-ma-bi-mat-cua-ban"
npm start
```

Sau đó chọn **Tạo tài khoản** và nhập mã này vào trường **Mã mở quyền giáo viên**. Không chia sẻ mã này cho học viên. Khi không cần tạo thêm tài khoản giáo viên, hãy xóa biến môi trường hoặc đổi mã. Trong môi trường triển khai HTTPS, đặt `NODE_ENV=production` để cookie phiên có thuộc tính `Secure`.

## Chạy kiểm thử

```bash
npm test
```

## API

- `GET /api/exams` — danh sách đề thi.
- `GET /api/exams/:id` — nội dung đề, không bao gồm đáp án đúng.
- `POST /api/auth/register` — tạo tài khoản học viên; có thể gửi `adminSetupKey` để tạo tài khoản giáo viên.
- `POST /api/auth/login` và `POST /api/auth/logout` — đăng nhập và đăng xuất bằng cookie phiên HTTP-only.
- `GET /api/auth/me` — thông tin tài khoản hiện tại.
- `POST /api/exams` và `DELETE /api/exams/:id` — tạo/xóa đề; chỉ giáo viên được phép.
- `POST /api/attempts` — chấm và lưu kết quả cho tài khoản đang đăng nhập; body gồm `examId`, `answers`.
- `GET /api/attempts` — lịch sử của học viên đang đăng nhập; giáo viên có thể xem toàn bộ.

Dữ liệu câu hỏi ban đầu nằm trong `data/exams.json`; tài khoản, đề mới và kết quả thi lần lượt lưu tại `data/users.json`, `data/exams.json` và `data/attempts.json`. Phiên đăng nhập được lưu trong bộ nhớ máy chủ và cần đăng nhập lại sau khi khởi động lại ứng dụng.

> Đây là bản nền tảng phục vụ học tập/đồ án, dùng JSON làm lưu trữ. Trước khi đưa lên môi trường công khai, nên chuyển sang cơ sở dữ liệu, bổ sung giới hạn thử đăng nhập và quy trình sao lưu.
