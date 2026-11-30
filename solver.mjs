// Rubik's Cube solver — my own two-phase (Kociemba) implementation, written in this
// session. No code is copied from min2phase / kociemba / Cube Explorer / cubejs.
// The six quarter-turn tables are the cube's own move definitions (the kit's
// generator/subject/cube.mjs names the same 18 moves); everything else — the
// coordinates, the move tables, the pruning tables, the search — is built here
// from the algorithm's definitions.
//
// Coordinates (Kociemba's scheme, re-derived here):
//   phase 1: corner twist 0..2186, edge flip 0..2047, UD-slice edge set 0..494
//   phase 2: corner permutation 0..40319, UD-edge permutation 0..40319,
//            slice-edge permutation 0..23
// Pruning tables are built at run time by breadth-first search (no tables are
// shipped in the repo, so the repo stays small). The search is iterative
// deepening over the total length, budgeted by NODE COUNT only — never by the
// wall clock — so two executions write the same bytes.

export const FACES = 'URFDLB';

// The six face quarter-turns as cubie tables. cp[to] is the corner that moves
// to position `to`; co[to] the twist added there; same for edges.
// Corners: 0 URF, 1 UFL, 2 ULB, 3 UBR, 4 DFR, 5 DLF, 6 DBL, 7 DRB.
// Edges:   0 UR, 1 UF, 2 UL, 3 UB, 4 DR, 5 DF, 6 DL, 7 DB, 8 FR, 9 FL, 10 BL, 11 BR.
const QT = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // U
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // R
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] }, // F
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // D
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // L
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] }, // B
];

export const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// Facelet indices of each corner / edge slot, in Kociemba's facelet order
// (faces U,R,F,D,L,B, nine facelets each, row by row). A corner slot lists its
// U/D facelet first, then the other two in cyclic order.
const CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25],
  [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// Binomial coefficients C[n][k] for n <= 12.
const C = [];
for (let n = 0; n <= 12; n++) {
  C[n] = [];
  for (let k = 0; k <= 4; k++) C[n][k] = (k === 0 || k === n) ? 1 : (k > n ? 0 : C[n - 1][k - 1] + C[n - 1][k]);
}
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];

// ---- cubie state: plain arrays { cp, co, ep, eo } ----
export function solvedState() {
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
}

function applyQuarterC(cp, co, f) {
  const t = QT[f];
  const ncp = new Array(8), nco = new Array(8);
  for (let i = 0; i < 8; i++) { ncp[i] = cp[t.cp[i]]; nco[i] = (co[t.cp[i]] + t.co[i]) % 3; }
  for (let i = 0; i < 8; i++) { cp[i] = ncp[i]; co[i] = nco[i]; }
}
function applyQuarterE(ep, eo, f) {
  const t = QT[f];
  const nep = new Array(12), neo = new Array(12);
  for (let i = 0; i < 12; i++) { nep[i] = ep[t.ep[i]]; neo[i] = (eo[t.ep[i]] + t.eo[i]) % 2; }
  for (let i = 0; i < 12; i++) { ep[i] = nep[i]; eo[i] = neo[i]; }
}
/** Apply move m (face*3+power: 0 quarter, 1 half, 2 counter-quarter) to a state. */
export function applyMove(st, m) {
  const f = (m / 3) | 0, times = (m % 3) + 1;
  for (let k = 0; k < times; k++) { applyQuarterC(st.cp, st.co, f); applyQuarterE(st.ep, st.eo, f); }
  return st;
}
export function isSolved(st) {
  for (let i = 0; i < 8; i++) if (st.cp[i] !== i || st.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (st.ep[i] !== i || st.eo[i] !== 0) return false;
  return true;
}

// ---- facelet string <-> cubie state ----
export function fromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const st = solvedState();
  const seenC = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const a = s[CORNER_FACELET[i][ori]], b = s[CORNER_FACELET[i][(ori + 1) % 3]], c = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === a && cc[1] === b && cc[2] === c);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    st.cp[i] = j; st.co[i] = ori;
  }
  const seenE = new Set();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]], b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    st.ep[i] = j; st.eo[i] = o;
  }
  if (toFacelets(st) !== s) return null;
  return st;
}
export function toFacelets(st) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + st.co[i]) % 3]] = CORNER_COLOR[st.cp[i]][n];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + st.eo[i]) % 2]] = EDGE_COLOR[st.ep[i]][n];
  return out.join('');
}

