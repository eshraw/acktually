import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { checkInstalled, parseCodex } from '../helper/agents.mjs';
import { closingIssues, diffBetween, parsePr, prDiff, prepareWorktree } from '../helper/github.mjs';
import { Reviews } from '../helper/review.mjs';
import { createServer } from '../helper/server.mjs';

const tmp = () => mkdtempSync(path.join(os.tmpdir(), 'acktually-'));
const PR = 'me/app/7';

function setup({ home = tmp(), agent, diff = 'THE DIFF', check = async () => {} } = {}) {
  const calls = [];
  const info = { title: 'Fix login', body: 'Fixes #3', head: 'aaa', base: 'base' };
  const github = {
    parsePr,
    fetchPr: async () => ({ ...info }),
    fetchIssues: async () => ['me/app#3: Login loops'],
    prepareWorktree: async () => '/tree',
    prDiff: async (_t, _i, file) => (file ? `ONLY ${file}` : diff),
    prStat: async () => 'a.js | 2 +-',
    diffBetween: async (_t, a, b) => `FROM ${a} TO ${b}`,
  };
  const fake = async (call) => {
    calls.push(call);
    return (await agent?.(call, calls.length)) ?? { session: call.session ?? 's1', answer: `answer ${calls.length}` };
  };
  const reviews = new Reviews({ home, github, check, agents: { claude: fake, codex: fake } });
  const ask = async (body, tool = 'claude') => {
    const id = await reviews.ask({ pr: PR, tool, ...body });
    for (;;) {
      const entry = (await reviews.load(PR, tool)).entries.find((e) => e.id === id);
      if (entry.status !== 'running') return entry;
      await new Promise((r) => setTimeout(r, 5));
    }
  };
  return { home, calls, info, reviews, ask };
}

test('one conversation per PR: later files resume it and do not resend the PR', async () => {
  const { calls, ask } = setup();
  await ask({ file: 'a.js' });
  await ask({ file: 'b.js' });
  await ask({ file: 'b.js', question: 'Why not a map?' });
  assert.deepEqual(calls.map((c) => c.session), [null, 's1', 's1']);
  for (const s of ['Why this resolves it', 'Login loops', 'THE DIFF', '"a.js"']) assert.ok(calls[0].prompt.includes(s), s);
  assert.ok(!calls[1].prompt.includes('THE DIFF'));
  assert.ok(calls[2].prompt.includes('Why not a map?'));
});

test('the conversation survives a helper restart', async () => {
  const first = setup();
  await first.ask({ file: 'a.js' });
  const second = setup({ home: first.home });
  await second.ask({ file: 'b.js' });
  assert.equal(second.calls[0].session, 's1');
});

test('an explained file is not paid for twice until the PR changes', async () => {
  const { calls, info, ask } = setup();
  const one = await ask({ file: 'a.js' });
  assert.equal((await ask({ file: 'a.js' })).id, one.id);
  assert.equal(calls.length, 1);
  info.head = 'bbb';
  await ask({ file: 'a.js' });
  assert.equal(calls[1].session, 's1');
  assert.ok(calls[1].prompt.includes('FROM aaa TO bbb'));
});

test('each tool has its own conversation', async () => {
  const { calls, ask } = setup();
  await ask({ file: 'a.js' });
  await ask({ file: 'a.js' }, 'codex');
  assert.deepEqual(calls.map((c) => c.session), [null, null]);
});

test('questions on one PR run one at a time', async () => {
  let active = 0;
  const { ask } = setup({
    agent: async () => {
      assert.equal(++active, 1);
      await new Promise((r) => setTimeout(r, 20));
      active--;
    },
  });
  const entries = await Promise.all(['a.js', 'b.js', 'c.js'].map((file) => ask({ file })));
  assert.ok(entries.every((e) => e.status === 'done'));
});

test('a deleted conversation is started again with the full context', async () => {
  const { calls, ask } = setup({
    agent: (_c, n) => {
      if (n === 2) throw new Error('No conversation found with session ID: s1');
    },
  });
  await ask({ file: 'a.js' });
  assert.equal((await ask({ file: 'b.js' })).status, 'done');
  assert.equal(calls[2].session, null);
  assert.ok(calls[2].prompt.includes('THE DIFF'));
});

test('a failure is shown and can be retried', async () => {
  const { ask } = setup({
    agent: (_c, n) => {
      if (n === 1) throw new Error('not logged in');
    },
  });
  assert.equal((await ask({ file: 'a.js' })).error, 'not logged in');
  assert.equal((await ask({ file: 'a.js' })).status, 'done');
});

test('a very large PR sends one file diff at a time', async () => {
  const { calls, ask } = setup({ diff: 'x'.repeat(200_000) });
  await ask({ file: 'a.js' });
  assert.ok(calls[0].prompt.length < 50_000);
  assert.ok(calls[0].prompt.includes('ONLY a.js'));
});

