const PR_FILES = /^\/([^/]+\/[^/]+)\/pull\/(\d+)\/(?:files|changes)(?:\/|$)/;
const DIFF_ID = /^diff-([0-9a-f]{64})$/;
const TOOLS = { claude: 'Claude Code', codex: 'Codex' };
const send = (message) => chrome.runtime.sendMessage(message);

function currentPr() {
  const m = PR_FILES.exec(location.pathname);
  return m && `${m[1]}/${m[2]}`;
}

// ---- Buttons ----

async function sha256(text) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * GitHub gives each file's box the id "diff-" + sha256(path). Checking a path we
 * find against that id means we rely on very little of GitHub's markup, which changes.
 */
async function findPath(box, hash) {
  const candidates = [];
  for (const e of box.querySelectorAll('[data-path], [data-file-path]')) candidates.push([e.dataset.path ?? e.dataset.filePath, null]);
  for (const a of box.querySelectorAll('a[href*="#diff-"]')) {
    if (!a.getAttribute('href').endsWith(`#diff-${hash}`)) continue;
    const text = a.textContent.replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim();
    for (const t of [a.title, text, text.split(/\s*→\s*/).pop()]) candidates.push([t, a]);
  }
  for (const [path, link] of candidates) if (path && (await sha256(path)) === hash) return { path, link };
  return null;
}

async function addButton(box) {
  const [, hash] = DIFF_ID.exec(box.id);
  const found = await findPath(box, hash);
  if (!found || box.querySelector('.acktually-explain')) return;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'acktually-explain btn btn-sm';
  button.textContent = 'Explain';
  button.title = `Why does the change in ${found.path} resolve the problem?`;
  button.style.cssText = 'margin: 0 8px; flex-shrink: 0; cursor: pointer;';
  button.addEventListener('click', (e) => {
    e.stopPropagation();
    panel.explain(found.path);
  });
  const actions = box.querySelector('.file-actions > .d-flex') ?? box.querySelector('.file-actions');
  if (actions) actions.prepend(button);
  else if (found.link) (found.link.closest('h1, h2, h3, h4') ?? found.link).after(button);
  else box.prepend(button);
}

async function scan() {
  if (!currentPr()) return panel.close();
  const boxes = [...document.querySelectorAll('[id^="diff-"]')].filter((b) => DIFF_ID.test(b.id) && !b.querySelector('.acktually-explain'));
  await Promise.all(boxes.map(addButton));
}

// ---- Panel ----

const CSS = `
  :host { all: initial; }
  * { box-sizing: border-box; }
  aside { position: fixed; inset: 0 0 0 auto; width: min(460px, 100vw); z-index: 2147483000; display: flex; flex-direction: column;
    background: var(--bgColor-default, #fff); color: var(--fgColor-default, #1f2328); border-left: 1px solid var(--borderColor-default, #d1d9e0);
    box-shadow: -8px 0 24px #0002; font: 14px/1.5 system-ui, sans-serif; }
  aside[hidden] { display: none; }
  header, form { display: flex; gap: 8px; padding: 12px 16px; align-items: center; }
  header { border-bottom: 1px solid var(--borderColor-default, #d1d9e0); }
  header strong { flex: 1; }
  form { border-top: 1px solid var(--borderColor-default, #d1d9e0); align-items: end; }
  textarea { flex: 1; resize: vertical; min-height: 56px; }
  button, textarea { font: inherit; color: inherit; background: var(--bgColor-muted, #f6f8fa); border: 1px solid var(--borderColor-default, #d1d9e0); border-radius: 6px; padding: 5px 10px; }
  button { cursor: pointer; }
  main { flex: 1; overflow-y: auto; padding: 0 16px; }
  article { padding: 14px 0; border-bottom: 1px solid var(--borderColor-muted, #d1d9e0b3); overflow-wrap: anywhere; }
  h3 { font: 600 13px/1.4 ui-monospace, monospace; margin: 0 0 8px; }
  h4, p, ul, ol { margin: 0 0 8px; }
  ul, ol { padding-left: 20px; }
  code, pre { font: 12px/1.5 ui-monospace, monospace; background: var(--bgColor-muted, #f6f8fa); border-radius: 4px; padding: 1px 4px; }
  pre { padding: 8px; overflow-x: auto; }
  a { color: var(--fgColor-accent, #0969da); }
  .note { color: var(--fgColor-muted, #59636e); }
  .error { color: var(--fgColor-danger, #d1242f); }
`;

