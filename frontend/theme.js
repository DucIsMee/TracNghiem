(() => {
  const storageKey = 'scriptlab-theme';
  const savedTheme = localStorage.getItem(storageKey);
  const applyTheme = (theme) => {
    const dark = theme === 'dark';
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    localStorage.setItem(storageKey, dark ? 'dark' : 'light');
  };
  applyTheme(savedTheme === 'dark' ? 'dark' : 'light');

  const host = document.querySelector('.topbar-right, .teacher-account, .account-page-header, .login-form-wrap, .header');
  if (!host) return;

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'theme-toggle';
  button.addEventListener('click', () => {
    const theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    applyTheme(theme);
    updateButton(theme);
  });

  function updateButton(theme) {
    const dark = theme === 'dark';
    button.setAttribute('aria-label', dark ? 'Chuyển sang giao diện sáng' : 'Chuyển sang giao diện tối');
    button.title = dark ? 'Giao diện sáng' : 'Giao diện tối';
    button.setAttribute('aria-pressed', String(dark));
    button.innerHTML = dark
      ? '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"></circle><path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42"></path></svg>'
      : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.5 15.5A8.5 8.5 0 0 1 8.5 3.5a8.6 8.6 0 1 0 12 12Z"></path></svg>';
  }

  updateButton(document.documentElement.dataset.theme);
  host.append(button);
})();
