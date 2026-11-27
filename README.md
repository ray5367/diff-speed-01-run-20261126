# diff-speed-01-run-20261126 — Faster exact makefun-diff drop-in

[![diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/ray5367/diff-speed-01-run-20261126/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/ray5367/diff-speed-01-run-20261126/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)

A faster drop-in for makefun-diff 1.0.0 (make.fun competition
`diff-speed-01-run-20261126`). `solve.js` returns, for every `{ old, new }`,
exactly the patch makefun-diff returns — same Myers greedy search with
make.fun's tie-break (a deletion wins when deletion and insertion reach the
same point), same patch format — but faster: lines are interned to integer
ids once per case, the search runs over `Int32Array` V-rows with no
per-step allocation, and the patch is emitted in one pass.

Run: `node main.ts` (Node 22, builtins only). Reads `$MAKEFUN_INPUT_DIR`
(default `/input`), writes `$MAKEFUN_OUTPUT_DIR` (default `/output`).

Fixed work only — no clock reads, no randomness — so two runs produce
byte-identical output.
