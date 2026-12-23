const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const { promisify } = require('node:util');
const { openDatabase } = require('./db');

const ROOT = __dirname;
const DEFAULT_DATA_DIR = path.join(ROOT, 'data');
const DEFAULT_PUBLIC_DIR = path.join(ROOT, 'public');
const COOKIE_NAME = 'scriptlab_session';
const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;
const MAX_BODY_BYTES = 1024 * 1024;
const MAX_DOCUMENT_BYTES = 8 * 1024 * 1024;
// Cho phép trễ vài giây do mạng khi nộp bài lúc hết giờ.
const SUBMIT_GRACE_MS = 10 * 1000;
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

function readRawBody(request, maximumBytes = MAX_DOCUMENT_BYTES) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    let tooLarge = false;

    request.on('data', (chunk) => {
      size += chunk.length;
      if (size > maximumBytes) {
        tooLarge = true;
        reject(Object.assign(new Error('Tệp tải lên vượt quá dung lượng 8 MB.'), { statusCode: 413 }));
        return;
      }
      chunks.push(chunk);
    });

    request.on('end', () => {
      if (!tooLarge) resolve(Buffer.concat(chunks));
    });

    request.on('error', reject);
  });
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function decodeXmlText(value) {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function extractDocxParagraphs(buffer) {
  let endOffset = -1;
  const searchStart = Math.max(0, buffer.length - 65557);
  for (let offset = buffer.length - 22; offset >= searchStart; offset -= 1) {
    if (buffer.readUInt32LE(offset) === 0x06054b50) {
      endOffset = offset;
      break;
    }
  }
  if (endOffset < 0) throw new Error('Tệp DOCX không có cấu trúc ZIP hợp lệ.');

  const entryCount = buffer.readUInt16LE(endOffset + 10);
  let centralOffset = buffer.readUInt32LE(endOffset + 16);
  let documentXml = null;
  for (let entryIndex = 0; entryIndex < entryCount; entryIndex += 1) {
    if (centralOffset + 46 > buffer.length || buffer.readUInt32LE(centralOffset) !== 0x02014b50) {
      throw new Error('Danh sách nội dung trong tệp DOCX không hợp lệ.');
    }
    const compressionMethod = buffer.readUInt16LE(centralOffset + 10);
    const compressedSize = buffer.readUInt32LE(centralOffset + 20);
    const uncompressedSize = buffer.readUInt32LE(centralOffset + 24);
    const nameLength = buffer.readUInt16LE(centralOffset + 28);
    const extraLength = buffer.readUInt16LE(centralOffset + 30);
    const commentLength = buffer.readUInt16LE(centralOffset + 32);
    const localHeaderOffset = buffer.readUInt32LE(centralOffset + 42);
    const entryName = buffer.toString('utf8', centralOffset + 46, centralOffset + 46 + nameLength);

    if (entryName === 'word/document.xml') {
      if (uncompressedSize > MAX_DOCUMENT_BYTES || localHeaderOffset + 30 > buffer.length
        || buffer.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
        throw new Error('Nội dung chính trong tệp DOCX không hợp lệ.');
      }
      const localNameLength = buffer.readUInt16LE(localHeaderOffset + 26);
      const localExtraLength = buffer.readUInt16LE(localHeaderOffset + 28);
      const dataOffset = localHeaderOffset + 30 + localNameLength + localExtraLength;
      const compressedEnd = dataOffset + compressedSize;
      if (compressedEnd > buffer.length) throw new Error('Tệp DOCX bị thiếu dữ liệu.');
      const compressedData = buffer.subarray(dataOffset, compressedEnd);
      if (compressionMethod === 0) documentXml = compressedData;
      else if (compressionMethod === 8) {
        documentXml = zlib.inflateRawSync(compressedData, { maxOutputLength: MAX_DOCUMENT_BYTES });
      } else {
        throw new Error('Tệp DOCX sử dụng kiểu nén không được hỗ trợ.');
      }
      if (documentXml.length !== uncompressedSize) throw new Error('Không thể giải nén nội dung tệp DOCX.');
      break;
    }
    centralOffset += 46 + nameLength + extraLength + commentLength;
  }

  if (!documentXml) throw new Error('Không tìm thấy nội dung văn bản trong tệp DOCX.');
  const xml = documentXml.toString('utf8');
  return [...xml.matchAll(/<w:p(?:\s[^>]*)?>([\s\S]*?)<\/w:p>/g)]
    .map((paragraph) => [...paragraph[1].matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g)]
      .map((text) => decodeXmlText(text[1]))
      .join('')
      .trim())
    .filter(Boolean);
}

