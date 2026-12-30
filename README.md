# Acktually

Adds an **Explain** button to every file of a GitHub pull request. A click asks your local Claude Code or Codex why that file's change resolves the problem, and shows the answer in a side panel. Each pull request is one conversation, so the tool reads the PR once and keeps its context from file to file.

This is a light prototype for personal use.

## Set up

You need macOS or Linux, Node 20 or later, `git`, the [GitHub CLI](https://cli.github.com) signed in (`gh auth login`), Chrome 121 or later or Firefox 127 or later, and at least one of Claude Code or Codex, up to date and signed in.

1. In this folder, run `npm start` and leave it running. It prints a token.
2. Load the extension:
   - **Chrome:** open `chrome://extensions`, turn on **Developer mode**, choose **Load unpacked** and pick the `extension` folder.
   - **Firefox:** open `about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on** and pick `extension/manifest.json`. Firefox removes it when it closes, so load it again after a restart. Installing it permanently needs a copy signed by Mozilla.
3. Paste the token into the options page that opens.
4. Open a pull request's **Files changed** tab and click **Explain** on a file.

Pick Claude Code or Codex at the top of the panel. Each has its own conversation, so switching mid-review starts that tool from the beginning.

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

## Safety

A pull request can contain hostile code or text, so the tools get no write access and no web access. Claude Code runs with only its read and search tools, in restricted mode. Codex runs in its read-only sandbox, without your `config.toml`. Settings, hooks and MCP servers in the PR's repository are not loaded. The helper listens only on your computer and refuses requests without the token.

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
