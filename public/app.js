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
  submitting: false
};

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
    <div class="exam-card-meta"><span><i>◷</i> ${exam.durationMinutes} phút</span><span><i>▤</i> ${exam.questionCount} câu hỏi</span>${remainingAttempts !== null ? `<span><i>↻</i> ${remainingAttempts} lượt còn lại</span>` : ''}</div>
    ${unavailable ? `<p class="exam-unavailable">${escapeHtml(exam.availabilityMessage || 'Đề thi hiện không khả dụng.')}</p>` : ''}
    <button class="button button-outline start-exam" ${unavailable ? 'disabled' : ''}>${unavailable ? 'Chưa thể làm bài' : 'Bắt đầu làm bài'} <span>→</span></button>
  `;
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
  const logoutButton = document.querySelector('#logoutButton');
  if (!state.currentUser) {
    accountButton.textContent = 'Đăng nhập';
    accountButton.title = 'Đăng nhập / tạo tài khoản';
    logoutButton.classList.add('hidden');
    return;
  }
  accountButton.textContent = state.currentUser.name;
  accountButton.title = `${state.currentUser.email} · ${state.currentUser.role === 'admin' ? 'Giáo viên' : 'Học viên'}`;
  logoutButton.classList.remove('hidden');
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
  if (state.selectedExam) {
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

async function startExam(exam) {
  try {
    state.activeExam = await api(`/api/exams/${encodeURIComponent(exam.id)}`);
    if (!state.activeExam.canAttempt) {
      showToast(state.activeExam.availabilityMessage || 'Bạn chưa thể làm đề thi này.');
      state.activeExam = null;
      return;
    }
    if (state.activeExam.shuffleQuestions) {
      state.activeExam.questions = shuffle(state.activeExam.questions);
    }
    if (state.activeExam.shuffleOptions) {
      state.activeExam.questions = state.activeExam.questions.map((question) => ({
        ...question,
        options: shuffle(question.options)
      }));
    }
    state.answers = {};
    state.currentQuestion = 0;
    state.submitting = false;
    state.remainingSeconds = state.activeExam.durationMinutes * 60;
    if (state.activeExam.endAt) {
      const secondsUntilClose = Math.max(0, Math.floor((Date.parse(state.activeExam.endAt) - Date.now()) / 1000));
      state.remainingSeconds = Math.min(state.remainingSeconds, secondsUntilClose);
    }
    document.querySelector('#activeExamTitle').textContent = state.activeExam.title;
    setView('exam');
    renderQuestion();
    updateTimer();
    clearInterval(state.timer);
    state.timer = setInterval(() => {
      state.remainingSeconds -= 1;
      if (state.remainingSeconds <= 0) state.remainingSeconds = 0;
      updateTimer();
      if (state.remainingSeconds <= 0) submitExam(true);
    }, 1000);
  } catch (error) {
    showToast(error.message);
  }
}

function shuffle(items) {
  const shuffledItems = [...items];
  for (let index = shuffledItems.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(Math.random() * (index + 1));
    [shuffledItems[index], shuffledItems[swapIndex]] = [shuffledItems[swapIndex], shuffledItems[index]];
  }
  return shuffledItems;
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
    renderResult(result, timeExpired);
    setView('result');
  } catch (error) {
    showToast(error.message);
    state.submitting = false;
    if (state.remainingSeconds <= 0) return;
    state.timer = setInterval(() => {
      state.remainingSeconds -= 1;
      if (state.remainingSeconds <= 0) state.remainingSeconds = 0;
      updateTimer();
      if (state.remainingSeconds <= 0) submitExam(true);
    }, 1000);
  }
}

function renderResult(result, timeExpired) {
  document.querySelector('#resultGreeting').textContent = `Hoàn thành bài thi, ${result.studentName}!`;
  document.querySelector('#resultSubtitle').textContent = timeExpired
    ? 'Thời gian đã kết thúc. Bài làm của bạn đã được tự động nộp.'
    : `Bạn đã hoàn thành bài thi ${result.examTitle}.`;
  document.querySelector('#resultScore').textContent = result.score;
  document.querySelector('#scoreRing').style.setProperty('--score-angle', `${result.score * 3.6}deg`);
  document.querySelector('#resultMessage').textContent = result.score >= 80
    ? 'Tuyệt vời! Bạn làm rất tốt.'
    : result.score >= 50
      ? 'Khá lắm! Cùng ôn lại vài câu nhé.'
      : 'Đừng nản lòng, luyện tập thêm nhé!';
  document.querySelector('#resultDetails').textContent = `Bạn trả lời đúng ${result.correctCount} trên ${result.totalQuestions} câu hỏi.`;
  const examQuestions = state.activeExam.questions;
  document.querySelector('#reviewList').replaceChildren(...result.review.map((answer, index) => {
    const question = examQuestions.find((item) => item.id === answer.questionId);
    if (!question) throw new Error(`Không tìm thấy câu hỏi ${answer.questionId} trong đề thi.`);
    const selectedOption = question.options.find((option) => option.id === answer.selectedOptionId);
    const correctOption = question.options.find((option) => option.id === answer.correctOptionId);
    const card = document.createElement('article');
    card.className = 'review-card';
    card.innerHTML = `
      <div class="review-card-top"><h3>${index + 1}. ${escapeHtml(question.text)}</h3><span class="review-status${answer.isCorrect ? '' : ' wrong'}">${answer.isCorrect ? 'Chính xác' : 'Chưa đúng'}</span></div>
      <p class="review-answer">Bạn chọn: <strong>${selectedOption ? escapeHtml(selectedOption.text) : 'Chưa trả lời'}</strong>${answer.isCorrect ? '' : ` · Đáp án đúng: <strong>${escapeHtml(correctOption.text)}</strong>`}</p>
    `;
    return card;
  }));
}

document.querySelectorAll('[data-view-link]').forEach((button) => {
  button.addEventListener('click', (event) => {
    event.preventDefault();
    window.location.assign(button.getAttribute('href'));
  });
});

document.querySelector('#examSearch').addEventListener('input', renderExams);
document.querySelector('#assignmentSearch').addEventListener('input', renderTeacherAssignments);
document.querySelector('#startForm').addEventListener('submit', (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  if (!form.reportValidity() || !state.selectedExam) return;
  const exam = state.selectedExam;
  state.selectedExam = null;
  document.querySelector('#startDialog').close();
  startExam(exam);
});
document.querySelector('#leaveExam').addEventListener('click', () => {
  if (window.confirm('Rời bài thi? Tiến độ hiện tại sẽ không được lưu.')) {
    clearInterval(state.timer);
    state.activeExam = null;
    window.location.assign('/exams');
  }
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
  if (state.activeExam) openStartDialog(state.exams.find((exam) => exam.id === state.activeExam.id));
});

document.querySelector('#accountButton').addEventListener('click', () => {
  if (state.currentUser) return window.location.assign('/home');
  openAuthDialog('login');
});
document.querySelector('#logoutButton').addEventListener('click', async () => {
  if (state.activeExam && !window.confirm('Đăng xuất sẽ hủy bài thi đang làm. Tiếp tục?')) return;
  try {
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
    const { user } = await api('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        name: form.get('name'),
        email: form.get('email'),
        password: form.get('password'),
        adminSetupKey: form.get('adminSetupKey')
      })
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
  })
  .catch((error) => {
    showToast(error.message);
    document.querySelector('#featuredExams').innerHTML = '<p class="empty-state">Không thể tải dữ liệu. Vui lòng tải lại trang.</p>';
  });
