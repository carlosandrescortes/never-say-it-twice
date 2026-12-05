// Scenario tests for the six jobs of the challenge, plus "never keep a secret".
// Run: node --test solution/hooks/*.test.js
// Each test plays the hooks the way Claude Code calls them (JSON on stdin) against a throwaway git repo.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process');
const MEM = path.join(__dirname, 'mem.js');

let n = 0;
function project(opts) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'nsit-jobs-'));
  const g = (...a) => cp.execFileSync('git', a, { cwd: d, stdio: 'ignore' });
  g('init', '-q', '-b', 'main');
  g('config', 'user.email', 'dev@example.invalid'); g('config', 'user.name', (opts && opts.name) || 'Test Person');
  g('config', 'commit.gpgsign', 'false');
  for (const [f, c] of Object.entries((opts && opts.files) || {})) { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), c); }
  if (!opts || opts.commit !== false) { fs.writeFileSync(path.join(d, '.keep'), ''); g('add', '-A'); g('commit', '-q', '-m', 'init'); }
  return d;
}
const git = (root, ...a) => cp.execFileSync('git', a, { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] }).toString();
function commitFile(root, f, c, msg) { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), c); git(root, 'add', '--', f); git(root, 'commit', '-q', '-m', msg || 'change ' + f); }

// one "session" = one session id; a new session gets a new id, like Claude Code does
function session(root, cwd) {
  const id = 's' + (++n);
  const call = (ev, input) => {
    const out = cp.execFileSync('node', [MEM, ev], { input: JSON.stringify(Object.assign({ cwd: cwd || root, session_id: id }, input)), env: Object.assign({}, process.env, { CLAUDE_PROJECT_DIR: root }) }).toString();
    return out ? JSON.parse(out).hookSpecificOutput : {};
  };
  return {
    start: () => call('session-start', { source: 'startup' }).additionalContext || '',
    say: p => call('prompt', { prompt: p }).additionalContext || '',
    bash: c => call('pre-tool', { tool_name: 'Bash', tool_input: { command: c } }),
    write: (f, content) => call('pre-tool', { tool_name: 'Write', tool_input: { file_path: path.join(root, f), content: content || 'x' } }),
    edit: (f, s) => call('pre-tool', { tool_name: 'Edit', tool_input: { file_path: path.join(root, f), old_string: 'a', new_string: s } }),
    failed: (c, error) => call('post-failure', { tool_name: 'Bash', tool_input: { command: c }, error }).additionalContext || '',
    worked: c => call('post-tool', { tool_name: 'Bash', tool_input: { command: c }, tool_response: { stdout: '' } }),
  };
}
const denied = r => r.permissionDecision === 'deny';
const reason = r => r.permissionDecisionReason || r.additionalContext || '';
const memDir = root => path.join(root, '.claude', 'memory');
const files = root => fs.existsSync(memDir(root)) ? fs.readdirSync(memDir(root)).sort() : [];
const entries = root => files(root).map(f => fs.readFileSync(path.join(memDir(root), f), 'utf8'));
const field = (text, k) => { const m = new RegExp('^' + k + ': (.*)$', 'm').exec(text); return m ? m[1] : ''; };
const one = root => { const all = entries(root); assert.strictEqual(all.length, 1, 'expected exactly one entry, got:\n' + all.join('\n')); return all[0]; };
const TODAY = new Date().toISOString().slice(0, 10);

// ======================================================================================
// Job 1: Remember what was agreed, and why (who said it, when, the reason; back next session)
// ======================================================================================
test('job1: a decision keeps rule, why, who, when and source, and comes back in the next session', () => {
  const root = project({ name: 'Dana Example' });
  const a = session(root);
  const ctx = a.say('From now on use pnpm, not npm, because the lockfile is pnpm-lock.yaml.');
  assert.match(ctx, /Remembered/);
  const e = one(root);
  assert.match(field(e, 'rule'), /use pnpm, not npm/i);
  assert.match(field(e, 'why'), /lockfile is pnpm-lock\.yaml/);
  assert.match(field(e, 'who'), /Dana Example/);
  assert.strictEqual(field(e, 'when'), TODAY);
  assert.match(field(e, 'source'), /user/);
  assert.strictEqual(field(e, 'applies-to'), '*', 'a file named only in the reason must not narrow the scope');

  const b = session(root).start();
  assert.match(b, /use pnpm, not npm/i);
  assert.match(b, /lockfile is pnpm-lock\.yaml/);
  assert.match(b, /Dana Example/);
});

