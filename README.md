# never-say-it-twice

A Claude Code plugin that gives a project a memory: what was agreed, why, who said it, until when, and where it applies. It brings each rule back at the moment it matters, retires it when its condition is met, follows the code when it moves, learns from failed commands, and blocks a rule that keeps getting broken.

Plain Node.js, one file (`solution/hooks/mem.js`), no dependencies, **no network calls and no model calls**.

## Install

Requirements: Claude Code, Node.js 18 or newer on `PATH` (the hooks run `node`), and git (optional, used for "until the branch is merged" and for moved files).

```
/plugin marketplace add carlosandrescortes/never-say-it-twice
/plugin install never-say-it-twice@never-say-it-twice
```

Or try it from a checkout without installing: `./try-plugin ~/some-project`. If `node` is missing, the hooks fail without blocking anything: Claude Code reports a hook error and the session carries on without memory.

## What it does, job by job

| Job | How |
|---|---|
| Remember what was agreed, and why | `UserPromptSubmit` spots decisions ("from now on", "always/never/don't", "we decided", "let's go with", "use X, not Y", "before committing, run…", "actually, …") and keeps one entry each: the rule, **why** (a "because/since" part, a trailing reason clause, or the next sentence), **who** (a person the user names, else the git user), **when**, and the source. If no reason was given, Claude is asked to get one and the answer is kept. `SessionStart` brings the rules back. Questions, one-offs ("this time", "don't worry") and pasted code are ignored. |
| Know when a rule stops applying | `expires-when` is `date:` (ISO or "until Dec 31", "until Friday", "for today", "for the next 2 weeks"), `merged:` (checked against git: the branch, with work of its own, is now in HEAD, or a merge commit names it) or `event:`. Saying "the redesign is merged" retires it, and so does "you can edit legacy again" or "it's no longer frozen". When a file a rule names moves, the rule is updated to the new path. When it is gone, or an npm script disappears, the rule is marked stale and no longer enforced. CLAUDE.md paths that no longer exist are reported with where they moved. |
| Apply a rule only where it belongs | `applies-to` is a folder (`api/**`), a file (`package-lock.json`), a file type (`**/*.tsx`), a task (`task:migration`, `task:commit`) or `*`. A path is only a scope when the sentence talks about a place ("in api/", "touch legacy/"), not a tool ("run scripts/test.sh"). Session start shows only global rules and those for the current folder. A scoped rule appears the first time a matching file is edited, when the prompt names its folder, or when a matching command runs (a `task:commit` rule shows on `git commit`). |
| Learn from what went wrong | `PostToolUseFailure` keeps a short lesson ("`npm test` fails here: Missing script. Available scripts: test:unit"). If a related command then works ("npm run test:unit", "python3" after "python"), the lesson becomes "use that instead", and next time the failing command is blocked with that suggestion. A missing tool gives "how to run it", never a ban. A lesson whose command works again is deleted. |
| Keep the instructions clean | A new rule that contradicts an old one replaces it (tabs vs spaces, pnpm vs yarn, "use npm" after "don't use npm"). Saying the same rule again keeps one entry. If `CLAUDE.md` has a line the new rule contradicts, Claude is told the exact line to replace instead of adding a second one. Max 40 entries and 12 lessons, rules cut at 200 characters, one short file each. |
| Stop a rule being broken again | `PreToolUse` checks Bash, Edit, Write and MultiEdit. Explicit bans ("don't", "never", "frozen", "off-limits") are blocked on the first attempt. Softer ones ("use pnpm, not npm", "prefer yarn") are reminded once and then blocked, and so is any rule the user had to say twice. It understands folder rules (including shell writes such as `sed -i`, `>` or `rm`), banned commands and packages, `--force` pushes to a branch, commits on a branch, `--no-verify`, and banned imports in code files. The denial says why, who agreed it, when, and which file to delete if it no longer holds. |

## What it writes, and where

- `.claude/memory/*.md` in the project: one small Markdown file per entry. The frontmatter holds `kind` (rule or lesson), `rule`, `why`, `who`, `when`, `source`, `applies-to`, `expires-when`, `status`, `forbids`, `works`, `refs` and `broken`. Commit the folder to share it with your team. A teammate without the plugin can still read it, but only the plugin brings it back and enforces it. Delete a file to forget it.
- A tiny per-session marker in the OS temp dir (`nsit-<hash>.json`): which reminders were already shown, the last failed command, and a pending "why?".
- It never writes `CLAUDE.md` itself. It tells Claude which line to replace, so the person sees and accepts the change.

## Secrets

Everything is redacted before it is written:
- `NAME=value` assignments and key, token or password flags
- "the password is …"-style phrases
- `sk-`, `sk_live_`, `ghp_`, AWS, Google, Slack and JWT-style tokens, and Slack webhooks
- bearer headers, URL credentials and `mysql -p…`
- private keys and long random strings

All of these become `[redacted]`. `.env` files are never read. The test suite checks that none of these end up on disk.

## Tests

```
node --test solution/hooks/*.test.js
```

63 scenario tests in `solution/hooks/jobs.test.js` and `mem.test.js`. They cover each of the six jobs, secrets, and everyday ways people phrase a rule (including "I already told you" and one-offs like "not yet"). Every test plays the hooks the way Claude Code calls them, against a throwaway git repo.

## Limits

Capture is rule-based and English only: a decision phrased in an unusual way may be missed. Hooks swallow their own errors, so they never break a session.
