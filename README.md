# ScriptLab — Hệ thống thi trắc nghiệm

Ứng dụng web phục vụ ôn tập môn **Ngôn ngữ kịch bản**, sử dụng Node.js thuần và giao diện HTML/CSS/JavaScript.

## Tính năng

- Ba đề thi mẫu về JavaScript căn bản, DOM và Node.js.
- Đăng ký, đăng nhập và đăng xuất tài khoản học viên.
- Phân quyền học viên/giáo viên; học viên chỉ xem được lịch sử thi của mình.
- Học viên xem thống kê bài đã làm, làm đề từ giáo viên và tra cứu lịch sử qua các trang riêng.
- Giáo viên nhập đề từ DOCX/TXT, rà soát bản xem trước, cấu hình đề và xóa đề.
- Giáo viên theo dõi thống kê, quản lý đề và xem kết quả học viên qua các trang riêng.
- Cài đặt đề: thời lượng, lịch mở/đóng, số lượt làm tối đa, trộn câu hỏi và trộn lựa chọn.
- Tìm kiếm, lọc đề theo chủ đề.
- Đồng hồ đếm ngược, điều hướng câu hỏi và đánh dấu tiến độ.
- Chấm điểm phía máy chủ, xem đáp án sau khi nộp và tự động nộp khi hết giờ.
- Lưu tài khoản, đề thi và kết quả trong các tệp JSON ở `data/`.
- API kiểm tra câu trả lời; đáp án đúng không được gửi xuống trình duyệt trước khi nộp.

## Chạy ứng dụng

Cần Node.js 22.13 trở lên (dùng module `node:sqlite` có sẵn). Ứng dụng không cần cài package bên ngoài.

```bash
npm start
```

Mở [http://localhost:3000](http://localhost:3000). Trang chủ tự chuyển người chưa đăng nhập đến trang `/login`; học viên đăng nhập sẽ đến `/home`, giáo viên đăng nhập sẽ đến `/teacher`. Để dùng cổng khác, thiết lập biến môi trường `PORT`.

### Tạo tài khoản giáo viên

Tài khoản đăng ký thông thường có quyền học viên. Để cấp quyền giáo viên an toàn, thiết lập mã bí mật trên máy chủ trước khi chạy ứng dụng:

PowerShell:

```powershell
$env:ADMIN_SETUP_KEY = "thay-bang-ma-bi-mat-cua-ban"
npm start
```

Sau đó chọn **Tạo tài khoản**, tích **Tôi là giáo viên** và nhập mã này vào trường **Mã mở quyền giáo viên**. Khi đăng nhập, tích **Tôi là giáo viên** để xác nhận loại tài khoản. Không chia sẻ mã này cho học viên. Khi không cần tạo thêm tài khoản giáo viên, hãy xóa biến môi trường hoặc đổi mã. Trong môi trường triển khai HTTPS, đặt `NODE_ENV=production` để cookie phiên có thuộc tính `Secure`.

### Nhập đề từ DOCX/TXT

Trong trang `/teacher`, chọn tệp DOCX hoặc TXT theo định dạng ở [tệp mẫu](./public/exam-template.txt). Mỗi câu phải bắt đầu bằng `Câu 1: nội dung câu hỏi`, mỗi lựa chọn ở một dòng theo dạng `A. Nội dung`, và đáp án đúng ghi thành `Đáp án: B`. Có thể khai báo `Tên đề`, `Chủ đề`, `Mô tả`, `Thời gian` và `Mức độ` ở đầu tệp. Câu hỏi và đáp án được giữ theo tệp, hiển thị dưới dạng chỉ xem; giáo viên có thể chỉnh thông tin và cài đặt đề trước khi lưu. Muốn sửa câu hỏi, hãy cập nhật tệp nguồn rồi nhập lại. Giới hạn tệp tải lên là 8 MB.

## Chạy kiểm thử

```bash
npm test
```

## API

- `GET /api/exams` — danh sách đề thi.
- `GET /api/exams/:id` — nội dung đề, không bao gồm đáp án đúng.
- `POST /api/auth/register` — tạo tài khoản với `accountType` là `student` hoặc `teacher`; loại giáo viên cần `adminSetupKey` hợp lệ.
- `POST /api/auth/login` và `POST /api/auth/logout` — đăng nhập và đăng xuất bằng cookie phiên HTTP-only.
- `GET /api/auth/me` — thông tin tài khoản hiện tại.
- `POST /api/exams` và `DELETE /api/exams/:id` — tạo/xóa đề; chỉ giáo viên được phép.
- `POST /api/exams/parse` — phân tích DOCX/TXT thành bản nháp; chỉ giáo viên được phép.
- `POST /api/attempts` — chấm và lưu kết quả cho tài khoản đang đăng nhập; body gồm `examId`, `answers`.
- `GET /api/attempts` — lịch sử của học viên đang đăng nhập; giáo viên có thể xem toàn bộ.

## Các trang

- `/login` — trang đăng nhập và đăng ký riêng.
- `/home` — tổng quan thống kê bài thi của học viên.
- `/assignments`, `/exams`, `/history` — đề từ giáo viên, kho đề và lịch sử thi.
- `/teacher/dashboard`, `/teacher/exams`, `/teacher/results` — tổng quan, quản lý đề và kết quả học viên. Các trang giáo viên được bảo vệ ở máy chủ.

Dữ liệu câu hỏi ban đầu nằm trong `data/exams.json`; tài khoản, đề mới và kết quả thi lần lượt lưu tại `data/users.json`, `data/exams.json` và `data/attempts.json`. Phiên đăng nhập được lưu trong bộ nhớ máy chủ và cần đăng nhập lại sau khi khởi động lại ứng dụng.

> Đây là bản nền tảng phục vụ học tập/đồ án, dùng JSON làm lưu trữ. Trước khi đưa lên môi trường công khai, nên chuyển sang cơ sở dữ liệu, bổ sung giới hạn thử đăng nhập và quy trình sao lưu.

## Các API bổ sung

- `GET/POST/PUT/DELETE /api/exam-sessions` — phiên làm bài (lưu tại `data/exam-sessions.json`).
- `GET /api/exams/:id/edit`, `PUT /api/exams/:id` — sửa đề (giáo viên).
- `PUT /api/auth/password` — đổi mật khẩu.

## Cơ sở dữ liệu

Dữ liệu nằm trong `data/scriptlab.db` (SQLite); cấu trúc bảng xem trong `db.js`. Lần chạy đầu tiên, dữ liệu từ các tệp `*.json` cũ được chuyển sang tự động; sau đó các tệp JSON không còn được dùng. Để sao lưu, tắt ứng dụng rồi chép tệp `scriptlab.db`.
