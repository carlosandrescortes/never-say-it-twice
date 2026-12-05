# Review the plugin against the six jobs, add scenario tests, fix what failed

This entry comes from a second Claude Code session. It runs on the Windows host and works in this repo over SSH, because the repo lives in a Linux VM. It started on Sonnet 5.5 and the person switched it to Opus 5.5 for this review. It also covers its earlier work, which had no entry: commit 322fed4.

## Their words

- "Fix the hard-rule deny and re-run the scenario"
- "explain what you have created"
- "questions, does all of the reqs from the challenge are met, please explain to me how does the rules are remembered between sessions, whats the mechanism in claude that allow this, and explain to me why linux was needed."
- "I want to try something, lets recreate everything we have worked on, have you commited anything to the repo?"
- "this conversation that we are having is part of what the judges will receive?"
- "I thought what the judges mean was to see how the plugin was build and that includes the session that I have with you to create the plugin"
- "show me the worklog"
- "I had open the slack app on my desktop, can you enter into the hackathon an read all the entries including replies so you can have the full picture from the judges? do not ask or type anything"
- "Slack is open, read it" / "I'm sseing it open, I'll move the window to another monitor, try again" / "I closed Grammarly, try again" / "Why it does not affects me?" / "I closed command pallette try again" / "Try again"
- "I have been workin with sonnet 5.5 at medium, should I move to opus at high and do a refactor?"
- (switched the model to Opus 5.5) "Please do a review of the plugin until now, create more through tests for the 6 jobs, ensure all pass"

## What I did

- Earlier, in commit 322fed4: live runs showed that "don't touch the legacy folder" was not blocked. I found three causes:
  - The folder didn't exist yet, so the scope fell back to `*`.
  - "use X, not Y" stored nothing to forbid.
  - Claude wrote into the folder with a shell redirect.
  I fixed all three, added tests for them, and re-ran the live scenario.
- I read the hackathon Slack channel and threads, without typing anything. The judges said:
  - The `.md` work log is what counts, not raw chat logs.
  - The plugin must be portable and work on an empty or existing project.
  - Runtime requirements belong in the README.
  - "Who said it" matters.
- I advised against a refactor three days before the deadline. I suggested a stronger model for the capture quality instead. The person switched to Opus 5.5.
- Review: I read `mem.js` against the six jobs in the kit's README and wrote down the gaps before writing any test:
  - `who` was always "user".
  - A reason without "because" was lost.
  - A fresh, empty `redesign` branch counted as "merged".
  - A root file such as `package-lock.json` was treated as a global rule, and a file named only in the reason narrowed the rule's scope.
  - `when writing migrations` became `task:writ`.
  - Failures never recorded what worked instead.
  - tabs/spaces and pnpm/yarn rules could both stay active.
  - A contradicting CLAUDE.md line was ignored.
  - "never force push to main", "never commit to main" and banned imports were not blocked.
  - "the staging password is hunter2" would have been stored as plain text.
- I wrote `solution/hooks/jobs.test.js`, with 47 scenario tests: 7 for job 1, 10 for job 2, 5 for job 3, 7 for job 4, 6 for job 5, 10 for job 6, plus secrets and robustness. Run against the old `mem.js`, 16 passed and 37 failed.
- I then reworked `mem.js` to close those gaps, with the same design: one Node file, no dependencies, no network.
  - **Who:** a name the user mentions, else the git user.
  - **Why:** trailing reason clauses and next-sentence reasons, and Claude asks for the reason when none was given.
  - **Dates and expiry:** natural dates, branch-merge detection against the commit where the rule was made, and lifting a rule ("you can edit it again").
  - **Moved code:** rules follow code that moved.
  - **Scope:** a path is only a scope when the sentence names a place, globs apply in every folder, and task stems are proper.
  - **Failures:** "what worked instead" is kept, and the failing command is blocked next time.
  - **Contradictions:** detected between alternatives, and the exact CLAUDE.md line to replace is named.
  - **Git and imports:** force push, push and commit to a branch, `--no-verify`, and banned imports are blocked.
  - **Secrets:** more patterns are redacted.
  - **Session state:** now kept per project.
- I traced every test by hand against the code first and fixed three issues before running:
  - A lazy match cut "moment.js" at the dot.
  - "Before committing, run the linter" was not recognised as a rule.
  - The reason-verb list was too narrow.
- I ran `node --test solution/hooks/*.test.js` twice on the VM: 53 of 53 passed both times, the 47 new tests and the 6 earlier ones. One hook call takes 0.2–0.3 s.
- I rewrote `README.md`: install, Node requirement, what each job does, what is written where, secrets, tests and limits.

- The person then asked: "My own phrasing, so you can take more examples to add to the regex". I read the person's own typed messages from their past Claude Code sessions on their machine. I sorted every sentence that sounded like an instruction into "kept as a rule" or "missed". The messages stay out of the repo; the tests use made-up sentences of the same shape.
  - Missed before:
    - "X should be the default"
    - "keep X the same / keep separate texts"
    - "use only X"
    - "tell me the cost before you submit"
    - "when X is done, stop and tell me"
    - "stop doing X"
    - "without my go-ahead"
  - Wrongly kept before:
    - Statements about the person ("I don't have access", "I don't think it works").
    - One-offs ("don't change code yet, just confirm the plan", "do not code, answer my questions").
  - New: "I already told you" or "again with the X!" marks the matching rule as broken, so it is blocked on the next break instead of reminded.
  - I had also added Spanish phrasing. The person said: "do not add spanish phrasing". I took it out; the plugin reads English only.
  - The person asked me to also read their sessions from a client project. Their words: "ensure to keep any mentions of fields, classes, stories, tasks, solutions, projects, etc. from [the client project] OUT OF the phrasing". That session showed a pasted task spec followed by short corrections. I added three kinds of phrasing:
    - Data-model decisions ("the primary key should be X").
    - Spec rules ("If Status = X: show only Y", "X requires Y only", "Ensure X when Y").
    - A correction whose last clause is the rule itself (it is no longer mistaken for the reason).
    The tests use made-up names (orders, invoices); nothing from that project is in the repo.
  - Most of that project's sessions run on another machine, which I can only reach by message. I wrote the person a prompt for one of those sessions. It asked for the person's typed instructions, labelled RULE or ONEOFF, with every name replaced by a placeholder before anything left that machine. The person pasted back 143 lines. They stay outside the repo; I used them only to score the patterns.
    - At first, my patterns agreed with 79 of the 143 labels.
    - The biggest gap was "follow what the codebase already does": "look for how it's done in other parts", "use the modal that already exists", "choose one existing pattern".
    - Other gaps:
      - limits: "max N chars", "must be", "only final results", "X is only for logging"
      - fixed wording: "should say X"
      - check first: "show me X before saving"
      - conditions: "if X then Y"
      - "instead of X use Y"
      - "yes to X"
      - "remember, X"
      - "add this to the skill"
      - "I don't want X"
    - Short commands for the moment are no longer kept: "do not change anything", "just do it", "try again", "false alarm", "I just tested it". "As always, X" now counts as a repeat.
    - After the changes, the patterns agree with 120 of 143. The rest are close calls, such as "only on mouse hover" or "just don't break it".
  - 10 new tests; 63 of 63 pass on Windows and on the VM.

## Files changed

- solution/hooks/mem.js
- solution/hooks/jobs.test.js (new)
- README.md
- .worklog/ (this entry)

## Where it stands

The tests are done and passing. Still open:
- `./check` (running next).
- A live run with Claude Code and only the plugin, to see the new behaviour in a real session.
- Committing and pushing, which waits for the person's go-ahead.
