const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createServer } = require('../server');

async function startTestServer(t, options = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scriptlab-test-'));
  fs.copyFileSync(path.join(__dirname, '..', 'data', 'exams.json'), path.join(dataDir, 'exams.json'));
  const server = createServer({
    dataDir,
    publicDir: path.join(__dirname, '..', 'public'),
    adminSetupKey: options.adminSetupKey || ''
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
  const registered = await register(baseUrl);

  assert.equal(registered.response.status, 201);
  assert.equal(registered.payload.user.role, 'student');
  assert.match(registered.response.headers.get('set-cookie'), /HttpOnly/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dataDir, 'users.json'), 'utf8'))[0].passwordHash.includes('password-123'), false);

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
  assert.equal(JSON.parse(fs.readFileSync(path.join(dataDir, 'attempts.json'), 'utf8')).length, 1);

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
