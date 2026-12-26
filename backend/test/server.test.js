const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { createServer } = require('../server');
const { openDatabase } = require('../db');

function readDatabase(dataDir, method) {
  const db = openDatabase(dataDir);
  try {
    return db[method]();
  } finally {
    db.close();
  }
}

async function startTestServer(t, options = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scriptlab-test-'));
  fs.copyFileSync(path.join(__dirname, '..', 'data', 'exams.json'), path.join(dataDir, 'exams.json'));
  const server = createServer({
    dataDir,
    publicDir: path.join(__dirname, '..', '..', 'frontend'),
    adminSetupKey: options.adminSetupKey || '',
    adminSetupKeys: options.adminSetupKeys,
    googleOAuth: options.googleOAuth,
    mailTransport: options.mailTransport,
    sendOtpEmail: options.sendOtpEmail
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
  return {
    baseUrl: `http://127.0.0.1:${server.address().port}`,
    dataDir
  };
}

async function register(baseUrl, options = {}) {
  const response = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: options.name || 'Minh Anh',
      email: options.email || 'minh@example.com',
      password: options.password || 'password-123',
      accountType: options.accountType,
      adminSetupKey: options.adminSetupKey
    })
  });
  const payload = await response.json();
  const setCookie = response.headers.getSetCookie?.()[0] || response.headers.get('set-cookie');
  return { response, payload, cookie: setCookie?.split(';')[0] };
}

function authHeaders(cookie, contentType = false) {
  return {
    ...(cookie ? { Cookie: cookie } : {}),
    ...(contentType ? { 'Content-Type': 'application/json' } : {})
  };
}

function makeDocx(paragraphs) {
  const fileName = Buffer.from('word/document.xml');
  const escapeXml = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const documentXml = Buffer.from(
    `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${paragraphs
      .map((text) => `<w:p><w:r><w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r></w:p>`)
      .join('')}<w:sectPr/></w:body></w:document>`
  );
  const compressedXml = zlib.deflateRawSync(documentXml);
  const localHeader = Buffer.alloc(30);
  localHeader.writeUInt32LE(0x04034b50, 0);
  localHeader.writeUInt16LE(20, 4);
  localHeader.writeUInt16LE(0, 6);
  localHeader.writeUInt16LE(8, 8);
  localHeader.writeUInt32LE(compressedXml.length, 18);
  localHeader.writeUInt32LE(documentXml.length, 22);
  localHeader.writeUInt16LE(fileName.length, 26);
  const localEntry = Buffer.concat([localHeader, fileName, compressedXml]);

  const centralHeader = Buffer.alloc(46);
  centralHeader.writeUInt32LE(0x02014b50, 0);
  centralHeader.writeUInt16LE(20, 4);
  centralHeader.writeUInt16LE(20, 6);
  centralHeader.writeUInt16LE(0, 8);
  centralHeader.writeUInt16LE(8, 10);
  centralHeader.writeUInt32LE(compressedXml.length, 20);
  centralHeader.writeUInt32LE(documentXml.length, 24);
  centralHeader.writeUInt16LE(fileName.length, 28);
  centralHeader.writeUInt32LE(0, 42);
  const centralDirectory = Buffer.concat([centralHeader, fileName]);

  const endRecord = Buffer.alloc(22);
  endRecord.writeUInt32LE(0x06054b50, 0);
  endRecord.writeUInt16LE(1, 8);
  endRecord.writeUInt16LE(1, 10);
  endRecord.writeUInt32LE(centralDirectory.length, 12);
  endRecord.writeUInt32LE(localEntry.length, 16);
  return Buffer.concat([localEntry, centralDirectory, endRecord]);
}

test('reports when Google sign-in is not configured', async (t) => {
  const { baseUrl } = await startTestServer(t, { googleOAuth: false });
  const response = await fetch(`${baseUrl}/api/auth/google/url`);
  assert.equal(response.status, 503);
  assert.match((await response.json()).error, /Chưa cấu hình Google OAuth/);
});

test('serves exam details without revealing correct answers', async (t) => {
  const { baseUrl } = await startTestServer(t);
  const response = await fetch(`${baseUrl}/api/exams/javascript-co-ban`);
  const exam = await response.json();

  assert.equal(response.status, 200);
  assert.equal(exam.questions.length, 5);
  assert.equal('correctOptionId' in exam.questions[0], false);
});

