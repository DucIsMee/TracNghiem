const state = {
  exams: [],
  attempts: [],
  category: 'Tất cả',
  selectedExam: null,
  activeExam: null,
  answers: {},
  currentQuestion: 0,
  currentUser: null,
  timer: null,
  remainingSeconds: 0,
  deadline: 0,
  inProgress: false,
  resultExamId: null,
  submitting: false
};

let registerDialogOtpPending = false;

const views = {
  dashboard: document.querySelector('#dashboardView'),
  exams: document.querySelector('#examsView'),
  assignments: document.querySelector('#assignmentsView'),
  results: document.querySelector('#resultsView'),
  exam: document.querySelector('#examView'),
  result: document.querySelector('#resultView')
};

const categories = ['Tất cả', 'JavaScript', 'Web', 'Node.js'];
const optionLetters = ['A', 'B', 'C', 'D', 'E', 'F'];
let toastTimeout;
let saveQueue = Promise.resolve();

async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...options.headers }
  });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error || 'Có lỗi xảy ra, vui lòng thử lại.');
  return payload;
}

function showToast(message) {
  const toast = document.querySelector('#toast');
  toast.textContent = message;
  toast.classList.add('visible');
  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => toast.classList.remove('visible'), 3000);
}

function setView(viewName) {
  Object.entries(views).forEach(([name, element]) => element.classList.toggle('hidden', name !== viewName));
  document.querySelectorAll('[data-view-link]').forEach((button) => {
    button.classList.toggle('active', button.dataset.viewLink === viewName);
  });
  const labels = {
    dashboard: 'Tổng quan',
    exams: 'Danh sách đề',
    assignments: 'Đề từ giáo viên',
    results: 'Lịch sử thi',
    exam: 'Đang làm bài',
    result: 'Kết quả bài thi'
  };
  document.querySelector('#breadcrumbCurrent').textContent = labels[viewName] || labels.dashboard;
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function currentStudentView() {
  const routeViews = {
    '/home': 'dashboard',
    '/exams': 'exams',
    '/assignments': 'assignments',
    '/history': 'results'
  };
  return routeViews[window.location.pathname] || 'dashboard';
}

function examMark(category) {
  if (category === 'Web') return { label: '<>', className: 'web' };
  if (category === 'Node.js') return { label: 'N', className: 'node' };
  return { label: 'JS', className: '' };
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[character]);
}

function createExamCard(exam) {
  const mark = examMark(exam.category);
  const unavailable = exam.canAttempt === false;
  const remainingAttempts = exam.maxAttempts
    ? Math.max(0, exam.maxAttempts - (exam.attemptsUsed || 0))
    : null;
  const card = document.createElement('article');
  card.className = 'exam-card';
  card.innerHTML = `
    <div class="exam-card-top"><span class="category-mark ${mark.className}">${mark.label}</span><span class="difficulty">${escapeHtml(exam.difficulty)}</span></div>
    <h3>${escapeHtml(exam.title)}</h3>
    <p>${escapeHtml(exam.description)}</p>
    <div class="exam-card-meta"><span><i>◷</i> ${exam.durationMinutes} phút</span><span><i>▤</i> ${exam.questionCount} câu hỏi</span>${remainingAttempts !== null ? `<span><i>↻</i> ${remainingAttempts} lượt còn lại</span>` : ''}${exam.startAt ? `<span>Mở: ${formatDate(exam.startAt)}</span>` : ''}${exam.endAt ? `<span>Đóng: ${formatDate(exam.endAt)}</span>` : ''}</div>
    ${unavailable ? `<p class="exam-unavailable">${escapeHtml(exam.availabilityMessage || 'Đề thi hiện không khả dụng.')}</p>` : ''}
    <button class="button button-outline start-exam" ${unavailable ? 'disabled' : ''}>${unavailable ? 'Chưa thể làm bài' : 'Bắt đầu làm bài'} <span>→</span></button>
  `;
  card.querySelector('.exam-card-meta').style.flexWrap = 'wrap';
  card.querySelector('.start-exam').addEventListener('click', () => openStartDialog(exam));
  return card;
}

