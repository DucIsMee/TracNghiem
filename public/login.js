const loginForm = document.querySelector('#loginPageForm');
const registerForm = document.querySelector('#registerPageForm');
const errorMessage = document.querySelector('#loginError');
const teacherRole = document.querySelector('#teacherRole');
const teacherSetupKey = registerForm.elements.namedItem('adminSetupKey');

async function requestJson(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...options.headers }
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Không thể xử lý yêu cầu.');
  return result;
}

function showLoginError(message) {
  errorMessage.textContent = message;
  errorMessage.classList.remove('hidden');
}

function setLoginMode(mode) {
  const isLogin = mode === 'login';
  document.querySelector('#loginHeading').textContent = isLogin ? 'Đăng nhập' : 'Tạo tài khoản';
  document.querySelector('#loginIntro').textContent = isLogin
    ? 'Nhập thông tin tài khoản để tiếp tục hành trình học tập.'
    : 'Tạo tài khoản miễn phí để lưu bài thi và theo dõi tiến độ.';
  loginForm.classList.toggle('hidden', !isLogin);
  registerForm.classList.toggle('hidden', isLogin);
  errorMessage.classList.add('hidden');
  document.querySelectorAll('[data-login-mode]').forEach((tab) => {
    const active = tab.dataset.loginMode === mode;
    tab.classList.toggle('active', active);
    tab.setAttribute('aria-selected', String(active));
  });
  updateRoleSelection();
}

function updateRoleSelection() {
  const teacherAccess = registerForm.querySelector('.teacher-access');
  teacherAccess.classList.toggle('hidden', !teacherRole.checked);
  teacherSetupKey.required = teacherRole.checked;
}

function redirectByRole(user) {
  window.location.replace(user.role === 'admin' ? '/teacher' : '/home');
}

document.querySelectorAll('[data-login-mode]').forEach((tab) => {
  tab.addEventListener('click', () => setLoginMode(tab.dataset.loginMode));
});

teacherRole.addEventListener('change', updateRoleSelection);

loginForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  errorMessage.classList.add('hidden');
  const values = new FormData(loginForm);
  try {
    const { user } = await requestJson('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        email: values.get('email'),
        password: values.get('password'),
        accountType: teacherRole.checked ? 'teacher' : 'student'
      })
    });
    redirectByRole(user);
  } catch (error) {
    showLoginError(error.message);
  }
});

registerForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  errorMessage.classList.add('hidden');
  const values = new FormData(registerForm);
  try {
    const { user } = await requestJson('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        name: values.get('name'),
        email: values.get('email'),
        password: values.get('password'),
        accountType: teacherRole.checked ? 'teacher' : 'student',
        adminSetupKey: teacherRole.checked ? values.get('adminSetupKey') : ''
      })
    });
    redirectByRole(user);
  } catch (error) {
    showLoginError(error.message);
  }
});

requestJson('/api/auth/me')
  .then(({ user }) => {
    if (user) redirectByRole(user);
  })
  .catch((error) => showLoginError(error.message));