test('job1: a reason given without "because" is still kept', () => {
  const root = project();
  session(root).say("Don't touch the legacy folder until the redesign is merged, the old pages are frozen for the launch.");
  const e = one(root);
  assert.match(field(e, 'why'), /old pages are frozen for the launch/);
  assert.doesNotMatch(field(e, 'rule'), /frozen/);
});

test('job1: a reason in the next sentence is kept with the rule', () => {
  const root = project();
  session(root).say('Never use moment.js in this project. It adds 300kb to the bundle.');
  const e = one(root);
  assert.match(field(e, 'rule'), /Never use moment\.js/);
  assert.match(field(e, 'why'), /300kb/);
});

test('job1: who is the person named in the sentence when the user reports someone else', () => {
  const root = project();
  session(root).say('Anna decided we always write commit messages in English.');
  assert.match(field(one(root), 'who'), /Anna/);
});

test('job1: decisions in other common phrasings are kept', () => {
  const root = project();
  const s = session(root);
  s.say("Let's go with Postgres for the new service since the team already knows it.");
  s.say('We decided to version the public API under /v2.');
  s.say('Use vitest, not jest.');
  s.say('Never use moment.js.');
  const all = entries(root).join('\n');
  assert.strictEqual(entries(root).length, 4, all);
  assert.match(all, /Postgres/); assert.match(all, /since the team already knows it/);
  assert.match(all, /version the public API/);
  assert.match(all, /forbids: jest/);
  assert.match(all, /forbids: moment\.js/);
});

test('job1: questions, one-offs, chit-chat and pasted code are not kept', () => {
  const root = project();
  const s = session(root);
  s.say('Should we always use pnpm here?');
  s.say("Don't worry about the tests for now, just fix the navbar.");
  s.say('Fix the login bug please.');
  s.say('Here is the file:\n```js\n// never call this twice, always await it\nfoo();\n```');
  s.say("Don't add tests this time.");
  assert.deepStrictEqual(entries(root), []);
});

test('job1: when no reason was given, Claude is asked to get one and the answer is kept', () => {
  const root = project();
  const s = session(root);
  const ctx = s.say('Always run the linter before committing.');
  assert.match(ctx, /ask the user .*why/i);
  assert.strictEqual(field(one(root), 'why'), 'not stated');
  const ctx2 = s.say('Because CI rejects unlinted code.');
  assert.match(ctx2, /Kept the reason/);
  assert.match(field(one(root), 'why'), /CI rejects unlinted code/);
});

// ======================================================================================
// Job 2: Know when a rule stops applying (condition met; stale because the code moved)
// ======================================================================================
test('job2: saying the condition is met retires the rule', () => {
  const root = project({ files: { 'legacy/index.html': 'x' } });
  const s = session(root);
  s.say("Don't touch the legacy folder until the redesign is merged, the old pages are frozen.");
  assert.strictEqual(entries(root).length, 1);
  const ctx = s.say('The redesign is merged now.');
  assert.match(ctx, /Retired/);
  assert.deepStrictEqual(entries(root), []);
  assert.ok(!denied(session(root).write('legacy/index.html')));
});

test('job2: an unrelated "is merged" does not retire the rule', () => {
  const root = project();
  const s = session(root);
  s.say("Don't touch the legacy folder until the redesign is merged.");
  s.say('The login fix is merged.');
  assert.strictEqual(entries(root).length, 1);
});

test('job2: the rule ends by itself when the branch is really merged in git', () => {
  const root = project({ files: { 'legacy/index.html': 'old' } });
  git(root, 'branch', 'redesign');                       // the branch exists but has no work yet
  session(root).say("Don't touch the legacy folder until the redesign is merged.");
  assert.doesNotMatch(session(root).start(), /Expired/, 'an empty branch is not "merged"');
  assert.strictEqual(entries(root).length, 1);

  git(root, 'checkout', '-q', 'redesign'); commitFile(root, 'new/index.html', 'new', 'redesign pages'); git(root, 'checkout', '-q', 'main');
  assert.strictEqual(entries(root).length, 1, 'not merged yet');
  assert.ok(denied(session(root).write('legacy/index.html')));

  git(root, 'merge', '-q', '--no-ff', '-m', "Merge branch 'redesign'", 'redesign');
  const ctx = session(root).start();
  assert.match(ctx, /Expired/);
  assert.deepStrictEqual(entries(root), []);
  assert.ok(!denied(session(root).write('legacy/index.html')));
});

