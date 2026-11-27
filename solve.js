// solve.js — a fast drop-in for makefun-diff 1.0.0 (my own implementation).
//
// The rule (RULES.txt): for { old, new }, two texts, return make.fun's own
// patch as one JSON string. Lines are cut after every "\n" only (a "\r" is
// part of its line); a last line with no "\n" is a line too. Two lines are
// equal only when the same code units, newline-or-absence included.
//
// The edit script: keep the common prefix, then the common suffix of what
// is left; between them Myers's greedy search from the first lines, which
// keeps on each diagonal the path reaching furthest into the old text and,
// when a deletion and an insertion reach the same point, takes the
// DELETION's path; never moves past either text's end; prunes no edge
// diagonal; follows every run of lines equal in both as far as it goes;
// the first path to reach both ends is the script.
//
// The patch: "makefun-diff/1 old=N new=M hunks=H deleted=D inserted=I",
// then per hunk "@ os ol ns nl" and one line per covered line, "=" kept,
// "-" deleted, "+" inserted. Each change run lists deletions before
// insertions, shows up to 3 kept lines before and after it; two runs at
// most 6 kept lines apart share a hunk. A line ending its text with no
// newline is written with one and followed by a "%" line. Identical texts
// are the header line alone.
//
// How this is fast: lines are interned to integer ids once per case (one
// Map<string, number> over the raw split parts, shared by both texts, with
// a bare last line's id offset so it never collides with a line that ends
// in "\n"), so line equality is integer equality; the search runs over two
// alternating Int32Array rows (the previous row stays hot in cache) with a
// big-value sentinel that folds the missing-diagonal check into the bounds
// checks, and copies each finished row into one flat history array for
// backtracking; the patch is emitted in a single pass into an array joined
// once at the end, building each written line straight from its part.

/** The patch's first word. */
export const FORMAT = 'makefun-diff/1';

/** The kept lines a hunk shows before and after each change run. */
export const CONTEXT = 3;

const KEEP = 0;
const DELETE = 1;
const INSERT = 2;

/** A diagonal with no path yet: larger than any real old position, so the bounds checks reject it. */
const BIG = 1e9;

/** A bare last line's id offset: larger than any count of distinct parts, so it never collides. */
const BARE_OFFSET = 1000000;

/**
 * The runs of the edit script of the interned middle slices a into b:
 * [[kind, count], ...] in order, kind KEEP / DELETE / INSERT.
 * Myers's greedy search with make.fun's tie-break (deletion when a deletion
 * and an insertion reach the same point), over two alternating Int32Array
 * rows (prev/curr, each padded with the BIG sentinel at both ends so the
 * edge diagonals need no branch) and one flat Int32Array of V history for
 * backtracking: row d starts at d*(d+1)/2 and holds d+1 entries, entry
 * j = (k+d)/2 for diagonal k. Backtracking replays the same choice rule
 * from the stored rows, so the script is the search's own first path.
 */
