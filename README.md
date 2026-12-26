# ScriptLab — Hệ thống thi trắc nghiệm

Ứng dụng web phục vụ ôn tập môn **Ngôn ngữ kịch bản**, sử dụng Node.js thuần và giao diện HTML/CSS/JavaScript.

## Cấu trúc project

- `backend/` — server Node.js, SQLite, migration dữ liệu, kiểm thử và script OAuth.
- `frontend/` — HTML/CSS/JavaScript tĩnh được backend phục vụ.
- `package.json`, `.env` và README ở root — lệnh chạy, cấu hình cục bộ và hướng dẫn.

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
- Lưu tài khoản, đề thi, kết quả và phiên làm bài trong SQLite.
- API kiểm tra câu trả lời; đáp án đúng không được gửi xuống trình duyệt trước khi nộp.

## Chạy ứng dụng

Cần cài Node.js 22.13 trở lên (project dùng module SQLite có sẵn trong Node.js). Frontend được backend phục vụ; không mở các file HTML trực tiếp.

Mở PowerShell tại thư mục project (thư mục chứa `package.json`) và chạy:

```powershell
cd "Your PATH"
npm install
npm start
```

`npm install` chỉ cần chạy lần đầu hoặc sau khi dependency thay đổi. Khi terminal báo server đang chạy, mở [http://localhost:3000](http://localhost:3000). Trang chủ sẽ chuyển người chưa đăng nhập đến `/login`; học viên đăng nhập đến `/home`, giáo viên đến `/teacher`.

Các lệnh thường dùng:

```powershell
npm run dev  # chạy chế độ tự khởi động lại khi sửa code
npm test     # chạy kiểm thử
```

Dừng server bằng `Ctrl+C` trong terminal đang chạy. Để đổi cổng, đặt biến trước khi chạy:

```powershell
$env:PORT = "4000"
npm start
```

Database SQLite được tạo tại `backend/data/scriptlab.db`. Đăng nhập Google và gửi OTP qua Gmail cần cấu hình OAuth trong `.env`; xem các mục bên dưới.

### Tạo tài khoản giáo viên

Tài khoản đăng ký thông thường có quyền học viên. Để cấp quyền giáo viên, chọn **Tôi là giáo viên** và nhập mã được quản trị viên cấp. Có thể cấu hình nhiều mã trong `.env` bằng biến `ADMIN_SETUP_KEYS`, phân cách bằng dấu phẩy; mỗi mã hợp lệ đều có thể cấp quyền giáo viên. Sau khi sửa `.env`, khởi động lại server.

### Cấu hình gửi OTP qua Gmail

OTP được gửi qua Gmail SMTP bằng OAuth 2.0, không dùng App Password hoặc SendGrid. Tạo OAuth Client trong Google Cloud Console và cho phép scope `https://mail.google.com/`. Thêm cả hai Authorized redirect URI sau vào OAuth Client:

```text
http://localhost
http://localhost:3000/api/auth/google/callback
```

Đảm bảo `.env` có Google OAuth Client ID/Secret và `GOOGLE_REDIRECT_URI=http://localhost`. Tạo Gmail refresh token một lần:

```powershell
npm run get-oauth-token
```

Hoàn tất xác thực trong trình duyệt, nhập authorization code và địa chỉ Gmail gửi OTP. Script [get-token.js](./backend/scripts/get-token.js) lưu refresh token cùng cấu hình SMTP vào `.env` (được Git ignore). Sau đó chạy `npm start`; không cần nhập lại token mỗi lần.

### Đăng nhập bằng Google

Đăng ký OAuth 2.0 Web application trong Google Cloud Console. Cùng OAuth Client dùng cho đăng nhập và gửi OTP; đăng ký cả hai Authorized redirect URI:

```text
http://localhost
http://localhost:3000/api/auth/google/callback
```

Lưu Client ID/Secret bằng `backend/scripts/setup-google-oauth.ps1`; tạo Gmail refresh token bằng `npm run get-oauth-token`. Cả hai được lưu trong `.env` (Git ignore). Sau đó `npm start` dùng lại cấu hình. Nút **Tiếp tục với Google** tự tạo tài khoản student nếu email đã xác minh chưa có trong hệ thống.

Nếu Gmail trả lỗi xác thực OAuth, chạy lại `npm run get-oauth-token`, xác nhận đúng tài khoản Gmail, scope `https://mail.google.com/` và URI `http://localhost`. Trong OAuth consent screen ở chế độ Testing, thêm Gmail đó làm Test user.

Sau khi cấu hình, luồng **Tạo tài khoản** sẽ gửi mã OTP 6 số để xác minh email trước khi tạo tài khoản. Luồng **Quên mật khẩu** ở trang đăng nhập cũng gửi OTP để đặt lại mật khẩu. OTP có hiệu lực 10 phút và chỉ cho phép tối đa 5 lần nhập sai cho mỗi yêu cầu.

### Nhập đề từ DOCX/TXT

Trong trang `/teacher`, chọn tệp DOCX hoặc TXT theo định dạng ở [tệp mẫu](./frontend/exam-template.txt). Mỗi câu phải bắt đầu bằng `Câu 1: nội dung câu hỏi`, mỗi lựa chọn ở một dòng theo dạng `A. Nội dung`, và đáp án đúng ghi thành `Đáp án: B`. Có thể khai báo `Tên đề`, `Chủ đề`, `Mô tả`, `Thời gian` và `Mức độ` ở đầu tệp. Câu hỏi và đáp án được giữ theo tệp, hiển thị dưới dạng chỉ xem; giáo viên có thể chỉnh thông tin và cài đặt đề trước khi lưu. Muốn sửa câu hỏi, hãy cập nhật tệp nguồn rồi nhập lại. Giới hạn tệp tải lên là 8 MB.

## Chạy kiểm thử

```bash
npm test
```

## API

- `GET /api/exams` — danh sách đề thi.
- `GET /api/exams/:id` — nội dung đề, không bao gồm đáp án đúng.
- `POST /api/auth/register` — tạo tài khoản với `accountType` là `student` hoặc `teacher`; loại giáo viên cần `adminSetupKey` hợp lệ.
- `POST /api/auth/register/request-otp` — lưu tài khoản mới vào SQLite ngay sau khi gửi OTP thành công; yêu cầu xác minh email.
- `POST /api/auth/register/verify-otp` — xác minh mã OTP và cấp phiên đăng nhập.
- `POST /api/auth/email-status` — kiểm tra email đã tồn tại hay còn mới trước khi gửi OTP đăng ký.
- `POST /api/auth/login` và `POST /api/auth/logout` — đăng nhập và đăng xuất bằng cookie phiên HTTP-only.
- `GET /api/auth/me` — thông tin tài khoản hiện tại.
- `GET /api/account`, `PUT /api/account/profile` — xem thông tin và cập nhật họ tên tài khoản của mình.
- `POST /api/account/email/request-otp`, `POST /api/account/email/verify-otp` — đổi email sau khi xác minh OTP.
- `DELETE /api/account` — xóa tài khoản và lịch sử thi sau khi xác nhận email.
- `GET /api/admin/users`, `PUT/DELETE /api/admin/users/:id` — quản lý tài khoản người dùng; chỉ giáo viên.
- `POST /api/exams` và `DELETE /api/exams/:id` — tạo/xóa đề; chỉ giáo viên được phép.
- `POST /api/exams/parse` — phân tích DOCX/TXT thành bản nháp; chỉ giáo viên được phép.
- `POST /api/attempts` — chấm và lưu kết quả cho tài khoản đang đăng nhập; body gồm `examId`, `answers`.
- `GET /api/attempts` — lịch sử của học viên đang đăng nhập; giáo viên có thể xem toàn bộ.

## Các trang

- `/login` — trang đăng nhập và đăng ký riêng.
- `/home` — tổng quan thống kê bài thi của học viên.
- `/assignments`, `/exams`, `/history` — đề từ giáo viên, kho đề và lịch sử thi.
- `/teacher/dashboard`, `/teacher/exams`, `/teacher/results` — tổng quan, quản lý đề và kết quả học viên. Các trang giáo viên được bảo vệ ở máy chủ.
- `/account` — cập nhật họ tên, đổi email qua OTP, đổi mật khẩu hoặc xóa tài khoản và dữ liệu liên quan.
- `/teacher/accounts` — giáo viên quản lý danh sách tài khoản, thông tin, vai trò và xóa tài khoản.

Phiên đăng nhập web được lưu trong bộ nhớ server và cần đăng nhập lại sau khi khởi động lại ứng dụng.

## Các API bổ sung

- `GET/POST/PUT/DELETE /api/exam-sessions` — phiên làm bài (lưu trong SQLite).
- `GET /api/exams/:id/edit`, `PUT /api/exams/:id` — sửa đề (giáo viên).
- `PUT /api/auth/password` — đổi mật khẩu.

## Cơ sở dữ liệu

Dữ liệu nằm trong `backend/data/scriptlab.db` (SQLite); cấu trúc bảng xem trong [backend/db.js](./backend/db.js). Lần chạy đầu tiên, dữ liệu từ các tệp JSON cũ trong `backend/data/` được chuyển sang tự động; các tệp JSON được giữ lại làm bản nguồn. Để sao lưu, tắt ứng dụng rồi chép `backend/data/scriptlab.db`.
