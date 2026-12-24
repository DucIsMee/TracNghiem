const letters = ['A', 'B', 'C', 'D', 'E', 'F'];
let toastTimeout;
let importedQuestions = [];
let editingExamId = null;
// false: đang xem trước đề nhập từ tệp (chỉ đọc); true: đang soạn hoặc sửa.
let contentEditable = false;
let allAttempts = [];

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

function element(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

// Trình soạn câu hỏi: ô nhập ghi thẳng vào mảng importedQuestions.
function renderQuestionPreview(questions) {
  document.querySelector('#teacherQuestionCount').textContent = questions.length;
  const redraw = () => renderQuestionPreview(questions);
  const editable = contentEditable;
  document.querySelector('#teacherAddQuestion').classList.toggle('hidden', !editable);
  document.querySelector('#teacherContentNote').textContent = editable ? '' : 'Nội dung được nhập từ tệp';
  document.querySelector('#teacherQuestionPreview').replaceChildren(...questions.map((question, questionIndex) => {
    if (!editable) {
      return element('article', { className: 'teacher-preview-question' },
        element('div', { className: 'teacher-preview-heading' },
          element('strong', { textContent: `Câu ${questionIndex + 1}` }),
          element('span', { textContent: `Đáp án đúng: ${letters[question.correctOptionIndex]}` })),
        element('p', { textContent: question.text }),
        element('div', { className: 'teacher-preview-options' }, ...question.options.map((option, optionIndex) =>
          element('div', { className: `teacher-preview-option${optionIndex === question.correctOptionIndex ? ' correct' : ''}` },
            element('span', { textContent: letters[optionIndex] }),
            element('span', { textContent: option.text })))));
    }
    const removeQuestion = element('button', { type: 'button', className: 'teacher-delete-exam', textContent: 'Xóa câu' });
    removeQuestion.addEventListener('click', () => {
      if (questions.length <= 2) return showToast('Đề thi cần ít nhất 2 câu hỏi.');
      questions.splice(questionIndex, 1);
      redraw();
    });
    const prompt = element('textarea', { value: question.text, rows: 2, maxLength: 500, minLength: 5, required: true });
    prompt.style.width = '100%';
    prompt.setAttribute('aria-label', `Nội dung câu ${questionIndex + 1}`);
    prompt.addEventListener('input', () => { question.text = prompt.value; });
    const options = element('div', { className: 'teacher-preview-options' });
    question.options.forEach((option, optionIndex) => {
      const radio = element('input', { type: 'radio', name: `correct-${questionIndex}`, checked: optionIndex === question.correctOptionIndex, title: 'Đáp án đúng' });
      radio.addEventListener('change', () => { question.correctOptionIndex = optionIndex; });
      const input = element('input', { type: 'text', value: option.text, maxLength: 200, required: true, placeholder: `Lựa chọn ${letters[optionIndex]}` });
      input.style.flex = '1';
      input.addEventListener('input', () => { option.text = input.value; });
      const remove = element('button', { type: 'button', className: 'teacher-delete-exam', textContent: '×' });
      remove.setAttribute('aria-label', `Xóa lựa chọn ${letters[optionIndex]}`);
      remove.addEventListener('click', () => {
        if (question.options.length <= 2) return showToast('Mỗi câu hỏi cần ít nhất 2 lựa chọn.');
        question.options.splice(optionIndex, 1);
        if (question.correctOptionIndex === optionIndex) question.correctOptionIndex = 0;
        else if (question.correctOptionIndex > optionIndex) question.correctOptionIndex -= 1;
        redraw();
      });
      options.append(element('div', { className: 'teacher-preview-option' }, radio, element('span', { textContent: letters[optionIndex] }), input, remove));
    });
    const addOption = element('button', { type: 'button', className: 'text-button', textContent: '＋ Thêm lựa chọn' });
    addOption.addEventListener('click', () => {
      if (question.options.length >= 6) return showToast('Mỗi câu hỏi có tối đa 6 lựa chọn.');
      question.options.push({ text: '' });
      redraw();
    });
    const heading = element('div', { className: 'teacher-preview-heading' }, element('strong', { textContent: `Câu ${questionIndex + 1}` }), removeQuestion);
    return element('article', { className: 'teacher-preview-question' }, heading, prompt, options, addOption);
  }));
}

const blankQuestion = () => ({ text: '', options: [{ text: '' }, { text: '' }], correctOptionIndex: 0 });

function toLocalInput(value) {
  if (!value) return '';
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

function openExamForm(exam, { id = null, heading, editable = false }) {
  editingExamId = id;
  contentEditable = editable;
  const form = document.querySelector('#teacherCreateExamForm');
  form.reset();
  ['title', 'category', 'description', 'durationMinutes', 'difficulty', 'maxAttempts'].forEach((name) => {
    if (exam[name] !== undefined) form.elements.namedItem(name).value = exam[name];
  });
  form.elements.namedItem('startAt').value = toLocalInput(exam.startAt);
  form.elements.namedItem('endAt').value = toLocalInput(exam.endAt);
  form.elements.namedItem('shuffleQuestions').checked = exam.shuffleQuestions === true;
  form.elements.namedItem('shuffleOptions').checked = exam.shuffleOptions === true;
  importedQuestions = exam.questions;
  document.querySelector('#teacherFormTitle').textContent = heading;
  renderQuestionPreview(importedQuestions);
  form.classList.remove('hidden');
  form.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function closeExamForm() {
  editingExamId = null;
  contentEditable = false;
  importedQuestions = [];
  renderQuestionPreview(importedQuestions);
  document.querySelector('#teacherCreateExamForm').classList.add('hidden');
}

async function editExam(exam) {
  try {
    const full = await api(`/api/exams/${encodeURIComponent(exam.id)}/edit`);
    full.questions = full.questions.map((question) => ({
      ...question,
      correctOptionIndex: question.options.findIndex((option) => option.id === question.correctOptionId)
    }));
    openExamForm({ maxAttempts: 0, ...full }, { id: full.id, heading: 'Sửa đề thi', editable: true });
  } catch (error) {
    showToast(error.message);
  }
}

function csvCell(value) {
  let text = String(value ?? '');
  // Chặn Excel hiểu tên do người dùng nhập là công thức.
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

function exportScores(exam, list) {
  const format = (value) => new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(value));
  const rows = [
    ['Họ tên', 'Email', 'Điểm', 'Số câu đúng', 'Tổng số câu', 'Thời gian nộp'],
    ...[...list]
      .sort((a, b) => a.studentName.localeCompare(b.studentName, 'vi') || a.submittedAt.localeCompare(b.submittedAt))
      .map((item) => [item.studentName, item.studentEmail, item.score, item.correctCount, item.totalQuestions, format(item.submittedAt)])
  ];
  // BOM để Excel đọc đúng tiếng Việt.
  const blob = new Blob([`\uFEFF${rows.map((row) => row.map(csvCell).join(',')).join('\r\n')}`], { type: 'text/csv;charset=utf-8' });
  const link = element('a', { href: URL.createObjectURL(blob), download: `bang-diem-${exam.id}.csv` });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

async function showStats(exam) {
  try {
    await reloadTeacherData();
    const list = allAttempts.filter((attempt) => attempt.examId === exam.id && attempt.role !== 'admin');
    const scores = list.map((attempt) => attempt.score);
    const card = (title, text) => element('article', { className: 'teacher-preview-question' },
      element('div', { className: 'teacher-preview-heading' }, element('strong', { textContent: title })),
      element('p', { textContent: text }));
    const summary = card(`Thống kê: ${exam.title}`, scores.length
      ? `${list.length} lượt làm · ${new Set(list.map((attempt) => attempt.userId)).size} học viên · Trung bình ${Math.round(scores.reduce((sum, score) => sum + score, 0) / scores.length)} · Cao nhất ${Math.max(...scores)} · Thấp nhất ${Math.min(...scores)}`
      : 'Chưa có học viên nào làm đề này.');
    if (list.length) {
      const button = element('button', { type: 'button', id: 'exportScores', className: 'button button-outline', textContent: 'Tải bảng điểm (CSV)' });
      button.addEventListener('click', () => exportScores(exam, list));
      summary.append(button);
    }
    const questions = new Map();
    list.forEach((attempt) => attempt.review.forEach((answer) => {
      const item = questions.get(answer.questionId) || { text: '', total: 0, wrong: 0 };
      item.text ||= answer.questionText;
      item.total += 1;
      if (!answer.isCorrect) item.wrong += 1;
      questions.set(answer.questionId, item);
    }));
    // Kết quả cũ chưa lưu nội dung câu hỏi thì lấy từ đề hiện tại.
    const current = await api(`/api/exams/${encodeURIComponent(exam.id)}`);
    const rows = [...questions.entries()]
      .sort((a, b) => b[1].wrong / b[1].total - a[1].wrong / a[1].total)
      .map(([id, item]) => card(
        item.text || current.questions.find((question) => question.id === id)?.text || 'Câu hỏi không còn trong đề',
        `Sai hoặc bỏ trống: ${item.wrong}/${item.total} (${Math.round((item.wrong / item.total) * 100)}%)`));
    const panel = document.querySelector('#teacherStatsPanel');
    panel.replaceChildren(summary, ...rows);
    panel.classList.remove('hidden');
    panel.scrollIntoView({ behavior: 'smooth' });
  } catch (error) {
    showToast(error.message);
  }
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
    const statsButton = element('button', { type: 'button', className: 'button button-outline teacher-stats-exam', textContent: 'Thống kê' });
    statsButton.addEventListener('click', () => showStats(exam));
    const editButton = element('button', { type: 'button', className: 'button button-outline teacher-edit-exam', textContent: 'Sửa đề' });
    editButton.addEventListener('click', () => editExam(exam));
    const actions = element('div', {}, statsButton, ' ', editButton, ' ', removeButton);
    row.append(details, actions);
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
  allAttempts = attempts;
  renderExams(exams);
  renderResults(attempts);
}

async function deleteExam(exam) {
  if (!window.confirm(`Xóa đề "${exam.title}"? Các kết quả đã lưu vẫn được giữ lại.`)) return;
  try {
    await api(`/api/exams/${encodeURIComponent(exam.id)}`, { method: 'DELETE' });
    if (editingExamId === exam.id) closeExamForm();
    document.querySelector('#teacherStatsPanel').classList.add('hidden');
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
    openExamForm({ ...exam, maxAttempts: 0 }, { heading: 'Rà soát và cấu hình đề' });
    showToast(`Đã đọc ${exam.questions.length} câu. Hãy rà soát và cấu hình đề trước khi lưu.`);
  } catch (error) {
    showToast(error.message);
  } finally {
    fileInput.value = '';
  }
});

document.querySelector('#closeCreateExam').addEventListener('click', closeExamForm);
document.querySelector('#teacherNewExam').addEventListener('click', () => openExamForm(
  { maxAttempts: 0, questions: [blankQuestion(), blankQuestion()] },
  { heading: 'Soạn đề mới', editable: true }
));
document.querySelector('#teacherAddQuestion').addEventListener('click', () => {
  if (importedQuestions.length >= 100) return showToast('Đề thi có tối đa 100 câu hỏi.');
  importedQuestions.push(blankQuestion());
  renderQuestionPreview(importedQuestions);
});

document.querySelector('#teacherCreateExamForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!importedQuestions.length) {
    showToast('Đề chưa có câu hỏi.');
    return;
  }
  const formElement = event.currentTarget;
  const values = new FormData(formElement);
  try {
    const id = editingExamId;
    await api(id ? `/api/exams/${encodeURIComponent(id)}` : '/api/exams', {
      method: id ? 'PUT' : 'POST',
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
    closeExamForm();
    formElement.reset();
    await reloadTeacherData();
    showToast(id ? 'Đã lưu thay đổi.' : 'Đã tạo đề thi mới.');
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

document.querySelector('#teacherUserToggle').addEventListener('click', () => {
  const toggle = document.querySelector('#teacherUserToggle');
  const dropdown = document.querySelector('#teacherUserDropdown');
  const isOpen = toggle.getAttribute('aria-expanded') === 'true';
  toggle.setAttribute('aria-expanded', String(!isOpen));
  dropdown.classList.toggle('hidden', isOpen);
});
document.addEventListener('click', (event) => {
  const menu = document.querySelector('.teacher-user-menu');
  if (!menu.contains(event.target)) {
    document.querySelector('#teacherUserToggle').setAttribute('aria-expanded', 'false');
    document.querySelector('#teacherUserDropdown').classList.add('hidden');
  }
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    document.querySelector('#teacherUserToggle').setAttribute('aria-expanded', 'false');
    document.querySelector('#teacherUserDropdown').classList.add('hidden');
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