function parseExamText(text) {
  const paragraphs = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const exam = {
    title: 'Đề thi nhập từ tệp',
    category: 'JavaScript',
    description: '',
    durationMinutes: 15,
    difficulty: 'Cơ bản',
    questions: []
  };
  let currentQuestion = null;

  for (const paragraph of paragraphs) {
    let match = paragraph.match(/^(?:Tên đề(?: thi)?|Tiêu đề|Title)\s*:\s*(.+)$/i);
    if (match) {
      exam.title = match[1].trim();
      continue;
    }
    match = paragraph.match(/^(?:Chủ đề|Chủ điểm|Category)\s*:\s*(.+)$/i);
    if (match) {
      exam.category = match[1].trim();
      continue;
    }
    match = paragraph.match(/^(?:Mô tả|Description)\s*:\s*(.+)$/i);
    if (match) {
      exam.description = match[1].trim();
      continue;
    }
    match = paragraph.match(/^(?:Thời gian|Thời lượng|Duration)\s*:\s*(\d+)\s*(?:phút|minutes?)?$/i);
    if (match) {
      exam.durationMinutes = Number(match[1]);
      continue;
    }
    match = paragraph.match(/^(?:Mức độ|Độ khó|Difficulty)\s*:\s*(.+)$/i);
    if (match) {
      const difficulty = match[1].trim().toLocaleLowerCase('vi');
      exam.difficulty = difficulty.includes('nâng') || difficulty.includes('advanced')
        ? 'Nâng cao'
        : difficulty.includes('trung') || difficulty.includes('medium')
          ? 'Trung bình'
          : 'Cơ bản';
      continue;
    }
    match = paragraph.match(/^(?:Câu|Cau|Question|Q)\s*\d+\s*[.:)\-]\s*(.+)$/i);
    if (match) {
      currentQuestion = { text: match[1].trim(), options: [], correctOptionIndex: -1 };
      exam.questions.push(currentQuestion);
      continue;
    }
    match = paragraph.match(/^(?:Đáp án(?: đúng)?|Dap an(?: dung)?|Correct answer|Answer)\s*:\s*([A-F])\s*$/i);
    if (match && currentQuestion) {
      currentQuestion.correctOptionIndex = match[1].toUpperCase().charCodeAt(0) - 65;
      continue;
    }
    match = paragraph.match(/^([A-F])\s*[.)\-:]\s*(.+)$/i);
    if (match && currentQuestion) {
      currentQuestion.options.push({ text: match[2].trim() });
    } else if (currentQuestion && currentQuestion.options.length === 0) {
      currentQuestion.text = `${currentQuestion.text} ${paragraph}`.trim();
    } else if (currentQuestion && currentQuestion.options.length > 0) {
      const lastOption = currentQuestion.options[currentQuestion.options.length - 1];
      lastOption.text = `${lastOption.text} ${paragraph}`.trim();
    }
  }

  if (!exam.questions.length) {
    throw new Error('Không tìm thấy câu hỏi. Dùng dòng “Câu 1: nội dung câu hỏi” để bắt đầu mỗi câu.');
  }
  if (exam.questions.length < 2) throw new Error('Đề cần có ít nhất 2 câu hỏi.');
  for (const [index, question] of exam.questions.entries()) {
    if (question.options.length < 2) throw new Error(`Câu ${index + 1} cần có ít nhất 2 lựa chọn dạng A. ..., B. ...`);
    if (question.options.length > 6) throw new Error(`Câu ${index + 1} có quá 6 lựa chọn.`);
    if (question.correctOptionIndex < 0 || question.correctOptionIndex >= question.options.length) {
      throw new Error(`Thiếu hoặc sai dòng “Đáp án: A” cho câu ${index + 1}.`);
    }
  }
  const validationError = validateExam(exam);
  if (validationError) throw new Error(validationError);
  return exam;
}