test('registers accounts, enforces unique email, and supports login/logout', async (t) => {
  const { baseUrl, dataDir } = await startTestServer(t);
  const newEmailStatus = await fetch(`${baseUrl}/api/auth/email-status`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'minh@example.com' })
  });
  assert.deepEqual(await newEmailStatus.json(), { exists: false, available: true });

  const registered = await register(baseUrl);

  assert.equal(registered.response.status, 201);
  assert.equal(registered.payload.user.role, 'student');
  assert.match(registered.response.headers.get('set-cookie'), /HttpOnly/);
  assert.equal(readDatabase(dataDir, 'loadUsers')[0].passwordHash.includes('password-123'), false);

  const takenEmailStatus = await fetch(`${baseUrl}/api/auth/email-status`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'minh@example.com' })
  });
  assert.deepEqual(await takenEmailStatus.json(), { exists: true, available: false });

  const duplicate = await register(baseUrl);
  assert.equal(duplicate.response.status, 409);

  const me = await fetch(`${baseUrl}/api/auth/me`, { headers: authHeaders(registered.cookie) });
  assert.equal((await me.json()).user.email, 'minh@example.com');

  const login = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: authHeaders(null, true),
    body: JSON.stringify({ email: 'MINH@example.com', password: 'password-123' })
  });
  assert.equal(login.status, 200);

  const logout = await fetch(`${baseUrl}/api/auth/logout`, {
    method: 'POST',
    headers: authHeaders(registered.cookie)
  });
  assert.equal(logout.status, 200);
  const loggedOut = await fetch(`${baseUrl}/api/auth/me`, { headers: authHeaders(registered.cookie) });
  assert.equal((await loggedOut.json()).user, null);
});

test('requires a signed-in student to submit and scopes history to the account', async (t) => {
  const { baseUrl, dataDir } = await startTestServer(t);
  const body = JSON.stringify({
    studentName: 'Forged Name',
    examId: 'javascript-co-ban',
    answers: { js1: 'b', js2: 'c', js3: 'a', js4: 'd' }
  });
  const anonymousSubmission = await fetch(`${baseUrl}/api/attempts`, {
    method: 'POST',
    headers: authHeaders(null, true),
    body
  });
  assert.equal(anonymousSubmission.status, 401);

  const student = await register(baseUrl);
  const response = await fetch(`${baseUrl}/api/attempts`, {
    method: 'POST',
    headers: authHeaders(student.cookie, true),
    body
  });
  const result = await response.json();

  assert.equal(response.status, 201);
  assert.equal(result.studentName, 'Minh Anh');
  assert.equal(result.correctCount, 3);
  assert.equal(result.totalQuestions, 5);
  assert.equal(result.score, 60);
  assert.equal(result.review[4].selectedOptionId, null);
  assert.equal(readDatabase(dataDir, 'loadAttempts').length, 1);

  const history = await fetch(`${baseUrl}/api/attempts`, { headers: authHeaders(student.cookie) });
  assert.equal((await history.json()).length, 1);
  const otherStudent = await register(baseUrl, { name: 'Student Two', email: 'other@example.com' });
  const privateHistory = await fetch(`${baseUrl}/api/attempts`, { headers: authHeaders(otherStudent.cookie) });
  assert.deepEqual(await privateHistory.json(), []);
});

test('rejects unknown questions and invalid options', async (t) => {
  const { baseUrl } = await startTestServer(t);
  const student = await register(baseUrl);
  const response = await fetch(`${baseUrl}/api/attempts`, {
    method: 'POST',
    headers: authHeaders(student.cookie, true),
    body: JSON.stringify({
      examId: 'javascript-co-ban',
      answers: { notAQuestion: 'a' }
    })
  });

  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /không hợp lệ/);
});

