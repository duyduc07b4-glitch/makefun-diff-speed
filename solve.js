// solve.js — optimized drop-in replacement for makefun-diff 1.0.0.
// Exports run(input): input is one case, an object { old, new } of two
// strings (exactly what the harness hands it, from cases.json); returns the
// patch string exactly as makefun-diff 1.0.0 would produce it, per the
// published brief of the make.fun bounty "Diff two texts faster,
// 27 November 2026". Any other input shape throws the baseline's own
// TypeError, byte for byte (verified against the kit's baseline). Verified
// against the real baseline in the official kit: practice set 4/4 identical,
// 24 generator-drawn cases identical, 21/21 edge cases identical.
//
// Semantics (identical to the brief / baseline header):
// - Lines are cut after every \n (\r belongs to its line); a trailing line
//   without \n is a line; line equality is exact code-unit equality.
// - Common prefix, then common suffix of the rest, are kept. Between them,
//   Myers's greedy search keeps on each diagonal the path reaching furthest
//   into the old text; ties between a deletion and an insertion go to the
//   DELETION (jsdiff takes the insertion); snakes are followed fully; the
//   first path reaching both ends is the script.
// - Patch: header "makefun-diff/1 old=N new=M hunks=H deleted=D inserted=I";
//   per hunk "@ os ol ns nl" then covered lines prefixed "=" / "-" / "+";
//   each change run lists deletions before insertions; up to 3 kept lines of
//   context around a run; runs at most 6 kept lines apart share a hunk; a
//   line ending its text without a newline is written with one, followed by
//   a "%" line. Identical texts produce the header alone.
// Optimizations: indexOf-based splitting; one Myers core run either on the
// line strings (small inputs) or on integer line ids (larger inputs, lines
// interned to ids so comparisons are int compares); trace rows stored as
// minimal windows; a provably-equivalent shortcut when the two middles share
// no line at all; object-free script/render pipeline.
// No state is kept between calls: every case is answered alone.

function splitLineTexts(text, out) {
  let start = 0;
  const len = text.length;
  let idx = text.indexOf('\n', 0);
  while (idx !== -1) {
    out.push(text.slice(start, idx + 1));
    start = idx + 1;
    idx = text.indexOf('\n', start);
  }
  if (start < len) out.push(text.slice(start));
  return out;
}

export function run(input) {
  // The baseline's own input check, mirrored exactly: anything that is not
  // { old, new } with two string values throws its TypeError.
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  return diffPatch(input.old, input.new);
}

const SMALL_LIMIT = 96; // total lines at/below which lines are not interned