function parseExamDocument(buffer, contentType) {
  const normalizedType = contentType.split(';')[0].trim().toLowerCase();
  let text;
  if (normalizedType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') {
    text = extractDocxParagraphs(buffer).join('\n');
  } else if (normalizedType === 'text/plain') {
    text = buffer.toString('utf8');
  } else {
    throw Object.assign(new Error('Chỉ hỗ trợ tệp DOCX hoặc TXT.'), { statusCode: 415 });
  }
  return parseExamText(text);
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
  const setupKey = options.adminSetupKey ?? process.env.ADMIN_SETUP_KEY ?? 'giaovien2026';

  // Đọc vào bộ nhớ khi khởi động; mọi thay đổi được ghi vào SQLite trước rồi mới cập nhật bộ nhớ.
  const db = openDatabase(dataDir);
  const exams = db.loadExams();
  const attempts = db.loadAttempts();
  const users = db.loadUsers();
  let examSessions = db.loadSessions();
  const sessions = new Map();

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

  function getExamAccess(exam, user) {
    const now = Date.now();
    const attemptsUsed = user
      ? attempts.filter((attempt) => attempt.userId === user.id && attempt.examId === exam.id).length
      : 0;
    const maxAttempts = Number.isInteger(exam.maxAttempts) ? exam.maxAttempts : 0;
    if (exam.startAt && Date.parse(exam.startAt) > now) {
      return { attemptsUsed, canAttempt: false, availabilityMessage: 'Đề thi chưa mở.' };
    }
    if (exam.endAt && Date.parse(exam.endAt) < now) {
      return { attemptsUsed, canAttempt: false, availabilityMessage: 'Đề thi đã đóng.' };
    }
    if (user?.role !== 'admin' && maxAttempts > 0 && attemptsUsed >= maxAttempts) {
      return { attemptsUsed, canAttempt: false, availabilityMessage: 'Bạn đã làm hết số lượt cho phép.' };
    }
    return {
      attemptsUsed,
      canAttempt: true,
      availabilityMessage: ''
    };
  }

  // Đề có giới hạn lượt hoặc khung giờ thì học viên bắt buộc phải bắt đầu phiên trước khi nộp.
  function isRestricted(exam) {
    return exam.maxAttempts > 0 || Boolean(exam.startAt) || Boolean(exam.endAt);
  }

  function outOfAttempts(user, exam) {
    return user.role !== 'admin' && exam.maxAttempts > 0
      && attempts.filter((item) => item.userId === user.id && item.examId === exam.id).length >= exam.maxAttempts;
  }

  function recordAttempt(user, exam, answers) {
    const review = exam.questions.map((question) => {
      const selectedOptionId = answers[question.id] || null;
      const textOf = (id) => question.options.find((option) => option.id === id)?.text || null;
      return {
        questionId: question.id,
        questionText: question.text,
        selectedText: textOf(selectedOptionId),
        correctText: textOf(question.correctOptionId),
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
      role: user.role,
      examId: exam.id,
      examTitle: exam.title,
      score: Math.round((correctCount / exam.questions.length) * 100),
      correctCount,
      totalQuestions: exam.questions.length,
      answers: Object.fromEntries(
        exam.questions
          .filter((question) => answers[question.id])
          .map((question) => [question.id, answers[question.id]])
      ),
      review,
      submittedAt: new Date().toISOString()
    };
    db.saveAttempt(attempt);
    attempts.unshift(attempt);
    return attempt;
  }

  // Bỏ dở một đề có giới hạn lượt thì vẫn tính một lượt, chấm theo các câu đã lưu.
  function abandonSession(user, session) {
    const exam = session && exams.find((item) => item.id === session.examId);
    if (!exam || user.role === 'admin' || !(exam.maxAttempts > 0) || outOfAttempts(user, exam)) return;
    recordAttempt(user, exam, session.answers);
  }

  function examSessionView(session) {
    return {
      examId: session.examId,
      seed: session.seed,
      answers: session.answers,
      remainingSeconds: Math.max(0, Math.ceil((session.deadline - Date.now()) / 1000))
    };
  }

  function removeExamSession(userId) {
    db.deleteSession(userId);
    examSessions = examSessions.filter((session) => session.userId !== userId);
  }

  function validAnswers(exam, answers) {
    return isRecord(answers) && Object.entries(answers).every(([questionId, optionId]) => {
      const question = exam.questions.find((item) => item.id === questionId);
      return question && question.options.some((option) => option.id === optionId);
    });
  }

  async function handleExamSession(request, response) {
    const user = requireUser(request, response);
    if (!user) return;
    const current = () => examSessions.find((session) => session.userId === user.id);

    if (request.method === 'GET') {
      const session = current();
      const active = session && exams.some((exam) => exam.id === session.examId);
      return sendJson(response, 200, { session: active ? examSessionView(session) : null });
    }
    if (request.method === 'DELETE') {
      abandonSession(user, current());
      removeExamSession(user.id);
      return sendJson(response, 200, { ok: true });
    }

    const body = await readJsonBody(request);
    const exam = isRecord(body) && exams.find((item) => item.id === body.examId);
    if (!exam) return sendJson(response, 404, { error: 'Không tìm thấy đề thi.' });
    let session = current();

    if (request.method === 'POST') {
      // Đang có phiên của đề này thì làm tiếp, đồng hồ không được đặt lại.
      if (session?.examId !== exam.id) {
        abandonSession(user, session);
        const access = getExamAccess(exam, user);
        if (!access.canAttempt) return sendJson(response, 403, { error: access.availabilityMessage });
        const durationEnd = Date.now() + exam.durationMinutes * 60 * 1000;
        session = {
          userId: user.id,
          examId: exam.id,
          seed: crypto.randomInt(2 ** 31),
          deadline: exam.endAt ? Math.min(durationEnd, Date.parse(exam.endAt)) : durationEnd,
          answers: {}
        };
        db.saveSession(session);
        examSessions = [...examSessions.filter((item) => item.userId !== user.id), session];
      }
      return sendJson(response, 200, { session: examSessionView(session) });
    }

    if (!session || session.examId !== exam.id || Date.now() > session.deadline + SUBMIT_GRACE_MS) {
      return sendJson(response, 409, { error: 'Phiên làm bài đã kết thúc.' });
    }
    if (!validAnswers(exam, body.answers)) {
      return sendJson(response, 400, { error: 'Danh sách câu trả lời không hợp lệ.' });
    }
    db.saveSession({ ...session, answers: body.answers });
    session.answers = body.answers;
    return sendJson(response, 200, { ok: true });
  }

  async function handleRequest(request, response) {
    const url = new URL(request.url, 'http://localhost');
    let pathname = url.pathname;
    const user = userFromRequest(request);
    const roleHome = (account) => account?.role === 'admin' ? '/teacher' : '/home';

    if (request.method === 'GET' && pathname === '/') {
      response.writeHead(302, { Location: user ? roleHome(user) : '/login' });
      return response.end();
    }

    if (request.method === 'GET' && pathname === '/login') {
      if (user) {
        response.writeHead(302, { Location: roleHome(user) });
        return response.end();
      }
      pathname = '/login.html';
    }

    const studentPages = new Set(['/home', '/exams', '/assignments', '/history']);
    if (request.method === 'GET' && studentPages.has(pathname)) {
      if (!user) {
        response.writeHead(302, { Location: '/login' });
        return response.end();
      }
      if (user.role === 'admin') {
        response.writeHead(302, { Location: '/teacher' });
        return response.end();
      }
      pathname = '/index.html';
    }

    if (request.method === 'GET' && pathname === '/index.html') {
      if (!user) {
        response.writeHead(302, { Location: '/login' });
        return response.end();
      }
      if (user.role === 'admin') {
        response.writeHead(302, { Location: '/teacher' });
        return response.end();
      }
    }

    const teacherPages = new Set(['/teacher', '/teacher/dashboard', '/teacher/exams', '/teacher/results']);
    if (request.method === 'GET' && teacherPages.has(pathname)) {
      if (!user || user.role !== 'admin') {
        response.writeHead(302, { Location: user ? '/home' : '/login' });
        return response.end();
      }
      pathname = '/teacher.html';
    }

    if (request.method === 'GET' && pathname === '/teacher.html' && (!user || user.role !== 'admin')) {
      response.writeHead(302, { Location: user ? '/home' : '/login' });
      return response.end();
    }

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
      if (body.accountType !== undefined && !['student', 'teacher'].includes(body.accountType)) {
        return sendJson(response, 400, { error: 'Loại tài khoản không hợp lệ.' });
      }
      if (body.accountType === 'teacher' && !isAdmin) {
        return sendJson(response, 403, { error: 'Cần mã mở quyền giáo viên hợp lệ để tạo tài khoản giáo viên.' });
      }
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
      db.saveUser(user);
      users.push(user);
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
      if (body.accountType !== undefined && !['student', 'teacher'].includes(body.accountType)) {
        return sendJson(response, 400, { error: 'Vui lòng chọn loại tài khoản hợp lệ.' });
      }
      if (body.accountType && body.accountType !== (user.role === 'admin' ? 'teacher' : 'student')) {
        return sendJson(response, 403, {
          error: body.accountType === 'teacher'
            ? 'Tài khoản này không có quyền giáo viên.'
            : 'Đây là tài khoản giáo viên. Hãy chọn “Tôi là giáo viên”.'
        });
      }
      return sendJson(response, 200, { user: publicUser(user) }, { 'Set-Cookie': issueSession(user) });
    }

    if (request.method === 'PUT' && pathname === '/api/auth/password') {
      const account = requireUser(request, response);
      if (!account) return;
      const body = await readJsonBody(request);
      const validLength = (value) => typeof value === 'string' && value.length >= 8 && value.length <= 128;
      if (!isRecord(body) || !validLength(body.currentPassword) || !validLength(body.newPassword)) {
        return sendJson(response, 400, { error: 'Mật khẩu cần có từ 8 đến 128 ký tự.' });
      }
      const hash = async (password, salt) => Buffer.from(
        await scrypt(password, salt, 64, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 })
      ).toString('base64url');
      const [storedSalt, storedHash] = account.passwordHash.split(':');
      const currentHash = await hash(body.currentPassword, storedSalt);
      if (!crypto.timingSafeEqual(Buffer.from(currentHash), Buffer.from(storedHash))) {
        return sendJson(response, 403, { error: 'Mật khẩu hiện tại không đúng.' });
      }
      const salt = crypto.randomBytes(16).toString('base64url');
      const passwordHash = `${salt}:${await hash(body.newPassword, salt)}`;
      db.saveUser({ ...account, passwordHash });
      account.passwordHash = passwordHash;
      // Đăng xuất mọi thiết bị khác rồi cấp phiên mới cho thiết bị này.
      for (const [token, session] of sessions) {
        if (session.userId === account.id) sessions.delete(token);
      }
      return sendJson(response, 200, { ok: true }, { 'Set-Cookie': issueSession(account) });
    }

    if (pathname === '/api/exam-sessions' && ['GET', 'POST', 'PUT', 'DELETE'].includes(request.method)) {
      return handleExamSession(request, response);
    }

    if (request.method === 'POST' && pathname === '/api/auth/logout') {
      const token = parseCookies(request.headers.cookie)[COOKIE_NAME];
      if (token) sessions.delete(token);
      return sendJson(response, 200, { ok: true }, {
        'Set-Cookie': `${COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`
      });
    }

    if (request.method === 'GET' && pathname === '/api/exams') {
      const currentUser = userFromRequest(request);
      return sendJson(response, 200, exams.map((exam) => ({
          id: exam.id,
          title: exam.title,
          category: exam.category,
          description: exam.description,
          durationMinutes: exam.durationMinutes,
          difficulty: exam.difficulty,
          questionCount: exam.questions.length,
          createdBy: exam.createdBy || null,
          createdByName: users.find((item) => item.id === exam.createdBy)?.name || null,
          maxAttempts: Number.isInteger(exam.maxAttempts) ? exam.maxAttempts : 0,
          startAt: exam.startAt || null,
          endAt: exam.endAt || null,
          shuffleQuestions: exam.shuffleQuestions === true,
          shuffleOptions: exam.shuffleOptions === true,
          ...getExamAccess(exam, currentUser)
        })));
    }

    if (request.method === 'POST' && pathname === '/api/exams/parse') {
      const user = requireAdmin(request, response);
      if (!user) return;
      const contentType = request.headers['content-type'] || '';
      try {
        const document = await readRawBody(request);
        return sendJson(response, 200, { exam: parseExamDocument(document, contentType) });
      } catch (error) {
        if (error.statusCode) return sendJson(response, error.statusCode, { error: error.message });
        if ((error.code && error.code.startsWith('Z_')) || error instanceof RangeError) {
          return sendJson(response, 400, { error: 'Không thể đọc nội dung tệp DOCX. Hãy lưu lại thành tệp DOCX hợp lệ rồi thử lại.' });
        }
        return sendJson(response, 400, { error: error.message });
      }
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
      const access = getExamAccess(exam, userFromRequest(request));
      return sendJson(response, 200, {
        ...details,
        maxAttempts: Number.isInteger(exam.maxAttempts) ? exam.maxAttempts : 0,
        startAt: exam.startAt || null,
        endAt: exam.endAt || null,
        shuffleQuestions: exam.shuffleQuestions === true,
        shuffleOptions: exam.shuffleOptions === true,
        ...access,
        // Trước giờ mở, học viên không được lấy câu hỏi.
        questions: userFromRequest(request)?.role !== 'admin' && exam.startAt && Date.parse(exam.startAt) > Date.now()
          ? []
          : questions.map(({ correctOptionId, ...question }) => question)
      });
    }

    if (request.method === 'POST' && pathname === '/api/exams') {
      const user = requireAdmin(request, response);
      if (!user) return;
      const body = await readJsonBody(request);
      const validationError = validateExam(body);
      if (validationError) return sendJson(response, 400, { error: validationError });
      const exam = buildExam(body, { id: crypto.randomUUID(), createdBy: user.id, questions: [] });
      db.saveExam(exam);
      exams.unshift(exam);
      return sendJson(response, 201, examSummary(exam));
    }

    const editMatch = pathname.match(/^\/api\/exams\/([^/]+)\/edit$/);
    if (request.method === 'GET' && editMatch) {
      if (!requireAdmin(request, response)) return;
      const exam = exams.find((item) => item.id === editMatch[1]);
      if (!exam) return sendJson(response, 404, { error: 'Không tìm thấy đề thi.' });
      return sendJson(response, 200, exam);
    }

    if (request.method === 'PUT' && examMatch) {
      if (!requireAdmin(request, response)) return;
      const body = await readJsonBody(request);
      const validationError = validateExam(body);
      if (validationError) return sendJson(response, 400, { error: validationError });
      const index = exams.findIndex((item) => item.id === examMatch[1]);
      if (index < 0) return sendJson(response, 404, { error: 'Không tìm thấy đề thi.' });
      if (examSessions.some((session) => session.examId === exams[index].id && session.deadline > Date.now())) {
        return sendJson(response, 409, { error: 'Đang có người làm đề này, hãy sửa sau khi họ nộp bài.' });
      }
      const updated = buildExam(body, exams[index]);
      db.saveExam(updated);
      exams[index] = updated;
      return sendJson(response, 200, examSummary(exams[index]));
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
      db.deleteExam(examId);
      exams.splice(index, 1);
      return sendJson(response, 200, { ok: true });
    }

    if (request.method === 'GET' && pathname === '/api/attempts') {
      const user = requireUser(request, response);
      if (!user) return;
      const visibleAttempts = user.role === 'admin'
        ? attempts.map((attempt) => ({
          ...attempt,
          studentEmail: users.find((item) => item.id === attempt.userId)?.email || ''
        }))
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
      const session = examSessions.find((item) => item.userId === user.id && item.examId === exam.id);
      // Có phiên thì giờ giấc đã được tính trong deadline, chỉ còn kiểm tra số lượt.
      if (!session) {
        const access = getExamAccess(exam, user);
        if (!access.canAttempt) return sendJson(response, 403, { error: access.availabilityMessage });
        if (user.role !== 'admin' && isRestricted(exam)) {
          return sendJson(response, 409, { error: 'Vui lòng bắt đầu làm bài trước khi nộp.' });
        }
      } else if (outOfAttempts(user, exam)) {
        return sendJson(response, 403, { error: 'Bạn đã làm hết số lượt cho phép.' });
      }
      if (!body.answers || !validAnswers(exam, body.answers)) {
        return sendJson(response, 400, { error: 'Câu trả lời chứa câu hỏi hoặc lựa chọn không hợp lệ.' });
      }
      // Nộp quá giờ: chỉ chấm những câu đã lưu trước khi hết giờ.
      const late = session && Date.now() > session.deadline + SUBMIT_GRACE_MS;
      const attempt = recordAttempt(user, exam, late ? session.answers : body.answers);
      if (session) removeExamSession(user.id);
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

  const server = http.createServer((request, response) => {
    handleRequest(request, response).catch((error) => {
      if (error.statusCode) return sendJson(response, error.statusCode, { error: error.message });
      console.error('Lỗi xử lý yêu cầu:', error);
      if (!response.headersSent) sendJson(response, 500, { error: 'Máy chủ gặp lỗi, vui lòng thử lại.' });
      else response.destroy();
    });
  });
  server.on('close', () => db.close());
  return server;
}

// Giữ mã cũ của câu hỏi/lựa chọn để các kết quả đã lưu vẫn khớp.
function buildExam(body, existing) {
  const keepId = (id, previous, used) => {
    const keep = previous.some((item) => item.id === id) && !used.has(id);
    const result = keep ? id : crypto.randomUUID();
    used.add(result);
    return result;
  };
  const usedQuestionIds = new Set();
  return {
    id: existing.id,
    title: body.title.trim(),
    category: body.category.trim(),
    description: body.description.trim(),
    durationMinutes: body.durationMinutes,
    difficulty: body.difficulty,
    maxAttempts: Number.isInteger(body.maxAttempts) ? body.maxAttempts : 0,
    startAt: body.startAt ? new Date(body.startAt).toISOString() : null,
    endAt: body.endAt ? new Date(body.endAt).toISOString() : null,
    shuffleQuestions: body.shuffleQuestions === true,
    shuffleOptions: body.shuffleOptions === true,
    createdBy: existing.createdBy,
    questions: body.questions.map((question) => {
      const id = keepId(question.id, existing.questions, usedQuestionIds);
      const previousOptions = existing.questions.find((item) => item.id === id)?.options || [];
      const usedOptionIds = new Set();
      const options = question.options.map((option) => ({
        id: keepId(option.id, previousOptions, usedOptionIds),
        text: option.text.trim()
      }));
      return { id, text: question.text.trim(), options, correctOptionId: options[question.correctOptionIndex].id };
    })
  };
}

function examSummary({ questions, ...details }) {
  return { ...details, createdBy: details.createdBy || null, questionCount: questions.length };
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
  if (body.maxAttempts !== undefined
    && (!Number.isInteger(body.maxAttempts) || body.maxAttempts < 0 || body.maxAttempts > 20)) {
    return 'Số lượt làm phải từ 0 đến 20; nhập 0 nếu không giới hạn.';
  }
  for (const [label, value] of [['giờ mở đề', body.startAt], ['giờ đóng đề', body.endAt]]) {
    if (value !== undefined && value !== null && value !== ''
      && (typeof value !== 'string' || !Number.isFinite(Date.parse(value)))) {
      return `Thời điểm ${label} không hợp lệ.`;
    }
  }
  if (body.startAt && body.endAt && Date.parse(body.endAt) <= Date.parse(body.startAt)) {
    return 'Giờ đóng đề phải sau giờ mở đề.';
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
