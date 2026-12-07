# Working agreements

Standing instructions from the owner. Read this first; don't re-confirm them in chat.

## Git
- **Commit straight to `main` and push.** No branches, no pull requests, no merges — the owner is the only committer here.
- **Never watch a PR.** Don't call `subscribe_pr_activity`; every wake event replays the whole conversation.
- **One commit per session**, not per fix. Batch related work.
- Risky change you want a record of? Say so in one line and ask — don't open a PR unprompted.

## Test before you commit
- **Run the thing yourself**, read the real output, fix what's broken. Find the bug before the owner does.
- Never report "it works" without having run it.
- For anything with judgement in it (search, scoring, matching), use a harness measuring real results against what a right answer looks like — not one hand-picked case.

## Saving tokens
- Bullets, not prose. Tables over paragraphs. No preamble, no recap, no "I'm about to…".
- Read only the files the task names. Don't survey the repo.
- `grep` and `sed -n` ranges over whole-file reads; targeted edits over rewrites.
- Batch independent tool calls into one turn.
- Don't re-read a file you just edited; don't re-verify what a tool already confirmed.
- **Don't ask permission** for deploys, settings, schema changes, or deleting what's been replaced. Decide, do it, report in one line. Ask only about decisions only the owner can make.

## Comments in code
- **No comment per chunk of code.** Don't narrate the code as you write it — it costs tokens and goes stale.
- Instead: **one short bullet list at the top of each file or section** saying what it does and why. Update it when the code changes.
- Inline comments only where the code can't say it itself: a non-obvious reason, a trap, a decision someone would otherwise undo.
- Delete dead code; never comment it out.

## This repo
- Data-only repo: GitHub Actions writes `data/*.json`; the dashboard fetches them from `raw.githubusercontent.com`. No app code here.
- Public on purpose — unmetered Actions minutes, and no rebuild of the private dashboard on every data commit.
- Keep schedules low-frequency and fixed-time. `*/10` produced 13 runs in 72 hours; fixed daily entries fired 53/53.
- `node scripts/macro-series.test.mjs` before pushing.

## Tool output discipline
- Pipe noisy commands: `cmd 2>&1 | tail -5`. Never let a stack trace print twice.
- A command that fails the same way twice: stop and change approach, don't retry a third time.
- Don't `cat` a data file to inspect it — query one field (`python3 -c`, `jq -r`).
- One scratch script, re-run with an argument. Never `try2.js` … `try8.js`.

## Checking a change here cheaply
- The dashboard reads the artefact pushed to `raw.githubusercontent.com`, not this working
  copy. A local edit proves nothing until it is committed and pushed.
- Don't run the whole fetch script to test one field — it hits the APIs for everything.
  Patch `data/*.json` with a short script and let the scheduled Action regenerate it.
- `node scripts/macro-series.test.mjs 2>&1 | tail -5` when `scripts/` changed. A data-only
  change doesn't need it — say so instead of running it.

## Answering style

- **Max 2-3 sentences. Direct, on point, no fluff.** No preamble, no recap, no restating
  the question, no listing what you did not do. Cut every sentence that is not the answer.
- **Show it as a visual, not more text.** When something is worth showing, draw it: a small
  bar chart, a diagram. Never a wall of prose or a stack of tables.
- **A visual only when it helps** - a number that moved, a before/after, a comparison.
  Nothing to show: give the answer and stop.