function renderExams() {
  const featured = document.querySelector('#featuredExams');
  const allExams = document.querySelector('#allExams');
  featured.replaceChildren(...state.exams.slice(0, 3).map(createExamCard));
  document.querySelector('#examCount').textContent = state.exams.length;
  renderFilters();
  const query = document.querySelector('#examSearch').value.trim().toLocaleLowerCase('vi');
  const filtered = state.exams.filter((exam) => {
    const matchesCategory = state.category === 'Tất cả' || exam.category === state.category;
    const searchableText = `${exam.title} ${exam.category} ${exam.description}`.toLocaleLowerCase('vi');
    return matchesCategory && searchableText.includes(query);
  });
  allExams.replaceChildren(...filtered.map(createExamCard));
  document.querySelector('#emptyExams').classList.toggle('hidden', filtered.length > 0);
}

function renderTeacherAssignments() {
  const container = document.querySelector('#teacherExams');
  const query = document.querySelector('#assignmentSearch').value.trim().toLocaleLowerCase('vi');
  const assignedExams = state.exams.filter((exam) => {
    if (!exam.createdBy) return false;
    const searchableText = `${exam.title} ${exam.category} ${exam.description} ${exam.createdByName || ''}`.toLocaleLowerCase('vi');
    return searchableText.includes(query);
  });
  container.replaceChildren(...assignedExams.map((exam) => {
    const card = createExamCard(exam);
    const teacher = document.createElement('span');
    teacher.className = 'exam-teacher-name';
    teacher.textContent = `Giáo viên: ${exam.createdByName || 'Giáo viên'}`;
    card.insertBefore(teacher, card.querySelector('.exam-card-meta'));
    return card;
  }));
  document.querySelector('#emptyTeacherExams').classList.toggle('hidden', assignedExams.length > 0);
}

function renderFilters() {
  const container = document.querySelector('#categoryFilters');
  const availableCategories = [...new Set([...categories.slice(1), ...state.exams.map((exam) => exam.category)])];
  container.replaceChildren(...['Tất cả', ...availableCategories].map((category) => {
    const button = document.createElement('button');
    button.className = `filter-chip${state.category === category ? ' active' : ''}`;
    button.textContent = category;
    button.addEventListener('click', () => {
      state.category = category;
      renderExams();
    });
    return button;
  }));
}

function renderAccount() {
  const accountButton = document.querySelector('#accountButton');
  const userMenu = document.querySelector('#userMenu');
  if (!state.currentUser) {
    accountButton.textContent = 'Đăng nhập';
    accountButton.title = 'Đăng nhập / tạo tài khoản';
    accountButton.classList.remove('hidden');
    userMenu.classList.add('hidden');
    return;
  }
  accountButton.classList.add('hidden');
  userMenu.classList.remove('hidden');
  const toggle = document.querySelector('#userMenuToggle');
  document.querySelector('#userMenuName').textContent = state.currentUser.name;
  toggle.title = `${state.currentUser.email} · ${state.currentUser.role === 'admin' ? 'Giáo viên' : 'Học viên'}`;
}

function renderStats() {
  const scores = state.attempts.map((attempt) => attempt.score);
  document.querySelector('#statAttempts').textContent = state.attempts.length;
  document.querySelector('#statAverage').textContent = scores.length
    ? Math.round(scores.reduce((sum, score) => sum + score, 0) / scores.length)
    : '—';
  document.querySelector('#statBest').textContent = scores.length ? Math.max(...scores) : '—';
}

