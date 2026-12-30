import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { must } from './run.mjs';

// Private repositories need your gh login. Symlinks are checked out as plain
// files so that a PR cannot point the agent at files elsewhere on this computer.
const GIT = ['-c', 'credential.helper=', '-c', 'credential.helper=!gh auth git-credential', '-c', 'core.symlinks=false'];
const git = (args, cwd) => must('git', [...GIT, ...args], { cwd, timeout: 600_000, label: `git ${args[0]}` });
const api = async (route) => JSON.parse(await must('gh', ['api', route]));

export function parsePr(text) {
  const m = /^([\w-]+)\/([\w.-]+)\/([1-9]\d{0,9})$/.exec(text ?? '');
  if (!m || /^\.+$/.test(m[2])) throw new Error('Not a pull request.');
  return { owner: m[1], repo: m[2], number: Number(m[3]), key: `${m[1]}__${m[2]}__${m[3]}`.toLowerCase() };
}

export async function fetchPr({ owner, repo, number }) {
  const p = await api(`repos/${owner}/${repo}/pulls/${number}`);
  // GitHub shows a PR's diff from the point where its branch left the base.
  const compared = await api(`repos/${owner}/${repo}/compare/${p.base.sha}...${p.head.sha}?per_page=1`);
  return { title: p.title, body: p.body ?? '', head: p.head.sha, base: compared.merge_base_commit.sha };
}

/** Issues that the PR text says it closes, such as "Fixes #12" or "closes org/repo#12". */
export function closingIssues(text, { owner, repo }) {
  const re = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?):?\s+(?:https:\/\/github\.com\/([\w-]+)\/([\w.-]+)\/issues\/|(?:([\w-]+)\/([\w.-]+))?#)(\d+)/gi;
  const found = new Map();
  for (const m of text.matchAll(re)) {
    const issue = { owner: m[1] ?? m[3] ?? owner, repo: m[2] ?? m[4] ?? repo, number: Number(m[5]) };
    found.set(`${issue.owner}/${issue.repo}#${issue.number}`, issue);
  }
  return [...found].slice(0, 5);
}

export async function fetchIssues(pr, info) {
  return Promise.all(
    closingIssues(`${info.title}\n${info.body}`, pr).map(async ([ref, i]) => {
      try {
        const d = await api(`repos/${i.owner}/${i.repo}/issues/${i.number}`);
        return `${ref}: ${d.title}\n\n${d.body ?? ''}`;
      } catch {
        return `${ref}: could not be read.`;
      }
    }),
  );
}

const busy = new Map();

/** Check out the PR's head in our own copy, so your own working copies are never touched. */
export function prepareWorktree(home, pr, info) {
  const store = path.join(home, 'code', `${pr.owner}__${pr.repo}.git`.toLowerCase());
  // PRs of one repository share a store, and git locks it while fetching.
  const turn = (busy.get(store) ?? Promise.resolve()).then(() => checkOut(home, store, pr, info));
  busy.set(store, turn.catch(() => {}));
  return turn;
}

async function checkOut(home, store, pr, info) {
  const tree = path.join(home, 'checkouts', pr.key);
  const url = `${process.env.ACKTUALLY_GIT_BASE ?? 'https://github.com'}/${pr.owner}/${pr.repo}`;
  await mkdir(store, { recursive: true });
  // Newer repositories may use SHA-256 ids, which are longer. Harmless when the store exists already.
  await git(['init', '--quiet', '--bare', `--object-format=${info.head.length === 64 ? 'sha256' : 'sha1'}`], store);
  // Only two snapshots are needed: before and after the PR. Asking for whole commits
  // keeps the request tiny. A partial clone would ask for every file by id, and git
  // streams a request that large, so it cannot repeat it when GitHub wants a login.
  await git(['fetch', '--quiet', '--no-tags', '--depth=1', url, info.base, info.head], store);
  if (existsSync(path.join(tree, '.git'))) {
    await git(['checkout', '--quiet', '--force', '--detach', info.head], tree);
  } else {
    await git(['worktree', 'prune'], store);
    await git(['worktree', 'add', '--quiet', '--force', '--detach', tree, info.head], store);
  }
  return tree;
}

const DIFF = ['diff', '--no-ext-diff', '--no-textconv', '--no-color'];
export const prDiff = (tree, info, file) =>
  git([...DIFF, info.base, info.head, ...(file ? ['--', `:(literal)${file}`] : [])], tree);
export const prStat = (tree, info) => git([...DIFF, '--stat=200', info.base, info.head], tree);
export const diffBetween = (tree, from, to) => git([...DIFF, from, to], tree);
