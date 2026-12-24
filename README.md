# release-notes

One shared mechanism so every release lists its real changes. Never a "see CHANGELOG" pointer.

```yaml
- uses: actions/checkout@v4
  with: { fetch-depth: 0 }          # tags and history are required
- id: notes
  uses: qosha1/release-notes@v1
  with:
    tag: v${{ steps.v.outputs.version }}
    changelog: CHANGELOG.md          # optional; promoted/updated in step
- uses: softprops/action-gh-release@v2
  with:
    tag_name: v${{ steps.v.outputs.version }}
    body_path: ${{ steps.notes.outputs.notes-path }}
```

Notes are the non-merge commits since the previous tag, grouped (Added / Fixed / ...), bump and merge commits
dropped, each linked. A non-empty `[Unreleased]` section in CHANGELOG.md is used as the lead text and promoted to
the new version. `backfill.mjs --repo o/n [--apply]` rewrites old thin releases. Tests: `npm test`.
