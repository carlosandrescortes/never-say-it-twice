# Phrasing from real sessions, commit and push, what is still missing

## Their words

- "Is there a way for me to test the plugin in windows?"
- "Why node is needed?"
- "Explain the regex usage on the plugin"
- "How does the plugin ensure a rule is enforced, I have seen claude apologize a lot of times after doing something I have already told it not to do"
- "Does the deliverables can specify the expected phrasing for the rules, as some kind of user guide?"
- "not yet, do you have access to my other sessions?"
- "My own phrasing, so you can take more examples to add to the regex"
- "do not add spanish phrasing"
- "Try to look for the phrasing used in [removed] sessions, ensure to keep any mentions of fields, classes, stories, tasks, solutions, projects, etc. from [removed] into the phrasing."
- "I have access in this session from the [removed] vm, dont you have access to these sessions?"
- "Try to look for the phrasing used in [removed] sessions, ensure to keep any mentions of fields, classes, stories, tasks, solutions, projects, etc. from [removed] OUT OF the phrasing."
- "Did you check my other [removed] sessions?"
- "No, I meant these ones from [removed]" [pasted: a screenshot of the app's session list]
- "Give me a prompt for this: Ask those sessions. I send each reachable one a message asking it to list your own typed instructions, generalized on that machine. All field, class, table, story, task, solution and project names would be replaced with placeholders before anything comes back. Nothing from [removed] would reach this session or the repo. A reply only comes if Remote Control is still connected there."
- "This is the list, cleaned up as you see fit:" [pasted: 143 of their instructions, names replaced by placeholders, each labelled RULE or ONEOFF]
- "commit and push"
- "check the reqs of the challenge, brief summary about what's missing"

## What I did

- I ran the tests on Windows, and answered questions:
  - why the hooks need Node
  - how the patterns work
  - how a rule gets blocked rather than only reminded
  - which other sessions I can see
- I tuned the rule detection on the person's own phrasing. The details are in the entry `2026-12-05T061222Z-review-six-jobs-tests.md`:
  - From their local sessions.
  - From a client-project session, with every name kept out.
  - From the 143-line list they got from their other machine. The prompt I wrote asked a session there to replace all names before replying. The person ran it there; I don't know what that session did beyond the list it returned.
  - The plugin agreed with 79 of the list's labels before the changes and with 120 after.
  - I added Spanish phrasing, then took it out when they asked.
  - The tests use made-up sentences only.
- A mistake in my log keeping: I kept extending that earlier entry over several replies instead of adding a new entry after each reply. This entry covers the messages since then.
- On their go-ahead I committed and pushed 8026c91 to main. `./check` showed no FAIL.
- I read the challenge spec again and listed what is missing (below).

## Files changed

- solution/hooks/mem.js
- solution/hooks/jobs.test.js
- README.md
- .worklog/ (the earlier entry, and this one)

## Where it stands

The six jobs are done and pushed, and 63 tests pass. Still missing before the deadline (Wed 9 Dec, 09:00 CET):
- A live run with `./try-plugin` and only the plugin, since the rework. Claude Code isn't on the VM's PATH right now.
- The demo video, up to 3 minutes.
- Submitting in the hackathons app.
