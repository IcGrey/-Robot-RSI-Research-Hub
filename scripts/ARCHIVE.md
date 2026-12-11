# Deterministic daily archive

The research agent is the producer, not the publisher. Save one immutable UTF-8 JSON source in `inbox/YYYY-MM-DD.json` on main. Example shape (illustrative only; do not publish this example):

```json
{
  "date": "2026-12-12",
  "title": "Robot Harness / Embodied RSI 每日简报",
  "conclusion": "当日结论",
  "items": [],
  "body_markdown": "# Robot Harness / Embodied RSI 每日简报\n\n完整 Markdown 正文"
}
```

Use the same canonical body string for the chat report and inbox payload. Items carry id/title/priority (A/B/C)/kind/version/url; optional notes are strings. No chat-only citations/widgets; use normal Markdown source links. Do not set archive_status or write daily/index directly. Never overwrite an existing inbox source or historical report. Empty items are allowed only when the producer actually determined there are no qualifying items. Missing source is not a zero-result report.

The workflow is triggered by main pushes (including inbox), manually, and every six hours. It uses the built-in GITHUB_TOKEN. The publisher reads the remote main snapshot, checks schema and duplicate dates, commits new daily JSON plus index atomically with partial status, fetches remote main, compares the original body string exactly and checks SHA-256, then commits full status to both files and verifies remote again. Retries up to three push attempts without force. It can resume its own identical pending records. Different source or legacy historical file causes a conflict, never an overwrite. It does not alter data/papers.json.

The independent audit checks the last seven due Singapore dates (today is due at 18:00 SGT), fails visibly on missing files, missing index entries, partial status, or digest mismatch. A missing source must be supplied by the research agent; the publisher never invents an empty report. Existing legacy full records without a digest are not retroactively certified.

## One-time GitHub Pages setting

In Settings → Pages → Build and deployment → Source, choose **GitHub Actions**. Run the Archive Robot RSI daily reports workflow manually once and check archive, deploy, and audit jobs. GitHub does not trigger branch-based Pages builds for commits pushed by GITHUB_TOKEN, so this workflow explicitly deploys the verified static files. Only index.html, assets/, daily/, and data/ are uploaded. The inbox is public repository content, so never include secrets or private materials.

`node scripts/archive-daily.cjs --test` runs local pure-function tests. `--audit` audits the checked-out files. `--publish` is restricted to GitHub Actions. The audit may fail for legacy missing/partial dates even when new publication succeeds; deployment runs independently of audit. Inspect Actions logs for exact errors and rerun after supplying missing input.

## Producer instructions

Replace the existing scheduled task's multi-step GitHub publication instructions with: generate one canonical Markdown report, create `inbox/YYYY-MM-DD.json` on main with the exact body, read back and compare the body, and report source submission status. Never claim website publication until the independent workflow's remote verification and deployment are confirmed. If source creation fails, record the exact error and retain the full Markdown in chat. The workflow cannot recover content that was never delivered to the repository.
