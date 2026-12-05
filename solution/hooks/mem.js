#!/usr/bin/env node
// never-say-it-twice: project memory for Claude Code. Plain Node, no dependencies, no network.
// Entries live in <project>/.claude/memory/*.md (one small Markdown file each, frontmatter + one line).
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const cp = require('child_process');

const MAX_RULE = 200, MAX_ENTRIES = 40, MAX_LESSONS = 12, MAX_INJECT = 15;

// ---------- secrets: nothing is written to disk without passing through redact() ----------
function redact(s) {
  return String(s == null ? '' : s)
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g, '[redacted]')
    .replace(/\b(sk-(?:ant-)?[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|npm_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{12,}|xox[abprs]-[A-Za-z0-9-]{8,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}(\.[A-Za-z0-9_-]*)?)/g, '[redacted]')
    .replace(/\b([a-z][a-z0-9+.-]*:\/\/)[^\/\s:@]+:[^\/\s@]+@/gi, '$1[redacted]@')
    .replace(/\b(bearer|basic)\s+[A-Za-z0-9._~+\/=-]{8,}/gi, '$1 [redacted]')
    .replace(/(--?(?:token|password|passwd|secret|api-?key|auth|key|pass)\b)(=|\s+)\S+/gi, '$1$2[redacted]')
    .replace(/\b([A-Za-z_][A-Za-z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|PWD|CREDENTIALS?|AUTH)[A-Za-z0-9_]*)\s*[=:]\s*\S+/gi, '$1=[redacted]')
    .replace(/\b([A-Z][A-Z0-9_]{2,})=(?!\[redacted\])\S+/g, '$1=[redacted]')
    .replace(/\b(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{32,}\b/g, '[redacted]');
}
const oneLine = (s, n) => redact(s).replace(/\s+/g, ' ').replace(/[`]{3,}/g, '').trim().slice(0, n || MAX_RULE);

// ---------- paths / project ----------
let input = {};
function projectRoot(cwd) {
  if (process.env.CLAUDE_PROJECT_DIR) return process.env.CLAUDE_PROJECT_DIR;
  try { return cp.execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() || cwd; } catch (e) { return cwd; }
}
const rel = (root, p) => path.relative(root, path.resolve(root, p || '')).split(path.sep).join('/');
const memDir = root => path.join(root, '.claude', 'memory');
const exists = (root, p) => { try { return fs.existsSync(path.resolve(root, p)); } catch (e) { return false; } };

// ---------- entries ----------
const FIELDS = ['kind', 'rule', 'why', 'who', 'when', 'applies-to', 'expires-when', 'status', 'forbids', 'key', 'how', 'note', 'refs', 'broken'];
function parse(text) {
  const m = /^---\n([\s\S]*?)\n---/.exec(text); if (!m) return null;
  const e = {};
  m[1].split('\n').forEach(l => { const i = l.indexOf(':'); if (i > 0) e[l.slice(0, i).trim()] = l.slice(i + 1).trim(); });
  return e.rule ? e : null;
}
function serialize(e) {
  const lines = FIELDS.filter(k => e[k] !== undefined && e[k] !== '').map(k => k + ': ' + redact(String(e[k]).replace(/\n/g, ' ')));
  return '---\n' + lines.join('\n') + '\n---\n' + redact(e.rule) + '\n';
}
function load(root) {
  const d = memDir(root); let out = [];
  try { fs.readdirSync(d).forEach(f => { if (!f.endsWith('.md')) return;
    const e = parse(fs.readFileSync(path.join(d, f), 'utf8')); if (e) { e._file = f; out.push(e); } }); } catch (e) {}
  return out;
}
function save(root, e) {
  const d = memDir(root); fs.mkdirSync(d, { recursive: true });
  if (!e._file) {
    const slug = (e.rule.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'entry');
    e._file = slug + '-' + require('crypto').createHash('sha1').update(e.rule + e.when).digest('hex').slice(0, 5) + '.md';
  }
  fs.writeFileSync(path.join(d, e._file), serialize(e));
}
const remove = (root, e) => { try { fs.unlinkSync(path.join(memDir(root), e._file)); } catch (x) {} };

// ---------- text helpers ----------
const STOP = new Set(('the a an to and or of in on for with is are be it this that we you i do does not dont never always stop avoid no more from now going forward must please agreed agree should will can just any all our your my so as at by if then than too very run use using ever'.split(' ')));
const toks = s => (s.toLowerCase().replace(/don't|do not/g, ' ').match(/[a-z0-9_.\/-]{2,}/g) || []).filter(t => !STOP.has(t));
const jaccard = (a, b) => { const A = new Set(a), B = new Set(b); if (!A.size || !B.size) return 0; let n = 0; A.forEach(x => B.has(x) && n++); return n / (A.size + B.size - n); };
const NEG = /\b(don'?t|do not|never|must not|mustn'?t|stop|avoid|no more|leave\b.*\balone|not allowed)\b/i;
// an explicit prohibition is denied on the first attempt; softer rules are reminded once, then denied
const HARD = /\b(don'?t|do not|never|must not|mustn'?t|not allowed|off[- ]?limits|frozen|leave\b.*\balone)\b/i;
const TRIGGER = /\b(from now on|going forward|we agreed|we('| a)re agreed|agreed|always|never|don'?t|do not|must not|mustn'?t|stop (using|doing|running)|leave\b.*\balone|no more|until\b.*\b(merged|released|shipped|landed|done|finished|fixed)|remember (that|to))\b/i;

function globRe(g) {
  const s = g.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\/\*\*$/, '\u0001').replace(/\*\*\//g, '\u0000').replace(/\*\*/g, '\u0002').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]').replace(/\u0000/g, '(?:.*/)?').replace(/\u0001/g, '(?:/.*)?').replace(/\u0002/g, '.*');
  return new RegExp('^' + s + '$');
}
function baseDir(g) { const i = g.search(/[*?]/); const pre = i < 0 ? path.posix.dirname(g) : g.slice(0, i); return (i < 0 ? pre : pre.replace(/[^/]*$/, '')).replace(/^\.$/, '').replace(/\/$/, ''); }
const scopes = e => (e['applies-to'] || '*').split(',').map(s => s.trim()).filter(Boolean);
const isGlobal = e => scopes(e).some(s => s === '*' || (!s.startsWith('task:') && baseDir(s) === ''));
function matchesPath(e, relPath) { return scopes(e).some(s => !s.startsWith('task:') && s !== '*' && globRe(s).test(relPath)); }
function matchesCwd(e, relCwd) { return isGlobal(e) || scopes(e).some(s => { if (s.startsWith('task:')) return false; const b = baseDir(s); return b && (relCwd === b || relCwd.startsWith(b + '/')); }); }
const matchesTask = (e, prompt) => scopes(e).some(s => s.startsWith('task:') && new RegExp('\\b' + s.slice(5).replace(/[^\w]/g, '') , 'i').test(prompt));

// ---------- git / expiry / staleness ----------
function git(root, args) { try { return cp.execFileSync('git', args, { cwd: root, stdio: ['ignore', 'pipe', 'ignore'], timeout: 4000 }).toString(); } catch (e) { return ''; } }
function expired(root, e) {
  const c = e['expires-when']; if (!c) return false;
  let m;
  if ((m = /^date:\s*(\d{4}-\d{2}-\d{2})/.exec(c))) return new Date().toISOString().slice(0, 10) >= m[1];
  if ((m = /^file-exists:\s*(.+)/.exec(c))) return exists(root, m[1].trim());
  if ((m = /^file-missing:\s*(.+)/.exec(c))) return !exists(root, m[1].trim());
  if ((m = /^merged:\s*(.+)/.exec(c))) {
    const t = toks(m[1]).filter(x => x.length > 2); if (!t.length) return false;
    const branches = git(root, ['branch', '-a', '--merged', 'HEAD']).toLowerCase();
    const mainish = /^(main|master|develop|trunk)$/;
    if (t.length === 1 && !mainish.test(t[0]) && branches.split('\n').some(b => b.trim().replace(/^\* |^remotes\/[^/]+\//, '') === t[0] || b.trim().endsWith('/' + t[0]))) return true;
    return git(root, ['log', '-n', '300', '--format=%s']).toLowerCase().split('\n').some(s => /(merge|\(#\d+\)|#\d+)/.test(s) && t.every(x => s.includes(x)));
  }
  return false;
}
function refsOf(e) { return (e.refs || '').split(',').map(s => s.trim()).filter(Boolean); }
function refMissing(root, r) {
  let m;
  if ((m = /^npm:(.+)/.exec(r))) { try { return !((JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).scripts || {})[m[1]]); } catch (x) { return true; } }
  return !exists(root, r);
}
function findRefs(root, text) {
  const refs = new Set(); let m;
  const re = /(?:^|[\s`'"(])((?:\.{1,2}\/)?[\w.-]+(?:\/[\w.*-]+)+\/?|[\w-]+\.(?:js|ts|tsx|jsx|py|rb|go|rs|json|ya?ml|sh|css|html|sql|toml|mjs|cjs))(?=$|[\s`'"),.;:])/g;
  while ((m = re.exec(text))) { const p = m[1].replace(/^\.\//, '').replace(/\/$/, ''); if (!/[*]/.test(p) && !/^https?:/.test(p) && exists(root, p)) refs.add(p); }
  const n = /\b(?:npm|pnpm|yarn) (?:run )?([\w:-]+)/g;
  while ((m = n.exec(text))) if (!refMissing(root, 'npm:' + m[1])) refs.add('npm:' + m[1]);
  return [...refs].slice(0, 6);
}
function inferScope(root, s) {
  const out = new Set(); let m;
  const re = /(?:^|[\s`'"(])((?:\.{1,2}\/)?[\w.*-]+(?:\/[\w.*-]+)+\/?|[\w-]+\.(?:js|ts|tsx|jsx|py|rb|go|rs|json|ya?ml|sh|css|html|sql|toml|md))(?=$|[\s`'"),.;:])/g;
  while ((m = re.exec(s))) {
    const p = m[1].replace(/^\.\//, '');
    if (/[*]/.test(p)) out.add(p.replace(/\/$/, ''));
    else if (p.endsWith('/') || (exists(root, p) && fs.statSync(path.resolve(root, p)).isDirectory())) out.add(p.replace(/\/$/, '') + '/**');
    else out.add(p);
  }
  if (!out.size) { // "the legacy folder" -> legacy/**, even before the folder exists
    const fm = /(?:\bthe\s+)?([A-Za-z0-9_.-]{2,40})\s+(?:folder|directory|dir)\b/i.exec(s) || /\b(?:folder|directory|dir)\s+[`'"]?([A-Za-z0-9_./-]{2,40})/i.exec(s);
    if (fm && !/^(the|this|that|a|an|new|old|whole|entire|same|my|our|your|any|every|each)$/i.test(fm[1])) out.add(fm[1].replace(/\/$/, '') + '/**');
  }
  if (!out.size) { // "the checkout page" -> a folder named checkout
    const dirs = []; (function walk(d, depth) { if (depth > 3 || dirs.length > 1500) return;
      let ents = []; try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch (e) {}
      ents.forEach(x => { if (x.isDirectory() && !/^(node_modules|\.git|dist|build|\.claude)$/.test(x.name)) { const p = path.join(d, x.name); dirs.push(p); walk(p, depth + 1); } }); })(root, 0);
    const bad = new Set(['src', 'test', 'tests', 'lib', 'app', 'docs', 'spec', 'public', 'main', 'utils', 'common']);
    (s.toLowerCase().match(/[a-z][a-z0-9_-]{3,}/g) || []).forEach(w => { if (bad.has(w)) return;
      const hit = dirs.find(d => path.basename(d).toLowerCase() === w); if (hit) out.add(rel(root, hit) + '/**'); });
  }
  if (out.size) return [...out].slice(0, 3).join(', ');
  const t = /\b(?:when|while|before|during|whenever)\s+(?:we\s+|you\s+)?(?:are\s+)?(\w{4,})/i.exec(s);
  if (t && !STOP.has(t[1].toLowerCase()) && !/^(this|that|there|touching|using)$/i.test(t[1])) return 'task:' + t[1].toLowerCase().replace(/(ing|s)$/, '');
  return '*';
}

// ---------- capture (UserPromptSubmit) ----------
function extractForbids(s) {
  const alt = /\b(?:use|run|prefer|call|go with)\s+`?[\w./-]+(?:\s[\w./-]+)?`?\s*,?\s+(?:not|instead of|rather than)\s+`?([\w./-]+)`?/i.exec(s);
  if (alt && !/^(the|a|an|to|that|this|it|just|only)$/i.test(alt[1])) return oneLine(alt[1], 80);
  const b = /`([^`]{2,80})`/.exec(s);
  if (!NEG.test(s)) return '';
  if (b && /\b(run|use|call|execute|push|commit|delete|install|rm|force)\b|^[\w./-]+ /i.test(s)) return oneLine(b[1], 80);
  const m = /\b(?:don'?t|do not|never|avoid|stop)\s+(?:ever\s+)?(?:run(?:ning)?|use|using|call(?:ing)?|execute|executing)\s+([^,.;]+?)(?=\s+(?:because|since|until|unless|when|while|in|on|for|so)\b|[,.;]|$)/i.exec(s);
  return m ? oneLine(m[1], 80) : '';
}
function capture(root, prompt, who) {
  const notes = [];
  const sentences = redact(prompt).split(/(?<=[.!?])\s+|\n+/).map(x => x.trim()).filter(x => x.split(/\s+/).length >= 4 && !/\?$/.test(x));
  let entries = load(root);
  for (const s of sentences) {
    // 1. "X is merged" closes rules waiting for it
    if (/\b(is|are|has been|have been|got|was)\s+(now\s+)?(merged|released|shipped|landed|done|finished)\b|\b(merged|shipped|landed)\b.*\b(now|today)\b/i.test(s) && !/\buntil\b/i.test(s)) {
      const st = new Set(toks(s));
      entries.forEach(e => { if (!e['expires-when'] || e._gone) return;
        const t = toks(e['expires-when'].replace(/^\w+:\s*/, '')).filter(x => x.length > 2);
        if (t.length && t.some(x => st.has(x))) { remove(root, e); e._gone = true; notes.push('Retired (condition met): ' + e.rule); } });
      entries = entries.filter(e => !e._gone);
    }
    if (!TRIGGER.test(s)) continue;
    let ruleText = s, why = '';
    const w = /\b(because|since|so that|otherwise|as it|as they|as we)\b(.+)$/i.exec(s);
    if (w) { why = w[0]; ruleText = s.slice(0, w.index).replace(/[,\s]+$/, ''); }
    if (ruleText.split(/\s+/).length < 3) ruleText = s;
    let expires = '', m;
    if ((m = /\buntil\s+(\d{4}-\d{2}-\d{2})/i.exec(s))) expires = 'date: ' + m[1];
    else if ((m = /\buntil\s+(.+?)\s+(?:is|are|has been|have been|gets|get|was)?\s*(merged|released|shipped|landed|done|finished|fixed)\b/i.exec(s))) expires = (m[2].toLowerCase() === 'merged' ? 'merged: ' : 'event: ' + m[2] + ' ') + oneLine(m[1], 60);
    else if ((m = /\buntil\s+([^,.;]+)/i.exec(s))) expires = 'event: ' + oneLine(m[1], 60);
    const e = { kind: 'rule', rule: oneLine(ruleText), why: why ? oneLine(why, 160) : 'not stated', who: who, when: new Date().toISOString().slice(0, 10),
      'applies-to': inferScope(root, s), 'expires-when': expires, status: 'active', forbids: extractForbids(s), refs: findRefs(root, s).join(', '), broken: 0 };
    const pol = NEG.test(s);
    const nt = toks(e.rule);
    let replaced = null;
    for (const o of entries) {
      if (o.kind === 'lesson' || o._gone) continue;
      const sameScope = o['applies-to'] === e['applies-to'] || isGlobal(o) || isGlobal(e);
      const ot = toks(o.rule), shared = nt.filter(x => ot.includes(x)).length;
      if (!sameScope || shared < 2 || shared / Math.min(nt.length, ot.length) < 0.6) continue;
      const opol = NEG.test(o.rule);
      notes.push(opol !== pol ? 'Replaced contradicting rule: "' + o.rule + '"' : 'Already known (said twice): ' + o.rule);
      if (opol === pol) { e.broken = Math.max(Number(e.broken), Number(o.broken || 0)) + 1; if (o.why && o.why !== 'not stated' && e.why === 'not stated') e.why = o.why; }
      if (replaced) remove(root, o); else { replaced = o; e._file = o._file; }
      o._gone = true;
    }
    if (!replaced) notes.push('Remembered: ' + e.rule);
    save(root, e);
    entries = entries.filter(x => !x._gone); entries.push(e);
  }
  prune(root);
  return notes;
}
function prune(root) {
  const all = load(root);
  const lessons = all.filter(e => e.kind === 'lesson').sort((a, b) => (a.when < b.when ? -1 : 1));
  while (lessons.length > MAX_LESSONS) remove(root, lessons.shift());
  const rest = all.filter(e => e.kind !== 'lesson').sort((a, b) => (a.when < b.when ? -1 : 1));
  while (rest.length + Math.min(lessons.length, MAX_LESSONS) > MAX_ENTRIES && rest.length) remove(root, rest.shift());
}

// ---------- hooks ----------
const reply = (event, extra) => process.stdout.write(JSON.stringify({ hookSpecificOutput: Object.assign({ hookEventName: event }, extra) }));
const fmt = e => '- ' + e.rule + (e.how ? ' How: ' + e.how : '') + (e.note ? ' Note: ' + e.note : '') + (e.why && e.why !== 'not stated' ? ' (why: ' + e.why.replace(/^(because|since)\s+/i, '') + ')' : '') + ' [' + (e.who || '?') + ', ' + (e.when || '?') + (e['expires-when'] ? '; until ' + e['expires-when'].replace(/^merged:\s*(.*)/, '$1 is merged').replace(/^\w+:\s*/, '') : '') + ']';

function sweep(root) { // drop expired, mark stale / revive
  const out = { dropped: [], stale: [], live: [] };
  for (const e of load(root)) {
    if (expired(root, e)) { remove(root, e); out.dropped.push(e.rule); continue; }
    const missing = refsOf(e).filter(r => refMissing(root, r));
    const st = missing.length ? 'stale' : 'active';
    if (e.status !== st) { e.status = st; save(root, e); }
    if (st === 'stale') { e._missing = missing; out.stale.push(e); } else out.live.push(e);
  }
  return out;
}
function claudeMdStale(root) {
  const res = []; let txt = ''; try { txt = fs.readFileSync(path.join(root, 'CLAUDE.md'), 'utf8'); } catch (e) { return res; }
  txt.split('\n').forEach(line => { if (/^<!--|work-log/.test(line)) return; const re = /`((?:\.{0,2}\/)?[\w.-]+(?:\/[\w.-]+)+\/?)`/g; let m;
    while ((m = re.exec(line))) { const p = m[1].replace(/\/$/, ''); if (!/^(https?:|~)/.test(p) && !exists(root, p) && res.length < 4) res.push(p); } });
  return res;
}
function sessionStart() {
  const root = projectRoot(input.cwd || process.cwd()); const relCwd = rel(root, input.cwd || root);
  const r = sweep(root);
  const here = r.live.filter(e => matchesCwd(e, relCwd == '.' ? '' : relCwd)).slice(0, MAX_INJECT);
  const rules = here.filter(e => e.kind !== 'lesson'), lessons = here.filter(e => e.kind === 'lesson');
  const parts = [];
  if (rules.length) parts.push('Project rules agreed earlier (from .claude/memory, keep following them):\n' + rules.map(fmt).join('\n'));
  if (lessons.length) parts.push('How this project really works (learned from past failures):\n' + lessons.map(fmt).join('\n'));
  if (r.stale.length) parts.push('Possibly STALE (they name things that no longer exist; do not rely on them, ask whether to update or remove):\n' + r.stale.map(e => '- ' + e.rule + ' [missing: ' + e._missing.join(', ') + ']').join('\n'));
  const cm = claudeMdStale(root);
  if (cm.length) parts.push('CLAUDE.md mentions paths that no longer exist: ' + cm.join(', ') + '. Suggest fixing those lines.');
  if (r.dropped.length) parts.push('Expired and dropped: ' + r.dropped.join(' | '));
  if (parts.length) reply('SessionStart', { additionalContext: parts.join('\n\n') });
}
function prompt() {
  const root = projectRoot(input.cwd || process.cwd());
  const p = String(input.prompt || '');
  const notes = capture(root, p, 'user');
  const task = load(root).filter(e => matchesTask(e, p) && e.status !== 'stale').slice(0, 5);
  const parts = [];
  if (notes.length) parts.push('Memory updated (.claude/memory): ' + notes.join('; ') + '. Mention briefly that you noted it.');
  if (task.length) parts.push('Rules for this kind of task:\n' + task.map(fmt).join('\n'));
  if (parts.length) reply('UserPromptSubmit', { additionalContext: parts.join('\n') });
}
const norm = s => String(s).replace(/\s+/g, ' ').trim().toLowerCase();
function cmdMatches(cmd, forbid) {
  const c = norm(cmd), f = norm(forbid); if (!f) return false;
  const i = c.indexOf(f); if (i < 0) return false;
  return !/[\w-]/.test(c[i - 1] || ' ') && !/[\w-]/.test(c[i + f.length] || ' ');
}
const READONLY = /^\s*(ls|cat|head|tail|grep|rg|find|wc|stat|less|more|tree|diff|file|du|pwd|echo\s+[^>]*$|git\s+(status|diff|log|show|branch))\b/;
function cmdTouchesScope(root, cmd, e) {
  return String(cmd || '').split(/&&|\|\||;|\|/).some(seg => {
    if (READONLY.test(seg) && !/>/.test(seg)) return false;
    return seg.split(/[\s<>"'=()]+/).filter(Boolean).some(t => {
      if (t.startsWith('-')) return false;
      const p = rel(root, t); if (!p || p.startsWith('..')) return false;
      return matchesPath(e, p) || matchesPath(e, p.replace(/\/$/, '') + '/x');
    });
  });
}
function sessionState() { const f = path.join(os.tmpdir(), 'nsit-' + String(input.session_id || 'x').replace(/\W/g, '') + '.json'); let s = {}; try { s = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) {} return { s, done: () => { try { fs.writeFileSync(f, JSON.stringify(s)); } catch (e) {} } }; }
function preTool() {
  const root = projectRoot(input.cwd || process.cwd());
  const ti = input.tool_input || {}, tool = input.tool_name;
  const entries = load(root).filter(e => e.status !== 'stale' && !expired(root, e));
  const isCmd = tool === 'Bash';
  const fpath = ti.file_path ? rel(root, ti.file_path) : '';
  const hits = entries.filter(e => e.kind !== 'lesson' && (isCmd ? ((e.forbids && cmdMatches(ti.command || '', e.forbids)) || (HARD.test(e.rule) && !isGlobal(e) && cmdTouchesScope(root, ti.command, e))) : (fpath && !isGlobal(e) && matchesPath(e, fpath) && NEG.test(e.rule))));
  const st = sessionState(); const remind = [];
  for (const e of hits) {
    const hard = HARD.test(e.rule), again = Number(e.broken || 0) >= 1;
    if (hard || again) {
      reply('PreToolUse', { permissionDecision: 'deny', permissionDecisionReason:
        'Blocked by project memory: "' + e.rule + '"' + (e.why !== 'not stated' ? ' Why: ' + e.why + '.' : '') + ' Agreed by ' + e.who + ' on ' + e.when + (again ? '; it was already broken before. ' : '. ') +
        'If the rule no longer holds, ask the user, then delete .claude/memory/' + e._file + '.' });
      return;
    }
    e.broken = 1; save(root, e); remind.push(e);
  }
  // scoped rules surface the first time a matching file is touched
  if (fpath) entries.filter(e => e.kind !== 'lesson' && !isGlobal(e) && matchesPath(e, fpath) && !remind.includes(e) && !(st.s[e._file])).forEach(e => { st.s[e._file] = 1; remind.push(e); });
  st.done();
  if (remind.length) reply('PreToolUse', { additionalContext: 'Project rule(s) for this action — do not break them again:\n' + remind.map(fmt).join('\n') });
}
const keyOf = cmd => norm(redact(cmd)).split(' ').slice(0, 3).join(' ');
const lessonKey = e => e.key || e.forbids;
const WRAPPERS = /^(?:corepack|npx|pnpx|bunx|\.\/node_modules\/\.bin\/|node_modules\/\.bin\/|(?:\/[\w.@-]+)+\/)/;
// "pnpm install" -> {tool:'pnpm', wrapper:''}; "corepack pnpm install" -> {tool:'pnpm', wrapper:'corepack pnpm'}; "./node_modules/.bin/pnpm i" -> wrapper './node_modules/.bin/pnpm'
function toolOf(cmd) {
  const w = String(cmd).replace(/^\s*(?:(?:sudo|env|time|exec)\s+|[A-Za-z_]\w*=\S*\s+)*/, '').split(/\s+/).filter(Boolean);
  if (!w.length) return { tool: '', wrapper: '' };
  let m;
  if ((m = /^(?:corepack|npx|pnpx|bunx)$/.exec(w[0])) && w[1]) { const t = w[1].replace(/@.*$/, ''); return { tool: path.basename(t), wrapper: w[0] + ' ' + w[1] }; }
  if (/\//.test(w[0])) return { tool: path.basename(w[0]), wrapper: w[0] };
  return { tool: w[0], wrapper: '' };
}
// tools an active rule asks for: the positive part of "use pnpm, not npm" -> pnpm
function requiredTools(e) {
  if (e.kind === 'lesson') return [];
  const first = String(e.rule).split(/\b(?:not|instead of|rather than|over|never|don'?t|do not)\b/i)[0];
  if (!first.trim() || (NEG.test(e.rule) && first.trim().split(/\s+/).length < 2 && !/\b(use|run|using|prefer)\b/i.test(first))) return [];
  const forb = norm(e.forbids || '');
  return (first.toLowerCase().match(/[a-z][a-z0-9_.-]{1,}/g) || []).filter(t => !STOP.has(t) && !forb.split(' ').includes(t));
}
const rulesNeeding = (root, tool) => load(root).filter(e => e.kind !== 'lesson' && tool && requiredTools(e).includes(tool.toLowerCase()));
function addTo(e, field, text) {
  const cur = String(e[field] || '');
  if (cur.includes(text)) return false;
  e[field] = (cur ? cur + ' ' : '') + text; e[field] = e[field].slice(-400); return true;
}
const NOTFOUND = /command not found|not found in path|not on (?:the )?path|: not found\b|is not recognized as|ENOENT.*spawn|no such file or directory.*\bspawn/i;
function howToRun(tool) { return 'try `corepack ' + tool + '`, `npx ' + tool + '`, `./node_modules/.bin/' + tool + '`, or the full path from `command -v ' + tool + '`'; }
function postFailure() {
  const root = projectRoot(input.cwd || process.cwd());
  if (input.is_interrupt) return;
  const cmd = oneLine(String((input.tool_input || {}).command || ''), 120); if (!cmd) return;
  const errRaw = String(input.error || (input.tool_response && (input.tool_response.stderr || input.tool_response.error)) || '');
  const lines = redact(errRaw).split('\n').map(l => l.trim()).filter(l => l && !/^exit code/i.test(l));
  if (!lines.length && /^(grep|rg|diff|test|\[|cmp|which|command|git diff)\b/.test(cmd)) return;
  const pick = lines.find(l => /error|not found|no such|missing|cannot|denied|fail|unknown|invalid/i.test(l)) || lines[0] || 'exited with an error';
  const { tool, wrapper } = toolOf(cmd);
  const missing = !wrapper && tool && NOTFOUND.test(errRaw) && new RegExp('\\b' + tool.replace(/[^\w-]/g, '') + '\\b', 'i').test(errRaw);
  let hint = '';
  const ns = /(?:npm|pnpm|yarn) (?:run )?([\w:-]+)/.exec(cmd);
  if (!missing && ns && /missing script|not found|unknown/i.test(errRaw)) { try { const sc = Object.keys(JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).scripts || {}); if (sc.length) hint = ' Available scripts: ' + sc.slice(0, 10).join(', ') + '.'; } catch (e) {} }
  // a tool that is missing from PATH is never "banned": say how to run it
  const rule = missing ? ('`' + tool + '` is not on PATH here; to run it, ' + howToRun(tool) + '.')
    : ('`' + cmd + '` fails here: ' + oneLine(pick, 110) + '.' + hint).slice(0, MAX_RULE + 60);
  const key = missing ? 'notfound ' + tool.toLowerCase() : keyOf(cmd);
  // a lesson that overlaps an active rule is merged into that rule, never stored as a competing entry
  const owners = rulesNeeding(root, tool);
  if (owners.length) {
    owners.forEach(o => { if (missing) addTo(o, 'how', 'if `' + tool + '` is not on PATH, ' + howToRun(tool) + '.'); else addTo(o, 'note', '`' + cmd + '` failed: ' + oneLine(pick, 90) + '.' + hint); save(root, o); });
    reply('PostToolUseFailure', { additionalContext: 'Merged into the active rule "' + owners[0].rule + '" (.claude/memory/' + owners[0]._file + '): ' + rule + ' Do not stop using `' + tool + '`; the rule still applies.' });
    return;
  }
  const entries = load(root);
  const old = entries.find(e => e.kind === 'lesson' && lessonKey(e) === key);
  const e = { kind: 'lesson', rule, why: 'command failed in an earlier session', who: 'observed', when: new Date().toISOString().slice(0, 10), 'applies-to': '*', status: 'active', key, refs: findRefs(root, cmd).join(', '), broken: old ? Number(old.broken || 0) + 1 : 0 };
  if (old) e._file = old._file;
  save(root, e); prune(root);
  reply('PostToolUseFailure', { additionalContext: 'Recorded in .claude/memory how this project really works: ' + rule });
}
function postTool() { // a command that works again retires or corrects what was recorded about it
  const root = projectRoot(input.cwd || process.cwd());
  const cmd = String((input.tool_input || {}).command || ''); if (!cmd) return;
  const { tool, wrapper } = toolOf(cmd);
  const key = keyOf(cmd), nf = 'notfound ' + String(tool).toLowerCase();
  const all = load(root);
  if (wrapper && tool) { // e.g. `corepack pnpm install` worked: the tool is missing from PATH, but this is how to run it
    const works = '`' + oneLine(cmd, 80) + '` works here (`' + oneLine(wrapper, 40) + '` runs it).';
    all.filter(e => e.kind === 'lesson' && lessonKey(e) === nf).forEach(e => { e.rule = '`' + tool + '` is not on PATH here; use `' + oneLine(wrapper, 40) + '`. ' + works; e.why = 'confirmed by a command that succeeded'; e.when = new Date().toISOString().slice(0, 10); save(root, e); });
    rulesNeeding(root, tool).forEach(o => { o.how = '`' + oneLine(wrapper, 40) + '` works when `' + tool + '` is not on PATH (e.g. `' + oneLine(cmd, 60) + '`).'; save(root, o); });
  } else if (tool) { // plain command works: "not on PATH" is no longer true
    all.filter(e => e.kind === 'lesson' && lessonKey(e) === nf).forEach(e => remove(root, e));
    rulesNeeding(root, tool).forEach(o => { if (o.how || o.note) { delete o.how; delete o.note; save(root, o); } });
  }
  all.filter(e => e.kind === 'lesson' && lessonKey(e) === key).forEach(e => remove(root, e));
}

function main() {
  const ev = process.argv[2];
  let raw = ''; try { raw = fs.readFileSync(0, 'utf8'); } catch (e) {}
  try { input = raw ? JSON.parse(raw) : {}; } catch (e) { input = {}; }
  try { ({ 'session-start': sessionStart, prompt, 'pre-tool': preTool, 'post-failure': postFailure, 'post-tool': postTool })[ev](); } catch (e) { /* a memory hook must never break the session */ }
}
if (require.main === module) main(); else module.exports = { redact, capture, expired, requiredTools, toolOf };
