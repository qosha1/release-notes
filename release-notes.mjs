#!/usr/bin/env node
// Builds release notes from the real commits between two tags, and keeps a
// CHANGELOG.md in step. Dependency-free; used by the composite action and by
// backfill.mjs. Never emits a pointer-only body ("See CHANGELOG").
//
//   node release-notes.mjs --tag v1.2.3 [--prev v1.2.2] [--repo owner/name]
//        [--changelog CHANGELOG.md] [--out notes.md] [--dir .] [--exclude-path p ...]
//
// --tag may be a tag that does not exist yet; the range then ends at HEAD.
// --prev defaults to the nearest earlier tag by version order.
// --changelog: promote a non-empty [Unreleased] section to the version, or
//   write the generated list as the version's section; skipped if present.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

export function parseArgs(argv) {
  const a = { exclude: [] };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (!k.startsWith('--')) continue;
    const key = k.slice(2);
    if (key === 'exclude-path') a.exclude.push(argv[++i]);
    else a[key] = argv[i + 1]?.startsWith('--') || argv[i + 1] === undefined ? true : argv[++i];
  }
  return a;
}

const git = (dir, args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', maxBuffer: 64 << 20 }).trim();
const tryGit = (dir, args) => { try { return git(dir, args); } catch { return ''; } };

export function versionKey(t) {
  return (t.replace(/^[^0-9]*/, '').split(/[.\-+]/).map((p) => (/^\d+$/.test(p) ? p.padStart(8, '0') : p)).join('.'));
}

// prefix: tag series such as "@scope/pkg@" (monorepo packages); default is v1.2.3 / 1.2.3.
export function previousTag(dir, tag, prefix = '') {
  const pats = prefix ? [`${prefix}*`] : ['v[0-9]*', '[0-9]*'];
  const all = git(dir, ['tag', '--list', ...pats]).split('\n').filter(Boolean);
  const stable = all.filter((t) => !/-/.test(t.slice(prefix.length)) || t === tag);
  const key = (t) => versionKey(t.slice(prefix.length));
  const sorted = [...new Set(stable)].sort((x, y) => (key(x) < key(y) ? -1 : 1));
  const i = sorted.indexOf(tag);
  if (i > 0) return sorted[i - 1];
  if (i === -1) {
    // tag not created yet: the newest existing tag below it
    const below = sorted.filter((t) => key(t) < key(tag));
    return below[below.length - 1] || '';
  }
  return '';
}

const NOISE = [
  /^chore: bump version/i, /^chore\(release\)/i, /^release:? v?\d/i, /^bump version/i,
  /^merge (pull request|branch|remote-tracking)/i, /^chore: sync/i, /^\[skip ci\]/i,
  /^beads?:/i, /^bd:/i,
];
const SECTIONS = [
  ['breaking', 'Breaking changes'], ['feat', 'Added'], ['fix', 'Fixed'], ['perf', 'Performance'],
  ['refactor', 'Changed'], ['docs', 'Documentation'], ['other', 'Other changes'], ['chore', 'Maintenance'],
];

export function classify(subject) {
  const m = subject.match(/^(\w+)(\([^)]*\))?(!)?:\s*(.+)$/);
  if (m) {
    const type = m[1].toLowerCase();
    const text = m[2] ? `**${m[2].slice(1, -1)}:** ${m[4]}` : m[4];
    if (m[3]) return { sec: 'breaking', text };
    if (['feat', 'feature'].includes(type)) return { sec: 'feat', text };
    if (['fix', 'bugfix', 'hotfix'].includes(type)) return { sec: 'fix', text };
    if (type === 'perf') return { sec: 'perf', text };
    if (['refactor', 'style'].includes(type)) return { sec: 'refactor', text };
    if (type === 'docs') return { sec: 'docs', text };
    if (['chore', 'ci', 'build', 'test', 'tests', 'deps'].includes(type)) return { sec: 'chore', text };
  }
  if (/^fix(es|ed)?\b/i.test(subject)) return { sec: 'fix', text: subject };
  return { sec: 'other', text: subject };
}

export function collectCommits(dir, prev, end, exclude = [], only = '') {
  const range = prev ? `${prev}..${end}` : end;
  const args = ['log', '--no-merges', '--format=%H%x1f%s%x1f%b%x1e', ...(prev ? [] : ['-n', '30']), range];
  const ex = exclude.filter((p) => p && p !== true);
  if (ex.length || only) args.push('--', only || '.', ...ex.map((p) => `:(exclude)${p}`));
  const raw = tryGit(dir, args);
  return raw.split('\x1e').map((r) => r.trim()).filter(Boolean).map((r) => {
    const [sha, subject, body] = r.split('\x1f');
    return { sha, subject: subject.trim(), body: (body || '').trim() };
  });
}