test('PR names and closing keywords', () => {
  assert.equal(parsePr('Me/App.js/7').key, 'me__app.js__7');
  for (const bad of ['me/../7', 'me/app/0', 'me/app/7/x', '-', null]) assert.throws(() => parsePr(bad));
  const refs = closingIssues('Fixes #1, closes o/r#2. Resolves https://github.com/x/y/issues/3. See #4', { owner: 'me', repo: 'app' });
  assert.deepEqual(refs.map(([r]) => r), ['me/app#1', 'o/r#2', 'x/y#3']);
});

test('a missing tool is reported before anything is read', async () => {
  const runner = async () => {
    throw Object.assign(new Error('x'), { code: 'ENOENT' });
  };
  const check = (tool) => checkInstalled(tool, { runner });
  const { calls, reviews } = setup({ check });
  reviews.github.fetchPr = () => assert.fail('the PR was read');
  await assert.rejects(reviews.ask({ pr: PR, tool: 'claude', file: 'a.js' }), (e) => /Claude Code was not found.*choose Codex/.test(e.message) && e.needsOptions);
  assert.equal(calls.length, 0);
  assert.equal((await reviews.load(PR, 'claude')).entries.length, 0);
});

test('reads Codex events', () => {
  const lines = (...e) => e.map((x) => JSON.stringify(x)).join('\n');
  const started = { type: 'thread.started', thread_id: 't1' };
  const stdout = lines(started, { type: 'item.completed', item: { type: 'agent_message', text: 'hi' } });
  assert.deepEqual(parseCodex({ code: 0, stdout, stderr: '' }), { session: 't1', answer: 'hi' });
  const failed = lines(started, { type: 'turn.failed', error: { message: 'no quota' } });
  assert.throws(() => parseCodex({ code: 1, stdout: failed, stderr: '' }), /no quota/);
  assert.throws(() => parseCodex({ code: 2, stdout: '', stderr: "error: unexpected argument '--x' found" }), /Update Codex/);
});

for (const format of ['sha1', 'sha256']) test(`checks out the PR head, follows new commits and leaves the source alone (${format})`, async (t) => {
  const base = tmp();
  const src = path.join(base, 'me', 'app');
  execFileSync('git', ['init', '-q', '-b', 'main', `--object-format=${format}`, src]);
  const g = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...a], { cwd: src, encoding: 'utf8' }).trim();
  const commit = (text) => {
    writeFileSync(path.join(src, 'a.txt'), text);
    g('add', '.');
    g('commit', '-qm', text);
    return g('rev-parse', 'HEAD');
  };
  const info = { base: commit('one\n') };
  g('config', 'uploadpack.allowAnySHA1InWant', 'true');
  g('checkout', '-q', '-b', 'pr');
  info.head = commit('two\n');
  g('update-ref', 'refs/pull/7/head', 'HEAD');
  process.env.ACKTUALLY_GIT_BASE = `file://${base}`;
  t.after(() => delete process.env.ACKTUALLY_GIT_BASE);

  const home = tmp();
  const tree = await prepareWorktree(home, parsePr(PR), info);
  assert.equal(readFileSync(path.join(tree, 'a.txt'), 'utf8'), 'two\n');
  assert.match(await prDiff(tree, info, 'a.txt'), /-one\n\+two/);
  const old = info.head;
  info.head = commit('three\n');
  g('update-ref', 'refs/pull/7/head', 'HEAD');
  await prepareWorktree(home, parsePr(PR), info);
  assert.equal(readFileSync(path.join(tree, 'a.txt'), 'utf8'), 'three\n');
  assert.match(await diffBetween(tree, old, info.head), /-two\n\+three/);

  // Two PRs of one repository at once, and no partial clone that would fetch files one by one later.
  const trees = await Promise.all(['me/app/8', 'me/app/9'].map((p) => prepareWorktree(home, parsePr(p), info)));
  for (const t of trees) assert.equal(readFileSync(path.join(t, 'a.txt'), 'utf8'), 'three\n');
  assert.doesNotMatch(readFileSync(path.join(home, 'code', 'me__app.git', 'config'), 'utf8'), /promisor|partialclone/i);
  assert.ok(existsSync(src));
});

test('the server refuses callers without the token', async (t) => {
  const { reviews } = setup();
  const server = createServer({ reviews, token: 'secret' }).listen(0, '127.0.0.1');
  t.after(() => server.close());
  await new Promise((r) => server.once('listening', r));
  const url = `http://127.0.0.1:${server.address().port}/review?pr=${PR}&tool=claude`;
  assert.equal((await fetch(url)).status, 401);
  const ok = await fetch(url, { headers: { authorization: 'Bearer secret' } });
  assert.deepEqual(await ok.json(), { entries: [] });
  const bad = await fetch(url.replace('claude', 'constructor'), { headers: { authorization: 'Bearer secret' } });
  assert.equal(bad.status, 400);
});
