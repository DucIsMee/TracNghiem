const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const { promisify } = require('node:util');

const ROOT = __dirname;
const DEFAULT_DATA_DIR = path.join(ROOT, 'data');
const DEFAULT_PUBLIC_DIR = path.join(ROOT, 'public');
const COOKIE_NAME = 'scriptlab_session';
const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;
const MAX_BODY_BYTES = 1024 * 1024;
const scrypt = promisify(crypto.scrypt);
const MIME_TYPES = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp'
};

function sendJson(response, statusCode, payload, headers = {}) {
  response.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    ...headers
  });
  response.end(JSON.stringify(payload));
}

function readJsonBody(request) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let body = '';
    let tooLarge = false;

    request.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        tooLarge = true;
        reject(Object.assign(new Error('Nội dung gửi lên quá lớn.'), { statusCode: 413 }));
        return;
      }
      body += chunk;
    });

    request.on('end', () => {
      if (tooLarge) return;
      try {
        resolve(JSON.parse(body));
      } catch {
        reject(Object.assign(new Error('Dữ liệu JSON không hợp lệ.'), { statusCode: 400 }));
      }
    });

    request.on('error', reject);
  });
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function publicUser(user) {
  return { id: user.id, name: user.name, email: user.email, role: user.role };
}

function parseCookies(header = '') {
  return Object.fromEntries(header.split(';').map((part) => {
    const separator = part.indexOf('=');
    if (separator < 0) return ['', ''];
    const name = part.slice(0, separator).trim();
    try {
      return [name, decodeURIComponent(part.slice(separator + 1).trim())];
    } catch {
      return [name, ''];
    }
  }).filter(([name]) => name));
}