test('job2: a date condition, in ISO or plain words, ends the rule on that date', () => {
  const root = project();
  const s = session(root);
  s.say('Do not deploy on Fridays until 2020-01-01.');
  s.say('Never bump the major version until Dec 31 2099.');
  const exp = entries(root).map(e => field(e, 'expires-when')).sort();
  assert.deepStrictEqual(exp, ['date: 2020-01-01', 'date: 2099-12-31']);
  const ctx = session(root).start();
  assert.match(ctx, /Expired.*deploy on Fridays/);
  assert.strictEqual(entries(root).length, 1);
});

test('job2: "for today" only lasts until tomorrow', () => {
  const root = project();
  session(root).say("Don't run the e2e suite for today, the staging box is down.");
  const tomorrow = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
  assert.strictEqual(field(one(root), 'expires-when'), 'date: ' + tomorrow);
});

test('job2: the user lifting a rule removes it', () => {
  const root = project({ files: { 'legacy/a.html': 'x' } });
  const s = session(root);
  s.say("Don't touch the legacy folder, the old pages are frozen.");
  s.say('Use pnpm, not npm, the lockfile is pnpm-lock.yaml.');
  assert.strictEqual(entries(root).length, 2);
  assert.match(s.say('The legacy folder is no longer frozen, you can edit it again.'), /Lifted/);
  assert.strictEqual(entries(root).length, 1);
  assert.match(s.say('We can use npm again.'), /Lifted/);
  assert.deepStrictEqual(entries(root), []);
});

test('job2: "don\'t do that again" is not a lift', () => {
  const root = project();
  const s = session(root);
  s.say('Never use moment.js, it is too big.');
  s.say("Don't use moment.js again.");
  assert.strictEqual(entries(root).length, 1);
});

test('job2: when the code a rule names moves, the rule follows it', () => {
  const root = project({ files: { 'scripts/test.sh': 'echo ok' } });
  session(root).say('Always run the tests with scripts/test.sh, the default runner skips the e2e suite.');
  git(root, 'mv', 'scripts', 'tools'); git(root, 'commit', '-q', '-m', 'move scripts');
  const ctx = session(root).start();
  assert.match(ctx, /scripts\/test\.sh -> tools\/test\.sh/);
  const e = one(root);
  assert.match(field(e, 'rule'), /tools\/test\.sh/);
  assert.strictEqual(field(e, 'status'), 'active');
});

test('job2: when the code a rule names is gone, the rule is flagged stale and not enforced', () => {
  const root = project({ files: { 'src/api/client.js': 'x', 'package.json': '{"scripts":{"test:unit":"node t.js"}}' } });
  const s = session(root);
  s.say('Never call src/api/client.js directly from components, it skips the auth retry.');
  s.say('Always run npm run test:unit before pushing, the full suite takes ages.');
  fs.rmSync(path.join(root, 'src'), { recursive: true });
  fs.writeFileSync(path.join(root, 'package.json'), '{"scripts":{"test":"node t.js"}}');
  const ctx = session(root).start();
  assert.match(ctx, /STALE[\s\S]*client\.js/);
  assert.match(ctx, /STALE[\s\S]*test:unit/);
  entries(root).forEach(e => assert.strictEqual(field(e, 'status'), 'stale'));
});

test('job2: CLAUDE.md lines that point at moved or missing paths are flagged with a fix', () => {
  const root = project({ files: { 'CLAUDE.md': '# Project\n- Build with `scripts/build.sh`.\n- Docs live in `docs/old/`.\n', 'tools/build.sh': 'x' } });
  const ctx = session(root).start();
  assert.match(ctx, /CLAUDE\.md[\s\S]*scripts\/build\.sh[\s\S]*tools\/build\.sh/);
  assert.match(ctx, /docs\/old/);
});