// ---- coordinates ----
export function twistOf(co) { let t = 0; for (let i = 0; i < 7; i++) t = t * 3 + co[i]; return t; }
export function flipOf(eo) { let f = 0; for (let i = 0; i < 11; i++) f = f * 2 + eo[i]; return f; }
export function sliceOf(ep) {
  const p = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) p.push(i);
  return C[p[0]][1] + C[p[1]][2] + C[p[2]][3] + C[p[3]][4];
}
function permIndex(a, n) {
  let idx = 0;
  for (let i = 0; i < n; i++) { let c = 0; for (let j = i + 1; j < n; j++) if (a[j] < a[i]) c++; idx = idx * (n - i) + c; }
  return idx;
}
export function cpIndex(cp) { return permIndex(cp, 8); }
export function epUDIndex(ep) { return permIndex(ep.slice(0, 8), 8); }
export function slicePermIndex(ep) { return permIndex([ep[8] - 8, ep[9] - 8, ep[10] - 8, ep[11] - 8], 4); }

function decodePerm(idx, n, out) {
  const avail = [];
  for (let i = 0; i < n; i++) avail.push(i);
  for (let i = 0; i < n; i++) { const f = FACT[n - 1 - i]; const d = (idx / f) | 0; idx %= f; out[i] = avail[d]; avail.splice(d, 1); }
  return out;
}
function decodeTwist(t, co) {
  let sum = 0;
  for (let i = 6; i >= 0; i--) { co[i] = t % 3; sum += co[i]; t = (t / 3) | 0; }
  co[7] = (3 - (sum % 3)) % 3;
}
function decodeFlip(f, eo) {
  let sum = 0;
  for (let i = 10; i >= 0; i--) { eo[i] = f % 2; sum += eo[i]; f = (f / 2) | 0; }
  eo[11] = sum % 2;
}
function decodeSlice(s, ep) {
  const p = [0, 0, 0, 0];
  let rem = s, prev = 12;
  for (let k = 3; k >= 0; k--) {
    let n = Math.min(prev - 1, 11);
    while (n > k && C[n][k + 1] > rem) n--;
    if (n < k) n = k;
    p[k] = n; rem -= C[n][k + 1]; prev = n;
  }
  let u = 0;
  for (let i = 0, sIdx = 0; i < 12; i++) {
    if (sIdx < 4 && i === p[sIdx]) { ep[i] = 8 + sIdx; sIdx++; }
    else { ep[i] = u; u++; }
  }
}

// ---- move tables (built from representative cubes) ----
let twistMove, flipMove, sliceMove, cpMove, epMove, slicePermMove;
let flipSlicePrun, twistSlicePrun, cpSlicePrun, epSlicePrun;

// Phase-2 moves: U,U2,U', D,D2,D', R2,L2,F2,B2 (as move numbers).
export const P2 = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

// Move-try order for the depth-first searches. Order 0 is the natural order;
// other orders start the search in a different region of the tree, so an
// aborted pass retried with a new order samples fresh phase-1 solutions
// instead of re-walking the same prefix. Deterministic in the seed.
const MOVE_ORDER = new Array(18);
const P2_ORDER = new Array(10);
function setOrder(seed) {
  for (let i = 0; i < 18; i++) MOVE_ORDER[i] = seed === 2 ? 17 - i : (i + seed * 6) % 18;
  for (let i = 0; i < 10; i++) P2_ORDER[i] = seed === 2 ? 9 - i : (i + seed * 3) % 10;
}
setOrder(0);
const PARTNER = [3, 4, 5, 0, 1, 2];

