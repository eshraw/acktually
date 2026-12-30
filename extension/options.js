const form = document.querySelector('form');
const status = document.querySelector('[role=status]');
const show = (text, isError) => {
  status.textContent = text;
  status.className = isError ? 'error' : '';
};

chrome.storage.local.get(['token', 'port', 'tool']).then(({ token, port, tool }) => {
  if (token) form.token.value = token;
  if (port) form.port.value = port;
  if (tool) form.tool.value = tool;
});
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const tool = form.tool.value;
  await chrome.storage.local.set({ token: form.token.value.trim(), port: Number(form.port.value), tool });
  show('Saved. Checking…');
  const { error } = await chrome.runtime.sendMessage({ path: `/check?tool=${tool}` });
  show(error ? `Saved, but it won't work yet: ${error}` : `Saved. ${tool === 'codex' ? 'Codex' : 'Claude Code'} was found on this computer.`, Boolean(error));
});