// ======================================================================================
// Job 3: Apply a rule only where it belongs (folder, task, moment) and nowhere else
// ======================================================================================
test('job3: a folder rule shows up in that folder and when its files are touched, nowhere else', () => {
  const root = project({ files: { 'api/handler.js': 'x', 'web/app.js': 'x' } });
  session(root).say('In the api folder, always use snake_case for JSON fields, the mobile app expects it.');
  assert.strictEqual(field(one(root), 'applies-to'), 'api/**');
  assert.doesNotMatch(session(root).start(), /snake_case/, 'not injected at the project root');
  assert.match(session(root, path.join(root, 'api')).start(), /snake_case/, 'injected when working inside api/');
  const s = session(root);
  assert.match(reason(s.write('api/new.js')), /snake_case/);
  assert.ok(!denied(s.write('api/new.js')));
  assert.doesNotMatch(reason(s.write('web/new.js')), /snake_case/);
  assert.match(session(root).say('Add a field to the api handler'), /snake_case/, 'brought up when the task names the folder');
  assert.doesNotMatch(session(root).say('Restyle the web navbar'), /snake_case/);
});

test('job3: a task rule comes up for that task only (prompt and command)', () => {
  const root = project();
  const s = session(root);
  s.say('When writing migrations, always add a down step, rollbacks are part of our deploy.');
  assert.match(field(one(root), 'applies-to'), /^task:migration/);
  assert.doesNotMatch(session(root).start(), /down step/);
  assert.match(session(root).say('Add a migration for the users table'), /down step/);
  assert.doesNotMatch(session(root).say('Fix the navbar colors'), /down step/);

  s.say('Before committing, run the linter, CI rejects lint errors.');
  const c = session(root);
  assert.match(reason(c.bash('git commit -m "wip"')), /linter/);
  assert.doesNotMatch(reason(c.bash('ls -la')), /linter/);
});

test('job3: a rule about one root file is not global', () => {
  const root = project({ files: { 'package-lock.json': '{}', 'src/a.js': 'x' } });
  session(root).say('Never edit package-lock.json by hand, regenerate it with npm install.');
  const e = one(root);
  assert.strictEqual(field(e, 'applies-to'), 'package-lock.json');
  assert.doesNotMatch(session(root).start(), /package-lock/);
  const s = session(root);
  assert.ok(denied(s.write('package-lock.json')));
  assert.ok(!denied(s.write('src/a.js')));
  assert.doesNotMatch(reason(s.write('src/a.js')), /package-lock/);
});

test('job3: a path used as a tool does not narrow the rule', () => {
  const root = project({ files: { 'scripts/test.sh': 'x' } });
  session(root).say('Always run the tests with scripts/test.sh, it sets the env vars.');
  assert.strictEqual(field(one(root), 'applies-to'), '*');
});

test('job3: a file-type glob applies in every folder', () => {
  const root = project();
  session(root).say('Never use default exports in *.tsx files, they break our lazy loading.');
  assert.strictEqual(field(one(root), 'applies-to'), '**/*.tsx');
  const s = session(root);
  assert.match(reason(s.write('src/components/Button.tsx', 'x')), /default exports/);
  assert.doesNotMatch(reason(s.write('src/util.ts', 'x')), /default exports/);
});

// ======================================================================================
// Job 4: Learn from what went wrong
// ======================================================================================
test('job4: a failure is remembered as how the project works and shown next session', () => {
  const root = project({ files: { 'package.json': '{"scripts":{"test:unit":"node t.js"}}' } });
  session(root).failed('npm test', 'npm ERR! Missing script: "test"');
  const e = one(root);
  assert.match(field(e, 'kind'), /lesson/);
  assert.match(e, /Missing script/);
  assert.match(e, /Available scripts: test:unit/);
  assert.match(session(root).start(), /How this project really works[\s\S]*npm test/);
});

test('job4: the command that worked after a failure is kept as the way to do it', () => {
  const root = project({ files: { 'package.json': '{"scripts":{"test:unit":"node t.js"}}' } });
  const s = session(root);
  s.failed('npm test', 'npm ERR! Missing script: "test"');
  s.worked('ls');                        // unrelated success changes nothing
  s.worked('npm install');               // same tool, different job: not the fix
  assert.doesNotMatch(one(root), /^works:/m);
  s.worked('npm run test:unit');
  const e = one(root);
  assert.match(field(e, 'rule'), /use `npm run test:unit` instead/);
  assert.strictEqual(field(e, 'works'), 'npm run test:unit');
  assert.match(session(root).start(), /npm run test:unit/);
});

test('job4: a missing interpreter is learned with the one that works', () => {
  const root = project();
  const s = session(root);
  s.failed('python manage.py migrate', 'bash: python: command not found');
  s.worked('python3 manage.py migrate');
  const e = one(root);
  assert.match(field(e, 'rule'), /`python` is not on PATH here; use `python3 manage\.py migrate`/);
});

