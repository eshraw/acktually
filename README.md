# Acktually

**An Explain button on every file of a GitHub pull request.** Click it to learn why that file's change resolves the problem, or why it doesn't. The answer comes from your own Claude Code or Codex and opens next to the diff.

![Acktually explaining two files of a sample pull request: click Explain, read why the change resolves the problem, ask a follow-up, then move to the next file](docs/demo.gif)

*The pull request and answers in this demo are samples.*

- **Built for reviewing file by file.** Every explanation covers the problem, what changed, why that resolves it, a verdict and what to check before approving.
- **One conversation per pull request.** The tool reads the PR once and keeps the context from file to file, follow-ups included.
- **Your own tools.** It runs the Claude Code or Codex already signed in on your computer. There is no Acktually account or server.

This is an early prototype, so expect rough edges.

## Set up

You need:

- macOS or Linux, with Node 20 or later and `git`
- the [GitHub CLI](https://cli.github.com), signed in with `gh auth login`
- Claude Code (up to date) or Codex (0.122 or later), signed in
- Chrome 121 or later, or Firefox 127 or later

**1. Start the helper** and leave it running. It prints a token.

```sh
git clone https://github.com/eshraw/acktually.git
cd acktually
npm start
```

**2. Load the extension.**

- **Chrome:** open `chrome://extensions`, turn on **Developer mode**, choose **Load unpacked** and pick the `extension` folder.
- **Firefox:** open `about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on** and pick `extension/manifest.json`. Firefox removes it when it closes, so load it again after a restart.

**3. Paste the token** into the options page that opens, and choose Claude Code or Codex.

**4. Open a pull request's Files changed tab** and click **Explain** on a file.

To change the tool later, click its name at the top of the panel. Each has its own conversation, so switching mid-review starts that tool from the beginning.

## How it works

| Part | Job |
| --- | --- |
| `.agents/skills/explain-pr-file/SKILL.md` | The review rules, shared by both tools. Edit this to change the explanations. It also works on its own in a terminal (`.claude/skills` links to it). |
| `extension/` | The buttons and the panel. |
| `helper/` | A local server that fetches the PR, its linked issues and its code with `gh` and `git`, then starts or resumes the conversation. No npm dependencies. |

- **First click on a PR:** sends the skill, the PR description, the linked issues and the diff.
- **Later clicks and follow-ups:** resume the same conversation and send only the new question.
- **A file already explained:** shows the saved answer without calling the model, until the PR gets new commits.
- **New commits:** the next question includes what changed since the last one.

Everything is kept in `~/.acktually`: the token, the conversations' ids and answers, and a separate checkout per PR. Your own clones are not touched. Delete the folder to start fresh.

## Safety and privacy

A pull request can contain hostile code or text, so the tools get no write access and no web access. Claude Code runs with only its read and search tools, in restricted mode. Codex runs in its read-only sandbox, without your `config.toml`. Settings, hooks and MCP servers in the PR's repository are not loaded. The helper listens only on your computer and refuses requests without the token.

- **What leaves your computer:** the PR text, linked issues, diff and any code the tool reads go to Anthropic or OpenAI through your own account, and count toward your usage. Nothing is posted to GitHub.
- **Codex can read more than the PR:** its sandbox blocks edits, but it can still read other files on your computer. Prefer Claude Code for pull requests you don't trust.

## Options

Environment variables for `npm start`:

| Variable | Use |
| --- | --- |
| `ACKTUALLY_CLAUDE_ARGS` | Extra Claude Code arguments, such as `--model sonnet` |
| `ACKTUALLY_CODEX_ARGS` | Extra Codex arguments, such as `--model <name>` |
| `ACKTUALLY_PORT` | Port, 4517 by default. Change it in the extension options too. |
| `ACKTUALLY_HOME` | Data folder, `~/.acktually` by default |

## Limits

- Linked issues are found from closing words in the PR's title or description, such as "Fixes #12". Issues linked only from GitHub's sidebar are missed.
- The button depends on GitHub's page layout and may need a fix when that changes.
- github.com only.

## Tests

`npm test`

## Licence

[MIT](LICENSE). Acktually is not affiliated with GitHub, Anthropic or OpenAI.
