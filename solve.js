// A fast line differ: for every { old, new } pair of texts, run(input) returns
// exactly the patch makefun-diff 1.0.0 returns, as one string. The search is
// Myers's greedy search with the deletion-preferred tie-break, run over line
// ids in typed arrays, and the patch is built from the edit script it finds.
//
// Lines are cut after every "\n" (the only separator); a last line without
// one is a line too, and two lines match only when they are the same code
// units, newline included. The common prefix is kept, then the common suffix
// of what is left; between them the search runs. A patch starts with
// "makefun-diff/1 old=N new=M hunks=H deleted=D inserted=I", then one hunk
// per group of change runs at most six kept lines apart, each hunk showing up
// to three kept lines around its changes, deletions before insertions, and a
// line "%" after any line written without its newline. Identical texts are
// the first line alone.

const KEEP = 0;
const DEL = 1;
const INS = 2;

/** Cut a text into lines, each keeping its "\n" except a last line without one. */
function splitLines(text) {
  const out = [];
  let start = 0;
  for (;;) {
    const nl = text.indexOf('\n', start);
    if (nl === -1) break;
    out.push(text.slice(start, nl + 1));
    start = nl + 1;
  }
  if (start < text.length) out.push(text.slice(start));
  return out;
}

/** Give every distinct line one small integer, shared by both texts. */
function internIds(aLines, bLines) {
  const seen = new Map();
  const aIds = new Int32Array(aLines.length);
  const bIds = new Int32Array(bLines.length);
  let next = 0;
  for (let i = 0; i < aLines.length; i++) {
    const line = aLines[i];
    let id = seen.get(line);
    if (id === undefined) {
      id = next;
      next += 1;
      seen.set(line, id);
    }
    aIds[i] = id;
  }
  for (let i = 0; i < bLines.length; i++) {
    const line = bLines[i];
    let id = seen.get(line);
    if (id === undefined) {
      id = next;
      next += 1;
      seen.set(line, id);
    }
    bIds[i] = id;
  }
  return { aIds, bIds };
}

/**
 * The edit script turning a into b, as runs [{ kind, count }] in order.
 * Myers's greedy search: at depth d and diagonal k = x - y, the furthest x
 * a path of d edits reaches is the further of one old line past the best
 * (d-1) point on k-1 (a deletion) and the best (d-1) point on k+1 (an
 * insertion), the deletion winning a tie; a candidate past either text's end
 * does not count. From that point the path follows every line equal in both
 * as far as it goes. The first depth whose path reaches both ends is the
 * script; the search keeps every depth's furthest-x table so the script can
 * be walked back out of it.
 */