function editRuns(a, b) {
  const N = a.length;
  const M = b.length;
  const maxD = N + M;

  // Two alternating rows, each padded with BIG at both ends.
  let prev = new Int32Array(maxD + 3);
  let curr = new Int32Array(maxD + 3);

  // V history, grown by doubling as d rises.
  let cap = 1 << 16;
  let hist = new Int32Array(cap);

  // d = 0: the snake from (-1, -1) on diagonal 0.
  let x = -1;
  let y = -1;
  while (x + 1 < N && y + 1 < M && a[x + 1] === b[y + 1]) {
    x++;
    y++;
  }
  hist[0] = x;
  prev[0] = BIG;
  prev[1] = x;
  prev[2] = BIG;

  let D = 0;
  let kF = 0;
  let done = x + 1 >= N && y + 1 >= M;
  for (let d = 1; d <= maxD && !done; d++) {
    curr[0] = BIG;
    curr[d + 2] = BIG;
    let lastJ = d;
    for (let k = -d, j = 0; k <= d; k += 2, j++) {
      // The (d-1)-paths on diagonals k-1 (a deletion's source, prev[j])
      // and k+1 (an insertion's source, prev[j+1]); the padding holds BIG
      // where a diagonal has no path, and BIG fails both bounds checks.
      const rv = prev[j];
      const av = prev[j + 1];
      const canRemove = rv + 1 < N;
      const canAdd = av - k < M;
      if (!canRemove && !canAdd) {
        curr[j + 1] = BIG;
        continue;
      }
      // Further into the old text wins; the deletion wins a tie.
      const byDeletion = canRemove ? rv + 1 : -2;
      const byInsertion = canAdd ? av : -2;
      let nx = byDeletion >= byInsertion ? byDeletion : byInsertion;
      let ny = nx - k;
      while (nx + 1 < N && ny + 1 < M && a[nx + 1] === b[ny + 1]) {
        nx++;
        ny++;
      }
      curr[j + 1] = nx;
      if (nx + 1 >= N && ny + 1 >= M) {
        D = d;
        kF = k;
        lastJ = j;
        done = true;
        break;
      }
    }
    const rs = (d * (d + 1)) >> 1;
    if (rs + lastJ + 1 > cap) {
      let ncap = cap;
      while (rs + lastJ + 1 > ncap) ncap *= 2;
      const nh = new Int32Array(ncap);
      nh.set(hist);
      hist = nh;
      cap = ncap;
    }
    hist.set(curr.subarray(1, lastJ + 2), rs);
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  if (!done) throw new Error('makefun-diff: the search ended without reaching both ends');

  // Backtrack from (D, kF): replay the choice at each step from the rows.
  const rev = [];
  let d = D;
  let k = kF;
  x = hist[((D * (D + 1)) >> 1) + ((kF + D) >> 1)];
  while (d > 0) {
    const ps = ((d - 1) * d) >> 1;
    const j = (k + d) >> 1;
    // Row d-1 holds d entries (j' = 0..d-1); outside that range the
    // diagonal has no path, and BIG fails both bounds checks.
    const rv = j > 0 ? hist[ps + j - 1] : BIG;
    const av = j < d ? hist[ps + j] : BIG;
    const canRemove = rv + 1 < N;
    const canAdd = av - k < M;
    const byDeletion = canRemove ? rv + 1 : -2;
    const byInsertion = canAdd ? av : -2;
    let x0;
    let prevK;
    let prevX;
    let kind;
    if (byDeletion >= byInsertion) {
      x0 = rv + 1;
      prevK = k - 1;
      prevX = rv;
      kind = DELETE;
    } else {
      x0 = av;
      prevK = k + 1;
      prevX = av;
      kind = INSERT;
    }
    if (x - x0 > 0) rev.push([KEEP, x - x0]);
    rev.push([kind, 1]);
    x = prevX;
    k = prevK;
    d--;
  }
  if (x + 1 > 0) rev.push([KEEP, x + 1]);
  rev.reverse();
  const runs = [];
  for (const [kind, count] of rev) {
    const last = runs[runs.length - 1];
    if (last !== undefined && last[0] === kind) last[1] += count;
    else runs.push([kind, count]);
  }
  return runs;
}

/** A line as the patch writes it: its op, the part, a newline, and "%" on a line of its own when it had none. */
function written(op, part, bare) {
  return bare ? op + part + '\n%\n' : op + part + '\n';
}

/** make.fun's own patch of input.old into input.new (the header). */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  // Split on '\n' only; a last part of '' means the text ends in one.
  const aParts = input.old.split('\n');
  const bParts = input.new.split('\n');
  const n = aParts.length - (aParts[aParts.length - 1] === '' ? 1 : 0);
  const m = bParts.length - (bParts[bParts.length - 1] === '' ? 1 : 0);
  const aBare = !input.old.endsWith('\n');
  const bBare = !input.new.endsWith('\n');

  // Intern both texts' lines to integer ids with one table per case. The
  // key is the raw part; a bare last line's id is offset, so a line that
  // ends its text without a newline never equals the same part with one.
  const ids = new Map();
  let nextId = 0;
  const a = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    let id = ids.get(aParts[i]);
    if (id === undefined) {
      id = nextId++;
      ids.set(aParts[i], id);
    }
    a[i] = id + (i === n - 1 && aBare ? BARE_OFFSET : 0);
  }
  const b = new Int32Array(m);
  for (let i = 0; i < m; i++) {
    let id = ids.get(bParts[i]);
    if (id === undefined) {
      id = nextId++;
      ids.set(bParts[i], id);
    }
    b[i] = id + (i === m - 1 && bBare ? BARE_OFFSET : 0);
  }

  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && a[n - 1 - suffix] === b[m - 1 - suffix]) suffix++;
  const runs = [];
  if (prefix > 0) runs.push([KEEP, prefix]);
  runs.push(...editRuns(a.subarray(prefix, n - suffix), b.subarray(prefix, m - suffix)));
  if (suffix > 0) runs.push([KEEP, suffix]);

  // The change runs: each a stretch of deletions and insertions between two kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const [kind, count] of runs) {
    if (kind === KEEP) {
      o += count;
      p += count;
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (kind === DELETE) {
      c.dels += count;
      o += count;
      deleted += count;
    } else {
      c.ins += count;
      p += count;
      inserted += count;
    }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }
  const out = [`${FORMAT} old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) out.push(written('=', aParts[at], at === n - 1 && aBare));
      for (let i = 0; i < c.dels; i++) out.push(written('-', aParts[c.o + i], c.o + i === n - 1 && aBare));
      for (let i = 0; i < c.ins; i++) out.push(written('+', bParts[c.p + i], c.p + i === m - 1 && bBare));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written('=', aParts[at], at === n - 1 && aBare));
  }
  return out.join('');
}