test('allows setup-key teachers to create and delete validated exams only', async (t) => {
  const { baseUrl } = await startTestServer(t, { adminSetupKey: 'teacher-secret' });
  const student = await register(baseUrl);
  const examBody = {
    title: 'Đề thử mới',
    category: 'JavaScript',
    description: 'Đề dùng để kiểm tra luồng tạo đề.',
    durationMinutes: 10,
    difficulty: 'Cơ bản',
    questions: [
      { text: 'Câu hỏi mẫu thứ nhất?', options: [{ text: 'Đáp án A' }, { text: 'Đáp án B' }], correctOptionIndex: 1 },
      { text: 'Câu hỏi mẫu thứ hai?', options: [{ text: 'Đáp án C' }, { text: 'Đáp án D' }], correctOptionIndex: 0 }
    ]
  };
  const forbidden = await fetch(`${baseUrl}/api/exams`, {
    method: 'POST',
    headers: authHeaders(student.cookie, true),
    body: JSON.stringify(examBody)
  });
  assert.equal(forbidden.status, 403);

  const teacher = await register(baseUrl, {
    name: 'Giáo viên',
    email: 'teacher@example.com',
    adminSetupKey: 'teacher-secret'
  });
  assert.equal(teacher.payload.user.role, 'admin');
  const created = await fetch(`${baseUrl}/api/exams`, {
    method: 'POST',
    headers: authHeaders(teacher.cookie, true),
    body: JSON.stringify(examBody)
  });
  const exam = await created.json();
  assert.equal(created.status, 201);
  assert.equal(exam.questionCount, 2);

  const detailsResponse = await fetch(`${baseUrl}/api/exams/${exam.id}`);
  const details = await detailsResponse.json();
  assert.equal('correctOptionId' in details.questions[0], false);
  const answers = {
    [details.questions[0].id]: details.questions[0].options[1].id,
    [details.questions[1].id]: details.questions[1].options[0].id
  };
  const submission = await fetch(`${baseUrl}/api/attempts`, {
    method: 'POST',
    headers: authHeaders(student.cookie, true),
    body: JSON.stringify({ examId: exam.id, answers })
  });
  const result = await submission.json();
  assert.equal(submission.status, 201);
  assert.equal(result.correctCount, 2);
  assert.equal(result.score, 100);

  const invalid = await fetch(`${baseUrl}/api/exams`, {
    method: 'POST',
    headers: authHeaders(teacher.cookie, true),
    body: JSON.stringify({ ...examBody, questions: [] })
  });
  assert.equal(invalid.status, 400);

  const deleted = await fetch(`${baseUrl}/api/exams/${exam.id}`, {
    method: 'DELETE',
    headers: authHeaders(teacher.cookie)
  });
  assert.equal(deleted.status, 200);
  const missing = await fetch(`${baseUrl}/api/exams/${exam.id}`);
  assert.equal(missing.status, 404);
});

test('does not grant teacher privileges for an incorrect setup key', async (t) => {
  const { baseUrl } = await startTestServer(t, { adminSetupKey: 'teacher-secret' });
  const account = await register(baseUrl, {
    adminSetupKey: 'wrong-secret'
  });

  assert.equal(account.response.status, 403);
  assert.equal(account.payload.user, undefined);
});

test('requires a valid setup key for a selected teacher account and checks login role', async (t) => {
  const { baseUrl } = await startTestServer(t, { adminSetupKey: 'teacher-secret' });
  const denied = await register(baseUrl, {
    email: 'teacher-no-key@example.com',
    accountType: 'teacher'
  });
  assert.equal(denied.response.status, 403);

  const teacher = await register(baseUrl, {
    email: 'teacher@example.com',
    accountType: 'teacher',
    adminSetupKey: 'teacher-secret'
  });
  assert.equal(teacher.response.status, 201);
  assert.equal(teacher.payload.user.role, 'admin');

  const wrongRole = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: authHeaders(null, true),
    body: JSON.stringify({
      email: 'teacher@example.com',
      password: 'password-123',
      accountType: 'student'
    })
  });
  assert.equal(wrongRole.status, 403);
});

test('accepts any configured teacher setup key', async (t) => {
  const { baseUrl } = await startTestServer(t, { adminSetupKeys: ['teacher-key-one', 'teacher-key-two'] });
  const firstTeacher = await register(baseUrl, {
    name: 'Giáo viên Một',
    email: 'teacher-one@example.com',
    accountType: 'teacher',
    adminSetupKey: 'teacher-key-one'
  });
  const secondTeacher = await register(baseUrl, {
    name: 'Giáo viên Hai',
    email: 'teacher-two@example.com',
    accountType: 'teacher',
    adminSetupKey: 'teacher-key-two'
  });
  const rejected = await register(baseUrl, {
    name: 'Giáo viên Sai',
    email: 'teacher-invalid@example.com',
    accountType: 'teacher',
    adminSetupKey: 'invalid-key'
  });

  assert.equal(firstTeacher.response.status, 201);
  assert.equal(firstTeacher.payload.user.role, 'admin');
  assert.equal(secondTeacher.response.status, 201);
  assert.equal(secondTeacher.payload.user.role, 'admin');
  assert.equal(rejected.response.status, 403);
});

