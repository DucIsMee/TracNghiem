// Hộp đổi mật khẩu dùng chung cho trang học viên và trang giáo viên.
(() => {
  const dialog = document.createElement('dialog');
  dialog.className = 'auth-dialog';
  dialog.id = 'passwordDialog';
  dialog.innerHTML = `
    <div class="auth-dialog-content">
      <button class="dialog-close" type="button" aria-label="Đóng">×</button>
      <h2>Đổi mật khẩu</h2>
      <form class="auth-form">
        <label>Mật khẩu hiện tại<input name="currentPassword" type="password" autocomplete="current-password" minlength="8" maxlength="128" required></label>
        <label>Mật khẩu mới<input name="newPassword" type="password" autocomplete="new-password" minlength="8" maxlength="128" required></label>
        <label>Nhập lại mật khẩu mới<input name="confirmPassword" type="password" autocomplete="new-password" minlength="8" maxlength="128" required></label>
        <p role="alert"></p>
        <button class="button button-primary button-full auth-submit" type="submit">Lưu mật khẩu</button>
      </form>
    </div>`;
  document.body.append(dialog);
  const form = dialog.querySelector('form');
  const message = dialog.querySelector('[role=alert]');

  document.querySelector('#passwordButton').addEventListener('click', () => {
    // Đang làm bài thì không mở hộp thoại.
    if (document.querySelector('#examView:not(.hidden)')) return;
    form.reset();
    message.textContent = '';
    dialog.showModal();
  });
  dialog.querySelector('.dialog-close').addEventListener('click', () => dialog.close());
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const values = new FormData(form);
    if (values.get('newPassword') !== values.get('confirmPassword')) {
      message.textContent = 'Mật khẩu nhập lại không khớp.';
      return;
    }
    const response = await fetch('/api/auth/password', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ currentPassword: values.get('currentPassword'), newPassword: values.get('newPassword') })
    });
    if (!response.ok) {
      message.textContent = (await response.json()).error;
      return;
    }
    form.reset();
    message.textContent = 'Đã đổi mật khẩu.';
  });
})();