function buildMoveTables() {
  twistMove = new Uint16Array(2187 * 18);
  {
    const cp = [0, 1, 2, 3, 4, 5, 6, 7], co = new Array(8);
    for (let t = 0; t < 2187; t++) {
      decodeTwist(t, co);
      for (let m = 0; m < 18; m++) {
        const c2 = cp.slice(), o2 = co.slice();
        const f = (m / 3) | 0, times = (m % 3) + 1;
        for (let k = 0; k < times; k++) applyQuarterC(c2, o2, f);
        twistMove[t * 18 + m] = twistOf(o2);
      }
    }
  }
  flipMove = new Uint16Array(2048 * 18);
  sliceMove = new Uint16Array(495 * 18);
  {
    const ep = new Array(12), eo = new Array(12);
    for (let f = 0; f < 2048; f++) {
      decodeFlip(f, eo);
      for (let i = 0; i < 12; i++) ep[i] = i;
      for (let m = 0; m < 18; m++) {
        const e2 = ep.slice(), o2 = eo.slice();
        const fa = (m / 3) | 0, times = (m % 3) + 1;
        for (let k = 0; k < times; k++) applyQuarterE(e2, o2, fa);
        flipMove[f * 18 + m] = flipOf(o2);
      }
    }
    for (let s = 0; s < 495; s++) {
      decodeSlice(s, ep);
      for (let i = 0; i < 12; i++) eo[i] = 0;
      for (let m = 0; m < 18; m++) {
        const e2 = ep.slice(), o2 = eo.slice();
        const fa = (m / 3) | 0, times = (m % 3) + 1;
        for (let k = 0; k < times; k++) applyQuarterE(e2, o2, fa);
        sliceMove[s * 18 + m] = sliceOf(e2);
      }
    }
  }
  cpMove = new Uint16Array(40320 * 10);
  {
    const cp = new Array(8), co = [0, 0, 0, 0, 0, 0, 0, 0];
    for (let c = 0; c < 40320; c++) {
      decodePerm(c, 8, cp);
      for (let k = 0; k < 10; k++) {
        const m = P2[k];
        const c2 = cp.slice(), o2 = co.slice();
        const f = (m / 3) | 0, times = (m % 3) + 1;
        for (let q = 0; q < times; q++) applyQuarterC(c2, o2, f);
        cpMove[c * 10 + k] = cpIndex(c2);
      }
    }
  }
  epMove = new Uint16Array(40320 * 10);
  slicePermMove = new Uint8Array(24 * 10);
  {
    const ep = new Array(12), eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    for (let e = 0; e < 40320; e++) {
      decodePerm(e, 8, ep);
      ep[8] = 8; ep[9] = 9; ep[10] = 10; ep[11] = 11;
      for (let k = 0; k < 10; k++) {
        const m = P2[k];
        const e2 = ep.slice(), o2 = eo.slice();
        const f = (m / 3) | 0, times = (m % 3) + 1;
        for (let q = 0; q < times; q++) applyQuarterE(e2, o2, f);
        epMove[e * 10 + k] = epUDIndex(e2);
      }
    }
    for (let s = 0; s < 24; s++) {
      const v = [0, 0, 0, 0];
      decodePerm(s, 4, v);
      for (let i = 0; i < 8; i++) ep[i] = i;
      for (let i = 0; i < 4; i++) ep[8 + i] = v[i] + 8;
      for (let k = 0; k < 10; k++) {
        const m = P2[k];
        const e2 = ep.slice(), o2 = eo.slice();
        const f = (m / 3) | 0, times = (m % 3) + 1;
        for (let q = 0; q < times; q++) applyQuarterE(e2, o2, f);
        slicePermMove[s * 10 + k] = slicePermIndex(e2);
      }
    }
  }
}

