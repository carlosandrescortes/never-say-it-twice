#!/usr/bin/env node
// never-say-it-twice: project memory for Claude Code. Plain Node, no dependencies, no network.
// Entries live in <project>/.claude/memory/*.md (one small Markdown file each: frontmatter + the rule).
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const cp = require('child_process');
const crypto = require('crypto');

const MAX_RULE = 200, MAX_ENTRIES = 40, MAX_LESSONS = 12, MAX_INJECT = 15;
const today = days => new Date(Date.now() + (days || 0) * 864e5).toISOString().slice(0, 10);
const esc = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ---------- secrets: nothing is written to disk without passing through redact() ----------
function redact(s) {
  return String(s == null ? '' : s)
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g, '[redacted]')
    .replace(/\b(sk-(?:ant-)?[A-Za-z0-9_-]{16,}|(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{8,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|npm_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{12,}|AIza[0-9A-Za-z_-]{30,}|xox[abprs]-[A-Za-z0-9-]{8,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}(\.[A-Za-z0-9_-]*)?)/g, '[redacted]')
    .replace(/https?:\/\/hooks\.slack\.com\/services\/\S+/gi, '[redacted]')
    .replace(/\b([a-z][a-z0-9+.-]*:\/\/)[^\/\s:@]+:[^\/\s@]+@/gi, '$1[redacted]@')
    .replace(/\b(bearer|basic|token)\s+(?!\[redacted\])[A-Za-z0-9._~+\/=-]{8,}/gi, '$1 [redacted]')
    .replace(/(--?(?:token|password|passwd|secret|api-?key|auth|key|pass)\b)(=|\s+)\S+/gi, '$1$2[redacted]')
    .replace(/(\bmysql(?:dump|admin)?\b[^\n]*?\s-p)(?!\s|\[)\S+/gi, '$1[redacted]')
    .replace(/\b([A-Za-z_][A-Za-z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|PWD|CREDENTIALS?|AUTH)[A-Za-z0-9_]*)\s*[=:]\s*(?!\[redacted\])\S+/gi, '$1=[redacted]')
    .replace(/\b([A-Z][A-Z0-9_]{2,})=(?!\[redacted\])\S+/g, '$1=[redacted]')
    .replace(/\b(password|passphrase|passwd|pwd|passcode|token|secret|api[ _-]?key|access[ _-]?key|secret[ _-]?key|private[ _-]?key|credentials?|client[ _-]?secret)(\s+(?:is|was|=|:)\s+|\s*[:=]\s*)(?!\[redacted\])(["'`]?)[^\s"'`,;]+\3/gi, '$1$2[redacted]')
    .replace(/\b(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{32,}\b/g, '[redacted]');
}
const oneLine = (s, n) => redact(s).replace(/\s+/g, ' ').replace(/[`]{3,}/g, '').trim().slice(0, n || MAX_RULE);

// ---------- paths / project / git ----------
let input = {};
function git(root, args) { try { return cp.execFileSync('git', args, { cwd: root, stdio: ['ignore', 'pipe', 'ignore'], timeout: 4000 }).toString(); } catch (e) { return ''; } }
function gitOk(root, args) { try { cp.execFileSync('git', args, { cwd: root, stdio: 'ignore', timeout: 4000 }); return true; } catch (e) { return false; } }
function projectRoot(cwd) {
  if (process.env.CLAUDE_PROJECT_DIR) return process.env.CLAUDE_PROJECT_DIR;
  return git(cwd, ['rev-parse', '--show-toplevel']).trim() || cwd;
}
const rel = (root, p) => path.relative(root, path.resolve(root, p || '')).split(path.sep).join('/');
const memDir = root => path.join(root, '.claude', 'memory');
const exists = (root, p) => { try { return fs.existsSync(path.resolve(root, p)); } catch (e) { return false; } };
const currentBranch = root => git(root, ['rev-parse', '--abbrev-ref', 'HEAD']).trim() || git(root, ['symbolic-ref', '--short', 'HEAD']).trim();

// ---------- entries ----------
const FIELDS = ['kind', 'rule', 'why', 'who', 'when', 'source', 'applies-to', 'expires-when', 'base', 'status', 'forbids', 'works', 'key', 'how', 'note', 'refs', 'broken'];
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
  const d = memDir(root); const out = [];
  try { fs.readdirSync(d).forEach(f => { if (!f.endsWith('.md')) return;
    const e = parse(fs.readFileSync(path.join(d, f), 'utf8')); if (e) { e._file = f; out.push(e); } }); } catch (e) {}
  return out;
}
function save(root, e) {
  const d = memDir(root); fs.mkdirSync(d, { recursive: true });
  if (!e._file) {
    const slug = (e.rule.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'entry');
    e._file = slug + '-' + crypto.createHash('sha1').update(e.rule + e.when).digest('hex').slice(0, 5) + '.md';
  }
  fs.writeFileSync(path.join(d, e._file), serialize(e));
}
const remove = (root, e) => { try { fs.unlinkSync(path.join(memDir(root), e._file)); } catch (x) {} };

// ---------- text helpers ----------
const STOP = new Set(('the a an to and or of in on for with is are be it its this that these those we you i do does did not dont never always stop avoid no more from now going forward must please agreed agree should will would can could just any all our your my so as at by if then than too very run use using ever also new make sure keep let lets us them they their there here only every each when while before after during until into onto out up down off over once again was were been has have had me he she him her what which who how why where get got go goes going one way'.split(' ')));
const toks = s => (String(s).toLowerCase().replace(/don't|do not|can't|won't/g, ' ').match(/[a-z0-9_.\/-]{2,}/g) || [])
  .map(t => t.replace(/^\.\//, '').replace(/[.\/-]+$/, '')).filter(t => t.length > 1 && !STOP.has(t));
const words = s => String(s).trim().split(/\s+/).filter(Boolean).length;
// "never / don't" family; HARD ones are blocked on the first attempt, the rest are reminded once
const NEG = /\b(don'?t|do not|never|must not|mustn'?t|shouldn'?t|should not|stop|avoid|no more|leave\b.*\balone|not allowed|off[- ]?limits|frozen|read[- ]only|hands off|forbidden|prohibited)\b/i;
const HARD = /\b(don'?t|do not|never|must not|mustn'?t|not allowed|off[- ]?limits|frozen|read[- ]only|hands off|forbidden|prohibited|leave\b.*\balone)\b/i;
// rules about not changing a place (as opposed to what to write there)
const ACCESS = /\b(touch|touching|edit|editing|modify|modifying|change|changing|write|writing|delete|deleting|remove|removing|rename|move|leave\b.*\balone|frozen|off[- ]?limits|read[- ]only|hands off)\b/i;
const TRIGGER = new RegExp("\\b(from now on|going forward|from here on|we agreed|we('| a)re agreed|agreed|we decided|decided to|let'?s (?:always|never|use|go with|stick|keep)|we('ll| will) (?:use|always|never|stick|keep)|stick (?:to|with)|always|never|don'?t|do not|must not|mustn'?t|shouldn'?t|should not|make sure (?:to|you|we)|stop \\w+ing|leave\\b.*\\balone|no more|off[- ]?limits|(?:is|are) frozen|read[- ]only|hands off|remember (?:that|to)|actually|the rule is|" +
  // "we prefer tabs", "prefer yarn over npm" (but not a one-time pick like "I prefer the second draft")
  "we prefer|always prefer|prefer\\b[^.]{1,40}\\b(?:over|to|rather than|instead of)|" +
  // design decisions: "English should be the default", "X should always / never / only ...", "should be done in the same transaction"
  "(?<!\\bi\\s)should (?:always|never|only|stay|remain|default|be the default|be done (?:in|via|with|through|by)|go (?:in|into|through)|live in|use|be kept|be tracked|be separate)|(?<!\\b(?:i|it|that|this|which|there)\\s)should be (?:the|a|an|in|on|under|named|called|selected)\\b|" +
  // data-model decisions: "the primary key should be OrderId", "the default should be X"
  "(?:primary key|foreign key|key|id|default|column|field|table|type|name)s? (?:should|must) (?:be|stay|use)\\b|" +
  // spec-style rules: 'If Status = "Draft": show only DueDate', 'Wholesale requires TaxId only',
  // 'Ensure the notes are removed when an Order is deleted'
  "^if\\b[^:,]{3,60}[:,]\\s*(?:always\\s+|only\\s+)?(?:show|hide|store|save|use|insert|update|require|set|add|skip|call|run|send|validate)\\b|" +
  "(?:requires?|stores?|accepts?|allows?) [^.]{1,60}\\bonly\\b|^(?:ensure|make sure)\\b[^.]*\\b(?:when|whenever|every time|on (?:add|edit|save|delete|update))\\b|" +
  // check with me first: "tell me the cost before you submit", "wait for my go-ahead", "only when I say so"
  "(?:tell|ask|show|check with|confirm with|notify) me\\b[^.]{0,60}\\bbefore (?:you|we|submitting|deploying|committing|pushing|publishing|spending)|(?:wait for|without) my (?:explicit )?(?:go-ahead|ok|okay|approval|confirmation|permission)|only when i (?:say|ask|tell)|unless i (?:say|ask|tell)|until i say so|" +
  // keep something as it is: "keep the error codes the same", "keep separate texts for each language", "no changes to that"
  "(?:use|show|keep) only|only (?:use|show)\\b|keep (?:\\w+ ){0,4}(?:consistent|the same|separate|unchanged|as (?:it|they) (?:is|are)|in sync)|keep separate|no changes (?:on|to) (?:that|this|it|them)|" +
  "^(?:before|after|when|whenever|while|once)\\b[^,]{3,40},\\s*(?:always\\s+|please\\s+)?(?:run|use|add|check|update|make|write|keep|ask|test|lint|format|bump|tag|rebuild|regenerate|notify|stop|tell|wait|show|let me know|ping)|" +
  // follow what the codebase already does: "look for how it's done in other forms", "use the modal that already exists in the app"
  "look (?:for|at) how|(?:as|like) (?:in|it'?s done in|is done in) (?:the )?(?:other|rest of)|other (?:\\w+ ){0,3}(?:in|of) the (?:solution|app|project|codebase|code)|" +
  "(?:existing|same|similar) (?:\\w+ )?(?:patterns?|implementations?|code|components?)|already (?:implemented|existing|exists?)|in the rest of the (?:solution|app|project|code)|" +
  // limits and fixed wording: "max 3500 chars", "must be ...", "only final results", "X is only for logging", "should say Last Modified"
  "max(?:imum)? \\d+|must (?:be|use|have|include|always|stay)|only (?:the )?final|only (?:on|when|if|for) |is only (?:for|used)|" +
  "(?<!\\b(?:i|it|that|this|which|there)\\s)should (?:say|come from|work|show|look|be \\w+ed\\b|be (?:bold|visible|hidden|mandatory|required|optional|readonly|read-only))|" +
  // show me / check before acting: "show me the text before saving", "take a look at both before choosing"
  "before (?:you |we )?(?:saving|clicking|committing|pushing|choosing|coming|publishing|deploying|merging|submitting|creating|coding|changing|starting|sending|posting|approving|running|releasing|uploading|deleting)\\b|" +
  "(?:^|, )if\\b[^.]{3,80}\\bthen\\b|(?:use|do) (?:that|this|those|it) instead|^instead of\\b|^(?:yes|no) to\\b|^ensure\\b|" +
  "^remember\\b|\\bremember(?=[,:])|remember (?:we|do|our|the|always)|in (?:the )?future\\b|touch nothing|" +
  // preferences: "I don't want multiple ways to do the same", "I don't like those comments"
  "i (?:don'?t|dont|do not) (?:want|like)\\b|" +
  // asking for it to be remembered: "add this into the skill", "keep a note on the skills", "update the skill so ..."
  "(?:add|put|save|write|keep) (?:this|that|it|a note)\\b[^.]{0,30}\\b(?:skills?|rules?|claude\\.md|memory|notes?|mds?)\\b|update the (?:\\w+ )?skills?\\b|" +
  "until\\b.*\\b(?:merged|released|shipped|landed|done|finished|fixed|launch\\w*|over|out|live|\\d{4}-\\d{2}-\\d{2}))\\b", 'i');
const IMPERATIVE_ALT = /^(?:please\s+)?(?:use|run|prefer|call)\s+`?[\w.@\/-]+`?(?:\s+[\w.@\/-]+)?\s*,?\s+(?:not|instead of|rather than|over)\s+`?[\w.@\/-]+/i;
// sounds like a rule but is not: feelings, facts, a single action
const NOISE = /\b(don'?t worry|never ?mind|no worries|don'?t bother|do not hesitate|this time|just this once|for this (?:one|change|task|pr|commit|file)|i (?:don'?t|dont|do not) (?:have|need|know|think|mean|understand|see|get|remember|care)|you don'?t (?:have|need) to|don'?t (?:know|think|mean|understand)|didn'?t|did not|haven'?t|false alarm|just do (?:it|what)|try again|more instructions)\b|^i (?:did|just|tested|have just|already did)\b|^(?:so |just |please )?(?:don'?t|dont|do not)\s+(?:\w+\s+)?(?:it|anything|that|this|them)(?:\s+up)?\s*[.!]*$/i;
// a real instruction, but only for now: Claude sees it in the chat, so it is not stored as a rule
const ONE_OFF = /\b(yet|for now|right now|for the moment|this turn|in this (?:answer|reply|response)|just (?:answer|tell|show|confirm|explain|give|reply)|answer my questions?|give me your (?:opinion|insight|thoughts))\b/i;
// the user repeating themselves: whatever rule this is about was broken, so it gets enforced from now on
const STRIP_REPEAT = /^(?:(?:no|nope|again)[,!.]\s*)?(?:as (?:always|before)|i (?:already |just )?(?:told|said|asked)(?: you)?|i'?ve (?:already )?(?:told|said|asked)(?: you)?|(?:like|as) i said|again)\b[,:;!.\s-]*/i;
const REPEAT = /\b(i (?:already |just )?(?:told|said|asked)(?: you)?|i'?ve (?:already )?(?:told|said|asked)|already (?:told|said)|how many times|again with|for the (?:last|second|third|\w+) time|you did it again|not again|(?:like|as) i said|as (?:always|before)|stating the obvious|keep (?:telling|saying|repeating)|(?:have|need) (?:for me )?to (?:tell|say|repeat)|never again)\b/i;
const CLOSE_WORDS = new Set('merged released shipped landed done finished over complete completed live out launched deployed fixed'.split(' '));
const CLOSE = /\b(is|are|has been|have been|got|was|were)\s+(now\s+)?(merged|released|shipped|landed|done|finished|over|complete|completed|live|out|launched|deployed|fixed)\b|\b(merged|shipped|landed|launched|deployed)\b.*\b(now|today|yesterday)\b/i;
const LIFT = /\b(no longer (?:frozen|off[- ]limits|forbidden|banned|restricted|locked|needed|required|necessary|relevant|true|the case|applies|in effect|a rule)|unfrozen|(?:is|are|has been|have been) lifted|(?:can|may) (?:\w+ ){0,6}again|you can now|we can now|feel free to|it'?s (?:fine|ok(?:ay)?|safe) (?:now )?to|(?:is|are) (?:allowed|ok(?:ay)?|fine) (?:now|again)|(?:freeze|restriction|ban|rule) is (?:over|off|lifted))\b/i;
const LIFT_WORDS = new Set('longer frozen unfrozen lifted again now feel free fine okay ok safe allowed can may edit touch change use'.split(' '));
const GENERIC = new Set('branch pr pull request feature work changes change big the'.split(' '));

function globRe(g) {
  const s = g.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\/\*\*$/, '\u0001').replace(/\*\*\//g, '\u0000').replace(/\*\*/g, '\u0002').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]').replace(/\u0000/g, '(?:.*/)?').replace(/\u0001/g, '(?:/.*)?').replace(/\u0002/g, '.*');
  return new RegExp('^' + s + '$');
}
function baseDir(g) { const i = g.search(/[*?]/); const pre = i < 0 ? path.posix.dirname(g) : g.slice(0, i); return (i < 0 ? pre : pre.replace(/[^/]*$/, '')).replace(/^\.$/, '').replace(/\/$/, ''); }
const scopes = e => (e['applies-to'] || '*').split(',').map(s => s.trim()).filter(Boolean);
const isGlobal = e => scopes(e).some(s => s === '*' || s === '**' || s === '**/*');
const pathScopes = e => scopes(e).filter(s => !s.startsWith('task:') && s !== '*');
function matchesPath(e, relPath) { return pathScopes(e).some(s => globRe(s).test(relPath)); }
function matchesCwd(e, relCwd) { return isGlobal(e) || pathScopes(e).some(s => { const b = baseDir(s); return b && (relCwd === b || relCwd.startsWith(b + '/')); }); }
const matchesTask = (e, text) => scopes(e).some(s => s.startsWith('task:') && s.slice(5).split('|').some(w => w && new RegExp('\\b' + esc(w), 'i').test(text)));
// the folder or file names a scoped rule is about ("legacy", "package-lock.json")
const scopeNames = e => pathScopes(e).map(s => { const b = baseDir(s); return b ? path.posix.basename(b) : (/[*?]/.test(s) ? '' : path.posix.basename(s)); }).filter(x => x && x.length > 2).map(x => x.toLowerCase());
const mentionsScope = (e, text) => !isGlobal(e) && scopeNames(e).some(n => new RegExp('(^|[^\\w.-])' + esc(n) + '($|[^\\w-])', 'i').test(text));

// ---------- dates / expiry ----------
const MONTHS = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
const DAYS = 'sunday monday tuesday wednesday thursday friday saturday'.split(' ');
const NUM = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };
function ymd(y, mo, d) { return new Date(Date.UTC(y, mo, d)).toISOString().slice(0, 10); }
function dateIn(s) {
  let m; const now = new Date(), y0 = now.getUTCFullYear();
  if ((m = /\b(\d{4}-\d{2}-\d{2})\b/.exec(s))) return m[1];
  const MON = '(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?';
  const fix = (mo, d, y) => { let r = ymd(y || y0, mo, d); if (!y && r < today()) r = ymd(y0 + 1, mo, d); return r; };
  if ((m = new RegExp('\\b' + MON + '\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?:,?\\s+(\\d{4}))?', 'i').exec(s))) return fix(MONTHS.indexOf(m[1].toLowerCase()), +m[2], m[3] && +m[3]);
  if ((m = new RegExp('\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?' + MON + '(?:,?\\s+(\\d{4}))?', 'i').exec(s))) return fix(MONTHS.indexOf(m[2].toLowerCase()), +m[1], m[3] && +m[3]);
  if ((m = /\b(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/i.exec(s))) return today(((DAYS.indexOf(m[1].toLowerCase()) - now.getUTCDay() + 7) % 7) || 7);
  if (/\btomorrow\b/i.test(s)) return today(1);
  if (/\bnext week\b/i.test(s)) return today(((8 - now.getUTCDay()) % 7) || 7);
  if (/\b(?:end of (?:the )?month|next month)\b/i.test(s)) return ymd(y0, now.getUTCMonth() + 1, 1);
  return '';
}
function expiresFrom(root, s) {
  let m, d;
  if (/\b(?:for today|today only|just today|for the rest of (?:the )?day)\b/i.test(s)) return { expires: 'date: ' + today(1) };
  if ((m = /\bfor (?:the )?(?:next|coming) (\d+|a|an|one|two|three|four|five|six) (day|week|month)s?\b/i.exec(s))) return { expires: 'date: ' + today((NUM[m[1].toLowerCase()] || +m[1]) * { day: 1, week: 7, month: 30 }[m[2].toLowerCase()]) };
  if (/\b(?:for|during|just) this week\b|\bthis week only\b/i.test(s)) return { expires: 'date: ' + today(((8 - new Date().getUTCDay()) % 7) || 7) };
  const u = /\buntil\s+([^,;]+)/i.exec(s); if (!u) return { expires: '' };
  if ((d = dateIn(u[1]))) return { expires: 'date: ' + d };
  if ((m = /^(.+?)\s+(?:is|are|has been|have been|gets|get|was|were)?\s*(merged|released|shipped|landed|done|finished|fixed|deployed|launched|live|out|over|complete|completed)\b/i.exec(u[1]))) {
    if (m[2].toLowerCase() === 'merged') return { expires: 'merged: ' + oneLine(m[1], 60), base: git(root, ['rev-parse', 'HEAD']).trim() };
    return { expires: 'event: ' + m[2].toLowerCase() + ' ' + oneLine(m[1], 60) };
  }
  return { expires: 'event: ' + oneLine(u[1].replace(/[.!]+$/, ''), 60) };
}
const condToks = c => toks(String(c).replace(/^\w+:\s*/, '')).filter(x => x.length > 1 && !CLOSE_WORDS.has(x) && !GENERIC.has(x));
function expired(root, e) {
  const c = e['expires-when']; if (!c) return false;
  let m;
  if ((m = /^date:\s*(\d{4}-\d{2}-\d{2})/.exec(c))) return today() >= m[1];
  if ((m = /^file-exists:\s*(.+)/.exec(c))) return exists(root, m[1].trim());
  if ((m = /^file-missing:\s*(.+)/.exec(c))) return !exists(root, m[1].trim());
  if ((m = /^merged:\s*(.+)/.exec(c))) {
    const t = condToks(m[1]); if (!t.length) return false;
    const base = /^[0-9a-f]{7,40}$/.test(e.base || '') && gitOk(root, ['cat-file', '-e', e.base]) ? e.base : '';
    if (t.length === 1) { // a branch with that name, with work of its own, now inside HEAD
      const cur = currentBranch(root);
      const b = git(root, ['for-each-ref', '--format=%(refname:short)', 'refs/heads']).split('\n').map(x => x.trim()).filter(Boolean)
        .find(h => h.toLowerCase() === t[0] || h.toLowerCase().endsWith('/' + t[0]));
      if (b && b !== cur && !/^(main|master|develop|trunk)$/.test(b) && gitOk(root, ['merge-base', '--is-ancestor', b, 'HEAD'])) {
        const hadWork = base ? !gitOk(root, ['merge-base', '--is-ancestor', b, base]) : git(root, ['rev-parse', b]).trim() !== git(root, ['rev-parse', 'HEAD']).trim();
        if (hadWork) return true;
      }
    }
    const log = git(root, ['log', ...(base ? [base + '..HEAD'] : ['-n', '300']), '--format=%s']).toLowerCase().split('\n');
    return log.some(s => /(merge|\(#\d+\)|#\d+)/.test(s) && t.every(x => s.includes(x)));
  }
  return false;
}

// ---------- refs: what a rule names, so we notice when the code moves ----------
function refsOf(e) { return (e.refs || '').split(',').map(s => s.trim()).filter(Boolean); }
function scripts(root) { try { return JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).scripts || {}; } catch (x) { return null; } }
function refMissing(root, r) {
  let m;
  if ((m = /^npm:(.+)/.exec(r))) { const sc = scripts(root); return !sc || !sc[m[1]]; }
  return !exists(root, r);
}
const PATH_RE = /(?:^|[\s`'"(])((?:\.{1,2}\/)?[\w.*-]+(?:\/[\w.*-]+)+\/?|\*\*?\/?[\w.*-]*\.\w+|\*\.[\w]+|[\w-]+\.(?:js|ts|tsx|jsx|mjs|cjs|py|rb|go|rs|json|ya?ml|sh|css|scss|html|sql|toml|md|lock|env|txt))(?=$|[\s`'"),.;:!?])/g;
function findRefs(root, text) {
  const refs = new Set(); let m; const re = new RegExp(PATH_RE.source, 'g');
  while ((m = re.exec(text))) { const p = m[1].replace(/^\.\//, '').replace(/\/$/, ''); if (!/[*]/.test(p) && exists(root, p)) refs.add(p); }
  const n = /\b(?:npm|pnpm|yarn|bun) (?:run )?([\w:-]+)/g, sc = scripts(root);
  while ((m = n.exec(text))) if (sc && sc[m[1]]) refs.add('npm:' + m[1]);
  return [...refs];
}
function listFiles(root) {
  let f = git(root, ['ls-files', '-co', '--exclude-standard']).split('\n').filter(Boolean);
  if (!f.length) (function walk(d, depth) { if (depth > 5 || f.length > 5000) return; let ents = []; try { ents = fs.readdirSync(path.join(root, d), { withFileTypes: true }); } catch (e) {}
    ents.forEach(x => { if (/^(node_modules|\.git|dist|build)$/.test(x.name)) return; const p = d ? d + '/' + x.name : x.name; if (x.isDirectory()) walk(p, depth + 1); else f.push(p); }); })('', 0);
  return f.filter(x => !x.startsWith('.claude/memory/'));
}
function findMoved(root, p) { // the one file or folder with the same name somewhere else
  const base = path.posix.basename(p); if (base.length < 3) return '';
  const cands = new Set();
  listFiles(root).forEach(f => { const parts = f.split('/'); parts.forEach((x, i) => { if (x === base) { const sub = parts.slice(0, i + 1).join('/'); if (sub !== p) cands.add(sub); } }); });
  return cands.size === 1 ? [...cands][0] : '';
}

// ---------- scope: where a rule applies ----------
const LOC_BEFORE = /\b(in|inside|under|within|into|touch|touching|edit|editing|modify|modifying|change|changing|write|writing|delete|deleting|remove|removing|rename|renaming|refactor|move|moving)\s+(?:the\s+|any\s+|all\s+)?(?:files?\s+(?:in|under)\s+)?$/i;
const STEM_SKIP = new Set('writing write adding add making make doing do working work touching touch editing edit creating create changing change updating update using use running run we you are is the a an any new on with in to our your it something stuff code some'.split(' '));
const stem = w => { w = w.toLowerCase().replace(/ies$/, 'y').replace(/(ing|ed|es|s)$/, ''); return /([b-df-hj-np-tv-z])\1$/.test(w) ? w.slice(0, -1) : w; };
function inferScope(root, ruleText) {
  const out = new Set(); let m; const re = new RegExp(PATH_RE.source, 'g');
  while ((m = re.exec(ruleText))) {
    const p = m[1].replace(/^\.\//, '');
    const start = m.index + m[0].indexOf(m[1]);
    const before = ruleText.slice(Math.max(0, start - 40), start), after = ruleText.slice(start + m[1].length, start + m[1].length + 20);
    const glob = /[*]/.test(p);
    if (!glob && !LOC_BEFORE.test(before) && !/^\s*(?:folder|directory|dir|files?|pages?|module|package)\b/i.test(after)) continue; // a path used as a tool, not a place
    if (glob) out.add(p.includes('/') ? p.replace(/\/$/, '') : '**/' + p);
    else if (p.endsWith('/') || (exists(root, p) && fs.statSync(path.resolve(root, p)).isDirectory()) || /^\s*(?:folder|directory|dir)\b/i.test(after)) out.add(p.replace(/\/$/, '') + '/**');
    else out.add(p);
  }
  if (!out.size) { // "the legacy folder" -> legacy/**, even before the folder exists
    const fm = /\b([A-Za-z0-9_.-]{2,40})\s+(?:folder|directory|dir)\b/i.exec(ruleText) || /\b(?:folder|directory|dir)\s+[`'"]?([A-Za-z0-9_./-]{2,40})/i.exec(ruleText);
    if (fm && !/^(the|this|that|a|an|new|old|whole|entire|same|my|our|your|any|every|each|root|project|current)$/i.test(fm[1])) out.add(fm[1].replace(/\/$/, '') + '/**');
  }
  if (!out.size) { // "in the checkout module" -> a folder named checkout
    const dirs = []; (function walk(d, depth) { if (depth > 3 || dirs.length > 1500) return;
      let ents = []; try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch (e) {}
      ents.forEach(x => { if (x.isDirectory() && !/^(node_modules|\.git|dist|build|\.claude)$/.test(x.name)) { const p = path.join(d, x.name); dirs.push(p); walk(p, depth + 1); } }); })(root, 0);
    const bad = new Set(['src', 'test', 'tests', 'lib', 'app', 'docs', 'spec', 'public', 'main', 'utils', 'common', 'scripts', 'tools', 'config']);
    let w; const re2 = /\b(?:in|inside|under|within)\s+(?:the\s+)?([a-z][a-z0-9_-]{2,})\b/gi;
    while ((w = re2.exec(ruleText))) { const n = w[1].toLowerCase(); if (bad.has(n)) continue; const hit = dirs.find(d => path.basename(d).toLowerCase() === n); if (hit) out.add(rel(root, hit) + '/**'); }
  }
  if (out.size) return [...out].slice(0, 3).join(', ');
  const t = /\b(?:when|while|before|during|whenever|after)\s+([\w\s'-]{3,60})/i.exec(ruleText);
  if (t) { const w = t[1].split(/\s+/).slice(0, 4).map(x => x.toLowerCase().replace(/'s$/, '')).find(x => x.length > 2 && !STEM_SKIP.has(x) && !STOP.has(x)); if (w && stem(w).length > 2) return 'task:' + stem(w); }
  return '*';
}
function refsFor(root, s, scope) {
  const r = new Set(findRefs(root, s));
  scope.split(',').map(x => x.trim()).forEach(x => { if (x.startsWith('task:') || x === '*') return; const b = /[*?]/.test(x) ? baseDir(x) : x; if (b && exists(root, b)) r.add(b); });
  return [...r].slice(0, 6).join(', ');
}

// ---------- reading a sentence: why, who, what is forbidden ----------
const WHY = /\b(because|since|so that|otherwise|as it|as they|as we|due to|given that|that way)\b/i;
const CLAUSE_VERB = /\b(is|are|was|were|'s|'re|has|have|had|will|would|can'?t|cannot|won'?t|breaks?|causes?|needs?|keeps?|makes?|gets?|takes?|uses?|relies?|depends?|costs?|adds?|skips?|runs?|expects?|hold|holds|rejects?|changed|knows?|broke|build|builds|break|fails?|failed|slows?|leaks?|exposes?)\b/i;
const REASON_START = /^(the|it|it'?s|they|they'?re|we|we'?re|our|other|this|that|these|those|people|users?|ci|everyone|everybody|nobody|prod|production|customers?|otherwise)\b/i;
const CLAUSE_SKIP = /^(until|unless|when|whenever|while|before|after|not|instead|and|or|but|then|so|use|run|if|except|even|only|including|e\.g|i\.e|like|for|in|on|at|with|without|always|never|please|just|also|which|where|i already)\b/i;
function splitWhy(s) {
  const clean = s.replace(/[.!]+$/, '');
  const m = WHY.exec(clean);
  if (m && m.index > 0) { const rule = clean.slice(0, m.index).replace(/[,;:\s—–-]+$/, ''); if (words(rule) >= 2) return { rule, why: clean.slice(m.index) }; }
  const parts = clean.split(/\s*(?:,|;|\s[—–-]\s)\s*/);
  if (parts.length >= 2) {
    const last = parts[parts.length - 1];
    const head = clean.slice(0, clean.lastIndexOf(last));
    // "nope, remove X from the table, the primary key should be OrderId": the last clause is the rule itself, not its reason
    const lastIsTheRule = TRIGGER.test(last) && !TRIGGER.test(head);
    if (words(last) >= 3 && (CLAUSE_VERB.test(last) || REASON_START.test(last)) && !CLAUSE_SKIP.test(last) && !lastIsTheRule) { const rule = head.replace(/[,;:\s—–-]+$/, ''); if (words(rule) >= 2) return { rule, why: last }; }
  }
  return { rule: clean, why: '' };
}
function whyFromNext(next) {
  if (!next || words(next) > 30 || /\?$/.test(next)) return '';
  if (/^(please|now|can you|could you|let'?s|go|fix|add|create|make|write|run|update|refactor|also|then|next|ok|okay|thanks|thank you|and|but)\b/i.test(next)) return '';
  return (WHY.test(next) || CLAUSE_VERB.test(next)) ? next.replace(/[.!]+$/, '') : '';
}
const NOT_NAMES = /^(I|We|You|They|He|She|It|The|This|That|Claude|Everyone|Nobody|Someone|Team|And|But|So|Also|Then|Now|Please|Actually|Always|Never)$/;
function whoOf(root, s) {
  const m = /\b([A-Z][a-z]+)\s+(?:said|says|wants|asked|decided|insists|prefers|requested|told us|agreed|thinks)\b/.exec(s) || /\b(?:per|according to)\s+([A-Z][a-z]+)\b/.exec(s);
  if (m && !NOT_NAMES.test(m[1])) return m[1] + ' (as reported by the user)';
  const g = oneLine(git(root, ['config', 'user.name']), 60);
  return g ? 'the user (' + g + ')' : 'the user';
}
const CODEISH = s => /[._(]|[a-z][A-Z]/.test(s);
function extractForbids(s) {
  let m;
  const alt = /\b(?:use|run|prefer|call|go with)\s+`?[\w.@\/-]+`?(?:\s[\w.\/-]+)?`?\s*,?\s+(?:not|instead of|rather than|over)\s+`?([\w.@\/-]+)`?/i.exec(s);
  if (alt && !/^(the|a|an|to|that|this|it|just|only)$/i.test(alt[1])) return oneLine(alt[1], 80);
  if (!NEG.test(s)) return '';
  if (/\bforce[- ]?push|\bpush(?:ing)?\s+(?:with\s+)?(?:--force|-f)\b/i.test(s)) { const t = /\b(?:to|on|onto)\s+(?:the\s+)?`?([\w.\/-]+)`?/i.exec(s.slice(s.search(/push/i))); return 'git:force-push' + (t && !/^(remote|origin|it|any|a)$/i.test(t[1]) ? ':' + t[1] : ''); }
  if ((m = /\bcommit(?:ting)?\s+(?:directly\s+|straight\s+)?(?:to|on|into)\s+(?:the\s+)?`?([\w.\/-]+)`?/i.exec(s)) && !/^(the|a|it|git)$/i.test(m[1])) return 'git:commit-on:' + m[1];
  if ((m = /\bpush(?:ing)?\s+(?:directly\s+|straight\s+)?(?:to|into)\s+(?:the\s+)?`?([\w.\/-]+)`?/i.exec(s))) return 'git:push-to:' + m[1];
  if ((m = /(?:^|\s)`?(--[a-z][\w-]+)`?/i.exec(s))) return m[1];
  if (/\b(?:skip|skipping|bypass|bypassing|disable)\s+(?:the\s+)?(?:git\s+|pre-?commit\s+)?hooks?\b/i.test(s)) return '--no-verify';
  const b = /`([^`]{2,80})`/.exec(s);
  if (b && /\b(run|use|call|execute|push|commit|delete|install|rm|force|import|add|leave|write)\b|^[\w./-]+ /i.test(s)) return oneLine(b[1], 80);
  m = /\b(?:don'?t|do not|never|avoid|stop)\s+(?:ever\s+)?(run(?:ning)?|use|using|call(?:ing)?|execute|executing|install(?:ing)?|import(?:ing)?|add(?:ing)?|leave|leaving|introduce|include|print(?:ing)?|log(?:ging)?)\s+(?:the\s+|any\s+)?([^,;!]+?)(?=\s+(?:because|since|until|unless|when|while|in|on|for|so|anywhere|again|here|it|they|we)\b|[,;!]|\.(?=\s|$)|$)/i.exec(s);
  if (!m) return '';
  const obj = m[2].replace(/^(?:a|an)\s+/i, '').replace(/\s+(?:package|library|lib|module|command|tool)$/i, '').trim();
  if (words(obj) > 3) return '';
  if (/^(add|adding|leave|leaving|introduce|include|print|printing|log|logging)$/i.test(m[1]) && !CODEISH(obj)) return '';
  return oneLine(obj, 80);
}

// ---------- relations between rules: duplicate or contradiction ----------
const ALTS = [['npm', 'pnpm', 'yarn', 'bun'], ['tabs', 'spaces'], ['single', 'double'], ['jest', 'vitest', 'mocha', 'ava', 'jasmine'], ['pip', 'poetry', 'uv', 'pipenv', 'conda'],
  ['moment', 'moment.js', 'date-fns', 'dayjs', 'luxon'], ['postgres', 'postgresql', 'mysql', 'sqlite', 'mongodb', 'mongo'], ['prettier', 'biome'], ['camelcase', 'snake_case', 'kebab-case', 'pascalcase'],
  ['javascript', 'typescript'], ['webpack', 'vite', 'esbuild', 'rollup', 'parcel'], ['axios', 'fetch', 'got', 'superagent'], ['rebase', 'merge'], ['unittest', 'pytest']];
const positivePart = rule => String(rule).split(/\b(?:not|instead of|rather than|never|don'?t|do not|over)\b/i)[0];
function altValues(rule) { const p = toks(positivePart(rule)); const res = {}; ALTS.forEach((g, i) => { const v = p.filter(t => g.includes(t)); if (v.length) res[i] = [...new Set(v)].sort().join(','); }); return res; }
function requiredTools(e) {
  if (e.kind === 'lesson') return [];
  const first = positivePart(e.rule);
  if (!first.trim() || (NEG.test(e.rule) && words(first) < 2 && !/\b(use|run|using|prefer)\b/i.test(first))) return [];
  const forb = toks(e.forbids || '');
  return toks(first).filter(t => !forb.includes(t));
}
function relation(a, b) { // a = new, b = old: 'conflict' | 'dup' | ''
  if (!((a['applies-to'] || '*') === (b['applies-to'] || '*') || isGlobal(a) || isGlobal(b))) return '';
  const na = NEG.test(a.rule), nb = NEG.test(b.rule);
  const va = altValues(a.rule), vb = altValues(b.rule);
  for (const k of Object.keys(va)) if (k in vb && !na && !nb && va[k] !== vb[k]) return 'conflict';
  const fa = toks(a.forbids || ''), fb = toks(b.forbids || ''), ra = requiredTools(a), rb = requiredTools(b);
  const same = fa.length && fa.join(' ') === fb.join(' ');
  if (!same && fb.length && ra.some(x => fb.includes(x))) return 'conflict';
  if (!same && fa.length && rb.some(x => fa.includes(x))) return 'conflict';
  const ta = toks(a.rule), tb = toks(b.rule), shared = ta.filter(x => tb.includes(x)).length;
  if (shared >= 2 && shared / Math.min(ta.length, tb.length) >= 0.6) return na !== nb ? 'conflict' : 'dup';
  if (same && na === nb && shared >= 1) return 'dup';
  return '';
}
// CLAUDE.md is the user's own instruction file: point at the exact line to replace instead of adding a contradicting one
const INSTRUCTION_FILES = ['CLAUDE.md', 'CLAUDE.local.md', '.claude/CLAUDE.md'];
function instructionLines(root) {
  const out = [];
  INSTRUCTION_FILES.forEach(f => { let txt; try { txt = fs.readFileSync(path.join(root, f), 'utf8'); } catch (e) { return; }
    let fence = false;
    txt.split('\n').forEach((l, i) => { if (/^\s*```/.test(l)) { fence = !fence; return; } if (fence || /^\s*(#|<!--)/.test(l)) return;
      const t = l.replace(/^\s*(?:[-*+]|\d+\.)\s+/, '').trim(); if (words(t) >= 3) out.push({ file: f, line: i + 1, text: t }); }); });
  return out;
}
function instructionNotes(root, e) {
  const notes = [];
  instructionLines(root).forEach(l => { if (notes.length >= 3) return;
    const r = relation(e, { rule: l.text, forbids: extractForbids(l.text), 'applies-to': '*' });
    if (r === 'conflict') notes.push(l.file + ':' + l.line + ' says "' + oneLine(l.text, 140) + '", which this contradicts. Replace that line with "' + e.rule + (e.why !== 'not stated' ? ' (' + e.why + ')' : '') + '" instead of adding a second one');
    else if (r === 'dup') notes.push('Already in ' + l.file + ':' + l.line + '; do not add it there again'); });
  return notes;
}

// ---------- capture (UserPromptSubmit) ----------
const sentencesOf = p => redact(String(p).replace(/```[\s\S]*?(?:```|$)/g, ' ').replace(/^\s*>.*$/gm, ' '))
  .split(/(?<=[.!?])\s+|\n+/).map(x => x.trim()).filter(Boolean);
function isRuleSentence(s) {
  const n = words(s);
  if (n < 3 || n > 60 || /\?$/.test(s) || NOISE.test(s) || ONE_OFF.test(s)) return false;
  if (!TRIGGER.test(s) && !IMPERATIVE_ALT.test(s)) return false;
  return toks(splitWhy(s.replace(STRIP_REPEAT, '')).rule).length > 0;
}
function capture(root, prompt, st) {
  const notes = [], asks = [];
  const sents = sentencesOf(prompt);
  let entries = load(root);
  // the user answering "why?" for the rule we just kept
  if (st && st.s.awaitWhy) {
    const p = oneLine(prompt, 300);
    if (!sents.some(isRuleSentence) && words(p) <= 40 && (/^(because|since|it'?s|its|they|we|the reason|otherwise|so that|as |that'?s|cause|to )/i.test(p) || /\bbecause\b/i.test(p))) {
      const e = entries.find(x => x._file === st.s.awaitWhy);
      if (e && (!e.why || e.why === 'not stated')) { e.why = oneLine(p.replace(/[.!]+$/, ''), 160); save(root, e); notes.push('Kept the reason for "' + e.rule + '": ' + e.why); }
    }
    delete st.s.awaitWhy;
  }
  for (let i = 0; i < sents.length; i++) {
    const s = sents[i];
    if (words(s) < 3 || /\?$/.test(s)) continue;
    // 1. "X is merged / done / out" closes rules that were waiting for it
    if (CLOSE.test(s) && !/\buntil\b/i.test(s)) {
      const st2 = new Set(toks(s));
      entries.forEach(e => { if (!e['expires-when'] || e._gone) return;
        const t = condToks(e['expires-when']);
        if (t.length && t.filter(x => st2.has(x)).length >= Math.ceil(t.length / 2)) { remove(root, e); e._gone = true; notes.push('Retired (its condition is met): ' + e.rule); } });
      entries = entries.filter(e => !e._gone);
    }
    // 2. "you can edit X again" / "X is no longer frozen" lifts a rule
    if (LIFT.test(s) && (!NEG.test(s) || /no longer|unfrozen|lifted/i.test(s))) {
      const st2 = new Set(toks(s).filter(x => !LIFT_WORDS.has(x))); let lifted = 0;
      entries.forEach(e => { if (e.kind === 'lesson' || e._gone) return;
        const keys = [...toks(e.forbids || ''), ...scopeNames(e)];
        const shared = toks(e.rule).filter(x => st2.has(x)).length;
        if (keys.some(k => st2.has(k)) || shared >= 2) { remove(root, e); e._gone = true; lifted++; notes.push('Lifted (the user said it no longer applies): ' + e.rule); } });
      entries = entries.filter(e => !e._gone);
      if (lifted) continue;
    }
    const rep = REPEAT.test(s);
    if (!isRuleSentence(s)) {
      // 3. "I already told you!" with no rule in it: the closest known rule was broken, enforce it from now on
      if (rep) {
        const st2 = new Set(toks(s));
        const hit = entries.filter(e => e.kind !== 'lesson' && !e._gone)
          .map(e => ({ e, n: toks(e.rule + ' ' + (e.forbids || '')).filter(x => st2.has(x)).length })).filter(x => x.n > 0)
          .sort((a, b) => b.n - a.n)[0];
        if (hit) { hit.e.broken = Number(hit.e.broken || 0) + 1; save(root, hit.e); notes.push('The user had to repeat this, so it is enforced from now on: ' + hit.e.rule); }
      }
      continue;
    }
    const sp = splitWhy(s.replace(STRIP_REPEAT, '').replace(/[,;\s-]*\b(?:i (?:already |just )?(?:said|told you)(?: it| that| so| this)?|as i said|like i said|again)[.!]*$/i, '').replace(/^./, c => c.toUpperCase()));
    let why = sp.why;
    if (!why && sents[i + 1] && !isRuleSentence(sents[i + 1])) why = whyFromNext(sents[i + 1]);
    const ex = expiresFrom(root, s);
    const scope = inferScope(root, sp.rule);
    const e = { kind: 'rule', rule: oneLine(sp.rule), why: why ? oneLine(why, 160) : 'not stated', who: whoOf(root, s), when: today(), source: 'said by the user in a prompt',
      'applies-to': scope, 'expires-when': ex.expires, base: ex.base || '', status: 'active', forbids: extractForbids(s), refs: refsFor(root, s, scope), broken: rep ? 1 : 0 };
    if (rep) notes.push('The user says this was said before, so it is enforced from now on.');
    let known = false;
    for (const o of entries) {
      if (o.kind === 'lesson' || o._gone) continue;
      const r = relation(e, o); if (!r) continue;
      if (r === 'conflict') notes.push('Replaced the older rule it contradicts: "' + o.rule + '"');
      else { known = true; notes.push('Already known (said twice, so from now on it is enforced): ' + o.rule);
        e.broken = Math.max(Number(e.broken), Number(o.broken || 0)) + 1; if (e.why === 'not stated' && o.why) e.why = o.why;
        if (/as reported/.test(o.who || '')) e.who = o.who; e.source = 'said by the user again (first on ' + (o.when || '?') + ')'; }
      remove(root, o); o._gone = true;
    }
    if (!known) notes.push('Remembered: ' + e.rule + (e['applies-to'] !== '*' ? ' [applies to ' + e['applies-to'] + ']' : '') + (e['expires-when'] ? ' [until ' + e['expires-when'].replace(/^\w+:\s*/, '') + ']' : ''));
    instructionNotes(root, e).forEach(x => notes.push(x));
    save(root, e);
    if (e.why === 'not stated') asks.push(e);
    entries = entries.filter(x => !x._gone); entries.push(e);
  }
  prune(root);
  return { notes, asks };
}
function prune(root) {
  const all = load(root);
  const lessons = all.filter(e => e.kind === 'lesson').sort((a, b) => (a.when < b.when ? -1 : 1));
  while (lessons.length > MAX_LESSONS) remove(root, lessons.shift());
  const rest = all.filter(e => e.kind !== 'lesson').sort((a, b) => (Number(a.broken || 0) - Number(b.broken || 0)) || (a.when < b.when ? -1 : 1));
  while (rest.length + Math.min(lessons.length, MAX_LESSONS) > MAX_ENTRIES && rest.length) remove(root, rest.shift());
}

// ---------- hooks ----------
const reply = (event, extra) => process.stdout.write(JSON.stringify({ hookSpecificOutput: Object.assign({ hookEventName: event }, extra) }));
const until = e => e['expires-when'] ? '; until ' + e['expires-when'].replace(/^merged:\s*(.*)/, '$1 is merged').replace(/^\w+:\s*/, '') : '';
const fmt = e => '- ' + e.rule + (e.how ? ' How: ' + e.how : '') + (e.note ? ' Note: ' + e.note : '') +
  (e.why && e.why !== 'not stated' ? ' (why: ' + e.why.replace(/^(because|since)\s+/i, '') + ')' : '') +
  ' [' + (e.who || '?') + ', ' + (e.when || '?') + (isGlobal(e) ? '' : '; applies to ' + e['applies-to']) + until(e) + ']';
function sessionState(root) {
  const id = crypto.createHash('sha1').update(String(root) + '|' + String(input.session_id || 'x')).digest('hex').slice(0, 16);
  const f = path.join(os.tmpdir(), 'nsit-' + id + '.json'); let s = {};
  try { s = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) {}
  return { s, done: () => { try { fs.writeFileSync(f, JSON.stringify(s)); } catch (e) {} } };
}
function sweep(root) { // drop expired, follow moved code, mark stale / revive
  const out = { dropped: [], stale: [], moved: [], live: [] };
  for (const e of load(root)) {
    if (expired(root, e)) { remove(root, e); out.dropped.push(e.rule); continue; }
    let changed = false;
    const missing = refsOf(e).filter(r => refMissing(root, r)).filter(r => {
      if (r.startsWith('npm:')) return true;
      const nw = findMoved(root, r); if (!nw) return true;
      e.rule = e.rule.split(r).join(nw);
      e.refs = refsOf(e).map(x => (x === r ? nw : x)).join(', ');
      e['applies-to'] = scopes(e).map(x => (x === r ? nw : x.split(r + '/').join(nw + '/'))).join(', ');
      e.note = oneLine(((e.note || '') + ' Moved: ' + r + ' -> ' + nw + ' (' + today() + ').').trim(), 300);
      out.moved.push(r + ' -> ' + nw + ': ' + e.rule); changed = true; return false;
    });
    const st = missing.length ? 'stale' : 'active';
    if (e.status !== st) { e.status = st; changed = true; }
    if (changed) save(root, e);
    if (st === 'stale') { e._missing = missing; out.stale.push(e); } else out.live.push(e);
  }
  return out;
}
function claudeMdStale(root) {
  const res = [];
  INSTRUCTION_FILES.forEach(f => { let txt; try { txt = fs.readFileSync(path.join(root, f), 'utf8'); } catch (e) { return; }
    txt.split('\n').forEach((line, i) => { if (/^<!--|work[- ]log/i.test(line)) return; const re = /`((?:\.{0,2}\/)?[\w.-]+(?:\/[\w.-]+)+\/?)`/g; let m;
      while ((m = re.exec(line))) { const p = m[1].replace(/^\.\//, '').replace(/\/$/, ''); if (!/^(https?:|~)/.test(p) && !exists(root, p) && res.length < 5) { const nw = findMoved(root, p); res.push(f + ':' + (i + 1) + ' `' + p + '`' + (nw ? ' (now at `' + nw + '`?)' : ' (gone)')); } } }); });
  return res;
}
function sessionStart() {
  const root = projectRoot(input.cwd || process.cwd()); const relCwd = rel(root, input.cwd || root);
  const r = sweep(root);
  const here = r.live.filter(e => matchesCwd(e, relCwd === '.' ? '' : relCwd)).sort((a, b) => Number(b.broken || 0) - Number(a.broken || 0)).slice(0, MAX_INJECT);
  const rules = here.filter(e => e.kind !== 'lesson'), lessons = here.filter(e => e.kind === 'lesson');
  const parts = [];
  if (rules.length) parts.push('Project rules agreed earlier (from .claude/memory, keep following them):\n' + rules.map(fmt).join('\n'));
  if (lessons.length) parts.push('How this project really works (learned from past failures):\n' + lessons.map(fmt).join('\n'));
  if (r.moved.length) parts.push('Code moved, so these rules were updated to the new paths:\n' + r.moved.map(x => '- ' + x).join('\n'));
  if (r.stale.length) parts.push('Possibly STALE (they name things that no longer exist; do not rely on them, ask whether to update or remove):\n' + r.stale.map(e => '- ' + e.rule + ' [missing: ' + e._missing.join(', ') + '; .claude/memory/' + e._file + ']').join('\n'));
  const cm = claudeMdStale(root);
  if (cm.length) parts.push('CLAUDE.md mentions paths that no longer exist: ' + cm.join(', ') + '. Suggest fixing those lines.');
  if (r.dropped.length) parts.push('Expired and dropped (their condition is met): ' + r.dropped.join(' | '));
  if (parts.length) reply('SessionStart', { additionalContext: parts.join('\n\n') });
}
function prompt() {
  const root = projectRoot(input.cwd || process.cwd());
  const p = String(input.prompt || '');
  const st = sessionState(root);
  const { notes, asks } = capture(root, p, st);
  const live = load(root).filter(e => e.kind !== 'lesson' && e.status !== 'stale' && !notes.some(n => n.includes(e.rule)));
  const task = live.filter(e => matchesTask(e, p) || mentionsScope(e, p)).filter(e => !expired(root, e)).slice(0, 5);
  const parts = [];
  if (notes.length) parts.push('Memory updated (.claude/memory): ' + notes.join('; ') + '. Mention briefly what you noted.');
  if (asks.length) { st.s.awaitWhy = asks[asks.length - 1]._file; parts.push('No reason was given for "' + asks[asks.length - 1].rule + '". If it fits, ask the user in one short line why, so the reason is kept with the rule.'); }
  if (task.length) parts.push('Rules for this task:\n' + task.map(fmt).join('\n'));
  st.done();
  if (parts.length) reply('UserPromptSubmit', { additionalContext: parts.join('\n') });
}
const norm = s => String(s).replace(/\s+/g, ' ').trim().toLowerCase();
function cmdMatches(cmd, forbid) {
  const c = norm(cmd), f = norm(forbid); if (!f) return false;
  let i = c.indexOf(f);
  while (i >= 0) { if (!/[\w-]/.test(c[i - 1] || ' ') && !/[\w-]/.test(c[i + f.length] || ' ')) return true; i = c.indexOf(f, i + 1); }
  return false;
}
const segments = cmd => String(cmd || '').split(/&&|\|\||;|\|/).map(x => x.trim()).filter(Boolean);
function gitIntent(root, cmd, kind, branch) {
  return segments(cmd).some(seg => {
    const w = seg.split(/\s+/); const gi = w.indexOf('git'); if (gi < 0) return false;
    let j = gi + 1; while (w[j] && w[j].startsWith('-')) j += (/^-(C|c)$/.test(w[j]) ? 2 : 1);
    const sub = w[j], args = w.slice(j + 1), pos = args.filter(a => !a.startsWith('-'));
    if (kind === 'commit-on') return sub === 'commit' && currentBranch(root) === branch;
    if (sub !== 'push') return false;
    const refs = pos.slice(1).map(x => x.replace(/^\+/, '').split(':').pop());
    const target = !branch || (refs.length ? refs.includes(branch) : currentBranch(root) === branch);
    if (kind === 'push-to') return target;
    const force = args.some(a => /^(--force|-f|--force-with-lease(=.*)?|--force-if-includes)$/.test(a)) || pos.slice(1).some(x => x.startsWith('+') && (!branch || x.replace(/^\+/, '').split(':').pop() === branch));
    return force && target;
  });
}
function cmdMatchesForbid(root, cmd, f) {
  const m = /^git:(force-push|push-to|commit-on)(?::(.+))?$/.exec(f);
  return m ? gitIntent(root, cmd, m[1], m[2]) : cmdMatches(cmd, f);
}
const CODE_EXT = /\.(js|jsx|ts|tsx|mjs|cjs|py|rb|go|rs|java|kt|php|cs|swift|vue|svelte)$/i;
function contentUses(fpath, content, forbid) {
  if (!content || !CODE_EXT.test(fpath) || /^git:|^--/.test(forbid)) return false;
  const f = norm(forbid).replace(/^`|`$/g, '');
  if (f === 'any' && /\.tsx?$/.test(fpath)) return /:\s*any\b|<any>|\bas any\b/.test(content);
  if (/\s/.test(f)) return /[().]/.test(f) && content.toLowerCase().includes(f);
  const b = esc(f.replace(/\.(js|ts|py)$/, ''));
  return new RegExp("(?:from\\s*['\"]|require\\(\\s*['\"]|import\\s*\\(?\\s*['\"]|^\\s*(?:from|import)\\s+)" + b + "(?:['\"/]|\\s|$)|\\b" + b + "\\s*[.(]", 'im').test(content);
}
const READONLY = /^\s*(ls|cat|head|tail|grep|rg|find|wc|stat|less|more|tree|diff|file|du|pwd|echo\s+[^>]*$|git\s+(status|diff|log|show|branch|blame))\b/;
function cmdTouchesScope(root, cmd, e) {
  return segments(cmd).some(seg => {
    if (READONLY.test(seg) && !/>/.test(seg)) return false;
    return seg.split(/[\s<>"'=()]+/).filter(Boolean).some(t => {
      if (t.startsWith('-')) return false;
      const p = rel(root, t); if (!p || p.startsWith('..')) return false;
      return matchesPath(e, p) || matchesPath(e, p.replace(/\/$/, '') + '/x');
    });
  });
}
function deny(text) { reply('PreToolUse', { permissionDecision: 'deny', permissionDecisionReason: text }); }
function preTool() {
  const root = projectRoot(input.cwd || process.cwd());
  const ti = input.tool_input || {}, tool = input.tool_name;
  const all = load(root).filter(e => e.status !== 'stale' && !expired(root, e));
  const rules = all.filter(e => e.kind !== 'lesson');
  const isCmd = tool === 'Bash', cmd = String(ti.command || '');
  const fileArg = ti.file_path || ti.notebook_path || '';
  const fpath = fileArg ? rel(root, fileArg) : '';
  const content = [ti.content, ti.new_string, ti.new_source].concat(Array.isArray(ti.edits) ? ti.edits.map(x => x && x.new_string) : []).filter(Boolean).join('\n');
  const hits = rules.filter(e => {
    const access = NEG.test(e.rule) && ACCESS.test(e.rule) && pathScopes(e).length > 0 && !isGlobal(e);
    if (isCmd) return (e.forbids && cmdMatchesForbid(root, cmd, e.forbids)) || (access && HARD.test(e.rule) && cmdTouchesScope(root, cmd, e));
    if (!fpath) return false;
    if (access && matchesPath(e, fpath)) return true;
    return (isGlobal(e) || matchesPath(e, fpath)) && !!e.forbids && contentUses(fpath, content, e.forbids);
  });
  const st = sessionState(root); const remind = [];
  for (const e of hits) {
    const hard = HARD.test(e.rule), again = Number(e.broken || 0) >= 1;
    if (hard || again) {
      deny('Blocked by project memory: "' + e.rule + '".' + (e.why && e.why !== 'not stated' ? ' Why: ' + e.why + '.' : '') + ' Agreed by ' + e.who + ' on ' + e.when + (again ? '; it was already broken or repeated before.' : '.') +
        ' Do something else that respects it. If the rule no longer holds, ask the user, then delete .claude/memory/' + e._file + '.');
      return;
    }
    e.broken = 1; save(root, e); remind.push(e);
  }
  if (isCmd) {
    const k = keyOf(cmd), t = toolOf(cmd);
    for (const l of all.filter(e => e.kind === 'lesson')) {
      const same = l.key === k || (!t.wrapper && l.key === 'notfound ' + String(t.tool).toLowerCase());
      if (!same) continue;
      if (l.works && norm(l.works) !== norm(cmd)) { deny('This failed in this project before: ' + l.rule + ' Run `' + l.works + '` instead. If it should work now, ask the user, then delete .claude/memory/' + l._file + '.'); return; }
      if (!st.s['l:' + l._file]) { st.s['l:' + l._file] = 1; remind.push(l); }
    }
    rules.filter(e => !isGlobal(e) && matchesTask(e, cmd) && !st.s['t:' + e._file] && !remind.includes(e)).forEach(e => { st.s['t:' + e._file] = 1; remind.push(e); });
  }
  // scoped rules surface the first time a matching file is touched
  if (fpath) rules.filter(e => !isGlobal(e) && matchesPath(e, fpath) && !remind.includes(e) && !st.s[e._file]).forEach(e => { st.s[e._file] = 1; remind.push(e); });
  st.done();
  if (remind.length) reply('PreToolUse', { additionalContext: 'Project memory for this action; follow it:\n' + remind.map(fmt).join('\n') });
}
const keyOf = cmd => norm(redact(cmd)).split(' ').slice(0, 3).join(' ');
const lessonKey = e => e.key || e.forbids;
// "pnpm install" -> {tool:'pnpm', wrapper:''}; "corepack pnpm install" -> {tool:'pnpm', wrapper:'corepack pnpm'}; "./node_modules/.bin/pnpm i" -> wrapper './node_modules/.bin/pnpm'
function toolOf(cmd) {
  const w = String(cmd).replace(/^\s*(?:(?:sudo|env|time|exec)\s+|[A-Za-z_]\w*=\S*\s+)*/, '').split(/\s+/).filter(Boolean);
  if (!w.length) return { tool: '', wrapper: '' };
  if (/^(?:corepack|npx|pnpx|bunx)$/.test(w[0]) && w[1]) { const t = w[1].replace(/@.*$/, ''); return { tool: path.basename(t), wrapper: w[0] + ' ' + w[1] }; }
  if (/\//.test(w[0])) return { tool: path.basename(w[0]), wrapper: w[0] };
  return { tool: w[0], wrapper: '' };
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
  const lines = redact(errRaw).split('\n').map(l => l.trim()).filter(l => l && !/^exit code \d*$/i.test(l));
  if (!lines.length && /^(grep|rg|diff|test|\[|cmp|which|command|git diff|ls)\b/.test(cmd)) return;
  const pick = lines.find(l => /error|not found|no such|missing|cannot|denied|fail|unknown|invalid/i.test(l)) || lines[0] || 'exited with an error';
  const { tool, wrapper } = toolOf(cmd);
  const missing = !wrapper && tool && NOTFOUND.test(errRaw) && new RegExp('\\b' + tool.replace(/[^\w-]/g, '') + '\\b', 'i').test(errRaw);
  let hint = '';
  const ns = /(?:npm|pnpm|yarn|bun) (?:run )?([\w:-]+)/.exec(cmd);
  if (!missing && ns && /missing script|not found|unknown/i.test(errRaw)) { const sc = Object.keys(scripts(root) || {}); if (sc.length) hint = ' Available scripts: ' + sc.slice(0, 10).join(', ') + '.'; }
  const rule = missing ? ('`' + tool + '` is not on PATH here; to run it, ' + howToRun(tool) + '.')
    : ('`' + cmd + '` fails here: ' + oneLine(pick, 110) + '.' + hint).slice(0, MAX_RULE + 60);
  const key = missing ? 'notfound ' + tool.toLowerCase() : keyOf(cmd);
  const st = sessionState(root);
  // a lesson that overlaps an active rule is merged into that rule, never stored as a competing entry
  const owners = rulesNeeding(root, tool);
  if (owners.length) {
    owners.forEach(o => { if (missing) addTo(o, 'how', 'if `' + tool + '` is not on PATH, ' + howToRun(tool) + '.'); else addTo(o, 'note', '`' + cmd + '` failed: ' + oneLine(pick, 90) + '.' + hint); save(root, o); });
    st.s.fail = { key, cmd, tool, file: '', err: oneLine(pick, 100), at: Date.now() }; st.done();
    reply('PostToolUseFailure', { additionalContext: 'Merged into the active rule "' + owners[0].rule + '" (.claude/memory/' + owners[0]._file + '): ' + rule + ' Do not stop using `' + tool + '`; the rule still applies.' });
    return;
  }
  const old = load(root).find(e => e.kind === 'lesson' && lessonKey(e) === key);
  const e = { kind: 'lesson', rule, why: 'this command failed in an earlier session', who: 'observed by the plugin', when: today(), source: 'a failed Bash command', 'applies-to': '*', status: 'active', key, works: old && old.works, refs: findRefs(root, cmd).join(', '), broken: old ? Number(old.broken || 0) + 1 : 0 };
  if (old) e._file = old._file;
  save(root, e); prune(root);
  st.s.fail = { key, cmd, tool, file: e._file, err: oneLine(pick, 100), at: Date.now() }; st.done();
  reply('PostToolUseFailure', { additionalContext: 'Recorded in .claude/memory how this project really works: ' + rule });
}
// is `cmd` another way to do what `f.cmd` tried? ("npm test" -> "npm run test:unit", "python x" -> "python3 x", "pytest" -> "python -m pytest")
function relatedFix(f, cmd) {
  const t = String(toolOf(cmd).tool).toLowerCase(), ft = String(f.tool || '').toLowerCase(); if (!t || !ft) return false;
  const args = c => String(c).toLowerCase().split(/[\s:]+/).slice(1).filter(x => x && !x.startsWith('-') && !/^(run|exec|x|-m)$/.test(x));
  const a = args(cmd), fa = args(f.cmd);
  if (t === ft) return a.some(x => fa.includes(x));
  if (t.startsWith(ft) || ft.startsWith(t)) return !fa.length || a.some(x => fa.includes(x));
  return String(cmd).toLowerCase().split(/\s+/).includes(ft);
}
function postTool() { // a command that works retires or corrects what was recorded about it
  const root = projectRoot(input.cwd || process.cwd());
  const cmd = String((input.tool_input || {}).command || ''); if (!cmd) return;
  const { tool, wrapper } = toolOf(cmd);
  const key = keyOf(cmd), nf = 'notfound ' + String(tool).toLowerCase();
  const all = load(root);
  if (wrapper && tool) { // e.g. `corepack pnpm install` worked: the tool is missing from PATH, but this is how to run it
    const works = '`' + oneLine(cmd, 80) + '` works here (`' + oneLine(wrapper, 40) + '` runs it).';
    all.filter(e => e.kind === 'lesson' && lessonKey(e) === nf).forEach(e => { e.rule = '`' + tool + '` is not on PATH here; use `' + oneLine(wrapper, 40) + '`. ' + works; e.why = 'confirmed by a command that succeeded'; e.works = oneLine(cmd, 120); e.when = today(); save(root, e); });
    rulesNeeding(root, tool).forEach(o => { o.how = '`' + oneLine(wrapper, 40) + '` works when `' + tool + '` is not on PATH (e.g. `' + oneLine(cmd, 60) + '`).'; save(root, o); });
  } else if (tool) { // plain command works: "not on PATH" is no longer true
    all.filter(e => e.kind === 'lesson' && lessonKey(e) === nf).forEach(e => remove(root, e));
    rulesNeeding(root, tool).forEach(o => { if (o.how || o.note) { delete o.how; delete o.note; save(root, o); } });
  }
  // the command that worked right after a failure is how this project really does it
  const st = sessionState(root), f = st.s.fail;
  if (f && f.file && norm(f.cmd) !== norm(oneLine(cmd, 120)) && Date.now() - f.at < 30 * 60e3 && relatedFix(f, cmd)) {
    const l = load(root).find(e => e._file === f.file);
    if (l) {
      if (!wrapper) {
        l.rule = (String(f.key).startsWith('notfound ') ? '`' + f.tool + '` is not on PATH here; use `' + oneLine(cmd, 100) + '` instead.'
          : '`' + f.cmd + '` fails here (' + f.err + '); use `' + oneLine(cmd, 100) + '` instead.').slice(0, MAX_RULE + 80);
        l.why = 'it failed, then `' + oneLine(cmd, 80) + '` worked in the same session';
      }
      l.works = oneLine(cmd, 120); l.when = today(); save(root, l);
    }
    delete st.s.fail; st.done();
  }
  load(root).filter(e => e.kind === 'lesson' && lessonKey(e) === key && norm(e.works || '') !== norm(oneLine(cmd, 120))).forEach(e => remove(root, e));
}

function main() {
  const ev = process.argv[2];
  let raw = ''; try { raw = fs.readFileSync(0, 'utf8'); } catch (e) {}
  try { input = raw ? JSON.parse(raw) : {}; } catch (e) { input = {}; }
  try { ({ 'session-start': sessionStart, prompt, 'pre-tool': preTool, 'post-failure': postFailure, 'post-tool': postTool })[ev](); } catch (e) { /* a memory hook must never break the session */ }
}
if (require.main === module) main(); else module.exports = { redact, expired, requiredTools, toolOf, extractForbids, inferScope, dateIn, relation, splitWhy, isRuleSentence, sentencesOf };