function createServer(options = {}) {
  const dataDir = options.dataDir || DEFAULT_DATA_DIR;
  const publicDir = options.publicDir || DEFAULT_PUBLIC_DIR;
  const examsFile = path.join(dataDir, 'exams.json');
  const attemptsFile = path.join(dataDir, 'attempts.json');
  const usersFile = path.join(dataDir, 'users.json');
  const setupKey = options.adminSetupKey ?? process.env.ADMIN_SETUP_KEY ?? '';

  fs.mkdirSync(dataDir, { recursive: true });
  const exams = JSON.parse(fs.readFileSync(examsFile, 'utf8'));
  if (!fs.existsSync(attemptsFile)) fs.writeFileSync(attemptsFile, '[]\n');
  if (!fs.existsSync(usersFile)) fs.writeFileSync(usersFile, '[]\n');
  let attempts = JSON.parse(fs.readFileSync(attemptsFile, 'utf8'));
  let users = JSON.parse(fs.readFileSync(usersFile, 'utf8'));
  const sessions = new Map();
  let writeQueue = Promise.resolve();

  function persistJson(file, value) {
    const serialized = `${JSON.stringify(value, null, 2)}\n`;
    writeQueue = writeQueue.then(async () => {
      const temporaryFile = `${file}.${crypto.randomUUID()}.tmp`;
      await fs.promises.writeFile(temporaryFile, serialized, { mode: 0o600 });
      await fs.promises.rename(temporaryFile, file);
    });
    return writeQueue;
  }

  function userFromRequest(request) {
    const token = parseCookies(request.headers.cookie)[COOKIE_NAME];
    const session = token && sessions.get(token);
    if (!session) return null;
    if (session.expiresAt <= Date.now()) {
      sessions.delete(token);
      return null;
    }
    return users.find((user) => user.id === session.userId) || null;
  }

  function requireUser(request, response) {
    const user = userFromRequest(request);
    if (!user) {
      sendJson(response, 401, { error: 'Vui lòng đăng nhập để tiếp tục.' });
      return null;
    }
    return user;
  }

  function requireAdmin(request, response) {
    const user = requireUser(request, response);
    if (user && user.role !== 'admin') {
      sendJson(response, 403, { error: 'Chỉ giáo viên mới được quản lý đề thi.' });
      return null;
    }
    return user;
  }

  function issueSession(user) {
    const token = crypto.randomBytes(32).toString('base64url');
    sessions.set(token, { userId: user.id, expiresAt: Date.now() + SESSION_TTL_SECONDS * 1000 });
    const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
    return `${COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_TTL_SECONDS}${secure}`;
  }

  async function handleRequest(request, response) {
    const url = new URL(request.url, 'http://localhost');
    const pathname = url.pathname;

    if (request.method === 'GET' && pathname === '/api/auth/me') {
      const user = userFromRequest(request);
      return sendJson(response, 200, { user: user ? publicUser(user) : null });
    }

    if (request.method === 'POST' && pathname === '/api/auth/register') {
      const body = await readJsonBody(request);
      if (!isRecord(body)) return sendJson(response, 400, { error: 'Thông tin đăng ký không hợp lệ.' });
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
      const password = typeof body.password === 'string' ? body.password : '';
      if (name.length < 2 || name.length > 50) {
        return sendJson(response, 400, { error: 'Họ tên phải có từ 2 đến 50 ký tự.' });
      }
      if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return sendJson(response, 400, { error: 'Địa chỉ email không hợp lệ.' });
      }
      if (password.length < 8 || password.length > 128) {
        return sendJson(response, 400, { error: 'Mật khẩu cần có từ 8 đến 128 ký tự.' });
      }
      if (users.some((user) => user.email === email)) {
        return sendJson(response, 409, { error: 'Email này đã được đăng ký.' });
      }

      const isAdmin = typeof body.adminSetupKey === 'string' && setupKey.length > 0
        && Buffer.byteLength(body.adminSetupKey) === Buffer.byteLength(setupKey)
        && crypto.timingSafeEqual(Buffer.from(body.adminSetupKey), Buffer.from(setupKey));
      if (body.adminSetupKey && !isAdmin) {
        return sendJson(response, 403, { error: 'Mã mở quyền giáo viên không chính xác.' });
      }
      const salt = crypto.randomBytes(16).toString('base64url');
      const passwordHash = await scrypt(password, salt, 64, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
      if (users.some((existingUser) => existingUser.email === email)) {
        return sendJson(response, 409, { error: 'Email này đã được đăng ký.' });
      }
      const user = {
        id: crypto.randomUUID(),
        name,
        email,
        passwordHash: `${salt}:${Buffer.from(passwordHash).toString('base64url')}`,
        role: isAdmin ? 'admin' : 'student',
        createdAt: new Date().toISOString()
      };
      users.push(user);
      await persistJson(usersFile, users);
      return sendJson(response, 201, { user: publicUser(user) }, { 'Set-Cookie': issueSession(user) });
    }

    if (request.method === 'POST' && pathname === '/api/auth/login') {
      const body = await readJsonBody(request);
      if (!isRecord(body) || typeof body.email !== 'string' || typeof body.password !== 'string') {
        return sendJson(response, 400, { error: 'Vui lòng nhập email và mật khẩu.' });
      }
      if (body.password.length < 8 || body.password.length > 128) {
        return sendJson(response, 400, { error: 'Mật khẩu cần có từ 8 đến 128 ký tự.' });
      }
      const user = users.find((item) => item.email === body.email.trim().toLowerCase());
      const [storedSalt, storedHash] = user?.passwordHash.split(':') || [];
      const salt = storedSalt || 'scriptlab-dummy-salt';
      const passwordHash = Buffer.from(
        await scrypt(body.password, salt, 64, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 })
      ).toString('base64url');
      const valid = storedHash && Buffer.byteLength(passwordHash) === Buffer.byteLength(storedHash)
        && crypto.timingSafeEqual(Buffer.from(passwordHash), Buffer.from(storedHash));
      if (!valid) return sendJson(response, 401, { error: 'Email hoặc mật khẩu không chính xác.' });
      return sendJson(response, 200, { user: publicUser(user) }, { 'Set-Cookie': issueSession(user) });
    }

    if (request.method === 'POST' && pathname === '/api/auth/logout') {
      const token = parseCookies(request.headers.cookie)[COOKIE_NAME];
      if (token) sessions.delete(token);
      return sendJson(response, 200, { ok: true }, {
        'Set-Cookie': `${COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`
      });
    }

    if (request.method === 'GET' && pathname === '/api/exams') {
      return sendJson(response, 200, exams.map((exam) => ({
        id: exam.id,
        title: exam.title,
        category: exam.category,
        description: exam.description,
        durationMinutes: exam.durationMinutes,
        difficulty: exam.difficulty,
        questionCount: exam.questions.length,
        createdBy: exam.createdBy || null
      })));
    }

    const examMatch = pathname.match(/^\/api\/exams\/([^/]+)$/);
    if (request.method === 'GET' && examMatch) {
      let examId;
      try {
        examId = decodeURIComponent(examMatch[1]);
      } catch {
        return sendJson(response, 400, { error: 'Mã đề thi không hợp lệ.' });
      }
      const exam = exams.find((item) => item.id === examId);
      if (!exam) return sendJson(response, 404, { error: 'Không tìm thấy đề thi.' });
      const { questions, ...details } = exam;
      return sendJson(response, 200, {
        ...details,
        questions: questions.map(({ correctOptionId, ...question }) => question)
      });
    }

    if (request.method === 'POST' && pathname === '/api/exams') {
      const user = requireAdmin(request, response);
      if (!user) return;
      const body = await readJsonBody(request);
      const validationError = validateExam(body);
      if (validationError) return sendJson(response, 400, { error: validationError });
      const exam = {
        id: crypto.randomUUID(),
        title: body.title.trim(),
        category: body.category.trim(),
        description: body.description.trim(),
        durationMinutes: body.durationMinutes,
        difficulty: body.difficulty,
        createdBy: user.id,
        questions: body.questions.map((question) => ({
          id: crypto.randomUUID(),
          text: question.text.trim(),
          options: question.options.map((option) => ({
            id: crypto.randomUUID(),
            text: option.text.trim()
          })),
          correctOptionId: question.options[question.correctOptionIndex].id
        }))
      };
      exams.unshift(exam);
      await persistJson(examsFile, exams);
      return sendJson(response, 201, {
        id: exam.id,
        title: exam.title,
        category: exam.category,
        description: exam.description,
        durationMinutes: exam.durationMinutes,
        difficulty: exam.difficulty,
        questionCount: exam.questions.length,
        createdBy: exam.createdBy
      });
    }

    if (request.method === 'DELETE' && examMatch) {
      const user = requireAdmin(request, response);
      if (!user) return;
      let examId;
      try {
        examId = decodeURIComponent(examMatch[1]);
      } catch {
        return sendJson(response, 400, { error: 'Mã đề thi không hợp lệ.' });
      }
      const index = exams.findIndex((exam) => exam.id === examId);
      if (index < 0) return sendJson(response, 404, { error: 'Không tìm thấy đề thi.' });
      exams.splice(index, 1);
      await persistJson(examsFile, exams);
      return sendJson(response, 200, { ok: true });
    }

    if (request.method === 'GET' && pathname === '/api/attempts') {
      const user = requireUser(request, response);
      if (!user) return;
      const visibleAttempts = user.role === 'admin'
        ? attempts
        : attempts.filter((attempt) => attempt.userId === user.id);
      return sendJson(response, 200, visibleAttempts);
    }

    if (request.method === 'POST' && pathname === '/api/attempts') {
      const user = requireUser(request, response);
      if (!user) return;
      const body = await readJsonBody(request);
      if (!isRecord(body)) return sendJson(response, 400, { error: 'Thông tin bài thi không hợp lệ.' });
      const exam = exams.find((item) => item.id === body.examId);
      if (!exam) return sendJson(response, 404, { error: 'Không tìm thấy đề thi.' });
      if (!body.answers || !isRecord(body.answers)) {
        return sendJson(response, 400, { error: 'Danh sách câu trả lời không hợp lệ.' });
      }

      for (const [questionId, optionId] of Object.entries(body.answers)) {
        const question = exam.questions.find((item) => item.id === questionId);
        if (!question || !question.options.some((option) => option.id === optionId)) {
          return sendJson(response, 400, { error: 'Câu trả lời chứa câu hỏi hoặc lựa chọn không hợp lệ.' });
        }
      }

      const review = exam.questions.map((question) => {
        const selectedOptionId = body.answers[question.id] || null;
        return {
          questionId: question.id,
          selectedOptionId,
          correctOptionId: question.correctOptionId,
          isCorrect: selectedOptionId === question.correctOptionId
        };
      });
      const correctCount = review.filter((answer) => answer.isCorrect).length;
      const attempt = {
        id: crypto.randomUUID(),
        userId: user.id,
        studentName: user.name,
        examId: exam.id,
        examTitle: exam.title,
        score: Math.round((correctCount / exam.questions.length) * 100),
        correctCount,
        totalQuestions: exam.questions.length,
        answers: Object.fromEntries(
          exam.questions
            .filter((question) => body.answers[question.id])
            .map((question) => [question.id, body.answers[question.id]])
        ),
        review,
        submittedAt: new Date().toISOString()
      };
      attempts.unshift(attempt);
      await persistJson(attemptsFile, attempts);
      return sendJson(response, 201, attempt);
    }

    if (request.method === 'GET' || request.method === 'HEAD') {
      let decodedPath;
      try {
        decodedPath = decodeURIComponent(pathname);
      } catch {
        return sendJson(response, 400, { error: 'Đường dẫn không hợp lệ.' });
      }
      const relativePath = decodedPath === '/' ? 'index.html' : decodedPath.replace(/^\/+/, '');
      const filePath = path.resolve(publicDir, relativePath);
      const relativeToPublic = path.relative(path.resolve(publicDir), filePath);
      if (relativeToPublic.startsWith('..') || path.isAbsolute(relativeToPublic)) {
        return sendJson(response, 403, { error: 'Không được phép truy cập tệp này.' });
      }
      fs.readFile(filePath, (error, content) => {
        if (error) return sendJson(response, 404, { error: 'Không tìm thấy trang.' });
        response.writeHead(200, {
          'Content-Type': MIME_TYPES[path.extname(filePath).toLowerCase()] || 'application/octet-stream'
        });
        response.end(request.method === 'HEAD' ? undefined : content);
      });
      return;
    }

    return sendJson(response, 404, { error: 'Không tìm thấy đường dẫn.' });
  }

  return http.createServer((request, response) => {
    handleRequest(request, response).catch((error) => {
      if (error.statusCode) return sendJson(response, error.statusCode, { error: error.message });
      console.error('Lỗi xử lý yêu cầu:', error);
      if (!response.headersSent) sendJson(response, 500, { error: 'Máy chủ gặp lỗi, vui lòng thử lại.' });
      else response.destroy();
    });
  });
}

