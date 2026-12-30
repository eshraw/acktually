import { run } from './run.mjs';

const TIMEOUT = 15 * 60_000;
const extra = (name) => (process.env[name] ?? '').split(' ').filter(Boolean);

// Each agent takes { prompt, session, cwd } and returns { session, answer }.
// Both run without write access. PR code is untrusted, so the settings, hooks
// and MCP servers that a repository may carry must not be loaded.
export const agents = {
  async claude({ prompt, session, cwd }) {
    const args = [
      '-p', '--output-format', 'json',
      '--restricted', '--strict-mcp-config',
      '--tools', 'Read,Grep,Glob', '--permission-mode', 'dontAsk',
      ...extra('ACKTUALLY_CLAUDE_ARGS'),
      ...(session ? ['--resume', session] : []),
    ];
    const r = await run('claude', args, { cwd, input: prompt, timeout: TIMEOUT });
    let out;
    try {
      out = JSON.parse(r.stdout);
    } catch {
      if (/unknown option/.test(r.stderr)) throw new Error('This version of Claude Code is too old, or an option in ACKTUALLY_CLAUDE_ARGS is wrong. Update Claude Code and try again.');
      throw new Error(`Claude Code failed: ${(r.stderr || r.stdout).trim().slice(-600) || `exit code ${r.code}`}`);
    }
    if (out.is_error || !out.result) {
      throw new Error(`Claude Code failed: ${out.result || out.errors?.join(' ') || out.subtype || 'no answer'}`);
    }
    return { session: out.session_id, answer: out.result };
  },

  async codex({ prompt, session, cwd }) {
    const args = [
      'exec', '--sandbox', 'read-only', '-C', cwd,
      '--ignore-user-config', '--ignore-rules',
      '-c', 'web_search="disabled"', // The --web-search flag exists only in the newest versions.
      '--skip-git-repo-check', '--json',
      ...extra('ACKTUALLY_CODEX_ARGS'),
      ...(session ? ['resume', session] : []),
      '-',
    ];
    const r = await run('codex', args, { cwd, input: prompt, timeout: TIMEOUT });
    return parseCodex(r, session);
  },
};

export function parseCodex({ code, stdout, stderr }, session) {
  let answer;
  let error;
  for (const line of stdout.split('\n')) {
    let e;
    try {
      e = JSON.parse(line);
    } catch {
      continue;
    }
    if (e.type === 'thread.started') session = e.thread_id;
    if (e.type === 'item.completed' && e.item?.type === 'agent_message') answer = e.item.text;
    if (e.type === 'turn.failed') error = e.error?.message ?? 'the turn failed';
    if (e.type === 'error') error ??= e.message;
  }
  if (/unexpected argument/.test(stderr)) {
    throw new Error('This version of Codex is too old, or an option in ACKTUALLY_CODEX_ARGS is wrong. Update Codex and try again.');
  }
  if (code !== 0 || !answer) {
    throw new Error(`Codex failed: ${error ?? (stderr.trim().slice(-600) || `exit code ${code}`)}`);
  }
  return { session, answer };
}

const NAMES = { claude: 'Claude Code', codex: 'Codex' };

/** Fail early and clearly when the chosen tool is not on this computer. */
export async function checkInstalled(tool, { runner = run } = {}) {
  if (!Object.hasOwn(NAMES, tool)) throw new Error('Unknown tool.');
  try {
    await runner(tool, ['--version'], { timeout: 20_000 });
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
    const other = NAMES[tool === 'claude' ? 'codex' : 'claude'];
    throw Object.assign(new Error(`${NAMES[tool]} was not found on this computer. Install it, or choose ${other} in the extension options.`), { needsOptions: true });
  }
}

/** True when a saved conversation no longer exists on this computer. */
export const sessionIsGone = (e) => /no (conversation|session|thread|rollout)\b.*\bfound/i.test(e.message);