function formatDate(value) {
  return new Intl.DateTimeFormat('vi-VN', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
}

function renderResults() {
  const container = document.querySelector('#resultsList');
  container.replaceChildren(...state.attempts.map((attempt) => {
    const row = document.createElement('article');
    row.className = 'result-row';
    const exam = state.exams.find((item) => item.id === attempt.examId);
    const mark = examMark(exam ? exam.category : '');
    row.innerHTML = `
      <span class="result-row-icon">${mark.label}</span>
      <div class="result-row-main"><strong>${escapeHtml(attempt.examTitle)}</strong><span>${escapeHtml(attempt.studentName)} · ${attempt.correctCount}/${attempt.totalQuestions} câu đúng</span></div>
      <span class="result-row-date">${formatDate(attempt.submittedAt)}</span>
      <div class="result-row-score"><strong>${attempt.score}</strong><span>ĐIỂM</span></div>
    `;
    row.tabIndex = 0;
    row.setAttribute('role', 'button');
    row.title = 'Xem lại bài làm';
    row.style.cursor = 'pointer';
    row.addEventListener('click', () => showAttempt(attempt));
    row.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        showAttempt(attempt);
      }
    });
    return row;
  }));
  document.querySelector('#emptyResults').classList.toggle('hidden', state.attempts.length > 0);
}

function openAuthDialog(mode = 'login') {
  setAuthMode(mode);
  document.querySelector('#authDialog').showModal();
}

function setAuthMode(mode) {
  const isLogin = mode === 'login';
  registerDialogOtpPending = false;
  document.querySelector('#registerOtpField').classList.add('hidden');
  document.querySelector('#registerForm').elements.namedItem('otp').required = false;
  document.querySelector('#registerDialogSubmit').innerHTML = 'Gửi mã xác minh <span>→</span>';
  document.querySelector('#authTitle').textContent = isLogin ? 'Chào mừng trở lại' : 'Tạo tài khoản mới';
  document.querySelector('#authDescription').textContent = isLogin
    ? 'Đăng nhập để làm bài và theo dõi kết quả của bạn.'
    : 'Đăng ký miễn phí để lưu bài thi và theo dõi tiến độ.';
  document.querySelector('#loginForm').classList.toggle('hidden', !isLogin);
  document.querySelector('#registerForm').classList.toggle('hidden', isLogin);
  document.querySelectorAll('.auth-tab').forEach((button) => {
    button.classList.toggle('active', button.dataset.authMode === mode);
  });
}

async function afterAuthentication(user) {
  if (user.role === 'admin') {
    window.location.replace('/teacher');
    return;
  }
  state.currentUser = user;
  renderAccount();
  await loadAttempts();
  renderStats();
  renderResults();
  document.querySelector('#authDialog').close();
  showToast(`Xin chào ${user.name}!`);
  if (await resumeExam()) {
    state.selectedExam = null;
  } else if (state.selectedExam) {
    const exam = state.selectedExam;
    state.selectedExam = null;
    openStartDialog(exam);
  }
}

async function loadAttempts() {
  state.attempts = state.currentUser ? await api('/api/attempts') : [];
}

function openStartDialog(exam) {
  state.selectedExam = exam;
  if (!state.currentUser) {
    openAuthDialog('login');
    showToast('Đăng nhập hoặc tạo tài khoản để bắt đầu làm bài.');
    return;
  }
  document.querySelector('#dialogExamTitle').textContent = exam.title;
  document.querySelector('#startDescription').textContent = `Kết quả sẽ được lưu vào tài khoản ${state.currentUser.name}.`;
  document.querySelector('#startDialog').showModal();
}

function tick() {
  // Tính theo mốc kết thúc để đồng hồ không bị chậm khi tab chạy nền.
  state.remainingSeconds = Math.max(0, Math.ceil((state.deadline - Date.now()) / 1000));
  updateTimer();
  if (state.remainingSeconds <= 0) submitExam(true);
}

function runTimer() {
  clearInterval(state.timer);
  state.timer = setInterval(tick, 1000);
  tick();
}

