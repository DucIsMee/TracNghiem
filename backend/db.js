// Lưu trữ bằng SQLite (module có sẵn của Node.js, không cần cài thêm gói).
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);

  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('student', 'admin')),
    created_at TEXT
  );

  CREATE TABLE IF NOT EXISTS exams (
    id TEXT PRIMARY KEY,
    position INTEGER NOT NULL,
    title TEXT NOT NULL,
    category TEXT NOT NULL,
    description TEXT NOT NULL,
    duration_minutes INTEGER NOT NULL,
    difficulty TEXT NOT NULL,
    max_attempts INTEGER NOT NULL DEFAULT 0,
    start_at TEXT,
    end_at TEXT,
    shuffle_questions INTEGER NOT NULL DEFAULT 0,
    shuffle_options INTEGER NOT NULL DEFAULT 0,
    created_by TEXT
  );

  CREATE TABLE IF NOT EXISTS questions (
    exam_id TEXT NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    position INTEGER NOT NULL,
    text TEXT NOT NULL,
    correct_option_id TEXT NOT NULL,
    PRIMARY KEY (exam_id, id)
  );

  CREATE TABLE IF NOT EXISTS options (
    exam_id TEXT NOT NULL,
    question_id TEXT NOT NULL,
    id TEXT NOT NULL,
    position INTEGER NOT NULL,
    text TEXT NOT NULL,
    PRIMARY KEY (exam_id, question_id, id),
    FOREIGN KEY (exam_id, question_id) REFERENCES questions(exam_id, id) ON DELETE CASCADE
  );

  -- Không ràng buộc tới exams: kết quả vẫn được giữ khi đề bị xóa.
  CREATE TABLE IF NOT EXISTS attempts (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    student_name TEXT NOT NULL,
    role TEXT,
    exam_id TEXT NOT NULL,
    exam_title TEXT NOT NULL,
    score INTEGER NOT NULL,
    correct_count INTEGER NOT NULL,
    total_questions INTEGER NOT NULL,
    submitted_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS attempts_by_user_exam ON attempts (user_id, exam_id);

  CREATE TABLE IF NOT EXISTS attempt_answers (
    attempt_id TEXT NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    question_id TEXT NOT NULL,
    question_text TEXT,
    selected_option_id TEXT,
    selected_text TEXT,
    correct_option_id TEXT NOT NULL,
    correct_text TEXT,
    is_correct INTEGER NOT NULL,
    PRIMARY KEY (attempt_id, position)
  );

  CREATE TABLE IF NOT EXISTS exam_sessions (
    user_id TEXT PRIMARY KEY,
    exam_id TEXT NOT NULL,
    seed INTEGER NOT NULL,
    deadline INTEGER NOT NULL,
    answers TEXT NOT NULL
  );
`;

function openDatabase(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(path.join(dataDir, 'scriptlab.db'));
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(SCHEMA);

  const run = (sql, ...values) => db.prepare(sql).run(...values);
  const all = (sql, ...values) => db.prepare(sql).all(...values);

  // Hoặc ghi trọn vẹn, hoặc không ghi gì.
  function transaction(work) {
    db.exec('BEGIN');
    try {
      work();
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function saveUser(user) {
    run(`INSERT INTO users (id, name, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET name = excluded.name, email = excluded.email,
        password_hash = excluded.password_hash, role = excluded.role`,
    user.id, user.name, user.email, user.passwordHash, user.role, user.createdAt ?? null);
  }

  function deleteUser(userId) {
    transaction(() => {
      run('DELETE FROM attempt_answers WHERE attempt_id IN (SELECT id FROM attempts WHERE user_id = ?)', userId);
      run('DELETE FROM attempts WHERE user_id = ?', userId);
      run('DELETE FROM exam_sessions WHERE user_id = ?', userId);
      run('UPDATE exams SET created_by = NULL WHERE created_by = ?', userId);
      run('DELETE FROM users WHERE id = ?', userId);
    });
  }

  function updateUser(user) {
    transaction(() => {
      saveUser(user);
      run('UPDATE attempts SET student_name = ?, role = ? WHERE user_id = ?', user.name, user.role, user.id);
    });
  }

  function writeExam(exam, position) {
    run(`INSERT INTO exams VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET title = excluded.title, category = excluded.category,
        description = excluded.description, duration_minutes = excluded.duration_minutes,
        difficulty = excluded.difficulty, max_attempts = excluded.max_attempts, start_at = excluded.start_at,
        end_at = excluded.end_at, shuffle_questions = excluded.shuffle_questions,
        shuffle_options = excluded.shuffle_options`,
    exam.id, position, exam.title, exam.category, exam.description ?? '', exam.durationMinutes,
    exam.difficulty, exam.maxAttempts ?? 0, exam.startAt ?? null, exam.endAt ?? null,
    exam.shuffleQuestions ? 1 : 0, exam.shuffleOptions ? 1 : 0, exam.createdBy ?? null);
    run('DELETE FROM questions WHERE exam_id = ?', exam.id);
    exam.questions.forEach((question, questionIndex) => {
      run('INSERT INTO questions VALUES (?, ?, ?, ?, ?)',
        exam.id, question.id, questionIndex, question.text, question.correctOptionId);
      question.options.forEach((option, optionIndex) => {
        run('INSERT INTO options VALUES (?, ?, ?, ?, ?)', exam.id, question.id, option.id, optionIndex, option.text);
      });
    });
  }

  function writeAttempt(attempt) {
    run('INSERT INTO attempts VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      attempt.id, attempt.userId, attempt.studentName, attempt.role ?? null, attempt.examId,
      attempt.examTitle, attempt.score, attempt.correctCount, attempt.totalQuestions, attempt.submittedAt);
    (attempt.review || []).forEach((answer, index) => {
      run('INSERT INTO attempt_answers VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        attempt.id, index, answer.questionId, answer.questionText ?? null, answer.selectedOptionId ?? null,
        answer.selectedText ?? null, answer.correctOptionId, answer.correctText ?? null, answer.isCorrect ? 1 : 0);
    });
  }

  function saveSession(session) {
    run('INSERT OR REPLACE INTO exam_sessions VALUES (?, ?, ?, ?, ?)',
      session.userId, session.examId, session.seed ?? 0, session.deadline, JSON.stringify(session.answers));
  }

  // Lần chạy đầu tiên: chuyển dữ liệu từ các tệp JSON cũ (nếu có). Tệp cũ được giữ nguyên.
  function importJson() {
    if (all("SELECT 1 FROM meta WHERE key = 'imported'").length) return;
    const read = (name) => {
      const file = path.join(dataDir, name);
      return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : [];
    };
    transaction(() => {
      read('users.json').forEach(saveUser);
      read('exams.json').forEach(writeExam);
      // Tệp cũ xếp mới nhất trước, nên chèn ngược lại.
      read('attempts.json').reverse().forEach(writeAttempt);
      read('exam-sessions.json').forEach(saveSession);
      run("INSERT INTO meta VALUES ('imported', ?)", new Date().toISOString());
    });
  }

  function loadUsers() {
    return all('SELECT * FROM users').map((row) => ({
      id: row.id,
      name: row.name,
      email: row.email,
      passwordHash: row.password_hash,
      role: row.role,
      createdAt: row.created_at
    }));
  }

  function loadExams() {
    return all('SELECT * FROM exams ORDER BY position').map((row) => ({
      id: row.id,
      title: row.title,
      category: row.category,
      description: row.description,
      durationMinutes: row.duration_minutes,
      difficulty: row.difficulty,
      maxAttempts: row.max_attempts,
      startAt: row.start_at,
      endAt: row.end_at,
      shuffleQuestions: row.shuffle_questions === 1,
      shuffleOptions: row.shuffle_options === 1,
      createdBy: row.created_by,
      questions: all('SELECT * FROM questions WHERE exam_id = ? ORDER BY position', row.id).map((question) => ({
        id: question.id,
        text: question.text,
        options: all('SELECT id, text FROM options WHERE exam_id = ? AND question_id = ? ORDER BY position', row.id, question.id)
          .map((option) => ({ id: option.id, text: option.text })),
        correctOptionId: question.correct_option_id
      }))
    }));
  }

  function loadAttempts() {
    return all('SELECT * FROM attempts ORDER BY rowid DESC').map((row) => {
      const review = all('SELECT * FROM attempt_answers WHERE attempt_id = ? ORDER BY position', row.id).map((answer) => ({
        questionId: answer.question_id,
        questionText: answer.question_text,
        selectedText: answer.selected_text,
        correctText: answer.correct_text,
        selectedOptionId: answer.selected_option_id,
        correctOptionId: answer.correct_option_id,
        isCorrect: answer.is_correct === 1
      }));
      return {
        id: row.id,
        userId: row.user_id,
        studentName: row.student_name,
        role: row.role ?? undefined,
        examId: row.exam_id,
        examTitle: row.exam_title,
        score: row.score,
        correctCount: row.correct_count,
        totalQuestions: row.total_questions,
        answers: Object.fromEntries(review
          .filter((answer) => answer.selectedOptionId)
          .map((answer) => [answer.questionId, answer.selectedOptionId])),
        review,
        submittedAt: row.submitted_at
      };
    });
  }

  importJson();

  return {
    loadUsers,
    loadExams,
    loadAttempts,
    loadSessions: () => all('SELECT * FROM exam_sessions').map((row) => ({
      userId: row.user_id,
      examId: row.exam_id,
      seed: row.seed,
      deadline: row.deadline,
      answers: JSON.parse(row.answers)
    })),
    saveUser,
    updateUser,
    deleteUser,
    // Đề mới nằm đầu danh sách; đề đã có giữ nguyên vị trí.
    saveExam: (exam) => transaction(() => {
      writeExam(exam, all('SELECT COALESCE(MIN(position), 0) - 1 AS next FROM exams')[0].next);
    }),
    deleteExam: (id) => run('DELETE FROM exams WHERE id = ?', id),
    saveAttempt: (attempt) => transaction(() => writeAttempt(attempt)),
    saveSession,
    deleteSession: (userId) => run('DELETE FROM exam_sessions WHERE user_id = ?', userId),
    close: () => db.close()
  };
}

module.exports = { openDatabase };
