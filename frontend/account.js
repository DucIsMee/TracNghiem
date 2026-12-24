const accountMessage = document.querySelector('#accountMessage');
let currentAccount = null;
let emailOtpPending = false;

async function accountApi(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...options.headers }
  });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error || 'Không thể xử lý yêu cầu.');
  return payload;
}

function showAccountMessage(message, type = 'success') {
  accountMessage.textContent = message;
  accountMessage.className = `account-message ${type}`;
}

function escapeAccountText(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[character]);
}

function renderManagedUsers(users) {
  const list = document.querySelector('#accountUsersList');
  list.replaceChildren();
  users.forEach((user) => {
    const row = document.createElement('form');
    row.className = 'account-user-row';
    row.innerHTML = `
      <input type="hidden" name="id" value="${escapeAccountText(user.id)}">
      <label>Họ tên<input name="name" minlength="2" maxlength="50" value="${escapeAccountText(user.name)}" required></label>
      <label>Email<input name="email" type="email" maxlength="254" value="${escapeAccountText(user.email)}" required></label>
      <label>Vai trò<select name="role"><option value="student"${user.role === 'student' ? ' selected' : ''}>Học viên</option><option value="admin"${user.role === 'admin' ? ' selected' : ''}>Giáo viên</option></select></label>
      <div class="account-user-actions"><button class="button button-outline" type="submit">Lưu</button><button class="button button-danger account-delete-user" type="button">Xóa</button></div>`;
    row.addEventListener('submit', async (event) => {
      event.preventDefault();
      const values = new FormData(row);
      try {
        await accountApi(`/api/admin/users/${encodeURIComponent(values.get('id'))}`, {
          method: 'PUT',
          body: JSON.stringify({
            name: values.get('name'),
            email: values.get('email'),
            role: values.get('role')
          })
        });
        showAccountMessage('Đã cập nhật tài khoản.');
        await loadManagedUsers();
      } catch (error) {
        showAccountMessage(error.message, 'error');
      }
    });
    row.querySelector('.account-delete-user').addEventListener('click', async () => {
      if (user.id === currentAccount.id) return showAccountMessage('Dùng mục “Xóa tài khoản của tôi” để xóa tài khoản đang đăng nhập.', 'error');
      if (!window.confirm(`Xóa tài khoản ${user.email} và toàn bộ kết quả thi liên quan?`)) return;
      try {
        await accountApi(`/api/admin/users/${encodeURIComponent(user.id)}`, { method: 'DELETE' });
        showAccountMessage('Đã xóa tài khoản và dữ liệu liên quan.');
        await loadManagedUsers();
      } catch (error) {
        showAccountMessage(error.message, 'error');
      }
    });
    list.append(row);
  });
}

async function loadManagedUsers() {
  const { users } = await accountApi('/api/admin/users');
  renderManagedUsers(users);
}

document.querySelector('#profileForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const values = new FormData(event.currentTarget);
  try {
    const { account } = await accountApi('/api/account/profile', {
      method: 'PUT',
      body: JSON.stringify({ name: values.get('name') })
    });
    currentAccount = account;
    showAccountMessage('Đã cập nhật họ tên.');
  } catch (error) {
    showAccountMessage(error.message, 'error');
  }
});

document.querySelector('#emailForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const values = new FormData(event.currentTarget);
  const email = String(values.get('email')).trim().toLowerCase();
  try {
    if (!emailOtpPending) {
      await accountApi('/api/account/email/request-otp', {
        method: 'POST',
        body: JSON.stringify({ email })
      });
      emailOtpPending = true;
      document.querySelector('#emailOtpField').classList.remove('hidden');
      event.currentTarget.elements.namedItem('otp').required = true;
      document.querySelector('#emailSubmit').textContent = 'Xác minh và đổi email';
      showAccountMessage('Đã gửi OTP đến email mới. Mã có hiệu lực 10 phút.');
      return;
    }
    const { account } = await accountApi('/api/account/email/verify-otp', {
      method: 'POST',
      body: JSON.stringify({ email, otp: values.get('otp') })
    });
    currentAccount = account;
    event.currentTarget.reset();
    emailOtpPending = false;
    document.querySelector('#emailOtpField').classList.add('hidden');
    event.currentTarget.elements.namedItem('otp').required = false;
    document.querySelector('#emailSubmit').textContent = 'Gửi OTP đổi email';
    document.querySelector('#profileForm').elements.namedItem('currentEmail').value = account.email;
    document.querySelector('#deleteAccountForm').elements.namedItem('confirmEmail').placeholder = account.email;
    showAccountMessage('Đã cập nhật email.');
  } catch (error) {
    showAccountMessage(error.message, 'error');
  }
});

document.querySelector('#passwordForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const values = new FormData(form);
  if (values.get('newPassword') !== values.get('confirmPassword')) {
    return showAccountMessage('Mật khẩu mới nhập lại không khớp.', 'error');
  }
  try {
    await accountApi('/api/auth/password', {
      method: 'PUT',
      body: JSON.stringify({
        currentPassword: values.get('currentPassword'),
        newPassword: values.get('newPassword')
      })
    });
    form.reset();
    showAccountMessage('Đã đổi mật khẩu.');
  } catch (error) {
    showAccountMessage(error.message, 'error');
  }
});

document.querySelector('#deleteAccountForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const values = new FormData(event.currentTarget);
  if (String(values.get('confirmEmail')).trim().toLowerCase() !== currentAccount.email) {
    return showAccountMessage('Email xác nhận chưa khớp với email tài khoản.', 'error');
  }
  if (!window.confirm('Xóa tài khoản cùng toàn bộ kết quả và phiên làm bài? Thao tác này không thể hoàn tác.')) return;
  try {
    await accountApi('/api/account', {
      method: 'DELETE',
      body: JSON.stringify({ confirmEmail: values.get('confirmEmail') })
    });
    window.location.replace('/login?account_deleted=1');
  } catch (error) {
    showAccountMessage(error.message, 'error');
  }
});

async function initializeAccountPage() {
  try {
    const { account } = await accountApi('/api/account');
    currentAccount = account;
    document.querySelector('#profileForm').elements.namedItem('name').value = account.name;
    document.querySelector('#profileForm').elements.namedItem('currentEmail').value = account.email;
    document.querySelector('#deleteAccountForm').elements.namedItem('confirmEmail').placeholder = account.email;
    const adminPage = window.location.pathname === '/teacher/accounts';
    document.querySelector('#backLink').href = account.role === 'admin' ? '/teacher' : '/home';
    if (account.role === 'admin' && adminPage) {
      document.querySelector('#adminUsersCard').classList.remove('hidden');
      await loadManagedUsers();
    } else if (account.role !== 'admin' && adminPage) {
      window.location.replace('/home');
    }
  } catch (error) {
    if (error.message.includes('đăng nhập')) {
      window.location.replace('/login');
      return;
    }
    showAccountMessage(error.message, 'error');
  }
}

initializeAccountPage();
