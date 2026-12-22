const letters = ['A', 'B', 'C', 'D', 'E', 'F'];
let toastTimeout;
let importedQuestions = [];

async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...options.headers }
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Không thể xử lý yêu cầu.');
  return result;
}

function showToast(message) {
  const toast = document.querySelector('#teacherToast');
  toast.textContent = message;
  toast.classList.add('visible');
  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => toast.classList.remove('visible'), 3200);
}

function renderQuestionPreview(questions) {
  const preview = document.querySelector('#teacherQuestionPreview');
  document.querySelector('#teacherQuestionCount').textContent = questions.length;
  preview.replaceChildren(...questions.map((question, questionIndex) => {
    const card = document.createElement('article');
    card.className = 'teacher-preview-question';
    const heading = document.createElement('div');
    heading.className = 'teacher-preview-heading';
    const number = document.createElement('strong');
    number.textContent = `Câu ${questionIndex + 1}`;
    const answer = document.createElement('span');
    answer.textContent = `Đáp án đúng: ${letters[question.correctOptionIndex]}`;
    heading.append(number, answer);
    const prompt = document.createElement('p');
    prompt.textContent = question.text;
    const options = document.createElement('div');
    options.className = 'teacher-preview-options';
    question.options.forEach((option, optionIndex) => {
      const optionRow = document.createElement('div');
      optionRow.className = `teacher-preview-option${optionIndex === question.correctOptionIndex ? ' correct' : ''}`;
      const letter = document.createElement('span');
      letter.textContent = letters[optionIndex];
      const text = document.createElement('span');
      text.textContent = option.text;
      optionRow.append(letter, text);
      options.append(optionRow);
    });
    card.append(heading, prompt, options);
    return card;
  }));
}

function renderExams(exams) {
  const container = document.querySelector('#teacherExamList');
  container.replaceChildren(...exams.map((exam) => {
    const row = document.createElement('article');
    row.className = 'teacher-exam-row';
    const details = document.createElement('div');
    details.className = 'teacher-exam-details';
    const title = document.createElement('strong');
    title.textContent = exam.title;
    const meta = document.createElement('span');
    const settings = [
      `${exam.category} · ${exam.questionCount} câu · ${exam.durationMinutes} phút · ${exam.difficulty}`,
      exam.maxAttempts ? `tối đa ${exam.maxAttempts} lượt` : 'không giới hạn lượt',
      exam.shuffleQuestions ? 'trộn câu hỏi' : '',
      exam.shuffleOptions ? 'trộn đáp án' : '',
      exam.startAt ? `mở ${new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(exam.startAt))}` : '',
      exam.endAt ? `đóng ${new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(exam.endAt))}` : ''
    ].filter(Boolean);
    meta.textContent = settings.join(' · ');
    details.append(title, meta);
    const removeButton = document.createElement('button');
    removeButton.className = 'teacher-delete-exam';
    removeButton.type = 'button';
    removeButton.textContent = 'Xóa đề';
    removeButton.setAttribute('aria-label', `Xóa đề ${exam.title}`);
    removeButton.addEventListener('click', () => deleteExam(exam));
    row.append(details, removeButton);
    return row;
  }));
  document.querySelector('#teacherEmptyExams').classList.toggle('hidden', exams.length > 0);
  document.querySelector('#teacherExamCount').textContent = exams.length;
}

function renderResults(attempts) {
  const tbody = document.querySelector('#teacherResults');
  tbody.replaceChildren(...attempts.map((attempt) => {
    const row = document.createElement('tr');
    const student = document.createElement('td');
    student.textContent = attempt.studentName;
    const exam = document.createElement('td');
    exam.textContent = attempt.examTitle;
    const score = document.createElement('td');
    const scoreValue = document.createElement('span');
    scoreValue.className = 'teacher-score';
    scoreValue.textContent = attempt.score;
    const correctCount = document.createElement('span');
    correctCount.className = 'teacher-correct-count';
    correctCount.textContent = `${attempt.correctCount}/${attempt.totalQuestions} câu`;
    score.append(scoreValue, correctCount);
    const date = document.createElement('td');
    date.textContent = new Intl.DateTimeFormat('vi-VN', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(attempt.submittedAt));
    row.append(student, exam, score, date);
    return row;
  }));
  document.querySelector('#teacherEmptyResults').classList.toggle('hidden', attempts.length > 0);
  document.querySelector('#teacherAttemptCount').textContent = attempts.length;
  document.querySelector('#teacherAverage').textContent = attempts.length
    ? Math.round(attempts.reduce((sum, attempt) => sum + attempt.score, 0) / attempts.length)
    : '—';
  const recentResults = document.querySelector('#teacherRecentResults');
  recentResults.replaceChildren(...attempts.slice(0, 5).map((attempt) => {
    const item = document.createElement('article');
    item.className = 'teacher-recent-result';
    const student = document.createElement('strong');
    student.textContent = attempt.studentName;
    const exam = document.createElement('span');
    exam.textContent = attempt.examTitle;
    const score = document.createElement('b');
    score.textContent = `${attempt.score} điểm`;
    item.append(student, exam, score);
    return item;
  }));
  document.querySelector('#teacherEmptyRecent').classList.toggle('hidden', attempts.length > 0);
}