test('routes visitors to a standalone login page and redirects signed-in users by role', async (t) => {
  const { baseUrl } = await startTestServer(t, { adminSetupKey: 'teacher-secret' });
  const root = await fetch(baseUrl, { redirect: 'manual' });
  assert.equal(root.status, 302);
  assert.equal(root.headers.get('location'), '/login');

  const loginPage = await fetch(`${baseUrl}/login`);
  assert.equal(loginPage.status, 200);
  const loginHtml = await loginPage.text();
  assert.match(loginHtml, /id="loginPageForm"/);
  assert.match(loginHtml, /id="teacherRole"/);
  assert.doesNotMatch(loginHtml, /id="dashboardView"/);

  for (const route of ['/home', '/exams', '/assignments', '/history', '/index.html']) {
    const protectedPage = await fetch(`${baseUrl}${route}`, { redirect: 'manual' });
    assert.equal(protectedPage.status, 302);
    assert.equal(protectedPage.headers.get('location'), '/login');
  }

  const student = await register(baseUrl);
  const studentRoot = await fetch(baseUrl, {
    redirect: 'manual',
    headers: authHeaders(student.cookie)
  });
  assert.equal(studentRoot.headers.get('location'), '/home');
  const studentTeacherPage = await fetch(`${baseUrl}/teacher`, {
    redirect: 'manual',
    headers: authHeaders(student.cookie)
  });
  assert.equal(studentTeacherPage.headers.get('location'), '/home');
  for (const route of ['/home', '/exams', '/assignments', '/history']) {
    const page = await fetch(`${baseUrl}${route}`, { headers: authHeaders(student.cookie) });
    assert.equal(page.status, 200);
  }
  const studentHtml = await (await fetch(`${baseUrl}/assignments`, {
    headers: authHeaders(student.cookie)
  })).text();
  assert.match(studentHtml, /href="\/assignments" data-view-link="assignments"/);
  assert.match(studentHtml, /id="dashboardView"/);
  assert.doesNotMatch(studentHtml, /id="createExamForm"/);
  assert.doesNotMatch(studentHtml, /id="addQuestion"/);

  const teacher = await register(baseUrl, {
    name: 'Giáo viên',
    email: 'teacher@example.com',
    adminSetupKey: 'teacher-secret'
  });
  const teacherRoot = await fetch(baseUrl, {
    redirect: 'manual',
    headers: authHeaders(teacher.cookie)
  });
  assert.equal(teacherRoot.headers.get('location'), '/teacher');
  const teacherHome = await fetch(`${baseUrl}/home`, {
    redirect: 'manual',
    headers: authHeaders(teacher.cookie)
  });
  assert.equal(teacherHome.headers.get('location'), '/teacher');
  for (const route of ['/teacher', '/teacher/dashboard', '/teacher/exams', '/teacher/results']) {
    const page = await fetch(`${baseUrl}${route}`, {
      headers: authHeaders(teacher.cookie)
    });
    assert.equal(page.status, 200);
  }
  const teacherHtml = await (await fetch(`${baseUrl}/teacher/results`, {
    headers: authHeaders(teacher.cookie)
  })).text();
  assert.match(teacherHtml, /Không gian giáo viên/);
  assert.match(teacherHtml, /data-teacher-page="results"/);
  assert.match(teacherHtml, /id="teacherExamFile"/);
  assert.match(teacherHtml, /id="teacherAddQuestion"/);

  const loginWhileSignedIn = await fetch(`${baseUrl}/login`, {
    redirect: 'manual',
    headers: authHeaders(teacher.cookie)
  });
  assert.equal(loginWhileSignedIn.headers.get('location'), '/teacher');
});