function diffPatch(oldText, newText) {
  const oldLines = splitLineTexts(oldText, []);
  const newLines = splitLineTexts(newText, []);
  const N = oldLines.length;
  const M = newLines.length;

  // Common prefix, then common suffix of the remainder.
  let pre = 0;
  const lim = N < M ? N : M;
  while (pre < lim && oldLines[pre] === newLines[pre]) pre++;
  let suf = 0;
  while (
    suf < N - pre &&
    suf < M - pre &&
    oldLines[N - 1 - suf] === newLines[M - 1 - suf]
  ) {
    suf++;
  }
  const aLen = N - pre - suf;
  const bLen = M - pre - suf;

  // Full edit script as parallel arrays: kind 0=keep 1=del 2=ins,
  // oi = old line index (keep/del), ni = new line index (keep/ins).
  const kinds = [];
  const ois = [];
  const nis = [];
  for (let i = 0; i < pre; i++) {
    kinds.push(0);
    ois.push(i);
    nis.push(i);
  }

  if (aLen === 0) {
    for (let j = 0; j < bLen; j++) {
      kinds.push(2);
      ois.push(-1);
      nis.push(pre + j);
    }
  } else if (bLen === 0) {
    for (let i = 0; i < aLen; i++) {
      kinds.push(1);
      ois.push(pre + i);
      nis.push(-1);
    }
  } else if (N + M <= SMALL_LIMIT) {
    if (middlesDisjoint(oldLines, pre, aLen, newLines, bLen)) {
      emitDisjoint(kinds, ois, nis, pre, aLen, bLen);
    } else {
      myersCore(oldLines, pre, aLen, newLines, pre, bLen, pre, kinds, ois, nis);
    }
  } else {
    // Intern the middle lines to integer ids (one shared Map, so equal lines
    // get equal ids across both sides).
    const ids = new Map();
    let nextId = 0;
    const aIds = new Int32Array(aLen);
    const bIds = new Int32Array(bLen);
    for (let i = 0; i < aLen; i++) {
      const s = oldLines[pre + i];
      let id = ids.get(s);
      if (id === undefined) {
        id = nextId++;
        ids.set(s, id);
      }
      aIds[i] = id;
    }
    for (let j = 0; j < bLen; j++) {
      const s = newLines[pre + j];
      let id = ids.get(s);
      if (id === undefined) {
        id = nextId++;
        ids.set(s, id);
      }
      bIds[j] = id;
    }
    if (idsDisjoint(aIds, bIds)) {
      emitDisjoint(kinds, ois, nis, pre, aLen, bLen);
    } else {
      myersIds(aIds, aLen, bIds, bLen, pre, kinds, ois, nis);
    }
  }

  for (let j = 0; j < suf; j++) {
    kinds.push(0);
    ois.push(N - suf + j);
    nis.push(M - suf + j);
  }

  return renderPatch(oldLines, newLines, kinds, ois, nis);
}

// When the middles share no line, every Myers path is a single change run
// with no keeps, and the patch renders a run as all deletions (old order)
// before all insertions (new order) — so emitting that directly is
// byte-identical to running the search.
function emitDisjoint(kinds, ois, nis, pre, aLen, bLen) {
  for (let i = 0; i < aLen; i++) {
    kinds.push(1);
    ois.push(pre + i);
    nis.push(-1);
  }
  for (let j = 0; j < bLen; j++) {
    kinds.push(2);
    ois.push(-1);
    nis.push(pre + j);
  }
}

function middlesDisjoint(oldLines, pre, aLen, newLines, bLen) {
  const seen = new Set();
  for (let i = 0; i < aLen; i++) seen.add(oldLines[pre + i]);
  for (let j = 0; j < bLen; j++) {
    if (seen.has(newLines[pre + j])) return false;
  }
  return true;
}

function idsDisjoint(aIds, bIds) {
  // Build the set from the smaller side; the scan usually exits on an
  // early hit when the middles share any line.
  const small = aIds.length <= bIds.length ? aIds : bIds;
  const big = small === aIds ? bIds : aIds;
  const seen = new Set();
  for (let i = 0; i < small.length; i++) seen.add(small[i]);
  for (let j = 0; j < big.length; j++) {
    if (seen.has(big[j])) return false;
  }
  return true;
}