function setTeacherPage() {
  const routePages = {
    '/teacher': 'dashboard',
    '/teacher/dashboard': 'dashboard',
    '/teacher/exams': 'exams',
    '/teacher/results': 'results'
  };
  const page = routePages[window.location.pathname] || 'dashboard';
  const pageDetails = {
    dashboard: { section: 'teacherDashboard', label: 'Tổng quan' },
    exams: { section: 'examManagement', label: 'Quản lý đề thi' },
    results: { section: 'resultManagement', label: 'Kết quả học viên' }
  };
  document.querySelectorAll('.teacher-page-section').forEach((section) => {
    section.classList.toggle('hidden', section.id !== pageDetails[page].section);
  });
  document.querySelectorAll('[data-teacher-page]').forEach((link) => {
    link.classList.toggle('active', link.dataset.teacherPage === page);
  });
  document.querySelector('#teacherBreadcrumb').textContent = pageDetails[page].label;
}

async function reloadTeacherData() {
  const [exams, attempts] = await Promise.all([api('/api/exams'), api('/api/attempts')]);
  renderExams(exams);
  renderResults(attempts);
}

async function deleteExam(exam) {
  if (!window.confirm(`Xóa đề "${exam.title}"? Các kết quả đã lưu vẫn được giữ lại.`)) return;
  try {
    await api(`/api/exams/${encodeURIComponent(exam.id)}`, { method: 'DELETE' });
    await reloadTeacherData();
    showToast('Đã xóa đề thi.');
  } catch (error) {
    showToast(error.message);
  }
}

document.querySelector('#teacherExamFile').addEventListener('change', async (event) => {
  const fileInput = event.currentTarget;
  const file = fileInput.files[0];
  if (!file) return;
  const fileName = file.name.toLowerCase();
  const contentType = fileName.endsWith('.docx')
    ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    : fileName.endsWith('.txt')
      ? 'text/plain'
      : '';
  if (!contentType) {
    showToast('Chỉ hỗ trợ tệp DOCX hoặc TXT.');
    fileInput.value = '';
    return;
  }
  if (file.size > 8 * 1024 * 1024) {
    showToast('Tệp tải lên không được vượt quá 8 MB.');
    fileInput.value = '';
    return;
  }
  try {
    const { exam } = await api('/api/exams/parse', {
      method: 'POST',
      headers: { 'Content-Type': contentType },
      body: await file.arrayBuffer()
    });
    const form = document.querySelector('#teacherCreateExamForm');
    form.elements.namedItem('title').value = exam.title;
    form.elements.namedItem('category').value = exam.category;
    form.elements.namedItem('description').value = exam.description;
    form.elements.namedItem('durationMinutes').value = exam.durationMinutes;
    form.elements.namedItem('difficulty').value = exam.difficulty;
    form.elements.namedItem('maxAttempts').value = 0;
    form.elements.namedItem('startAt').value = '';
    form.elements.namedItem('endAt').value = '';
    form.elements.namedItem('shuffleQuestions').checked = false;
    form.elements.namedItem('shuffleOptions').checked = false;
    importedQuestions = exam.questions;
    renderQuestionPreview(importedQuestions);
    form.classList.remove('hidden');
    form.scrollIntoView({ behavior: 'smooth', block: 'start' });
    showToast(`Đã đọc ${exam.questions.length} câu. Hãy rà soát và cấu hình đề trước khi lưu.`);
  } catch (error) {
    showToast(error.message);
  } finally {
    fileInput.value = '';
  }
});

document.querySelector('#closeCreateExam').addEventListener('click', () => {
  importedQuestions = [];
  renderQuestionPreview(importedQuestions);
  document.querySelector('#teacherCreateExamForm').classList.add('hidden');
});

document.querySelector('#teacherCreateExamForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!importedQuestions.length) {
    showToast('Hãy nhập đề từ tệp DOCX hoặc TXT trước khi lưu.');
    return;
  }
  const formElement = event.currentTarget;
  const values = new FormData(formElement);
  try {
    await api('/api/exams', {
      method: 'POST',
      body: JSON.stringify({
        title: values.get('title'),
        category: values.get('category'),
        description: values.get('description') || '',
        durationMinutes: Number(values.get('durationMinutes')),
        difficulty: values.get('difficulty'),
        maxAttempts: Number(values.get('maxAttempts')),
        startAt: values.get('startAt') ? new Date(values.get('startAt')).toISOString() : null,
        endAt: values.get('endAt') ? new Date(values.get('endAt')).toISOString() : null,
        shuffleQuestions: values.get('shuffleQuestions') === 'on',
        shuffleOptions: values.get('shuffleOptions') === 'on',
        questions: importedQuestions
      })
    });
    importedQuestions = [];
    formElement.reset();
    formElement.elements.namedItem('durationMinutes').value = 15;
    renderQuestionPreview(importedQuestions);
    formElement.classList.add('hidden');
    await reloadTeacherData();
    showToast('Đã tạo đề thi mới.');
  } catch (error) {
    showToast(error.message);
  }
});

document.querySelector('#teacherLogout').addEventListener('click', async () => {
  try {
    await api('/api/auth/logout', { method: 'POST' });
    window.location.replace('/login');
  } catch (error) {
    showToast(error.message);
  }
});

renderQuestionPreview(importedQuestions);
setTeacherPage();
Promise.all([api('/api/auth/me'), reloadTeacherData()])
  .then(([{ user }]) => {
    if (!user || user.role !== 'admin') {
      window.location.replace(user ? '/home' : '/login');
      return;
    }
    document.querySelector('#teacherName').textContent = user.name;
    document.querySelector('#teacherWelcomeName').textContent = user.name;
  })
  .catch((error) => showToast(error.message));