const panel = {
  pr: null,
  tool: undefined, // Chosen in the extension options. There is no default.
  file: undefined,
  entries: [],
  drawn: '',
  timer: null,

  build() {
    this.host = document.createElement('div');
    const root = this.host.attachShadow({ mode: 'open' });
    root.innerHTML = `<style>${CSS}</style>
      <aside aria-label="Acktually" hidden>
        <header><strong>Acktually</strong>
          <button type="button" id="tool" title="Change in the extension options"></button>
          <button type="button" id="close" aria-label="Close">✕</button></header>
        <main aria-live="polite"></main>
        <form><textarea aria-label="Follow-up question" required></textarea><button>Ask</button></form>
      </aside>`;
    this.aside = root.querySelector('aside');
    this.main = root.querySelector('main');
    this.toolButton = root.querySelector('#tool');
    this.input = root.querySelector('textarea');
    root.querySelector('#close').addEventListener('click', () => this.close());
    this.toolButton.addEventListener('click', () => send({ type: 'options' }));
    chrome.storage.onChanged.addListener(({ tool }) => {
      if (!tool) return;
      this.setTool(tool.newValue);
      if (!this.aside.hidden) this.refresh();
    });
    root.querySelector('form').addEventListener('submit', (e) => {
      e.preventDefault();
      const question = this.input.value.trim();
      if (question) this.ask({ file: this.file, question }).then((ok) => ok && (this.input.value = ''));
    });
    // GitHub's keyboard shortcuts must not fire while someone types here.
    for (const type of ['keydown', 'keyup', 'keypress']) this.host.addEventListener(type, (e) => e.stopPropagation());
  },

  setTool(tool) {
    this.tool = tool;
    this.entries = []; // Each tool has its own conversation.
    this.toolButton.textContent = TOOLS[tool] ?? 'Choose a tool';
  },

  async open() {
    if (!this.host) {
      this.build();
      this.setTool((await chrome.storage.local.get('tool')).tool);
    }
    // GitHub replaces the page body when it navigates.
    if (!this.host.isConnected) document.body.append(this.host);
    this.aside.hidden = false;
    if (this.pr !== currentPr()) {
      this.pr = currentPr();
      this.entries = [];
      this.input.value = '';
    }
  },

  close() {
    clearTimeout(this.timer);
    if (this.aside) this.aside.hidden = true;
  },

  async explain(file) {
    await this.open();
    this.file = file;
    this.input.placeholder = `Ask a follow-up about ${file.split('/').pop()}`;
    await this.ask({ file });
  },

  async ask(body) {
    const { pr, tool } = this;
    if (!tool) {
      this.draw({ error: 'Choose Claude Code or Codex in the extension options first.', needsOptions: true });
      return false;
    }
    this.draw({ note: 'Checking the pull request…' });
    const r = await send({ path: '/ask', body: { pr, tool, ...body } });
    if (r.error) {
      this.draw(r);
      return false;
    }
    await this.refresh(r.id);
    return true;
  },

  async refresh(scrollTo) {
    clearTimeout(this.timer);
    const { pr, tool } = this;
    if (!tool) return;
    const r = await send({ path: `/review?${new URLSearchParams({ pr, tool })}` });
    if (pr !== this.pr || tool !== this.tool) return; // The reviewer moved on meanwhile.
    if (r.entries) this.entries = r.entries;
    this.draw(r);
    if (scrollTo) this.main.querySelector(`[data-id="${scrollTo}"]`)?.scrollIntoView({ block: 'start' });
    if (!this.aside.hidden && this.entries.some((e) => e.status === 'running')) {
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.refresh(), 1500);
    }
  },

  draw({ note, error, needsOptions } = {}) {
    const now = JSON.stringify([this.entries, note, error]);
    if (now === this.drawn) return; // Keep the reader's text selection while polling.
    this.drawn = now;
    const line = (parent, cls, text) => {
      const p = parent.appendChild(document.createElement('p'));
      p.className = cls;
      p.textContent = text;
      return p;
    };
    const articles = this.entries.map((e) => {
      const article = document.createElement('article');
      article.dataset.id = e.id;
      const title = article.appendChild(document.createElement('h3'));
      title.textContent = e.question ? `↳ ${e.question}` : e.file;
      if (e.status === 'running') line(article, 'note', `${e.stage}…`);
      else if (e.status === 'error') line(article, 'error', e.error);
      else article.append(renderMarkdown(e.answer));
      return article;
    });
    this.main.replaceChildren(...articles);
    if (note) line(this.main, 'note', note);
    if (error) line(this.main, 'error', error);
    if (needsOptions) {
      const b = this.main.appendChild(document.createElement('button'));
      b.textContent = 'Open options';
      b.addEventListener('click', () => send({ type: 'options' }));
    }
    if (note || error) this.main.lastElementChild.scrollIntoView({ block: 'end' });
  },
};

let queued = false;
function queueScan() {
  if (queued) return;
  queued = true;
  setTimeout(() => {
    queued = false;
    scan();
  }, 300);
}
new MutationObserver(queueScan).observe(document.documentElement, { childList: true, subtree: true });
queueScan();