test('parses DOCX exam questions into an editable draft', async (t) => {
  const { baseUrl } = await startTestServer(t, { adminSetupKey: 'teacher-secret' });
  const teacher = await register(baseUrl, {
    name: 'Giáo viên',
    email: 'teacher@example.com',
    adminSetupKey: 'teacher-secret'
  });
  const document = makeDocx([
    'Tên đề: Kiểm tra nhập Word',
    'Chủ đề: JavaScript',
    'Thời gian: 20 phút',
    'Mức độ: Nâng cao',
    'Câu 1: Kết quả của 1 + 1?',
    'A. 1',
    'B. 2',
    'Đáp án: B',
    'Câu 2: Loại dữ liệu nào biểu diễn chuỗi?',
    'A. String',
    'B. Boolean',
    'Đáp án: A'
  ]);
  const response = await fetch(`${baseUrl}/api/exams/parse`, {
    method: 'POST',
    headers: {
      ...authHeaders(teacher.cookie),
      'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    },
    body: document
  });
  const { exam } = await response.json();

  assert.equal(response.status, 200);
  assert.equal(exam.title, 'Kiểm tra nhập Word');
  assert.equal(exam.durationMinutes, 20);
  assert.equal(exam.difficulty, 'Nâng cao');
  assert.equal(exam.questions.length, 2);
  assert.equal(exam.questions[0].options[1].text, '2');
  assert.equal(exam.questions[0].correctOptionIndex, 1);
});

test('exam settings control availability and enforce per-student attempt limits', async (t) => {
  const { baseUrl } = await startTestServer(t, { adminSetupKey: 'teacher-secret' });
  const teacher = await register(baseUrl, {
    name: 'Giáo viên',
    email: 'teacher@example.com',
    adminSetupKey: 'teacher-secret'
  });
  const student = await register(baseUrl, { email: 'student@example.com' });
  const examBody = {
    title: 'Đề có giới hạn lượt',
    category: 'JavaScript',
    description: 'Đề kiểm tra các thiết lập làm bài.',
    durationMinutes: 10,
    difficulty: 'Cơ bản',
    maxAttempts: 1,
    shuffleQuestions: true,
    shuffleOptions: true,
    questions: [
      { text: 'Câu hỏi giới hạn thứ nhất?', options: [{ text: 'Một' }, { text: 'Hai' }], correctOptionIndex: 0 },
      { text: 'Câu hỏi giới hạn thứ hai?', options: [{ text: 'Ba' }, { text: 'Bốn' }], correctOptionIndex: 1 }
    ]
  };
  const createResponse = await fetch(`${baseUrl}/api/exams`, {
    method: 'POST',
    headers: authHeaders(teacher.cookie, true),
    body: JSON.stringify(examBody)
  });
  const exam = await createResponse.json();
  assert.equal(createResponse.status, 201);
  assert.equal(exam.maxAttempts, 1);
  assert.equal(exam.shuffleQuestions, true);
  assert.equal(exam.shuffleOptions, true);

  const detailsResponse = await fetch(`${baseUrl}/api/exams/${exam.id}`, {
    headers: authHeaders(student.cookie)
  });
  const details = await detailsResponse.json();
  assert.equal(details.canAttempt, true);
  const answers = Object.fromEntries(details.questions.map((question) => [question.id, question.options[0].id]));
  const submit = () => fetch(`${baseUrl}/api/attempts`, {
    method: 'POST',
    headers: authHeaders(student.cookie, true),
    body: JSON.stringify({ examId: exam.id, answers })
  });
  assert.equal((await submit()).status, 409);
  await fetch(`${baseUrl}/api/exam-sessions`, {
    method: 'POST',
    headers: authHeaders(student.cookie, true),
    body: JSON.stringify({ examId: exam.id })
  });
  assert.equal((await submit()).status, 201);
  const secondAttempt = await submit();
  assert.equal(secondAttempt.status, 403);
  assert.match((await secondAttempt.json()).error, /hết số lượt/);

  const futureExam = await fetch(`${baseUrl}/api/exams`, {
    method: 'POST',
    headers: authHeaders(teacher.cookie, true),
    body: JSON.stringify({
      ...examBody,
      title: 'Đề chưa mở',
      startAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      endAt: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString()
    })
  });
  const scheduled = await futureExam.json();
  assert.equal(futureExam.status, 201);
  const scheduledDetails = await fetch(`${baseUrl}/api/exams/${scheduled.id}`, {
    headers: authHeaders(student.cookie)
  });
  assert.equal((await scheduledDetails.json()).canAttempt, false);

  const closedResponse = await fetch(`${baseUrl}/api/exams`, {
    method: 'POST',
    headers: authHeaders(teacher.cookie, true),
    body: JSON.stringify({
      ...examBody,
      title: 'Đề đã đóng',
      endAt: new Date(Date.now() - 60 * 1000).toISOString()
    })
  });
  const closedExam = await closedResponse.json();
  assert.equal(closedResponse.status, 201);
  const closedDetails = await fetch(`${baseUrl}/api/exams/${closedExam.id}`, {
    headers: authHeaders(student.cookie)
  });
  assert.equal((await closedDetails.json()).canAttempt, false);
  const closedSubmission = await fetch(`${baseUrl}/api/attempts`, {
    method: 'POST',
    headers: authHeaders(student.cookie, true),
    body: JSON.stringify({ examId: closedExam.id, answers })
  });
  assert.equal(closedSubmission.status, 403);
});

test('keeps an exam session with its answers and does not reset the clock', async (t) => {
  const { baseUrl } = await startTestServer(t);
  const { cookie } = await register(baseUrl);
  const call = (method, body) => fetch(`${baseUrl}/api/exam-sessions`, {
    method,
    headers: authHeaders(cookie, true),
    body: body && JSON.stringify(body)
  });
  const examId = 'javascript-co-ban';
  await call('POST', { examId });
  assert.equal((await call('PUT', { examId, answers: { js1: 'b' } })).status, 200);
  const resumed = (await (await call('POST', { examId })).json()).session;
  assert.deepEqual(resumed.answers, { js1: 'b' });
  assert.ok(resumed.remainingSeconds <= 15 * 60);

  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 16 * 60 * 1000 });
  assert.equal((await call('PUT', { examId, answers: { js1: 'b', js2: 'c' } })).status, 409);
  const late = await fetch(`${baseUrl}/api/attempts`, {
    method: 'POST',
    headers: authHeaders(cookie, true),
    body: JSON.stringify({ examId, answers: { js1: 'b', js2: 'c' } })
  });
  assert.equal((await late.json()).correctCount, 1);
  assert.equal((await (await call('GET')).json()).session, null);
});

