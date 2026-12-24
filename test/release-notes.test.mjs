import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classify, render, updateChangelog, unreleasedBody, versionKey } from '../release-notes.mjs';

test('classify conventional and plain subjects', () => {
  assert.equal(classify('feat(api): add x').sec, 'feat');
  assert.equal(classify('fix: y').sec, 'fix');
  assert.equal(classify('refactor!: z').sec, 'breaking');
  assert.equal(classify('Take the API key out').sec, 'other');
  assert.equal(classify('Fix crash on boot').sec, 'fix');
});

test('render drops bump/merge noise and never points at a changelog', () => {
  const commits = [
    { sha: 'a'.repeat(40), subject: 'chore: bump version to 1.0.1 (patch)', body: '' },
    { sha: 'b'.repeat(40), subject: 'fix: stop the crash', body: '' },
    { sha: 'c'.repeat(40), subject: 'feat: add thing', body: '' },
  ];
  const { body, count } = render({ version: '1.0.1', tag: 'v1.0.1', prev: 'v1.0.0', repo: 'o/n', commits });
  assert.equal(count, 2);
  assert.match(body, /### Added[\s\S]*add thing/);
  assert.match(body, /### Fixed[\s\S]*stop the crash/);
  assert.doesNotMatch(body, /bump version|CHANGELOG/i);
});

test('render with only noise says so plainly', () => {
  const { body } = render({
    version: '1.0.1', tag: 'v1.0.1', prev: 'v1.0.0',
    commits: [{ sha: 'a'.repeat(40), subject: 'chore: bump version to 1.0.1', body: '' }],
  });
  assert.match(body, /version bump only/);
});

test('changelog: promotes Unreleased, keeps a fresh one, idempotent', () => {
  const text = '# Changelog\n\n## [Unreleased]\n\n- Did a real thing that matters.\n\n## [1.0.0] - 2026-01-01\n\n- old\n';
  const cur = unreleasedBody(text);
  assert.match(cur, /real thing/);
  const r = updateChangelog(text, { version: '1.0.1', date: '2026-12-24', curated: cur, generated: 'x' });
  assert.ok(r.changed);
  assert.match(r.text, /## \[Unreleased\]\n\n## \[1\.0\.1\] - 2026-12-24\n\n- Did a real thing/);
  assert.match(r.text, /## \[1\.0\.0\]/);
  assert.equal(updateChangelog(r.text, { version: '1.0.1', date: 'd', curated: '', generated: 'x' }).changed, false);
});

test('changelog: empty Unreleased gets generated list', () => {
  const r = updateChangelog('# C\n\n## [Unreleased]\n\n## [1.0.0]\n- a\n', {
    version: '1.0.1', date: 'd', curated: '', generated: '### Fixed\n\n- thing',
  });
  assert.match(r.text, /## \[1\.0\.1\] - d\n\n### Fixed/);
});

test('versionKey orders numerically', () => {
  assert.ok(versionKey('v6.2.9') < versionKey('v6.2.10'));
});
