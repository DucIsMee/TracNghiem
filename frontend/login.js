const loginForm = document.querySelector('#loginPageForm');
const registerForm = document.querySelector('#registerPageForm');
const errorMessage = document.querySelector('#loginError');
const teacherRole = document.querySelector('#teacherRole');
const teacherSetupKey = registerForm.elements.namedItem('adminSetupKey');
let registerOtpPending = false;
let forgotEmail = '';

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
  errorMessage.classList.remove('login-notice');
  errorMessage.classList.remove('hidden');
}

function showLoginNotice(message) {
  errorMessage.textContent = message;
  errorMessage.classList.add('login-notice');
  errorMessage.classList.remove('hidden');
}

function setLoginMode(mode) {
  const isLogin = mode === 'login';
  registerOtpPending = false;
  document.querySelector('#forgotPasswordPanel').classList.add('hidden');
  document.querySelector('#googleLoginButton').classList.remove('hidden');
  document.querySelector('#roleCheck').classList.remove('hidden');
  document.querySelector('#registerOtpField').classList.add('hidden');
  registerForm.elements.namedItem('otp').required = false;
  document.querySelector('#registerSubmit').innerHTML = 'Gửi mã xác minh <span>→</span>';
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

document.querySelector('#googleLoginButton').addEventListener('click', async () => {
  errorMessage.classList.add('hidden');
  try {
    const { url } = await requestJson('/api/auth/google/url');
    window.location.assign(url);
  } catch (error) {
    showLoginError(error.message);
  }
});

registerForm.elements.namedItem('email').addEventListener('blur', async (event) => {
  const email = event.currentTarget.value.trim();
  const hint = document.querySelector('#registerEmailHint');
  hint.className = 'login-email-hint';
  hint.textContent = '';
  if (!email) return;
  try {
    const result = await requestJson('/api/auth/email-status', {
      method: 'POST',
      body: JSON.stringify({ email })
    });
    hint.classList.add(result.available ? 'available' : 'taken');
    hint.textContent = result.available
      ? 'Email mới — tài khoản sẽ được tạo sau khi xác minh OTP.'
      : 'Email này đã được đăng ký.';
  } catch (error) {
    hint.textContent = error.message;
  }
});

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
    if (!registerOtpPending) {
      await requestJson('/api/auth/register/request-otp', {
        method: 'POST',
        body: JSON.stringify({
          name: values.get('name'),
          email: values.get('email'),
          password: values.get('password'),
          accountType: teacherRole.checked ? 'teacher' : 'student',
          adminSetupKey: teacherRole.checked ? values.get('adminSetupKey') : ''
        })
      });
      registerOtpPending = true;
      document.querySelector('#registerOtpField').classList.remove('hidden');
      registerForm.elements.namedItem('otp').required = true;
      document.querySelector('#registerSubmit').innerHTML = 'Xác minh & tạo tài khoản <span>→</span>';
      showLoginError('Mã OTP đã được gửi đến email của bạn.');
      return;
    }
    const { user } = await requestJson('/api/auth/register/verify-otp', {
      method: 'POST',
      body: JSON.stringify({ email: values.get('email'), otp: values.get('otp') })
    });
    redirectByRole(user);
  } catch (error) {
    showLoginError(error.message);
  }
});

document.querySelector('#forgotPasswordButton').addEventListener('click', () => {
  loginForm.classList.add('hidden');
  registerForm.classList.add('hidden');
  document.querySelector('#forgotPasswordPanel').classList.remove('hidden');
  document.querySelector('.auth-tabs').classList.add('hidden');
  document.querySelector('#googleLoginButton').classList.add('hidden');
  document.querySelector('#roleCheck').classList.add('hidden');
  document.querySelector('#loginHeading').textContent = 'Quên mật khẩu';
  document.querySelector('#loginIntro').textContent = 'Nhập email đã đăng ký để nhận mã xác minh OTP.';
  document.querySelector('#forgotRequestForm').classList.remove('hidden');
  document.querySelector('#forgotResetForm').classList.add('hidden');
  document.querySelector('#forgotRequestForm').reset();
  document.querySelector('#forgotResetForm').reset();
  forgotEmail = '';
  errorMessage.classList.add('hidden');
});

document.querySelector('#cancelForgotButton').addEventListener('click', () => {
  document.querySelector('#forgotPasswordPanel').classList.add('hidden');
  document.querySelector('.auth-tabs').classList.remove('hidden');
  document.querySelector('#googleLoginButton').classList.remove('hidden');
  document.querySelector('#roleCheck').classList.remove('hidden');
  setLoginMode('login');
});

document.querySelector('#forgotRequestForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  errorMessage.classList.add('hidden');
  const values = new FormData(event.currentTarget);
  forgotEmail = String(values.get('email')).trim().toLowerCase();
  try {
    await requestJson('/api/auth/forgot/request-otp', {
      method: 'POST',
      body: JSON.stringify({ email: forgotEmail })
    });
    event.currentTarget.classList.add('hidden');
    document.querySelector('#forgotResetForm').classList.remove('hidden');
    document.querySelector('#loginIntro').textContent = 'Nhập mã OTP và mật khẩu mới để hoàn tất.';
    showLoginNotice('Mã OTP đã được gửi đến email của bạn.');
  } catch (error) {
    showLoginError(error.message);
  }
});

document.querySelector('#forgotResetForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  errorMessage.classList.add('hidden');
  const values = new FormData(event.currentTarget);
  try {
    await requestJson('/api/auth/forgot/reset', {
      method: 'POST',
      body: JSON.stringify({
        email: forgotEmail,
        otp: values.get('otp'),
        newPassword: values.get('newPassword')
      })
    });
    document.querySelector('#forgotPasswordPanel').classList.add('hidden');
    document.querySelector('.auth-tabs').classList.remove('hidden');
    setLoginMode('login');
    showLoginNotice('Đặt lại mật khẩu thành công. Bạn có thể đăng nhập bằng mật khẩu mới.');
  } catch (error) {
    showLoginError(error.message);
  }
});

requestJson('/api/auth/me')
  .then(({ user }) => {
    if (user) redirectByRole(user);
  })
  .catch((error) => showLoginError(error.message));