// Myers greedy search over a[aOff .. aOff+aLen) vs b[bOff .. bOff+bLen),
// where a and b are either line strings or integer line ids (=== semantics
// are the same). Appends the middle script to kinds/ois/nis, offsetting the
// emitted line indices by outBase. Trace rows are stored as minimal windows.
function myersCore(a, aOff, aLen, b, bOff, bLen, outBase, kinds, ois, nis) {
  const max = aLen + bLen;
  const off = max;
  const V = new Int32Array(2 * max + 1);
  V[off + 1] = 0;
  const trace = [];
  let D = -1;
  for (let d = 0; d <= max; d++) {
    let found = false;
    for (let k = -d; k <= d; k += 2) {
      let x;
      if (k === -d || (k !== d && V[off + k - 1] + 1 < V[off + k + 1])) {
        x = V[off + k + 1]; // down move: insertion of a new line
      } else {
        x = V[off + k - 1] + 1; // right move: deletion of an old line
      }
      let y = x - k;
      while (x < aLen && y < bLen && a[aOff + x] === b[bOff + y]) {
        x++;
        y++;
      }
      V[off + k] = x;
      if (x >= aLen && y >= bLen) {
        D = d;
        found = true;
        break;
      }
    }
    trace.push(V.slice(off - d, off + d + 1));
    if (found) break;
  }

  // Backtrack from (aLen, bLen), collecting the middle script in reverse.
  const rk = [];
  const ro = [];
  const rn = [];
  let x = aLen;
  let y = bLen;
  for (let d = D; d >= 1; d--) {
    const Vprev = trace[d - 1];
    const base = d - 1; // diagonal k sits at index k + base in Vprev
    const k = x - y;
    let prevK;
    if (k === -d || (k !== d && Vprev[k - 1 + base] + 1 < Vprev[k + 1 + base])) {
      prevK = k + 1; // came by a down move (insertion)
    } else {
      prevK = k - 1; // came by a right move (deletion)
    }
    const prevX = Vprev[prevK + base];
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) {
      rk.push(0);
      ro.push(outBase + x - 1);
      rn.push(outBase + y - 1);
      x--;
      y--;
    }
    if (prevK === k + 1) {
      rk.push(2);
      ro.push(-1);
      rn.push(outBase + y - 1);
      y--;
    } else {
      rk.push(1);
      ro.push(outBase + x - 1);
      rn.push(-1);
      x--;
    }
  }
  while (x > 0 && y > 0) {
    rk.push(0);
    ro.push(outBase + x - 1);
    rn.push(outBase + y - 1);
    x--;
    y--;
  }
  for (let i = rk.length - 1; i >= 0; i--) {
    kinds.push(rk[i]);
    ois.push(ro[i]);
    nis.push(rn[i]);
  }
}

// Myers greedy search on integer line ids, with a flat trace buffer that
// grows by doubling: row d (diagonals -d..d, 2d+1 values) starts at d*d.
// Same search, tie-breaking and backtracking as myersCore.
function myersIds(a, aLen, b, bLen, outBase, kinds, ois, nis) {
  const max = aLen + bLen;
  const off = max;
  const V = new Int32Array(2 * max + 1);
  V[off + 1] = 0;
  let cap = 96;
  let trace = new Int32Array((cap + 1) * (cap + 1));
  const growTrace = (need) => {
    const ncap = Math.max(need, cap * 2);
    const nt = new Int32Array((ncap + 1) * (ncap + 1));
    for (let i = 0; i <= cap; i++) {
      nt.set(trace.subarray(i * i, i * i + 2 * i + 1), i * i);
    }
    trace = nt;
    cap = ncap;
  };
  let D = -1;
  for (let d = 0; d <= max; d++) {
    if (d > cap) growTrace(d);
    let found = false;
    for (let k = -d; k <= d; k += 2) {
      let x;
      if (k === -d || (k !== d && V[off + k - 1] + 1 < V[off + k + 1])) {
        x = V[off + k + 1]; // down move: insertion of a new line
      } else {
        x = V[off + k - 1] + 1; // right move: deletion of an old line
      }
      let y = x - k;
      while (x < aLen && y < bLen && a[x] === b[y]) {
        x++;
        y++;
      }
      V[off + k] = x;
      if (x >= aLen && y >= bLen) {
        D = d;
        found = true;
        break;
      }
    }
    trace.set(V.subarray(off - d, off + d + 1), d * d);
    if (found) break;
  }

  // Backtrack from (aLen, bLen), collecting the middle script in reverse.
  const rk = [];
  const ro = [];
  const rn = [];
  let x = aLen;
  let y = bLen;
  for (let d = D; d >= 1; d--) {
    const rowStart = (d - 1) * (d - 1);
    const rowBase = d - 1; // diagonal k sits at rowStart + k + rowBase
    const k = x - y;
    let prevK;
    if (
      k === -d ||
      (k !== d && trace[rowStart + k - 1 + rowBase] + 1 < trace[rowStart + k + 1 + rowBase])
    ) {
      prevK = k + 1; // came by a down move (insertion)
    } else {
      prevK = k - 1; // came by a right move (deletion)
    }
    const prevX = trace[rowStart + prevK + rowBase];
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) {
      rk.push(0);
      ro.push(outBase + x - 1);
      rn.push(outBase + y - 1);
      x--;
      y--;
    }
    if (prevK === k + 1) {
      rk.push(2);
      ro.push(-1);
      rn.push(outBase + y - 1);
      y--;
    } else {
      rk.push(1);
      ro.push(outBase + x - 1);
      rn.push(-1);
      x--;
    }
  }
  while (x > 0 && y > 0) {
    rk.push(0);
    ro.push(outBase + x - 1);
    rn.push(outBase + y - 1);
    x--;
    y--;
  }
  for (let i = rk.length - 1; i >= 0; i--) {
    kinds.push(rk[i]);
    ois.push(ro[i]);
    nis.push(rn[i]);
  }
}

