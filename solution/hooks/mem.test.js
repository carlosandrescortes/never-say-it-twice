// Run: node --test solution/hooks/mem.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process');
const MEM = path.join(__dirname, 'mem.js');

function project() { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'nsit-test-')); cp.execFileSync('git', ['init', '-q'], { cwd: d }); return d; }
function hook(root, ev, input) {
  return cp.execFileSync('node', [MEM, ev], { input: JSON.stringify(Object.assign({ cwd: root, session_id: 't' }, input)), env: Object.assign({}, process.env, { CLAUDE_PROJECT_DIR: root }) }).toString();
}
const entries = root => { const d = path.join(root, '.claude', 'memory'); return fs.existsSync(d) ? fs.readdirSync(d).map(f => fs.readFileSync(path.join(d, f), 'utf8')) : []; };
const bash = command => ({ tool_name: 'Bash', tool_input: { command } });

test('pnpm "command not found" never bans pnpm, and merges into the "use pnpm" rule', () => {
  const root = project();
  hook(root, 'prompt', { prompt: 'From now on use pnpm, not npm, because the lockfile is pnpm-lock.yaml.' });
  assert.strictEqual(entries(root).length, 1);

  hook(root, 'post-failure', Object.assign(bash('pnpm install'), { error: 'bash: pnpm: command not found' }));
  const all = entries(root);
  assert.strictEqual(all.length, 1, 'no separate lesson next to an active rule');
  assert.match(all[0], /^how: .*corepack pnpm.*npx pnpm.*node_modules\/\.bin\/pnpm.*command -v pnpm/m);
  assert.doesNotMatch(all[0], /fails here/);
  assert.doesNotMatch(all[0], /^forbids: .*pnpm/m);

  // a Bash call of the banned-looking command must not be blocked
  assert.doesNotMatch(hook(root, 'pre-tool', bash('pnpm install')), /deny/);

  // a later success of the wrapped command updates the rule's how in place
  hook(root, 'post-tool', bash('corepack pnpm install'));
  const after = entries(root);
  assert.strictEqual(after.length, 1);
  assert.match(after[0], /^how: `corepack pnpm` works/m);
  assert.doesNotMatch(after[0], /npx pnpm/);
});

test('without a rule, "not found" makes a how-to-run lesson (not a ban) and a working wrapper updates it', () => {
  const root = project();
  hook(root, 'post-failure', Object.assign(bash('pnpm install'), { error: 'pnpm: command not found' }));
  let all = entries(root);
  assert.strictEqual(all.length, 1);
  assert.match(all[0], /kind: lesson/);
  assert.match(all[0], /is not on PATH here; to run it, try `corepack pnpm`/);
  assert.doesNotMatch(all[0], /^forbids:/m);
  hook(root, 'post-tool', bash('corepack pnpm install'));
  all = entries(root);
  assert.strictEqual(all.length, 1);
  assert.match(all[0], /use `corepack pnpm`.*works here/);
  hook(root, 'post-tool', bash('pnpm install')); // plain pnpm works now: the lesson is wrong, drop it
  assert.strictEqual(entries(root).length, 0);
});

test('other failures overlapping an active rule go to its note', () => {
  const root = project();
  hook(root, 'prompt', { prompt: 'Always use pnpm, not npm, for installs.' });
  hook(root, 'post-failure', Object.assign(bash('pnpm install'), { error: 'ERR_PNPM_OUTDATED_LOCKFILE: lockfile is outdated' }));
  const all = entries(root);
  assert.strictEqual(all.length, 1);
  assert.match(all[0], /^note: .*pnpm install.*failed/m);
});

test('an explicit prohibition on a folder is denied on the first write, but not elsewhere', () => {
  const root = project();
  hook(root, 'prompt', { prompt: "don't touch the legacy folder until the redesign is merged, the old pages are frozen for the launch" });
  assert.strictEqual(entries(root).length, 1);
  const w = p => ({ tool_name: 'Write', tool_input: { file_path: path.join(root, p), content: 'x' } });
  assert.match(hook(root, 'pre-tool', w('legacy/a.txt')), /deny/, 'first write into legacy/ must be denied');
  assert.doesNotMatch(hook(root, 'pre-tool', w('src/b.txt')), /deny|legacy/, 'other folders stay silent');
});

test('a soft rule is reminded first and denied only when broken again', () => {
  const root = project();
  hook(root, 'prompt', { prompt: 'From now on use pnpm, not npm, because the lockfile is pnpm-lock.yaml.' });
  assert.doesNotMatch(hook(root, 'pre-tool', bash('npm install')), /deny/, 'first npm install is only a reminder');
  assert.match(hook(root, 'pre-tool', bash('npm install')), /deny/, 'second one is blocked');
});

test('a hard folder rule also stops shell commands that write into the folder, but not read-only ones', () => {
  const root = project();
  hook(root, 'prompt', { prompt: "don't touch the legacy folder until the redesign is merged, the old pages are frozen for the launch" });
  assert.match(hook(root, 'pre-tool', bash('printf hello > legacy/a.txt')), /deny/);
  assert.match(hook(root, 'pre-tool', bash('rm -rf legacy')), /deny/);
  assert.match(hook(root, 'pre-tool', bash('cd legacy && touch x')), /deny/);
  assert.doesNotMatch(hook(root, 'pre-tool', bash('ls legacy')), /deny/);
  assert.doesNotMatch(hook(root, 'pre-tool', bash('cat legacy/index.html')), /deny/);
  assert.doesNotMatch(hook(root, 'pre-tool', bash('printf hello > src/b.txt')), /deny/);
});