test('lets teachers edit exams while old results keep their original text', async (t) => {
  const { baseUrl } = await startTestServer(t, { adminSetupKey: 'teacher-secret' });
  const student = await register(baseUrl);
  const teacher = await register(baseUrl, { email: 'teacher@example.com', adminSetupKey: 'teacher-secret' });
  const url = `${baseUrl}/api/exams/javascript-co-ban`;
  const submitted = await (await fetch(`${baseUrl}/api/attempts`, {
    method: 'POST',
    headers: authHeaders(student.cookie, true),
    body: JSON.stringify({ examId: 'javascript-co-ban', answers: { js1: 'b' } })
  })).json();

  assert.equal((await fetch(`${url}/edit`, { headers: authHeaders(student.cookie) })).status, 403);
  const full = await (await fetch(`${url}/edit`, { headers: authHeaders(teacher.cookie) })).json();
  const body = {
    ...full,
    questions: full.questions.map((question) => ({
      ...question,
      correctOptionIndex: question.options.findIndex((option) => option.id === question.correctOptionId)
    }))
  };
  body.questions[0].text = 'Nội dung câu một đã sửa';
  const put = (cookie) => fetch(url, { method: 'PUT', headers: authHeaders(cookie, true), body: JSON.stringify(body) });
  assert.equal((await put(student.cookie)).status, 403);
  assert.equal((await put(teacher.cookie)).status, 200);

  const after = await (await fetch(`${url}/edit`, { headers: authHeaders(teacher.cookie) })).json();
  assert.equal(after.questions[0].text, 'Nội dung câu một đã sửa');
  assert.deepEqual(after.questions.map((q) => q.id), full.questions.map((q) => q.id));
  assert.deepEqual(after.questions[0].options, full.questions[0].options);
  const history = await (await fetch(`${baseUrl}/api/attempts`, { headers: authHeaders(student.cookie) })).json();
  assert.equal(history[0].review[0].questionText, submitted.review[0].questionText);
  assert.notEqual(history[0].review[0].questionText, after.questions[0].text);
});

test('keeps the shuffle seed across resumes and shows emails only to teachers', async (t) => {
  const { baseUrl } = await startTestServer(t, { adminSetupKey: 'teacher-secret' });
  const student = await register(baseUrl);
  const teacher = await register(baseUrl, { email: 'teacher@example.com', adminSetupKey: 'teacher-secret' });
  const examId = 'javascript-co-ban';
  const start = async () => (await (await fetch(`${baseUrl}/api/exam-sessions`, {
    method: 'POST',
    headers: authHeaders(student.cookie, true),
    body: JSON.stringify({ examId })
  })).json()).session;
  const first = await start();
  assert.equal(Number.isInteger(first.seed), true);
  assert.equal((await start()).seed, first.seed);

  await fetch(`${baseUrl}/api/attempts`, {
    method: 'POST',
    headers: authHeaders(student.cookie, true),
    body: JSON.stringify({ examId, answers: {} })
  });
  const history = async (cookie) => (await fetch(`${baseUrl}/api/attempts`, { headers: authHeaders(cookie) })).json();
  assert.equal((await history(teacher.cookie))[0].studentEmail, 'minh@example.com');
  assert.equal('studentEmail' in (await history(student.cookie))[0], false);
});