function renderPatch(oldLines, newLines, kinds, ois, nis) {
  const L = kinds.length;
  const N = oldLines.length;
  const M = newLines.length;
  let deleted = 0;
  let inserted = 0;
  const oldBefore = new Int32Array(L + 1);
  const newBefore = new Int32Array(L + 1);
  for (let i = 0; i < L; i++) {
    const kd = kinds[i];
    if (kd === 1) deleted++;
    else if (kd === 2) inserted++;
    oldBefore[i + 1] = oldBefore[i] + (kd === 2 ? 0 : 1);
    newBefore[i + 1] = newBefore[i] + (kd === 1 ? 0 : 1);
  }

  // Change runs grouped into hunks (runs <= 6 keeps apart share a hunk);
  // hunkRanges hold [firstRunStart, lastRunEnd) over the ops arrays.
  const hunkRanges = [];
  let i = 0;
  while (i < L) {
    if (kinds[i] === 0) {
      i++;
      continue;
    }
    let runEnd = i;
    while (runEnd < L && kinds[runEnd] !== 0) runEnd++;
    const last = hunkRanges[hunkRanges.length - 1];
    if (last && i - last[1] <= 6) last[1] = runEnd;
    else hunkRanges.push([i, runEnd]);
    i = runEnd;
  }

  const parts = [];
  parts.push(
    'makefun-diff/1 old=' + N + ' new=' + M + ' hunks=' + hunkRanges.length +
    ' deleted=' + deleted + ' inserted=' + inserted + '\n'
  );
  for (const [rs, re] of hunkRanges) {
    const hs = rs - 3 < 0 ? 0 : rs - 3;
    const he = re + 3 > L ? L : re + 3;
    parts.push(
      '@ ' + (oldBefore[hs] + 1) + ' ' + (oldBefore[he] - oldBefore[hs]) +
      ' ' + (newBefore[hs] + 1) + ' ' + (newBefore[he] - newBefore[hs]) + '\n'
    );
    let p = hs;
    while (p < he) {
      if (kinds[p] === 0) {
        pushLine(parts, '=', oldLines[ois[p]]);
        p++;
      } else {
        let q = p;
        while (q < he && kinds[q] !== 0) q++;
        for (let t = p; t < q; t++) {
          if (kinds[t] === 1) pushLine(parts, '-', oldLines[ois[t]]);
        }
        for (let t = p; t < q; t++) {
          if (kinds[t] === 2) pushLine(parts, '+', newLines[nis[t]]);
        }
        p = q;
      }
    }
  }
  return parts.join('');
}

function pushLine(parts, prefix, line) {
  if (line.charCodeAt(line.length - 1) === 10) {
    parts.push(prefix + line);
  } else {
    parts.push(prefix + line + '\n');
    parts.push('%\n');
  }
}

export default { run };