// Cùng một hạt giống luôn cho cùng một thứ tự (mulberry32 + Fisher-Yates).
function shuffleExam(exam, seed) {
  let value = seed;
  const random = () => {
    value = (value + 0x6D2B79F5) | 0;
    let t = Math.imul(value ^ (value >>> 15), 1 | value);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const mix = (items) => {
    const result = [...items];
    for (let i = result.length - 1; i > 0; i -= 1) {
      const j = Math.floor(random() * (i + 1));
      [result[i], result[j]] = [result[j], result[i]];
    }
    return result;
  };
  let questions = exam.shuffleQuestions ? mix(exam.questions) : exam.questions;
  if (exam.shuffleOptions) questions = questions.map((question) => ({ ...question, options: mix(question.options) }));
  return { ...exam, questions };
}

function openExam(exam, session) {
  state.activeExam = shuffleExam(exam, session.seed);
  state.answers = { ...session.answers };
  state.currentQuestion = 0;
  state.submitting = false;
  state.inProgress = true;
  state.deadline = Date.now() + session.remainingSeconds * 1000;
  document.querySelector('#activeExamTitle').textContent = exam.title;
  setView('exam');
  renderQuestion();
  runTimer();
}

async function startExam(exam) {
  try {
    const details = await api(`/api/exams/${encodeURIComponent(exam.id)}`);
    const { session } = await api('/api/exam-sessions', {
      method: 'POST',
      body: JSON.stringify({ examId: exam.id })
    });
    openExam(details, session);
  } catch (error) {
    showToast(error.message);
  }
}

async function resumeExam() {
  if (!state.currentUser) return false;
  const { session } = await api('/api/exam-sessions');
  if (!session) return false;
  openExam(await api(`/api/exams/${encodeURIComponent(session.examId)}`), session);
  showToast('Tiếp tục bài thi đang làm dở.');
  return true;
}

function saveAnswers() {
  const body = JSON.stringify({ examId: state.activeExam.id, answers: state.answers });
  saveQueue = saveQueue
    .then(() => api('/api/exam-sessions', { method: 'PUT', body }))
    .catch((error) => showToast(`Chưa lưu được câu trả lời: ${error.message}`));
}

// Chỉ trả về nội dung khi việc rời bài bị tính một lượt.
function leaveWarning() {
  const exam = state.exams.find((item) => item.id === state.activeExam?.id);
  return exam?.maxAttempts > 0
    ? 'Đề này giới hạn số lần làm: bài sẽ được nộp với các câu đã chọn và tính một lượt.'
    : '';
}

async function endExamSession() {
  clearInterval(state.timer);
  state.inProgress = false;
  state.activeExam = null;
  await saveQueue;
  await api('/api/exam-sessions', { method: 'DELETE' });
}

function renderQuestion() {
  const question = state.activeExam.questions[state.currentQuestion];
  const total = state.activeExam.questions.length;
  document.querySelector('#questionLabel').textContent = `CÂU HỎI ${String(state.currentQuestion + 1).padStart(2, '0')}`;
  document.querySelector('#questionText').textContent = question.text;
  document.querySelector('#progressNumber').textContent = `${state.currentQuestion + 1} / ${total}`;
  document.querySelector('#progressBar').style.width = `${((state.currentQuestion + 1) / total) * 100}%`;
  document.querySelector('#optionsList').replaceChildren(...question.options.map((option, index) => {
    const label = document.createElement('label');
    const selected = state.answers[question.id] === option.id;
    label.className = `option-row${selected ? ' selected' : ''}`;
    label.innerHTML = `
      <input type="radio" name="answer" value="${escapeHtml(option.id)}" ${selected ? 'checked' : ''}>
      <span class="option-letter">${optionLetters[index]}</span>
      <span class="option-text">${escapeHtml(option.text)}</span>
    `;
    label.addEventListener('click', () => {
      state.answers[question.id] = option.id;
      saveAnswers();
      renderQuestion();
    });
    return label;
  }));
  document.querySelector('#previousQuestion').disabled = state.currentQuestion === 0;
  const nextButton = document.querySelector('#nextQuestion');
  const isLast = state.currentQuestion === total - 1;
  nextButton.innerHTML = isLast ? 'Đến câu đầu <span>↻</span>' : 'Câu tiếp theo <span>→</span>';
  renderQuestionNavigator();
}

function renderQuestionNavigator() {
  const container = document.querySelector('#questionNavigator');
  container.replaceChildren(...state.activeExam.questions.map((question, index) => {
    const button = document.createElement('button');
    const classes = ['question-nav-button'];
    if (state.answers[question.id]) classes.push('answered');
    if (index === state.currentQuestion) classes.push('current');
    button.className = classes.join(' ');
    button.textContent = index + 1;
    button.setAttribute('aria-label', `Đi đến câu ${index + 1}`);
    button.addEventListener('click', () => {
      state.currentQuestion = index;
      renderQuestion();
    });
    return button;
  }));
}

function updateTimer() {
  const minutes = Math.floor(state.remainingSeconds / 60).toString().padStart(2, '0');
  const seconds = (state.remainingSeconds % 60).toString().padStart(2, '0');
  document.querySelector('#timerText').textContent = `${minutes}:${seconds}`;
  document.querySelector('#timerPill').classList.toggle('urgent', state.remainingSeconds <= 60);
}

async function submitExam(timeExpired = false) {
  if (!state.activeExam || state.submitting) return;
  if (!timeExpired && !window.confirm('Bạn có chắc muốn nộp bài thi không?')) return;
  state.submitting = true;
  clearInterval(state.timer);
  try {
    const result = await api('/api/attempts', {
      method: 'POST',
      body: JSON.stringify({ examId: state.activeExam.id, answers: state.answers })
    });
    state.inProgress = false;
    state.attempts.unshift(result);
    const examSummary = state.exams.find((exam) => exam.id === result.examId);
    if (examSummary) {
      examSummary.attemptsUsed = (examSummary.attemptsUsed || 0) + 1;
      if (examSummary.maxAttempts && examSummary.attemptsUsed >= examSummary.maxAttempts) {
        examSummary.canAttempt = false;
        examSummary.availabilityMessage = 'Bạn đã làm hết số lượt cho phép.';
      }
    }
    renderExams();
    renderStats();
    renderResults();
    renderResult(result, timeExpired ? 'Thời gian đã kết thúc. Bài làm của bạn đã được tự động nộp.' : `Bạn đã hoàn thành bài thi ${result.examTitle}.`);
    setView('result');
  } catch (error) {
    showToast(error.message);
    state.submitting = false;
    state.timer = setInterval(tick, 1000);
  }
}

// Kết quả lưu từ trước chưa có nội dung câu hỏi: lấy từ đề hiện tại nếu còn.
async function showAttempt(attempt) {
  let questions = [];
  if (attempt.review.some((answer) => !answer.questionText)) {
    try {
      questions = (await api(`/api/exams/${encodeURIComponent(attempt.examId)}`)).questions;
    } catch (error) {
      showToast(error.message);
    }
  }
  const review = attempt.review.map((answer) => {
    if (answer.questionText) return answer;
    const question = questions.find((item) => item.id === answer.questionId);
    const textOf = (id) => question?.options.find((option) => option.id === id)?.text || null;
    return {
      ...answer,
      questionText: question?.text || 'Câu hỏi không còn trong đề',
      selectedText: textOf(answer.selectedOptionId),
      correctText: textOf(answer.correctOptionId)
    };
  });
  renderResult({ ...attempt, review }, `${attempt.examTitle} · nộp lúc ${formatDate(attempt.submittedAt)}`);
  setView('result');
}

function renderResult(result, subtitle) {
  state.resultExamId = result.examId;
  const own = result.userId === state.currentUser?.id;
  document.querySelector('#retryExam').classList.toggle('hidden', !own || !state.exams.some((exam) => exam.id === result.examId));
  document.querySelector('#resultGreeting').textContent = own
    ? `Hoàn thành bài thi, ${result.studentName}!`
    : `Bài làm của ${result.studentName}`;
  document.querySelector('#resultSubtitle').textContent = subtitle;
  document.querySelector('#resultScore').textContent = result.score;
  document.querySelector('#scoreRing').style.setProperty('--score-angle', `${result.score * 3.6}deg`);
  document.querySelector('#resultMessage').textContent = result.score >= 80
    ? 'Tuyệt vời! Bạn làm rất tốt.'
    : result.score >= 50
      ? 'Khá lắm! Cùng ôn lại vài câu nhé.'
      : 'Đừng nản lòng, luyện tập thêm nhé!';
  document.querySelector('#resultDetails').textContent = `Bạn trả lời đúng ${result.correctCount} trên ${result.totalQuestions} câu hỏi.`;
  document.querySelector('#reviewList').replaceChildren(...result.review.map((answer, index) => {
    const card = document.createElement('article');
    card.className = 'review-card';
    const selected = answer.selectedOptionId ? answer.selectedText || 'Lựa chọn không còn trong đề' : 'Chưa trả lời';
    card.innerHTML = `
      <div class="review-card-top"><h3>${index + 1}. ${escapeHtml(answer.questionText)}</h3><span class="review-status${answer.isCorrect ? '' : ' wrong'}">${answer.isCorrect ? 'Chính xác' : 'Chưa đúng'}</span></div>
      <p class="review-answer">Đã chọn: <strong>${escapeHtml(selected)}</strong>${answer.isCorrect ? '' : ` · Đáp án đúng: <strong>${escapeHtml(answer.correctText || 'không còn trong đề')}</strong>`}</p>
    `;
    return card;
  }));
}

function csvCell(value) {
  let text = String(value ?? '');
  // Chặn Excel hiểu tên do người dùng nhập là công thức.
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

function exportScores(exam, list) {
  const rows = [
    ['Họ tên', 'Email', 'Điểm', 'Số câu đúng', 'Tổng số câu', 'Thời gian nộp'],
    ...[...list]
      .sort((a, b) => a.studentName.localeCompare(b.studentName, 'vi') || a.submittedAt.localeCompare(b.submittedAt))
      .map((item) => [item.studentName, item.studentEmail, item.score, item.correctCount, item.totalQuestions, formatDate(item.submittedAt)])
  ];
  // BOM để Excel đọc đúng tiếng Việt.
  const blob = new Blob([`\uFEFF${rows.map((row) => row.map(csvCell).join(',')).join('\r\n')}`], { type: 'text/csv;charset=utf-8' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = `bang-diem-${exam.id}.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

async function showStats(exam) {
  try {
    await loadAttempts();
  } catch (error) {
    return showToast(error.message);
  }
  const container = document.querySelector('#examStats');
  const list = state.attempts.filter((attempt) => attempt.examId === exam.id && attempt.role !== 'admin');
  const scores = list.map((attempt) => attempt.score);
  const card = (html) => {
    const element = document.createElement('article');
    element.className = 'review-card';
    element.innerHTML = html;
    return element;
  };
  const summary = scores.length
    ? `${list.length} lượt làm · ${new Set(list.map((attempt) => attempt.userId)).size} học viên · Trung bình ${Math.round(scores.reduce((sum, score) => sum + score, 0) / scores.length)} · Cao nhất ${Math.max(...scores)} · Thấp nhất ${Math.min(...scores)}`
    : 'Chưa có học viên nào làm đề này.';
  const questions = new Map();
  list.forEach((attempt) => attempt.review.forEach((answer) => {
    const item = questions.get(answer.questionId) || { text: '', total: 0, wrong: 0 };
    // Danh sách xếp mới nhất trước nên giữ nội dung gặp đầu tiên.
    item.text ||= answer.questionText;
    item.total += 1;
    if (!answer.isCorrect) item.wrong += 1;
    questions.set(answer.questionId, item);
  }));
  const rows = [...questions.entries()].sort((a, b) => b[1].wrong / b[1].total - a[1].wrong / a[1].total);
  if (rows.some(([, item]) => !item.text)) {
    const current = await api(`/api/exams/${encodeURIComponent(exam.id)}`).catch(() => ({ questions: [] }));
    rows.forEach(([id, item]) => {
      item.text ||= current.questions.find((question) => question.id === id)?.text || 'Câu hỏi không còn trong đề';
    });
  }
  container.replaceChildren(
    card(`<h3>Thống kê: ${escapeHtml(exam.title)}</h3><p class="review-answer">${summary}</p>`),
    ...rows.map(([, item]) => card(`<h3>${escapeHtml(item.text)}</h3><p class="review-answer">Sai hoặc bỏ trống: <strong>${item.wrong}/${item.total}</strong> (${Math.round((item.wrong / item.total) * 100)}%)</p>`))
  );
  if (list.length) {
    const button = document.createElement('button');
    button.type = 'button';
    button.id = 'exportScores';
    button.className = 'button button-outline';
    button.textContent = 'Tải bảng điểm (CSV)';
    button.addEventListener('click', () => exportScores(exam, list));
    container.firstElementChild.append(button);
  }
  container.classList.remove('hidden');
  container.scrollIntoView({ behavior: 'smooth' });
}

document.querySelectorAll('[data-view-link]').forEach((button) => {
  button.addEventListener('click', (event) => {
    event.preventDefault();
    if (state.inProgress) return showToast('Bạn đang làm bài. Hãy nộp bài hoặc bấm "Rời bài thi".');
    const href = button.getAttribute('href');
    if (href) window.location.assign(href);
    else setView(button.dataset.viewLink);
  });
});

document.querySelector('#examSearch').addEventListener('input', renderExams);
document.querySelector('#assignmentSearch').addEventListener('input', renderTeacherAssignments);
document.querySelector('#startForm').addEventListener('submit', (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  if (event.submitter?.value === 'cancel') {
    state.selectedExam = null;
    document.querySelector('#startDialog').close();
    return;
  }
  if (!form.reportValidity() || !state.selectedExam) return;
  const exam = state.selectedExam;
  state.selectedExam = null;
  document.querySelector('#startDialog').close();
  startExam(exam);
});
document.querySelector('#leaveExam').addEventListener('click', async () => {
  const warning = leaveWarning() || 'Tiến độ hiện tại sẽ không được lưu.';
  if (!window.confirm(`Rời bài thi? ${warning}`)) return;
  try {
    await endExamSession();
    window.location.assign('/exams');
  } catch (error) {
    showToast(error.message);
  }
});
document.addEventListener('keydown', (event) => {
  if (event.key !== '/' || state.inProgress || document.querySelector('dialog[open]')) return;
  if (event.target.matches('input, textarea, select')) return;
  event.preventDefault();
  if (currentStudentView() === 'assignments') return document.querySelector('#assignmentSearch').focus();
  if (currentStudentView() !== 'exams') return window.location.assign('/exams');
  setView('exams');
  document.querySelector('#examSearch').focus();
});
document.querySelector('#previousQuestion').addEventListener('click', () => {
  state.currentQuestion = Math.max(0, state.currentQuestion - 1);
  renderQuestion();
});
document.querySelector('#nextQuestion').addEventListener('click', () => {
  state.currentQuestion = (state.currentQuestion + 1) % state.activeExam.questions.length;
  renderQuestion();
});
document.querySelector('#submitExam').addEventListener('click', () => submitExam(false));
document.querySelector('#retryExam').addEventListener('click', () => {
  const exam = state.exams.find((item) => item.id === state.resultExamId);
  if (exam) openStartDialog(exam);
});

document.querySelector('#accountButton').addEventListener('click', () => {
  if (state.inProgress) return;
  openAuthDialog('login');
});
document.querySelector('#userMenuToggle').addEventListener('click', () => {
  const toggle = document.querySelector('#userMenuToggle');
  const dropdown = document.querySelector('#userMenuDropdown');
  const isOpen = toggle.getAttribute('aria-expanded') === 'true';
  toggle.setAttribute('aria-expanded', String(!isOpen));
  dropdown.classList.toggle('hidden', isOpen);
});
document.querySelector('#userMenuDropdown a[href="/account"]').addEventListener('click', (event) => {
  if (!state.inProgress) return;
  event.preventDefault();
  showToast('Hãy nộp bài hoặc đăng xuất trước khi mở quản lý tài khoản.');
});
document.addEventListener('click', (event) => {
  const menu = document.querySelector('#userMenu');
  if (!menu.contains(event.target)) {
    document.querySelector('#userMenuToggle').setAttribute('aria-expanded', 'false');
    document.querySelector('#userMenuDropdown').classList.add('hidden');
  }
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    document.querySelector('#userMenuToggle').setAttribute('aria-expanded', 'false');
    document.querySelector('#userMenuDropdown').classList.add('hidden');
  }
});
document.querySelector('#logoutButton').addEventListener('click', async () => {
  if (state.inProgress && !window.confirm(leaveWarning() ? `Đăng xuất? ${leaveWarning()}` : 'Đăng xuất sẽ hủy bài thi đang làm. Tiếp tục?')) return;
  try {
    if (state.inProgress) await endExamSession();
    await api('/api/auth/logout', { method: 'POST' });
    clearInterval(state.timer);
    window.location.replace('/login');
  } catch (error) {
    showToast(error.message);
  }
});
document.querySelector('#closeAuthDialog').addEventListener('click', () => document.querySelector('#authDialog').close());
document.querySelectorAll('[data-auth-mode]').forEach((button) => {
  button.addEventListener('click', () => setAuthMode(button.dataset.authMode));
});
document.querySelector('#loginForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const formElement = event.currentTarget;
  const form = new FormData(formElement);
  try {
    const { user } = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: form.get('email'), password: form.get('password') })
    });
    formElement.reset();
    await afterAuthentication(user);
  } catch (error) {
    showToast(error.message);
  }
});
document.querySelector('#registerForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const formElement = event.currentTarget;
  const form = new FormData(formElement);
  try {
    if (!registerDialogOtpPending) {
      await api('/api/auth/register/request-otp', {
        method: 'POST',
        body: JSON.stringify({
          name: form.get('name'),
          email: form.get('email'),
          password: form.get('password'),
          accountType: form.get('adminSetupKey') ? 'teacher' : 'student',
          adminSetupKey: form.get('adminSetupKey')
        })
      });
      registerDialogOtpPending = true;
      document.querySelector('#registerOtpField').classList.remove('hidden');
      formElement.elements.namedItem('otp').required = true;
      document.querySelector('#registerDialogSubmit').innerHTML = 'Xác minh & đăng nhập <span>→</span>';
      showToast('Tài khoản đã được ghi vào máy chủ. Mã OTP đã được gửi đến email.');
      return;
    }
    const { user } = await api('/api/auth/register/verify-otp', {
      method: 'POST',
      body: JSON.stringify({ email: form.get('email'), otp: form.get('otp') })
    });
    formElement.reset();
    await afterAuthentication(user);
  } catch (error) {
    showToast(error.message);
  }
});

Promise.all([api('/api/exams'), api('/api/auth/me')])
  .then(async ([exams, auth]) => {
    state.exams = exams;
    state.currentUser = auth.user;
    renderExams();
    renderTeacherAssignments();
    renderAccount();
    await loadAttempts();
    renderStats();
    renderResults();
    setView(currentStudentView());
    await resumeExam();
  })
  .catch((error) => {
    showToast(error.message);
    document.querySelector('#featuredExams').innerHTML = '<p class="empty-state">Không thể tải dữ liệu. Vui lòng tải lại trang.</p>';
  });
