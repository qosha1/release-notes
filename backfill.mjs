#!/usr/bin/env node
// Rewrites GitHub release bodies that are empty or only point at a changelog,
// using the commits between tags. Dry run unless --apply.
//   node backfill.mjs --repo owner/name [--dir .] [--limit 30] [--apply] [--all]
// Run from a clone of the repo with tags fetched. Needs `gh` logged in for --apply.
import { execFileSync } from 'node:child_process';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from './release-notes.mjs';

const a = parseArgs(process.argv.slice(2));
if (!a.repo) { console.error('--repo owner/name required'); process.exit(2); }
const dir = a.dir || '.';
const here = dirname(fileURLToPath(import.meta.url));
const gh = (args) => execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 64 << 20 });
const releases = JSON.parse(gh(['api', `repos/${a.repo}/releases?per_page=100`, '--paginate', '--slurp'])).flat();
const thin = (b) => {
  const body = (b || '').trim();
  if (!body) return true;
  if (/See \[?CHANGELOG/i.test(body) && !/^- /m.test(body)) return true;
  if (/^\*\*Full Changelog\*\*:[^\n]*$/m.test(body) && body.split('\n').length < 3) return true;
  if (/automatically created from the latest commit/i.test(body) && !/^- /m.test(body)) return true;
  return false;
};
const targets = releases.filter((r) => a.all || thin(r.body)).slice(0, Number(a.limit) || 1000);
const tmp = mkdtempSync(join(tmpdir(), 'rn-'));
let n = 0;
for (const r of targets) {
  const out = join(tmp, `${r.tag_name}.md`);
  try {
    execFileSync('node', [join(here, 'release-notes.mjs'), '--tag', r.tag_name, '--repo', a.repo, '--dir', dir, '--out', out, '--changelog', '', ...(a.exclude ? ['--exclude-path', a.exclude] : [])], { stdio: ['ignore', 'ignore', 'pipe'] });
  } catch (e) { console.error(`skip ${r.tag_name}: ${String(e.stderr || e.message).split('\n')[0]}`); continue; }
  if (a.apply) { gh(['release', 'edit', r.tag_name, '-R', a.repo, '--notes-file', out]); console.log(`updated ${r.tag_name}`); }
  else console.log(`would update ${r.tag_name} -> ${out}`);
  n++;
}
console.log(`${a.apply ? 'updated' : 'would update'} ${n} of ${releases.length} releases`);
