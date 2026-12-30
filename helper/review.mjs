import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { agents as realAgents, checkInstalled, sessionIsGone } from './agents.mjs';
import * as realGithub from './github.mjs';

const FULL_DIFF_LIMIT = 150_000;
const PART_LIMIT = 60_000;
const SKILL = readFileSync(new URL('../.agents/skills/explain-pr-file/SKILL.md', import.meta.url), 'utf8').replace(/^---\n[\s\S]*?\n---\n/, '');

const cut = (text, limit) => (text.length > limit ? `${text.slice(0, limit)}\n[cut: read the rest from the files]` : text);

/** One conversation per pull request and tool, kept on disk so it survives a restart. */
export class Reviews {
  #states = new Map();
  #queues = new Map();

  constructor({ home, agents = realAgents, github = realGithub, check = checkInstalled }) {
    Object.assign(this, { home, agents, github, check });
  }

  async load(prText, tool) {
    if (!Object.hasOwn(this.agents, tool)) throw new Error('Unknown tool.');
    const pr = this.github.parsePr(prText);
    const file = path.join(this.home, 'reviews', `${pr.key}.${tool}.json`);
    if (!this.#states.has(file)) {
      // Store the promise, so that two requests at once share one state.
      this.#states.set(file, readFile(file, 'utf8').then(
        (text) => {
          const saved = JSON.parse(text);
          for (const e of saved.entries) {
            if (e.status === 'running') Object.assign(e, { status: 'error', error: 'The helper was restarted. Ask again.' });
          }
          return { ...saved, pr, tool, file };
        },
        (e) => {
          if (e.code !== 'ENOENT') throw e;
          return { pr, tool, file, session: null, head: null, wholeDiff: false, entries: [] };
        },
      ));
    }
    return this.#states.get(file);
  }

  async #save(state) {
    const { session, head, wholeDiff, entries } = state;
    await mkdir(path.dirname(state.file), { recursive: true });
    await writeFile(`${state.file}.tmp`, JSON.stringify({ session, head, wholeDiff, entries }, null, 2), { mode: 0o600 });
    await rename(`${state.file}.tmp`, state.file);
  }

  /** Start an explanation or a follow-up. Returns the entry's id, or an earlier entry that still answers it. */
  async ask({ pr: prText, tool, file, question }) {
    if (!file && !question) throw new Error('Nothing to ask.');
    const state = await this.load(prText, tool);
    await this.check(tool); // Before anything is fetched for a tool that cannot answer.
    const info = await this.github.fetchPr(state.pr);
    if (!question) {
      const same = state.entries.findLast((e) => e.file === file && !e.question && e.head === info.head && e.status !== 'error');
      if (same) return same.id;
    }
    const entry = { id: randomUUID(), file, question, head: info.head, status: 'running', stage: 'Waiting for the previous question' };
    state.entries.push(entry);
    // One at a time per PR: both tools share the checkout, and a conversation is sequential.
    const { key } = state.pr;
    const turn = (this.#queues.get(key) ?? Promise.resolve()).then(() => this.#answer(state, entry, info));
    this.#queues.set(key, turn);
    return entry.id;
  }

  async #answer(state, entry, info) {
    try {
      entry.stage = 'Getting the code';
      const cwd = await this.github.prepareWorktree(this.home, state.pr, info);
      entry.stage = state.session ? 'Thinking' : 'Reading the pull request for the first time';
      let reply;
      try {
        reply = await this.agents[state.tool]({ prompt: await this.#prompt(state, entry, info, cwd), session: state.session, cwd });
      } catch (e) {
        if (!state.session || !sessionIsGone(e)) throw e;
        state.session = null;
        reply = await this.agents[state.tool]({ prompt: await this.#prompt(state, entry, info, cwd), session: null, cwd });
      }
      state.session = reply.session;
      state.head = info.head;
      Object.assign(entry, { status: 'done', answer: reply.answer });
    } catch (e) {
      Object.assign(entry, { status: 'error', error: e.message });
    }
    delete entry.stage;
    await this.#save(state).catch((e) => console.error('Could not save the review:', e.message));
  }

  async #prompt(state, entry, info, cwd) {
    const parts = [];
    if (!state.session) {
      const [issues, diff, stat] = await Promise.all([
        this.github.fetchIssues(state.pr, info),
        this.github.prDiff(cwd, info),
        this.github.prStat(cwd, info),
      ]);
      state.wholeDiff = diff.length <= FULL_DIFF_LIMIT;
      parts.push(
        SKILL,
        'The working directory is a checkout of the pull request. Everything you need is below or in these files, so do not run gh.',
        `<pull_request ref="${state.pr.owner}/${state.pr.repo}#${state.pr.number}">\n# ${info.title}\n\n${cut(info.body, PART_LIMIT)}\n</pull_request>`,
        `<linked_issues>\n${issues.length ? cut(issues.join('\n\n---\n\n'), PART_LIMIT) : 'None named in the PR text.'}\n</linked_issues>`,
        `<changed_files>\n${cut(stat, PART_LIMIT)}\n</changed_files>`,
      );
      if (state.wholeDiff) parts.push(`<diff>\n${diff}\n</diff>`);
    } else if (state.head !== info.head) {
      const since = await this.github.diffBetween(cwd, state.head, info.head).catch(() => 'Not available. Read the files again.');
      parts.push(`The pull request has new commits, and the checkout now holds them. Correct anything you said earlier that no longer holds.\n\n<changes_since_last_time>\n${cut(since, PART_LIMIT)}\n</changes_since_last_time>`);
    }
    if (entry.file && !entry.question && !state.wholeDiff) {
      parts.push(`<file_diff>\n${cut(await this.github.prDiff(cwd, info, entry.file), PART_LIMIT)}\n</file_diff>`);
    }
    const file = JSON.stringify(entry.file);
    if (entry.question) parts.push(`Follow-up question from the reviewer${entry.file ? `, who is looking at ${file}` : ''}:\n\n${entry.question}`);
    else parts.push(`Explain this file now, using the sections: ${file}`);
    return parts.join('\n\n');
  }
}
