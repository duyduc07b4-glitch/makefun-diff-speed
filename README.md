[![make.fun · diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/duyduc07b4-glitch/makefun-diff-speed/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/duyduc07b4-glitch/makefun-diff-speed/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)

# Faster makefun-diff — entry for make.fun bounty "Diff two texts faster, 27 November 2026"

`solve.js` exports `run(input)`: given one case input — the `{ old, new }`
object the harness hands it from `cases.json` — it returns the patch string
of makefun-diff 1.0.0 for that case, byte-for-byte, computed faster. Any
other input shape throws the baseline's own `TypeError`, exactly as the
baseline does. `main.ts` is the kit's baseline driver, kept verbatim (the
kit's sanctioned shape: "an entry keeps this driver and replaces solve.js"):
it reads every case from `$MAKEFUN_INPUT_DIR/cases.json`, answers each one
alone with `run()`, and writes the answers as a JSON array to
`$MAKEFUN_OUTPUT_DIR/answers.json`.

## How it works

- Lines are split after every `\n` with a native `indexOf` scan.
- Common prefix / common suffix are trimmed first (as the brief specifies).
- The middle runs through Myers's greedy search with the brief's exact
  tie-breaking (deletion wins ties against insertion), implemented twice with
  identical semantics: directly on the line strings for small inputs, and on
  integer line ids (lines interned through a `Map`, typed-array frontier,
  flat trace buffer) for larger ones.
- If the two middles share no line at all, the search is skipped: every
  Myers path is then a single change run, which the patch format renders as
  all deletions before all insertions — the shortcut emits exactly that.
- Rendering (hunks with up to 3 context lines, runs at most 6 kept lines
  apart merged, `%` marker after a final line that has no newline) is a
  single object-free pass ending in one `join('')`.
- No state is kept between calls; every case is answered alone.

## Verification (against the real baseline in the official kit, 2026-11-28)

Both conventions the brief left open were settled on the kit's practice set:
answers **do** end with a trailing `\n` (the expected outputs say so, and
this entry matches them), and the harness layout is `cases.json` in /
`answers.json` out, as the baseline driver in the kit shows.

- Practice set (drand round 34285379): the kit's own `grade-local` grades
  this entry **passed, 4/4 cases**, "L1 regrade reproduced byte for byte";
  its `answers.json` is byte-for-byte identical to the house baseline's.
- Byte-for-byte identical to the kit's real makefun-diff 1.0.0 on 24 further
  cases drawn by the kit's own generator (same distribution as the final
  set), on a full mock set drawn with the kit's `draw.ts` (scorer: 4/4), and
  on 21 hand-made edge cases (empty texts, identical texts, missing final
  newlines, CRLF, unicode, moved blocks, tie shapes, malformed input).
- Speed, whole process on the practice set, heat format (1 warm-up + 9
  timed runs, alternating order, one CPU): trimmed-mean CPU time **1.227 s
  vs the baseline's 1.833 s — 1.49× faster (−33 % CPU)**, winning 9/9 rounds;
  paired differences give a one-sided 95 % confidence bound still 0.545 s
  below the baseline. On the mock drawn set: ≈1.36× faster, 5/5 rounds.
  Peak memory ≈263 MB of the 1024 MB container limit.
- Earlier due diligence (before the kit was public to us): byte-for-byte
  agreement with an independent, clarity-first re-implementation of the
  brief on 35,000 generated cases, itself checked for script validity and
  edit minimality on 3,000 cases.