// ---- pruning tables (BFS at run time) ----
function bfsPrun(size, start, next) {
  const prun = new Uint8Array(size);
  prun.fill(255);
  const queue = new Int32Array(size);
  let head = 0, tail = 0, maxD = 0;
  prun[start] = 0;
  queue[tail++] = start;
  while (head < tail) {
    const idx = queue[head++];
    const d = prun[idx];
    next(idx, d, (nidx) => {
      if (prun[nidx] === 255) { prun[nidx] = d + 1; if (d + 1 > maxD) maxD = d + 1; queue[tail++] = nidx; }
    });
  }
  let unreached = 0;
  for (let i = 0; i < size; i++) if (prun[i] === 255) { prun[i] = 0; unreached++; }
  return { prun, maxD, unreached };
}

function buildPruningTables() {
  // flip x slice: idx = slice*2048 + flip. Solved: flip 0, slice 494.
  {
    const r = bfsPrun(2048 * 495, 494 * 2048, (idx, _d, visit) => {
      const flip = idx & 2047, slice = (idx / 2048) | 0;
      const fb = flip * 18, sb = slice * 18;
      for (let m = 0; m < 18; m++) visit(sliceMove[sb + m] * 2048 + flipMove[fb + m]);
    });
    flipSlicePrun = r.prun;
    pruneStats.flipSlice = r;
  }
  // twist x slice: idx = slice*2187 + twist.
  {
    const r = bfsPrun(2187 * 495, 494 * 2187, (idx, _d, visit) => {
      const twist = idx % 2187, slice = (idx / 2187) | 0;
      const tb = twist * 18, sb = slice * 18;
      for (let m = 0; m < 18; m++) visit(sliceMove[sb + m] * 2187 + twistMove[tb + m]);
    });
    twistSlicePrun = r.prun;
    pruneStats.twistSlice = r;
  }
  // corner-perm x slice-perm (phase 2): idx = slicePerm*40320 + cp.
  {
    const r = bfsPrun(40320 * 24, 0, (idx, _d, visit) => {
      const cp = idx % 40320, sp = (idx / 40320) | 0;
      const cb = cp * 10, sb = sp * 10;
      for (let k = 0; k < 10; k++) visit(slicePermMove[sb + k] * 40320 + cpMove[cb + k]);
    });
    cpSlicePrun = r.prun;
    pruneStats.cpSlice = r;
  }
  // edge-perm x slice-perm (phase 2): idx = slicePerm*40320 + ep.
  {
    const r = bfsPrun(40320 * 24, 0, (idx, _d, visit) => {
      const ep = idx % 40320, sp = (idx / 40320) | 0;
      const eb = ep * 10, sb = sp * 10;
      for (let k = 0; k < 10; k++) visit(slicePermMove[sb + k] * 40320 + epMove[eb + k]);
    });
    epSlicePrun = r.prun;
    pruneStats.epSlice = r;
  }
}

export const pruneStats = {};
let tablesBuilt = false;
export function getTables() {
  initTables();
  return { twistMove, flipMove, sliceMove, cpMove, epMove, slicePermMove, flipSlicePrun, twistSlicePrun, cpSlicePrun, epSlicePrun };
}
export function initTables() {
  if (tablesBuilt) return;
  buildMoveTables();
  buildPruningTables();
  tablesBuilt = true;
}

// ---- search ----
// Tunable budgets (node counts only — never the clock, so runs are identical).
export const TOTAL_NODE_BUDGET = 600000000; // shared by the whole set of 10
export const PASS_NODE_CAP = 30000000;      // max nodes spent on one improvement pass
export const TRY_NODE_CAP = 20000;          // max nodes spent on one phase-2 try (improvement)
export const GUARANTEE_TRY_CAP = 1000000;   // ... on a guarantee pass (must not fail spuriously)
export const MAX_ORDER_RETRIES = 8;         // extra move orders tried on an aborted target
// A phase-1 solution at depth d1 is only worth trying when the phase-2
// budget left (totalLim - d1) is at least MIN_P2: shorter phase-2 solutions
// are so rare that traversing to that depth is wasted nodes.
export const MIN_P2 = 8;
export const GUARANTEE_LIMIT = 22;         // first solution: at most this many moves
export const MIN_TARGET_LEN = 14;          // par never goes below 14; stop here

