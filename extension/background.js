// The page never sees the token: content.js asks this worker, and only this worker calls the helper.
async function call({ path, body }) {
  const { token, port = 4517 } = await chrome.storage.local.get(['token', 'port']);
  if (!token) return { error: 'Add the helper token in the extension options first.', needsOptions: true };
  let res;
  try {
    res = await fetch(`http://127.0.0.1:${port}${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { authorization: `Bearer ${token}` },
      body: body && JSON.stringify(body),
    });
  } catch {
    return { error: 'The helper is not running. Start it with "npm start" in the acktually folder.' };
  }
  const data = await res.json();
  return res.status === 401 ? { ...data, needsOptions: true } : data;
}

chrome.runtime.onMessage.addListener((message, _sender, reply) => {
  if (message.type === 'options') return void chrome.runtime.openOptionsPage();
  call(message).then(reply, (e) => reply({ error: e.message }));
  return true;
});
chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === 'install') chrome.runtime.openOptionsPage();
});