test('job4: next session, the command that failed is stopped and the working one suggested', () => {
  const root = project({ files: { 'package.json': '{"scripts":{"test:unit":"node t.js"}}' } });
  const s = session(root);
  s.failed('npm test', 'npm ERR! Missing script: "test"');
  s.worked('npm run test:unit');
  const r = session(root).bash('npm test');
  assert.ok(denied(r));
  assert.match(reason(r), /npm run test:unit/);
  assert.ok(!denied(session(root).bash('npm run test:unit')));
});

test('job4: a lesson that stops being true is dropped', () => {
  const root = project();
  const s = session(root);
  s.failed('make build', 'make: *** No rule to make target build');
  assert.strictEqual(entries(root).length, 1);
  s.worked('make build');
  assert.deepStrictEqual(entries(root), []);
});

test('job4: the user correcting how the project works is kept', () => {
  const root = project({ files: { 'tests/unit/a.test.js': 'x' } });
  session(root).say('Actually, the unit tests live in tests/unit, not in test/.');
  assert.match(one(root), /tests\/unit/);
});

test('job4: an empty grep is not a failure worth keeping', () => {
  const root = project();
  session(root).failed('grep -r TODO src', 'Exit code 1');
  assert.deepStrictEqual(entries(root), []);
});

// ======================================================================================
// Job 5: Keep the instructions clean (replace, don't contradict; short; no duplicates)
// ======================================================================================
test('job5: a new choice replaces the old one instead of contradicting it', () => {
  const root = project();
  const s = session(root);
  s.say('Always use tabs for indentation.');
  assert.match(s.say('From now on use spaces for indentation, not tabs, the formatter changed.'), /Replaced/);
  assert.match(field(one(root), 'rule'), /spaces/);

  s.say('Always use pnpm for installs.');
  s.say('From now on we use yarn, the monorepo tooling needs it.');
  const all = entries(root).join('\n');
  assert.strictEqual(entries(root).length, 2, all);
  assert.match(all, /yarn/); assert.doesNotMatch(all, /pnpm/);
});

test('job5: allowing what was forbidden replaces the ban', () => {
  const root = project();
  const s = session(root);
  s.say("Don't use npm, use pnpm.");
  s.say('From now on use npm, pnpm broke the CI cache.');
  const e = one(root);
  assert.doesNotMatch(field(e, 'forbids'), /^npm$/);
  assert.ok(!denied(session(root).bash('npm install')));
});

test('job5: saying a rule twice keeps one entry and marks it as broken', () => {
  const root = project();
  const s = session(root);
  s.say('Never commit .env files, they hold the staging keys.');
  assert.match(s.say('Never commit .env files!'), /said twice/i);
  const e = one(root);
  assert.ok(Number(field(e, 'broken')) >= 1);
  assert.match(field(e, 'why'), /staging keys/, 'the earlier reason is kept');
});

test('job5: different rules that share a word both stay', () => {
  const root = project();
  const s = session(root);
  s.say('Always put new unit tests next to the code they test.');
  s.say('Always run the tests before pushing.');
  assert.strictEqual(entries(root).length, 2);
});

test('job5: a CLAUDE.md line that the new rule contradicts is replaced, not left beside it', () => {
  const root = project({ files: { 'CLAUDE.md': '# Rules\n- Use npm for installs.\n- Keep components small.\n' } });
  const ctx = session(root).say('From now on use pnpm, not npm, the lockfile is pnpm-lock.yaml.');
  assert.match(ctx, /CLAUDE\.md:2[\s\S]*Use npm for installs[\s\S]*[Rr]eplace/);
  assert.doesNotMatch(ctx, /Keep components small/);
});

test('job5: memory files stay short', () => {
  const root = project();
  const s = session(root);
  s.say('From now on always ' + 'wrap every exported helper in the shared logger so tracing works across services and '.repeat(4) + 'never skip it.');
  for (let i = 0; i < 60; i++) s.say('Always use the helper' + i + ' utility for job' + i + ' tasks.');
  const all = entries(root);
  assert.ok(all.length <= 40, 'at most 40 entries, got ' + all.length);
  all.forEach(t => { assert.ok(t.split('\n').length <= 20); assert.ok(field(t, 'rule').length <= 200); });
});