const ctx = {
  nodes: 0, nodeLimit: 0, aborted: false,
  tryStart: 0, tryCap: 0, tryAborted: false, tries: 0,
  n1: 0, n2: 0, // dfs1 / dfs2 entry counts (tuning visibility)
  start: null, // the scrambled cubie state
  path1: new Array(13), path2: new Array(24),
  found: null, // { len, moves } once a pass succeeds
  totalLim: 22,
};

function h1(tw, fl, sl) {
  const a = flipSlicePrun[sl * 2048 + fl];
  const b = twistSlicePrun[sl * 2187 + tw];
  return a > b ? a : b;
}
function h2(cp, ep, sp) {
  const a = cpSlicePrun[sp * 40320 + cp];
  const b = epSlicePrun[sp * 40320 + ep];
  return a > b ? a : b;
}

// Phase-2 depth-first search. Returns true when a solution is recorded.
function dfs2(cp, ep, sp, depth, limit2, prevFace) {
  if (ctx.aborted || ctx.tryAborted) return false;
  ctx.nodes++;
  ctx.n2++;
  if (ctx.nodes > ctx.nodeLimit) { ctx.aborted = true; return false; }
  if (ctx.nodes - ctx.tryStart > ctx.tryCap) { ctx.tryAborted = true; return false; }
  if (cp === 0 && ep === 0 && sp === 0) { ctx.found2len = depth; return true; }
  if (depth + h2(cp, ep, sp) > limit2) return false;
  if (depth === limit2) return false;
  const cb = cp * 10, eb = ep * 10, sb = sp * 10;
  for (let oi = 0; oi < 10; oi++) {
    const k = P2_ORDER[oi];
    const m = P2[k], f = (m / 3) | 0;
    if (f === prevFace) continue;
    if (PARTNER[f] === prevFace && prevFace > f) continue;
    ctx.path2[depth] = m;
    if (dfs2(cpMove[cb + k], epMove[eb + k], slicePermMove[sb + k], depth + 1, limit2, f)) return true;
    if (ctx.aborted || ctx.tryAborted) return false;
  }
  return false;
}

// Try phase 2 from the end of a phase-1 sequence of length d1.
function tryPhase2(d1) {
  const st = solvedState();
  st.cp = ctx.start.cp.slice(); st.co = ctx.start.co.slice();
  st.ep = ctx.start.ep.slice(); st.eo = ctx.start.eo.slice();
  for (let i = 0; i < d1; i++) applyMove(st, ctx.path1[i]);
  const cp = cpIndex(st.cp), ep = epUDIndex(st.ep), sp = slicePermIndex(st.ep);
  const limit2 = ctx.totalLim - d1;
  if (limit2 < 0) return false;
  if (h2(cp, ep, sp) > limit2) return false;
  ctx.tries++;
  ctx.tryStart = ctx.nodes;
  ctx.tryAborted = false;
  ctx.found2len = -1;
  if (!dfs2(cp, ep, sp, 0, limit2, -1)) return false;
  const moves = ctx.path1.slice(0, d1).concat(ctx.path2.slice(0, ctx.found2len));
  ctx.found = moves;
  return true;
}

// Phase-1 depth-first search to an exact depth limit d1lim. A subgroup hit is
// only handed to phase 2 at depth exactly d1lim (shallower hits were already
// tried by the earlier, smaller d1lim passes), which makes phase-1 solutions
// come out shortest-first.
function dfs1(tw, fl, sl, depth, d1lim, prevFace) {
  if (ctx.aborted) return false;
  ctx.nodes++;
  ctx.n1++;
  if (ctx.nodes > ctx.nodeLimit) { ctx.aborted = true; return false; }
  const h = h1(tw, fl, sl);
  if (depth + h > d1lim) return false;
  if (h === 0) {
    if (depth === d1lim && tryPhase2(depth)) return true;
    if (depth === d1lim) return false;
  }
  if (depth === d1lim) return false;
  for (let oi = 0; oi < 18; oi++) {
    const m = MOVE_ORDER[oi];
    const f = (m / 3) | 0;
    if (f === prevFace) continue;
    if (PARTNER[f] === prevFace && prevFace > f) continue;
    ctx.path1[depth] = m;
    if (dfs1(twistMove[tw * 18 + m], flipMove[fl * 18 + m], sliceMove[sl * 18 + m], depth + 1, d1lim, f)) return true;
    if (ctx.aborted) return false;
  }
  return false;
}

