// exam-taker.js
const API_URL = 'http://localhost:3000';
let currentExam = null;
let currentQuestions = [];
let studentAnswers = {};
let examId = null;

// Fetch exam data (Safe: excludes answers)
async function loadExam() {
  const url = new URL(window.location.href);
  examId = url.searchParams.get('id');
  if (!examId) {
    alert('Không tìm thấy mã đề thi. Vui lòng hỏi giáo viên.');
    document.location.href = '/';
    return;
  }
  try {
    // Fetch only question data without answers from server
    const response = await fetch(`${API_URL}/api/exam/${examId}/student`);
    if (!response.ok) throw new Error('Không thể tải đề thi');
    const data = await response.json();
    if (data.status !== 'success') throw new Error(data.message);
    
    currentExam = data.exam;
    currentQuestions = data.questions || [];
    renderExam();
    
    // Start timer
    const durationMinutes = currentExam.durationMinutes || 30;
    const minutesPerQuestion = Math.ceil(durationMinutes / (currentQuestions.length || 1));
    
    // Setup timer (Simple version: Total time)
    const totalSeconds = durationMinutes * 60;
    let timeLeft = totalSeconds;
    const timerInterval = setInterval(() => {
      timeLeft--;
      if (timeLeft <= 0) {
        clearInterval(timerInterval);
        submitExam();
      }
      document.getElementById('time-left').innerText = `Thời gian còn lại: ${Math.floor(timeLeft / 60)}p ${timeLeft % 60}s`;
    }, 1000);
  } catch (error) {
    alert('Lỗi: ' + error.message);
    document.location.href = '/';
  }
}

// Render questions
function renderExam() {
  const container = document.getElementById('exam-container');
  const submitBtn = document.getElementById('submit-btn');
  container.innerHTML = '';
  currentQuestions.forEach((q, index) => {
    const card = document.createElement('div');
    card.className = 'question-card';
    
    const qText = document.createElement('div');
    qText.className = 'question-text';
    qText.innerText = `${index + 1}. ${q.text}`;
    
    const optionsDiv = document.createElement('div');
    const options = q.options || [];
    options.forEach(opt => {
      const label = document.createElement('label');
      label.className = 'option-label';
      label.innerHTML = `
        <input type="radio" name="question-${q.id}" value="${opt.id}" data-id="${q.id}" data-value="${opt.text}">
        ${opt.text}
      `;
      optionsDiv.appendChild(label);
    });
    
    card.appendChild(qText);
    card.appendChild(optionsDiv);
    container.appendChild(card);
  });
  
  submitBtn.style.display = 'block';
}

// Submit Exam
function submitExam() {
  const submitBtn = document.getElementById('submit-btn');
  submitBtn.disabled = true;
  submitBtn.innerText = 'Đang gửi...';
  
  const formData = [];
  currentQuestions.forEach(q => {
    const selected = document.querySelector(`input[name="question-${q.id}"]:checked`);
    if (selected) {
      formData.push({
        questionId: q.id,
        answer: selected.getAttribute('data-value')
      });
    }
  });
  
  fetch(`${API_URL}/api/exams/${examId}/submit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ examId, answers: formData })
  })
  .then(res => res.json())
  .then(data => {
    document.getElementById('status').innerText = `Kết quả: ${data.score || 0}/${currentQuestions.length}`;
    document.getElementById('status').style.color = 'green';
    submitBtn.style.display = 'none';
  })
  .catch(err => {
    alert('Lỗi gửi bài: ' + err.message);
    submitBtn.disabled = false;
    submitBtn.innerText = 'Gửi Đề';
  });
}

// Initialize
loadExam();