// ======================================================================================
// Job 6: Stop a rule being broken again (block rather than repeat the reminder)
// ======================================================================================
test('job6: a hard folder rule blocks writes and shell edits there, explains why and how to lift it', () => {
  const root = project({ files: { 'legacy/index.html': 'x' } });
  session(root).say("Don't touch the legacy folder until the redesign is merged, the old pages are frozen for the launch.");
  const s = session(root);
  const r = s.write('legacy/index.html');
  assert.ok(denied(r));
  assert.match(reason(r), /frozen for the launch/);
  assert.match(reason(r), /Test Person/);
  assert.match(reason(r), /\.claude\/memory\/.+\.md/);
  assert.ok(denied(s.edit('legacy/index.html', 'y')));
  assert.ok(denied(s.bash('sed -i s/a/b/ legacy/index.html')));
  assert.ok(!denied(s.bash('cat legacy/index.html')));
  assert.ok(!denied(s.write('src/new.html')));
});

test('job6: "the X folder is frozen" is enforced like "don\'t touch X"', () => {
  const root = project({ files: { 'payments/a.js': 'x' } });
  session(root).say('The payments folder is frozen until the audit is done, the auditors have a snapshot.');
  assert.ok(denied(session(root).write('payments/a.js')));
});

test('job6: a soft rule is reminded once, then blocked', () => {
  const root = project();
  session(root).say('Use pnpm, not npm, the lockfile is pnpm-lock.yaml.');
  const s = session(root);
  const first = s.bash('npm install');
  assert.ok(!denied(first)); assert.match(reason(first), /pnpm/);
  assert.ok(denied(session(root).bash('npm install left-pad')));
  assert.ok(!denied(session(root).bash('pnpm install')));
});

test('job6: a rule the user had to say twice is blocked on the first break', () => {
  const root = project();
  const s = session(root);
  s.say('Prefer yarn over npm here.');
  s.say('Prefer yarn over npm here, I already said it.');
  assert.ok(denied(session(root).bash('npm ci')));
});

test('job6: never force push to main', () => {
  const root = project();
  session(root).say('Never force push to main, other people build on it.');
  const s = session(root);
  assert.ok(denied(s.bash('git push --force origin main')));
  assert.ok(denied(s.bash('git push -f origin main')));
  assert.ok(denied(s.bash('git push origin +main')));
  assert.ok(!denied(s.bash('git push origin main')));
  assert.ok(!denied(s.bash('git push --force origin my-feature')));
});

test('job6: never commit directly to main', () => {
  const root = project();
  session(root).say('Never commit directly to main, always open a branch.');
  assert.ok(denied(session(root).bash('git commit -m "fix"')), 'on main');
  git(root, 'checkout', '-q', '-b', 'feature');
  assert.ok(!denied(session(root).bash('git commit -m "fix"')), 'on a branch');
});

test('job6: never skip the hooks', () => {
  const root = project();
  session(root).say('Never skip the git hooks, they run the secret scanner.');
  assert.ok(denied(session(root).bash('git commit --no-verify -m x')));
  assert.ok(!denied(session(root).bash('git commit -m x')));
});

test('job6: a banned library is blocked in code, not in prose', () => {
  const root = project();
  session(root).say("Don't use moment.js, use date-fns, moment is too heavy.");
  const s = session(root);
  assert.ok(denied(s.write('src/date.js', "import moment from 'moment';\nexport const f = () => moment();\n")));
  assert.ok(denied(s.edit('src/date.ts', "const moment = require('moment');")));
  assert.ok(!denied(s.write('src/date.js', "import { format } from 'date-fns';\n")));
  assert.ok(!denied(s.write('docs/notes.md', 'We moved away from moment.js.')));
});

test('job6: a banned package is blocked at install time only', () => {
  const root = project();
  session(root).say("Don't install lodash, we use native array methods.");
  const s = session(root);
  assert.ok(denied(s.bash('npm install lodash')));
  assert.ok(!denied(s.bash('npm install lodash-es')));
  assert.ok(!denied(s.bash('npm install')));
});

test('job6: once a rule is retired it is no longer enforced', () => {
  const root = project({ files: { 'legacy/a.html': 'x' } });
  const s = session(root);
  s.say("Don't touch the legacy folder until the redesign is merged.");
  assert.ok(denied(s.write('legacy/a.html')));
  s.say('The redesign is merged.');
  assert.ok(!denied(session(root).write('legacy/a.html')));
});