// One pass: look for a solution of at most totalLim moves, spending at most
// nodeLimit nodes. Always returns { moves, nodes, aborted }: moves is the
// move list or null; aborted tells whether the node budget (rather than the
// tree) ended the pass.
function searchPass(start, totalLim, nodeLimit, tryCap, orderSeed) {
  setOrder(orderSeed);
  ctx.start = start;
  ctx.nodes = 0;
  ctx.n1 = 0; ctx.n2 = 0;
  ctx.nodeLimit = nodeLimit;
  ctx.aborted = false;
  ctx.tryCap = tryCap;
  ctx.tries = 0;
  ctx.found = null;
  ctx.totalLim = totalLim;
  const tw0 = twistOf(start.co), fl0 = flipOf(start.eo), sl0 = sliceOf(start.ep);
  const p1lb = h1(tw0, fl0, sl0);
  const d1max = Math.min(12, totalLim - MIN_P2);
  if (d1max < p1lb) return { moves: null, nodes: 0, aborted: false, tries: 0, n1: 0, n2: 0, skipped: true };
  for (let d1lim = p1lb; d1lim <= d1max; d1lim++) {
    if (dfs1(tw0, fl0, sl0, 0, d1lim, -1)) return { moves: ctx.found, nodes: ctx.nodes, aborted: false, tries: ctx.tries, n1: ctx.n1, n2: ctx.n2, skipped: false };
    if (ctx.aborted) break;
  }
  return { moves: null, nodes: ctx.nodes, aborted: ctx.aborted, tries: ctx.tries, n1: ctx.n1, n2: ctx.n2, skipped: false };
}

// Merge adjacent same-face moves (U U -> U2, U U' -> nothing, ...). Exact.
export function normalize(moves) {
  const out = [];
  for (const m of moves) {
    const f = (m / 3) | 0, p = (m % 3) + 1; // quarter turns clockwise
    const last = out.length - 1;
    if (last >= 0 && ((out[last] / 3) | 0) === f) {
      const lp = (out[last] % 3) + 1;
      const sum = (lp + p) % 4;
      if (sum === 0) out.pop();
      else out[last] = f * 3 + (sum - 1);
    } else out.push(m);
  }
  return out;
}

function verify(start, moves) {
  const st = solvedState();
  st.cp = start.cp.slice(); st.co = start.co.slice();
  st.ep = start.ep.slice(); st.eo = start.eo.slice();
  for (const m of moves) applyMove(st, m);
  return isSolved(st);
}