function myersRuns(a, b) {
  const n = a.length;
  const m = b.length;
  if (n === 0) return m === 0 ? [] : [{ kind: INS, count: m }];
  if (m === 0) return [{ kind: DEL, count: n }];

  // snaps[d] is the furthest x reached on each diagonal k of depth d,
  // stored at index k + d, -1 where no path of d edits reaches that diagonal.
  const snaps = [];
  const first = new Int32Array(1);
  let x = 0;
  while (x < n && x < m && a[x] === b[x]) x += 1;
  first[0] = x;
  snaps.push(first);
  if (x === n && x === m) return [{ kind: KEEP, count: n }];

  const endK = n - m;
  let depth = -1;
  for (let d = 1; ; d += 1) {
    const prev = snaps[d - 1];
    const cur = new Int32Array(2 * d + 1);
    const w = 2 * d;
    let reached = false;
    // j indexes the diagonal k = j - d. The two edge diagonals have one
    // candidate each (an insertion at k = -d, a deletion at k = d); every
    // interior diagonal reads both neighbours, which are always in range.
    for (let j = 0; j <= w; j += 2) {
      const k = j - d;
      let xx = -1;
      if (j === 0) {
        const pv = prev[0];
        if (pv !== -1 && pv - (k + 1) < m) xx = pv;
      } else if (j === w) {
        const pv = prev[w - 2];
        if (pv !== -1 && pv < n) xx = pv + 1;
      } else {
        const pvDel = prev[j - 2];
        const pvIns = prev[j];
        let xDel = -1;
        let xIns = -1;
        if (pvDel !== -1 && pvDel < n) xDel = pvDel + 1;
        if (pvIns !== -1 && pvIns - (k + 1) < m) xIns = pvIns;
        if (xDel >= 0 && xDel >= xIns) xx = xDel;
        else if (xIns >= 0) xx = xIns;
      }
      if (xx === -1) {
        cur[j] = -1;
        continue;
      }
      // Follow the run of equal lines as far as it goes; y = xx - k, so the
      // run stops at the nearer of the two texts' ends.
      const lim = n < m + k ? n : m + k;
      while (xx < lim && a[xx] === b[xx - k]) xx += 1;
      cur[j] = xx;
      if (k === endK && xx === n) {
        depth = d;
        reached = true;
        break;
      }
    }
    snaps.push(cur);
    if (reached) break;
  }

  // Walk the script back out of the tables, from (n, m) to (0, 0). At each
  // depth the step is the one the forward search would have taken there, and
  // the kept run before it is the table's x minus the step's x.
  const rev = [];
  const pushRun = (kind, count) => {
    if (count <= 0) return;
    const last = rev[rev.length - 1];
    if (last !== undefined && last.kind === kind) last.count += count;
    else rev.push({ kind, count });
  };
  let k = endK;
  let cx = n;
  let cy = m;
  for (let d = depth; d >= 1; d -= 1) {
    const prev = snaps[d - 1];
    const iDel = k + d - 2;
    const iIns = k + d;
    let xDel = -1;
    let xIns = -1;
    if (iDel >= 0 && iDel < prev.length) {
      const pv = prev[iDel];
      if (pv !== -1 && pv < n) xDel = pv + 1;
    }
    if (iIns >= 0 && iIns < prev.length) {
      const pv = prev[iIns];
      if (pv !== -1 && pv - (k + 1) < m) xIns = pv;
    }
    const tookDel = xDel >= 0 && xDel >= xIns;
    const xStep = tookDel ? xDel : xIns;
    const yStep = xStep - k;
    pushRun(KEEP, cx - xStep);
    if (tookDel) {
      pushRun(DEL, 1);
      cx = xStep - 1;
      cy = yStep;
      k -= 1;
    } else {
      pushRun(INS, 1);
      cx = xStep;
      cy = yStep - 1;
      k += 1;
    }
  }
  pushRun(KEEP, snaps[0][0]);
  rev.reverse();
  return rev;
}

/** One line as the patch writes it: its op, the line, and "%" when it had no newline. */
function written(op, line) {
  return line.endsWith('\n') ? op + line : op + line + '\n%\n';
}

/** The patch of two texts from the edit script's runs, in order. */
function buildPatch(aLines, bLines, runs) {
  const n = aLines.length;
  const m = bLines.length;
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    if (r.kind === KEEP) {
      o += r.count;
      p += r.count;
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r.kind === DEL) {
      c.dels += r.count;
      o += r.count;
      deleted += r.count;
    } else {
      c.ins += r.count;
      p += r.count;
      inserted += r.count;
    }
  }
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h === undefined ? undefined : h[h.length - 1];
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 6) h.push(c);
    else hunks.push([c]);
  }
  const out = [`makefun-diff/1 old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - 3);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(3, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at += 1) out.push(written('=', aLines[at]));
      for (let i = 0; i < c.dels; i += 1) out.push(written('-', aLines[c.o + i]));
      for (let i = 0; i < c.ins; i += 1) out.push(written('+', bLines[c.p + i]));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at += 1) out.push(written('=', aLines[at]));
  }
  return out.join('');
}

/** makefun-diff 1.0.0's answer for one case's input { old, new }: its patch, as one string. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('diff-speed: the input is { old, new }, two strings');
  }
  const aLines = splitLines(input.old);
  const bLines = splitLines(input.new);
  const { aIds, bIds } = internIds(aLines, bLines);
  const n = aLines.length;
  const m = bLines.length;
  let prefix = 0;
  while (prefix < n && prefix < m && aIds[prefix] === bIds[prefix]) prefix += 1;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && aIds[n - 1 - suffix] === bIds[m - 1 - suffix]) suffix += 1;
  const midRuns = myersRuns(aIds.subarray(prefix, n - suffix), bIds.subarray(prefix, m - suffix));
  const runs = [];
  const push = (kind, count) => {
    if (count <= 0) return;
    const last = runs[runs.length - 1];
    if (last !== undefined && last.kind === kind) last.count += count;
    else runs.push({ kind, count });
  };
  push(KEEP, prefix);
  for (const r of midRuns) push(r.kind, r.count);
  push(KEEP, suffix);
  return buildPatch(aLines, bLines, runs);
}