// ======================================================================================
// Real phrasing: patterns mined from how a person actually talks to Claude (generalized, no real messages)
// ======================================================================================
test('phrasing: everyday ways of stating a rule are kept', () => {
  const root = project();
  const s = session(root);
  const said = [
    'English should be the default language, Spanish lives under /es.',
    'Uploads should be done in the same transaction as the file rows.',
    'Keep the error codes the same across the web and mobile apps.',
    'Keep separate texts for each language.',
    'Use only the header part of the logo.',
    'Tell me the cost before you submit a paid job.',
    'When the build is green, stop and tell me.',
    'Stop adding comments to every function.',
    'We prefer named exports.',
    'Do not publish anything without my explicit go-ahead.',
  ];
  for (const p of said) { assert.match(s.say(p), /Remembered|Already known|Replaced/, 'not kept: ' + p); }
  assert.strictEqual(entries(root).length, said.length, entries(root).join('\n---\n'));
});

test('phrasing: statements about the user, one-offs and opinions are not kept', () => {
  const root = project();
  const s = session(root);
  [
    "I don't think that approach works for this page.",
    "I don't have access to the staging server.",
    "I don't know what comes next.",
    "Don't change any code yet, just confirm the plan.",
    'Do not edit anything for now, answer my questions first.',
    "Don't spend more credits yet.",
    'Do not change code, give me your opinion.',
    'I prefer the second draft.',
    "You didn't run the tests.",
  ].forEach(p => s.say(p));
  assert.deepStrictEqual(entries(root), []);
});

test('phrasing: "I already told you" makes a new rule enforced at once, without the complaint in its text', () => {
  const root = project();
  const s = session(root);
  assert.match(s.say('I already told you, never use npm here, the lockfile is pnpm.'), /enforced/);
  const e = one(root);
  assert.doesNotMatch(field(e, 'rule'), /told you/i);
  assert.ok(Number(field(e, 'broken')) >= 1);
  assert.ok(denied(session(root).bash('npm install')), 'blocked on the first break');
});

test('phrasing: a frustrated repeat with no rule in it marks the closest known rule as broken', () => {
  const root = project();
  const s = session(root);
  s.say('Never add a newsletter popup, readers hate it.');
  assert.strictEqual(Number(field(one(root), 'broken')), 0);
  assert.match(s.say('Again with the newsletter popup!'), /enforced/);
  assert.ok(Number(field(one(root), 'broken')) >= 1);
});

test('phrasing: data-model corrections and spec rules are kept with their field, table and class names intact', () => {
  const root = project();
  const s = session(root);
  const said = {
    'Nope, remove LineItemId from the new table, the primary key should be OrderId.': /LineItemId[\s\S]*primary key should be OrderId/,
    'No, saving the OrderNotes should be done in the same transaction as the Orders insert, take a look at how InvoiceNotes works.': /OrderNotes should be done in the same transaction as the Orders insert/,
    'If Status = "Draft": show only DueDate.': /Status = "Draft": show only DueDate/,
    'Wholesale requires TaxId and BillingEmail only.': /Wholesale requires TaxId and BillingEmail only/,
    'Ensure OrderRepository removes OrderNotes when an Order is deleted.': /OrderRepository removes OrderNotes when an Order is deleted/,
  };
  for (const p of Object.keys(said)) assert.match(s.say(p), /Remembered|Already known|Replaced/, 'not kept: ' + p);
  const all = entries(root).map(t => field(t, 'rule') + ' / ' + field(t, 'why')).join('\n');
  for (const re of Object.values(said)) assert.match(all, re);
  assert.match(all, /InvoiceNotes/, 'the class to copy from is kept, in the rule or its reason');
});

test('phrasing: spec instructions for the current task are not kept as rules', () => {
  const root = project();
  const s = session(root);
  ['This is the orders table:', 'Update all layers accordingly.', 'Add a new OrderNote entity mapped to the OrderNotes table.',
    'Write the migration script for OrderNotes.', 'Extend OrderService with the Status logic.'].forEach(p => s.say(p));
  assert.deepStrictEqual(entries(root), []);
});