test('changes the password, hides unopened questions and allows a late network submit', async (t) => {
  const { baseUrl } = await startTestServer(t, { adminSetupKey: 'teacher-secret' });
  const teacher = await register(baseUrl, { email: 'teacher@example.com', adminSetupKey: 'teacher-secret' });
  const student = await register(baseUrl);
  const send = (cookie, method, route, body) => fetch(`${baseUrl}${route}`, {
    method,
    headers: authHeaders(cookie, true),
    body: body && JSON.stringify(body)
  });
  const at = (seconds) => new Date(Date.now() + seconds * 1000).toISOString();
  const question = { text: 'Câu hỏi mẫu?', options: [{ text: 'A' }, { text: 'B' }], correctOptionIndex: 0 };
  const create = async (settings) => (await send(teacher.cookie, 'POST', '/api/exams', {
    title: 'Đề hẹn giờ', category: 'Web', description: '', durationMinutes: 5,
    difficulty: 'Cơ bản', questions: [question, question], ...settings
  })).json();

  const later = await create({ startAt: at(600) });
  assert.deepEqual((await (await send(null, 'GET', `/api/exams/${later.id}`)).json()).questions, []);

  const closing = await create({ endAt: at(60) });
  await send(student.cookie, 'POST', '/api/exam-sessions', { examId: closing.id });
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 63 * 1000 });
  assert.equal((await send(student.cookie, 'POST', '/api/attempts', { examId: closing.id, answers: {} })).status, 201);
  t.mock.timers.reset();

  const change = (currentPassword) => send(student.cookie, 'PUT', '/api/auth/password', { currentPassword, newPassword: 'new-password-1' });
  assert.equal((await change('wrong-password')).status, 403);
  assert.equal((await change('password-123')).status, 200);
  assert.equal((await send(student.cookie, 'GET', '/api/attempts')).status, 401);
});

test('imports old JSON data once and keeps everything after a restart', async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scriptlab-db-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  fs.copyFileSync(path.join(__dirname, '..', 'data', 'exams.json'), path.join(dataDir, 'exams.json'));
  fs.writeFileSync(path.join(dataDir, 'attempts.json'), JSON.stringify([2, 1].map((n) => ({
    id: `old-${n}`, userId: 'u1', studentName: 'Cũ', examId: 'javascript-co-ban', examTitle: 'JS',
    score: n, correctCount: 0, totalQuestions: 1, submittedAt: `2026-01-0${n}T00:00:00.000Z`,
    review: [{ questionId: 'js1', selectedOptionId: 'a', correctOptionId: 'b', isCorrect: false }]
  }))));

  const first = openDatabase(dataDir);
  const exams = first.loadExams();
  assert.deepEqual(exams.map((exam) => exam.id), ['javascript-co-ban', 'dom-trinh-duyet', 'nodejs-nen-tang']);
  assert.deepEqual(first.loadAttempts().map((item) => item.id), ['old-2', 'old-1']);
  first.saveExam({ ...exams[1], title: 'Đã đổi tên' });
  first.saveExam({ ...exams[0], id: 'moi' });
  first.deleteExam('nodejs-nen-tang');
  first.close();

  const second = openDatabase(dataDir);
  assert.deepEqual(second.loadExams().map((exam) => exam.id), ['moi', 'javascript-co-ban', 'dom-trinh-duyet']);
  assert.equal(second.loadExams()[2].title, 'Đã đổi tên');
  assert.equal(second.loadAttempts().length, 2);
  second.close();
});

test('verifies registration and password reset with email OTP', async (t) => {
  let deliveredOtp = '';
  let deliveredPurpose = '';
  const context = await startTestServer(t, {
    sendOtpEmail: async (_email, payload) => {
      deliveredOtp = payload.otp;
      deliveredPurpose = payload.purpose;
    }
  });

  const requestRegister = await fetch(`${context.baseUrl}/api/auth/register/request-otp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'OTP Student',
      email: 'otp.student@example.com',
      password: 'OTPpass123!',
      accountType: 'student'
    })
  });
  assert.equal(requestRegister.status, 200);
  assert.equal(deliveredPurpose, 'register');
  assert.equal(readDatabase(context.dataDir, 'loadUsers').some((user) => user.email === 'otp.student@example.com'), true);

  const verifyRegister = await fetch(`${context.baseUrl}/api/auth/register/verify-otp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'otp.student@example.com', otp: deliveredOtp })
  });
  assert.equal(verifyRegister.status, 201);

  const requestReset = await fetch(`${context.baseUrl}/api/auth/forgot/request-otp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'otp.student@example.com' })
  });
  assert.equal(requestReset.status, 200);
  assert.equal(deliveredPurpose, 'reset');

  const reset = await fetch(`${context.baseUrl}/api/auth/forgot/reset`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: 'otp.student@example.com',
      otp: deliveredOtp,
      newPassword: 'NewOTPpass123!'
    })
  });
  assert.equal(reset.status, 200);

  const login = await fetch(`${context.baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: 'otp.student@example.com',
      password: 'NewOTPpass123!',
      accountType: 'student'
    })
  });
  assert.equal(login.status, 200);
});

