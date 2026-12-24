const fs = require("node:fs");
const path = require("node:path");
require("dotenv").config({ path: path.join(__dirname, "..", "..", ".env") });
const { google } = require("googleapis");
const readline = require("readline");

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout
});

const question = (text) => new Promise((resolve) => rl.question(text, resolve));

function saveEnv(values) {
  const envPath = path.join(__dirname, "..", "..", ".env");
  const lines = fs.existsSync(envPath)
    ? fs.readFileSync(envPath, "utf8").split(/\r?\n/)
    : [];
  for (const [key, value] of Object.entries(values)) {
    const line = `${key}=${JSON.stringify(value)}`;
    const matcher = new RegExp(`^\\s*${key}\\s*=`);
    const index = lines.findIndex((existing) => matcher.test(existing));
    if (index >= 0) lines[index] = line;
    else lines.push(line);
  }
  fs.writeFileSync(envPath, `${lines.join("\n").replace(/\n+$/, "")}\n`, "utf8");
}

async function main() {
  const clientId = process.env.GOOGLE_CLIENT_ID || await question("Google OAuth Client ID: ");
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET || await question("Google OAuth Client Secret: ");
  const redirectUri = process.env.GOOGLE_REDIRECT_URI || "http://localhost";
  const gmailAddress = process.env.SMTP_USER || await question("Gmail address used to send OTP: ");

  const oauth2Client = new google.auth.OAuth2(clientId.trim(), clientSecret.trim(), redirectUri);
  const authUrl = oauth2Client.generateAuthUrl({
    access_type: "offline",
    prompt: "consent",
    scope: ["https://mail.google.com/"]
  });

  console.log("\nMở URL sau trong trình duyệt để xác thực Gmail:");
  console.log(authUrl);
  console.log(`\nRedirect URI phải là: ${redirectUri}`);

  const authorizationResponse = (await question(
    "\nDán authorization code hoặc toàn bộ URL chuyển hướng của Google: "
  )).trim();
  let code = authorizationResponse;
  if (/^https?:\/\//i.test(authorizationResponse)) {
    code = new URL(authorizationResponse).searchParams.get("code") || "";
  }
  if (!code) {
    console.error("Không tìm thấy authorization code trong nội dung đã nhập.");
    rl.close();
    return;
  }
  try {
    const { tokens } = await oauth2Client.getToken(code);
    if (!tokens.refresh_token) {
      console.error("\nKhông nhận được refresh_token. Thu hồi quyền cũ, chạy lại và chọn tài khoản Gmail");
      console.error("hoặc bật lại Test user/Access trong OAuth consent screen.");
      return;
    }
    saveEnv({
      GOOGLE_CLIENT_ID: clientId.trim(),
      GOOGLE_CLIENT_SECRET: clientSecret.trim(),
      GOOGLE_REDIRECT_URI: redirectUri,
      SMTP_HOST: "smtp.gmail.com",
      SMTP_PORT: "465",
      SMTP_SECURE: "true",
      SMTP_AUTH_TYPE: "oauth2",
      SMTP_USER: gmailAddress.trim(),
      SMTP_FROM: `ScriptLab <${gmailAddress.trim()}>`,
      GMAIL_REFRESH_TOKEN: tokens.refresh_token
    });
    console.log("\nGmail OAuth đã cấu hình trong .env. File này không được Git theo dõi.");
    console.log("Chạy npm start để bật đăng nhập Google và gửi OTP qua Gmail OAuth 2.0.");
  } catch {
    console.error("\nKhông đổi được authorization code. Mã có thể đã hết hạn/đã dùng, hoặc redirect URI không khớp.");
    console.error("Chạy lại npm run get-oauth-token và xác thực lại.");
  } finally {
    rl.close();
  }
}

main();