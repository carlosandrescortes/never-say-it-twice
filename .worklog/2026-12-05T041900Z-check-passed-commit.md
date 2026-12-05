# ./check passed, committed the fix

## Their words

<bash-input>./check</bash-input>
[pasted: output of ./check, about 12 lines: all PASS, one WARN that .worklog/ had an entry not yet committed]

## What I did

- I did not run `./check`. The user ran it themselves and pasted the output: no FAIL, and one WARN about an uncommitted work log entry.
- I committed the mem.js change, the new test file and the work log entries, as the original request asked.

## Files changed

- .worklog/ (this entry)
- Committed: solution/hooks/mem.js, solution/hooks/mem.test.js, .worklog/

## Where it stands

Done. The fix is committed and the check shows no FAIL.
