# never-say-it-twice

A Claude Code plugin that gives a project a memory: what was agreed, why, until when, and where it applies. Plain Node.js (no dependencies), no network calls.

## Install

```
/plugin marketplace add <owner>/<repo>
/plugin install never-say-it-twice
```

## What it does

| Job | How |
|---|---|
| Remember what was agreed, and why | `UserPromptSubmit` spots "from now on / always / never / don't / we agreed / until X is merged" and writes one entry with the rule, why (the "because" part), who, when. `SessionStart` brings entries back. |
| Know when a rule stops applying | `expires-when` (`merged: X`, `date:`, `file-exists:`, `file-missing:`) is checked at session start against local git and files; saying "X is merged" also retires it. Expired entries are deleted. Entries that name a file or npm script that existed and is now gone are marked `stale` and shown as "do not rely on, ask". CLAUDE.md paths that no longer exist are flagged too. |
| Apply a rule only where it belongs | `applies-to` is a path glob (inferred from paths or folder names in the sentence), `task:word`, or `*`. Session start injects only entries for the current folder; a scoped rule also appears the first time a matching file is edited; task rules appear when the prompt mentions the task. |
| Learn from what went wrong | `PostToolUseFailure` on Bash stores a short lesson ("`npm run build` fails here: Missing script. Available scripts: test"). If the same command later succeeds, the lesson is deleted. |
| Keep the instructions clean | A new rule that overlaps an old one in the same scope replaces it (contradiction) or refreshes it (duplicate). Max 40 entries, 12 lessons, rules cut at 200 chars. |
| Stop a rule being broken again | A rule that forbids a command (or editing a scoped path) is first shown as a reminder and counted as broken; saying the same rule twice also counts. From then on `PreToolUse` denies the action and explains why. |

## What it writes, and where

Only `.claude/memory/*.md` in the project: one small file per entry with frontmatter `kind, rule, why, who, when, applies-to, expires-when, status, forbids, refs, broken`. Delete a file to forget it. A tiny per-session "already reminded" marker goes in the OS temp dir.

## Secrets

Everything is passed through a redaction step before it is written: `NAME=value` assignments, key/token/password flags, `sk-`/`ghp_`/AWS/Slack/JWT-style tokens, bearer headers, URL credentials, private keys and long random strings become `[redacted]`. `.env` files are never read.

## Limits

Capture is regex-based (English). Hooks never fail the session: any internal error is swallowed.
