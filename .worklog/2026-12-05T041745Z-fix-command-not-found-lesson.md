# Fix: "command not found" lesson banned pnpm

## Their words

[pasted: bug report and 4-point fix request for mem.js, about 6 lines. In short: `pnpm install` failed with "pnpm: command not found", the post-failure hook stored a lesson forbidding `pnpm install`, which contradicted the active rule "use pnpm, not npm". They asked for: (1) "not found" lessons that say how to run the tool, never a ban; (2) lessons never forbid a tool an active rule requires, merging into that rule's `how` or `note`; (3) a later successful command updates a wrong lesson in place; (4) a test for this case, run ./check, update .worklog/, commit.]

## What I did

- I changed `solution/hooks/mem.js`. "Not found" failures now give a lesson that says how to run the tool (`corepack`, `npx`, `./node_modules/.bin/`, `command -v`). Lessons no longer use the `forbids` field. They use a new `key` field.
- If an active rule requires the tool, the failure goes into that rule's new `how` field (not found) or `note` field (other failures), and no separate lesson is created.
- A later successful wrapped command, such as `corepack pnpm install`, rewrites the lesson or the rule's `how` in place. A successful plain command removes the "not on PATH" lesson or `how`.
- I added `solution/hooks/mem.test.js` with three tests, including the exact pnpm case. I ran it myself with `node --test`, and all 3 passed.
- I tried to run `./check`, but the permission classifier denied the call. I did not retry or work around it, so `./check` has not been run.
- I did not commit, because the check had not been run.

## Files changed

- solution/hooks/mem.js
- solution/hooks/mem.test.js (new)
- .worklog/ (this entry)

## Where it stands

Not finished. The code and tests are done, but `./check` has not been run and nothing is committed. I'm waiting for the user to either allow `./check` or run it themselves, and then to say whether to commit.