// ---- inverse cube ----
// The inverse of a cubie state: invCp[cp[i]] = i, and the twist flips sign.
export function inverseState(st) {
  const inv = solvedState();
  for (let i = 0; i < 8; i++) { inv.cp[st.cp[i]] = i; inv.co[st.cp[i]] = (3 - st.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { inv.ep[st.ep[i]] = i; inv.eo[st.ep[i]] = st.eo[i]; }
  return inv;
}
export function inverseFacelets(s) {
  const st = fromFacelets(s);
  if (st === null) return null;
  return toFacelets(inverseState(st));
}
// The inverse of a move list: reverse the order, invert each move.
export function invertMoves(moves) {
  const out = new Array(moves.length);
  for (let i = 0; i < moves.length; i++) {
    const m = moves[moves.length - 1 - i];
    const p = m % 3;
    out[i] = ((m / 3) | 0) * 3 + (p === 0 ? 2 : p === 2 ? 0 : 1);
  }
  return out;
}

// Solve one cube. `share` is this cube's node budget. Returns { moves, nodes }.
// Always returns a valid (verified) solution when one is found; on total
// failure returns an empty move list so the answer file stays well-formed.
// Per-pass log for tuning (dev visibility; the entry never reads it).
export const passLog = [];

export function solveCubeBudgeted(facelets, share) {
  const start = fromFacelets(facelets);
  if (start === null) return { moves: [], nodes: 0 };
  if (isSolved(start)) return { moves: [], nodes: 0 };
  let used = 0;
  const runPass = (lim, budget, tryCap, orderSeed) => {
    const r = searchPass(start, lim, budget, tryCap, orderSeed);
    used += r.nodes;
    passLog.push({ lim, nodes: r.nodes, tries: r.tries, n1: r.n1, n2: r.n2, order: orderSeed, outcome: r.moves !== null ? 'found' : (r.skipped ? 'skipped' : (r.aborted ? 'aborted' : 'none')) });
    return r;
  };
  // Guarantee pass: a first solution of at most 22 moves (like the baseline).
  let best = runPass(GUARANTEE_LIMIT, share, GUARANTEE_TRY_CAP, 0);
  if (best.moves === null) best = runPass(GUARANTEE_LIMIT, share * 4, GUARANTEE_TRY_CAP, 0);
  if (best.moves === null) best = runPass(24, share * 4, GUARANTEE_TRY_CAP, 0);
  if (best.moves === null) best = runPass(28, share * 4, GUARANTEE_TRY_CAP, 0);
  if (best.moves === null) return { moves: [], nodes: used };
  let bestMoves = best.moves;
  // Improvement passes: walk the target length down from best-1. A pass that
  // runs out of nodes proves nothing: retry the same target with a new move
  // order (a fresh region of the tree), then give up on it and go shorter.
  // A pass that finishes the whole tree with no solution proves no shorter
  // solution exists in the searched depth range, so stop. Never retry the
  // same target with the same order: a deterministic re-run would re-walk
  // the same prefix.
  let remaining = share - used;
  let target = bestMoves.length - 1;
  let orderSeed = 0;
  while (target >= MIN_TARGET_LEN && remaining > 0) {
    const cap = remaining < PASS_NODE_CAP ? remaining : PASS_NODE_CAP;
    const r = runPass(target, cap, TRY_NODE_CAP, orderSeed);
    remaining = share - used;
    if (r.moves !== null) { bestMoves = r.moves; target = bestMoves.length - 1; orderSeed = 0; }
    else if (!r.aborted) break;
    else if (orderSeed < MAX_ORDER_RETRIES) orderSeed++;
    else { target--; orderSeed = 0; }
  }
  const merged = normalize(bestMoves);
  const finalMoves = verify(start, merged) ? merged : (verify(start, bestMoves) ? bestMoves : []);
  return { moves: finalMoves, nodes: used };
}

// ---- whole-cube rotations (change the two-phase axis) ----
// A facelet's 3D position and outward normal, from the net in the kit's
// cube.mjs header (U row 0 is the B side, D row 0 the F side, R/B mirrored
// as seen from outside). Faces: 0 U, 1 R, 2 F, 3 D, 4 L, 5 B.
function faceletGeom(idx) {
  const face = (idx / 9) | 0, r = ((idx % 9) / 3) | 0, c = idx % 3;
  switch (face) {
    case 0: return { p: [c - 1, 1, r - 1], n: [0, 1, 0] };
    case 1: return { p: [1, 1 - r, 1 - c], n: [1, 0, 0] };
    case 2: return { p: [c - 1, 1 - r, 1], n: [0, 0, 1] };
    case 3: return { p: [c - 1, -1, 1 - r], n: [0, -1, 0] };
    case 4: return { p: [-1, 1 - r, c - 1], n: [-1, 0, 0] };
    default: return { p: [1 - c, 1 - r, -1], n: [0, 0, -1] };
  }
}
const GEOM_KEY = new Map();
for (let i = 0; i < 54; i++) {
  const g = faceletGeom(i);
  GEOM_KEY.set(g.p.join(',') + '|' + g.n.join(','), i);
}
// Rotations as coordinate maps (proper rotations, so clockwise stays clockwise).
// X: +90 deg about x — new U is old B, new D old F (axis B/F).
// Z: +90 deg about z — new U is old R, new D old L (axis R/L).
const ROTATIONS = [
  { name: 'I', map: ([x, y, z]) => [x, y, z], rotFace: [0, 1, 2, 3, 4, 5] },
  { name: 'X', map: ([x, y, z]) => [x, -z, y], rotFace: [2, 1, 3, 5, 4, 0] },
  { name: 'Z', map: ([x, y, z]) => [-y, x, z], rotFace: [4, 0, 2, 1, 3, 5] },
];
function rotateFacelets(s, rot) {
  // Rotate the cube and relabel the colours by the same rotation, so the
  // centres stay standard (U on top, ...) and the result still parses: the
  // rotated cube is the same cube seen from another side, but its two-phase
  // axis is a different physical axis.
  const out = new Array(54);
  for (let i = 0; i < 54; i++) {
    const g = faceletGeom(i);
    const p2 = rot.map(g.p), n2 = rot.map(g.n);
    const j = GEOM_KEY.get(p2.join(',') + '|' + n2.join(','));
    out[j] = FACES[rot.rotFace[FACES.indexOf(s[i])]];
  }
  return out.join('');
}
// A move in the rotated frame (face f) is a move on invRotFace[f] at home.
function unrotateMoves(moves, rot) {
  const inv = [0, 0, 0, 0, 0, 0];
  for (let f = 0; f < 6; f++) inv[rot.rotFace[f]] = f;
  return moves.map((m) => inv[(m / 3) | 0] * 3 + (m % 3));
}
export { ROTATIONS, rotateFacelets, unrotateMoves };

// Solve one cube: try six independent draws — three two-phase axes (the
// U/D axis, the B/F axis, the R/L axis) times the cube and its inverse (same
// optimal length, different two-phase optimum) — and keep the shortest
// verified solution. The budget is split evenly over the six draws.
export function solveCube(facelets, share) {
  const start = fromFacelets(facelets);
  if (start === null) return { moves: [], nodes: 0 };
  if (isSolved(start)) return { moves: [], nodes: 0 };
  const inv = inverseFacelets(facelets);
  const per = Math.floor(share / 6);
  let best = null;
  let nodes = 0;
  for (let v = 0; v < 6; v++) {
    const rot = ROTATIONS[(v / 2) | 0];
    const base = v % 2 === 0 ? facelets : inv;
    if (base === null) continue;
    const variant = rotateFacelets(base, rot);
    const budget = v === 5 ? share - 5 * per : per;
    const r = solveCubeBudgeted(variant, Math.max(0, budget));
    nodes += r.nodes;
    if (r.moves.length === 0) continue;
    let cand = unrotateMoves(r.moves, rot);
    if (v % 2 === 1) cand = invertMoves(cand);
    cand = normalize(cand);
    if (verify(start, cand) && (best === null || cand.length < best.length)) best = cand;
  }
  return { moves: best === null ? [] : best, nodes };
}

export function solveFacelets(facelets) {
  return solveCube(facelets, TOTAL_NODE_BUDGET).moves;
}

// Solve a whole set, splitting the global node pool over the cubes in order;
// nodes an easy cube does not spend roll over to the later ones.
export function solveAll(list) {
  initTables();
  passLog.length = 0;
  let pool = TOTAL_NODE_BUDGET;
  const out = [];
  for (let i = 0; i < list.length; i++) {
    const share = Math.floor(pool / (list.length - i));
    const r = solveCube(list[i], share);
    pool -= r.nodes;
    out.push(r.moves);
  }
  return out;
}