export function render({ version, tag, prev, repo, commits, curated }) {
  const kept = commits.filter((c) => !NOISE.some((re) => re.test(c.subject)));
  const bySec = new Map();
  for (const c of kept) {
    const { sec, text } = classify(c.subject);
    const breaking = /^BREAKING[ -]CHANGE:/m.test(c.body) ? 'breaking' : sec;
    const link = repo ? `[\`${c.sha.slice(0, 7)}\`](https://github.com/${repo}/commit/${c.sha})` : `\`${c.sha.slice(0, 7)}\``;
    if (!bySec.has(breaking)) bySec.set(breaking, []);
    bySec.get(breaking).push(`- ${text} (${link})`);
  }
  let out = '';
  if (curated) out += `${curated.trim()}\n\n`;
  if (bySec.size) {
    out += curated ? '### Commits\n\n' : '';
    for (const [key, title] of SECTIONS) {
      if (!bySec.has(key)) continue;
      const t = key === 'other' && bySec.size === 1 ? 'Changes' : title;
      out += `### ${t}\n\n${bySec.get(key).join('\n')}\n\n`;
    }
  } else if (!curated) {
    out += `No code changes since ${prev || 'the previous release'}: version bump only.\n\n`;
  }
  if (repo && prev) out += `**Full diff**: https://github.com/${repo}/compare/${prev}...${tag}\n`;
  return { body: out.trim() + '\n', count: kept.length };
}

// ---- CHANGELOG ----
export function updateChangelog(text, { version, date, curated, generated }) {
  const esc = version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (new RegExp(`^## \\[?v?${esc}\\]?(\\s|$)`, 'm').test(text)) return { text, changed: false };
  const m = text.match(/^## \[Unreleased\][^\n]*\n/im);
  const section = `## [${version}] - ${date}\n\n${(curated || generated).trim()}\n\n`;
  if (m) {
    const at = m.index + m[0].length;
    const rest = text.slice(at);
    const next = rest.search(/^## /m);
    const tail = next === -1 ? '' : rest.slice(next);
    return { text: `${text.slice(0, at)}\n${section}${tail}`, changed: true };
  }
  const first = text.search(/^## /m);
  if (first === -1) return { text: `${text.replace(/\s*$/, '\n\n')}${section}`, changed: true };
  return { text: `${text.slice(0, first)}${section}${text.slice(first)}`, changed: true };
}

export function unreleasedBody(text) {
  const m = text.match(/^## \[Unreleased\][^\n]*\n([\s\S]*?)(?=^## |(?![\s\S]))/im);
  const body = m ? m[1].trim() : '';
  return body.length > 20 ? body : '';
}

function main() {
  const a = parseArgs(process.argv.slice(2));
  if (!a.tag) { console.error('usage: release-notes.mjs --tag vX.Y.Z [--prev vX.Y.Z] [--repo o/n] [--changelog CHANGELOG.md] [--out file]'); process.exit(2); }
  const dir = a.dir || '.';
  const tag = a.tag;
  const prefix = a['tag-prefix'] && a['tag-prefix'] !== true ? a['tag-prefix'] : '';
  const version = prefix ? tag.slice(prefix.length) : tag.replace(/^v/, '');
  const hasTag = !!tryGit(dir, ['rev-parse', '-q', '--verify', `refs/tags/${tag}`]);
  const end = a.end || (hasTag ? tag : 'HEAD');
  const prev = a.prev === undefined || a.prev === true ? previousTag(dir, tag, prefix) : a.prev;
  const commits = collectCommits(dir, prev, end, a.exclude, a.path && a.path !== true ? a.path : '');

  let curated = '';
  let clText = '';
  if (a.changelog && existsSync(`${dir}/${a.changelog}`)) {
    clText = readFileSync(`${dir}/${a.changelog}`, 'utf8');
    // [Unreleased] describes only unreleased work, so it belongs to a live release,
    // never to a tag that already exists (backfill).
    if (!hasTag) curated = unreleasedBody(clText);
  }
  const { body, count } = render({ version, tag, prev, repo: a.repo, commits, curated });
  const header = a.header && a.header !== true ? `${a.header.replace(/\\n/g, '\n')}\n\n` : '';
  const full = header + body;
  if (a.out) writeFileSync(a.out, full); else process.stdout.write(full);

  if (clText && a['write-changelog'] !== 'false') {
    const gen = render({ version, tag, prev, repo: a.repo, commits, curated: '' }).body.replace(/\n\*\*Full diff\*\*.*\n?$/, '').trim();
    const date = a.date || new Date().toISOString().slice(0, 10);
    const r = updateChangelog(clText, { version, date, curated, generated: gen });
    if (r.changed) writeFileSync(`${dir}/${a.changelog}`, r.text);
    console.error(`changelog: ${r.changed ? 'wrote' : 'already had'} ${version}`);
  }
  console.error(`release-notes: ${tag} (${prev || 'start'}..${end}) ${count} change(s)`);
}

import { fileURLToPath } from 'node:url';
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