function validateExam(body) {
  if (!isRecord(body)) return 'Thông tin đề thi không hợp lệ.';
  if (typeof body.title !== 'string' || body.title.trim().length < 3 || body.title.trim().length > 100) {
    return 'Tên đề thi phải có từ 3 đến 100 ký tự.';
  }
  if (typeof body.category !== 'string' || body.category.trim().length < 2 || body.category.trim().length > 40) {
    return 'Chủ đề phải có từ 2 đến 40 ký tự.';
  }
  if (typeof body.description !== 'string' || body.description.trim().length > 300) {
    return 'Mô tả đề thi không được vượt quá 300 ký tự.';
  }
  if (!Number.isInteger(body.durationMinutes) || body.durationMinutes < 1 || body.durationMinutes > 180) {
    return 'Thời lượng phải từ 1 đến 180 phút.';
  }
  if (!['Cơ bản', 'Trung bình', 'Nâng cao'].includes(body.difficulty)) {
    return 'Vui lòng chọn mức độ hợp lệ.';
  }
  if (!Array.isArray(body.questions) || body.questions.length < 2 || body.questions.length > 100) {
    return 'Đề thi cần có từ 2 đến 100 câu hỏi.';
  }
  for (const [index, question] of body.questions.entries()) {
    if (!isRecord(question) || typeof question.text !== 'string' || question.text.trim().length < 5 || question.text.trim().length > 500) {
      return `Nội dung câu ${index + 1} phải có từ 5 đến 500 ký tự.`;
    }
    if (!Array.isArray(question.options) || question.options.length < 2 || question.options.length > 6) {
      return `Câu ${index + 1} cần có từ 2 đến 6 lựa chọn.`;
    }
    if (!Number.isInteger(question.correctOptionIndex)
      || question.correctOptionIndex < 0
      || question.correctOptionIndex >= question.options.length) {
      return `Vui lòng chọn đáp án đúng cho câu ${index + 1}.`;
    }
    for (const option of question.options) {
      if (!isRecord(option) || typeof option.text !== 'string' || option.text.trim().length < 1 || option.text.trim().length > 200) {
        return `Mỗi lựa chọn ở câu ${index + 1} phải có từ 1 đến 200 ký tự.`;
      }
    }
  }
  return null;
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 3000;
  createServer().listen(port, () => {
    console.log(`Hệ thống thi trắc nghiệm đang chạy tại http://localhost:${port}`);
  });
}

module.exports = { createServer };
