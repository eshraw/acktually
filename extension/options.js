const form = document.querySelector('form');
chrome.storage.local.get(['token', 'port']).then(({ token, port }) => {
  if (token) form.token.value = token;
  if (port) form.port.value = port;
});
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  await chrome.storage.local.set({ token: form.token.value.trim(), port: Number(form.port.value) });
  document.querySelector('[role=status]').textContent = 'Saved.';
});