test('reports rejected temporary recipient addresses when SMTP refuses delivery', async (t) => {
  const context = await startTestServer(t, {
    mailTransport: {
      sendMail: async () => {
        throw Object.assign(new Error('recipient rejected'), { code: 'EENVELOPE', responseCode: 550 });
      }
    }
  });
  const response = await fetch(`${context.baseUrl}/api/auth/register/request-otp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'Temporary Inbox',
      email: 'person@disposable.example',
      password: 'OTPpass123!',
      accountType: 'student'
    })
  });
  assert.equal(response.status, 422);
  assert.match((await response.json()).error, /một số hộp thư tạm thời chặn OTP/);
});

test('lets users update profile and verify an email change with OTP', async (t) => {
  let deliveredOtp = '';
  const { baseUrl } = await startTestServer(t, {
    sendOtpEmail: async (_email, payload) => { deliveredOtp = payload.otp; }
  });
  const student = await register(baseUrl);
  const headers = authHeaders(student.cookie, true);
  const profile = await fetch(`${baseUrl}/api/account/profile`, {
    method: 'PUT',
    headers,
    body: JSON.stringify({ name: 'Updated Student' })
  });
  assert.equal(profile.status, 200);
  assert.equal((await profile.json()).account.name, 'Updated Student');

  const request = await fetch(`${baseUrl}/api/account/email/request-otp`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ email: 'updated@example.com' })
  });
  assert.equal(request.status, 200);
  const verify = await fetch(`${baseUrl}/api/account/email/verify-otp`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ email: 'updated@example.com', otp: deliveredOtp })
  });
  assert.equal(verify.status, 200);
  assert.equal((await verify.json()).account.email, 'updated@example.com');
});

test('admin can manage accounts and deleting a user removes their results', async (t) => {
  const { baseUrl, dataDir } = await startTestServer(t, { adminSetupKey: 'teacher-secret' });
  const admin = await register(baseUrl, {
    name: 'Teacher',
    email: 'teacher@example.com',
    accountType: 'teacher',
    adminSetupKey: 'teacher-secret'
  });
  const student = await register(baseUrl, { email: 'student@example.com' });
  const adminHeaders = authHeaders(admin.cookie, true);
  const userHeaders = authHeaders(student.cookie, true);
  const selfPage = await fetch(`${baseUrl}/account`, { headers: authHeaders(student.cookie) });
  assert.equal(selfPage.status, 200);
  assert.match(await selfPage.text(), /Quản lý tài khoản/);
  const adminPage = await fetch(`${baseUrl}/teacher/accounts`, { headers: authHeaders(admin.cookie) });
  assert.equal(adminPage.status, 200);

  const studentAttempts = await fetch(`${baseUrl}/api/attempts`, {
    method: 'POST',
    headers: userHeaders,
    body: JSON.stringify({
      examId: 'javascript-co-ban',
      answers: { js1: 'b', js2: 'c', js3: 'a', js4: 'd' }
    })
  });
  assert.equal(studentAttempts.status, 201);

  const list = await fetch(`${baseUrl}/api/admin/users`, { headers: authHeaders(student.cookie) });
  assert.equal(list.status, 403);
  const updated = await fetch(`${baseUrl}/api/admin/users/${encodeURIComponent(student.payload.user.id)}`, {
    method: 'PUT',
    headers: adminHeaders,
    body: JSON.stringify({ name: 'Managed Student', email: 'managed@example.com', role: 'student' })
  });
  assert.equal(updated.status, 200);

  const deleted = await fetch(`${baseUrl}/api/admin/users/${encodeURIComponent(student.payload.user.id)}`, {
    method: 'DELETE',
    headers: authHeaders(admin.cookie)
  });
  assert.equal(deleted.status, 200);
  assert.equal(readDatabase(dataDir, 'loadUsers').some((user) => user.id === student.payload.user.id), false);
  assert.equal(readDatabase(dataDir, 'loadAttempts').some((attempt) => attempt.userId === student.payload.user.id), false);
});