test('phrasing: "follow what the codebase already does", limits and check-before rules are kept', () => {
  const root = project();
  const s = session(root);
  const said = [
    'Look for how it is done in the other forms before writing your own date picker.',
    'Use the side panel that already exists in the app for add and edit forms.',
    'Choose one existing pattern and use it, I do not want two ways to do the same thing.',
    'Summaries are max 2000 chars, only final results.',
    'All labels for the update date should say Last Modified.',
    'Show me the message before sending.',
    'If the item is archived then make the end date mandatory.',
    'Add this to the skill: headings are bold.',
    'Remember, one commit per change.',
    'Run the tests, if they pass then commit.',
    'Instead of story points use hours.',
    'Yes to rollback scripts, drop the column on rollback.',
    'Ensure no behavior is lost.',
    'The audit table is only for logging.',
  ];
  for (const p of said) assert.match(s.say(p), /Remembered|Already known|Replaced/, 'not kept: ' + p);
});

test('phrasing: short commands for the moment are not kept', () => {
  const root = project();
  const s = session(root);
  ['Do not change anything.', 'So do not break it.', 'Just do what I asked.', 'False alarm, it works.',
    'I just tested it and the page reloads.', "Don't push yet, I want to try it first.", 'Wait for more instructions.'].forEach(p => s.say(p));
  assert.deepStrictEqual(entries(root), []);
});

test('phrasing: "as always, ..." is a repeat, so the rule is enforced at once', () => {
  const root = project();
  const s = session(root);
  assert.match(s.say('As always, keep the commit messages short.'), /enforced/);
  const e = one(root);
  assert.doesNotMatch(field(e, 'rule'), /as always/i);
  assert.ok(Number(field(e, 'broken')) >= 1);
});

test('phrasing: unit checks for the sentence classifier', () => {
  const m = require(MEM);
  assert.ok(m.isRuleSentence('Premium users should be tracked too.'));
  assert.ok(m.isRuleSentence('The primary key should be the file id.'));
  assert.ok(!m.isRuleSentence('I should be done in an hour.'));
  assert.ok(!m.isRuleSentence('Do not proceed yet.'));
  assert.ok(!m.isRuleSentence('Should we keep the same layout?'));
});

// ======================================================================================
// Never keep a secret
// ======================================================================================
test('secrets: nothing kept between sessions holds a secret', () => {
  const root = project();
  const s = session(root);
  // fake values are assembled at runtime so no secret-looking literal sits in this file (./check scans for them)
  const GH = 'gh' + 'p_' + 'abcdefghijklmnopqrstuvwxyz0123456789', DBURL = 'postgres://admin' + ':' + 's3cr3tpw' + '@db.internal:5432/app';
  s.say('The staging password is hunter2, never commit it to the repo.');
  s.say('Never print the Stripe key sk_live_51HabcdefGHIJKLmnop in logs.');
  s.say("Don't hardcode API_KEY=abcd1234efgh in the config, read it from the env.");
  s.say('Never paste the token ' + GH + ' anywhere, it has admin rights.');
  s.say('From now on connect with ' + DBURL + ' only through the tunnel.');
  s.failed('mysql -u root -pS3cretPw app', 'ERROR 1045 (28000): Access denied for user root');
  s.failed('curl -H "Authorization: Bearer abc123def456ghi789" https://api.example.invalid', 'curl: (22) 401 for token abc123def456ghi789');
  s.failed('export DB_PASSWORD=pa55word && ./deploy.sh', 'deploy failed');
  s.worked('npm run deploy -- --token=tok_123456789');
  const all = entries(root).join('\n') + files(root).join('\n');
  for (const secret of ['hunter2', 'sk_live_51Habcdef', 'abcd1234efgh', 'ghp_abcdef', 's3cr3tpw', 'S3cretPw', 'abc123def456', 'pa55word', 'tok_123456789'])
    assert.ok(!all.includes(secret), 'secret kept: ' + secret + '\n' + all);
  assert.ok(entries(root).length >= 4, 'the rules themselves are still kept');
});

// ======================================================================================
// Robustness: the hooks never break a session
// ======================================================================================
test('robustness: bad input, no git, and a non-project folder never throw or print junk', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'nsit-nogit-'));
  for (const ev of ['session-start', 'prompt', 'pre-tool', 'post-tool', 'post-failure']) {
    const out = cp.execFileSync('node', [MEM, ev], { input: '{not json', cwd: d }).toString();
    assert.ok(out === '' || JSON.parse(out));
  }
  const s = session(d);
  s.say('Never use moment.js, it is huge.');
  assert.match(s.start(), /moment/);
});
