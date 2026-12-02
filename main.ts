// Rubik's Cube solver for make.fun rubiks-cube-solver-01-run-20261129.
//
// A two-phase (Kociemba) solver written from scratch in TypeScript:
// cubie model, coordinate move tables and BFS pruning tables generated at
// start-up, then a node-budgeted improvement search. For each cube it first
// finds any short solution (the guaranteed fallback), then keeps searching
// phase-1 depths in increasing order, solving phase 2 optimally for every
// phase-1 path that could beat the incumbent, until the node budget is spent
// or the incumbent is at most 16 moves. The same search then runs on the
// inverse cube with whatever budget remains. Stopping is by node count, so
// the output is deterministic; a wall-clock guard only truncates the
// improvement search if the machine is far slower than expected.
//
// Reads  /input/<id>/cube.txt   (54 facelets, Kociemba order U R F D L B)
// Writes /output/<id>/solution.txt (space-separated HTM moves)
// MAKEFUN_INPUT_DIR / MAKEFUN_OUTPUT_DIR override the directories.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ------------------------------------------------------------------ cubies
// Corners URF UFL ULB UBR DFR DLF DBL DRB; edges UR UF UL UB DR DF DL DB FR FL BL BR.
const BASIC: { cp: number[]; co: number[]; ep: number[]; eo: number[] }[] = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // U
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // R
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] }, // F
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // D
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // L
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] }, // B
];

class Cube {
  cp = [0, 1, 2, 3, 4, 5, 6, 7];
  co = [0, 0, 0, 0, 0, 0, 0, 0];
  ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];

  cornerMultiply(m: (typeof BASIC)[number]): this {
    const cp = new Array(8);
    const co = new Array(8);
    for (let to = 0; to < 8; to++) {
      const from = m.cp[to];
      cp[to] = this.cp[from];
      co[to] = (this.co[from] + m.co[to]) % 3;
    }
    this.cp = cp;
    this.co = co;
    return this;
  }

  edgeMultiply(m: (typeof BASIC)[number]): this {
    const ep = new Array(12);
    const eo = new Array(12);
    for (let to = 0; to < 12; to++) {
      const from = m.ep[to];
      ep[to] = this.ep[from];
      eo[to] = (this.eo[from] + m.eo[to]) % 2;
    }
    this.ep = ep;
    this.eo = eo;
    return this;
  }

  turn(m: number): this {
    const face = BASIC[(m / 3) | 0];
    for (let k = 0; k <= m % 3; k++) this.cornerMultiply(face).edgeMultiply(face);
    return this;
  }

  inverse(): Cube {
    const inv = new Cube();
    for (let i = 0; i < 8; i++) {
      inv.cp[this.cp[i]] = i;
      inv.co[this.cp[i]] = (3 - this.co[i]) % 3;
    }
    for (let i = 0; i < 12; i++) {
      inv.ep[this.ep[i]] = i;
      inv.eo[this.ep[i]] = this.eo[i];
    }
    return inv;
  }
}

// Facelet geometry: faces U R F D L B, nine facelets each, row by row.
const FACES = 'URFDLB';
const fIdx = (face: string, n: number) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [fIdx('U', 9), fIdx('R', 1), fIdx('F', 3)], [fIdx('U', 7), fIdx('F', 1), fIdx('L', 3)],
  [fIdx('U', 1), fIdx('L', 1), fIdx('B', 3)], [fIdx('U', 3), fIdx('B', 1), fIdx('R', 3)],
  [fIdx('D', 3), fIdx('F', 9), fIdx('R', 7)], [fIdx('D', 1), fIdx('L', 9), fIdx('F', 7)],
  [fIdx('D', 7), fIdx('B', 9), fIdx('L', 7)], [fIdx('D', 9), fIdx('R', 9), fIdx('B', 7)],
];
const EDGE_FACELET = [
  [fIdx('U', 6), fIdx('R', 2)], [fIdx('U', 8), fIdx('F', 2)], [fIdx('U', 4), fIdx('L', 2)], [fIdx('U', 2), fIdx('B', 2)],
  [fIdx('D', 6), fIdx('R', 8)], [fIdx('D', 2), fIdx('F', 8)], [fIdx('D', 4), fIdx('L', 8)], [fIdx('D', 8), fIdx('B', 8)],
  [fIdx('F', 6), fIdx('R', 4)], [fIdx('F', 4), fIdx('L', 6)], [fIdx('B', 6), fIdx('L', 4)], [fIdx('B', 4), fIdx('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

function fromFacelets(s: string): Cube | null {
  if (s.length !== 54) return null;
  const cube = new Cube();
  const usedC = new Set<number>();
  for (let i = 0; i < 8; i++) {
    const cols = CORNER_FACELET[i].map((p) => s[p]);
    const key = [...cols].sort().join('');
    let found = -1;
    for (let j = 0; j < 8; j++) if ([...CORNER_COLOR[j]].sort().join('') === key) { found = j; break; }
    if (found < 0 || usedC.has(found)) return null;
    usedC.add(found);
    cube.cp[i] = found;
    cube.co[i] = cols.findIndex((c) => c === 'U' || c === 'D');
    if (cube.co[i] < 0) return null;
  }
  const usedE = new Set<number>();
  for (let i = 0; i < 12; i++) {
    const cols = EDGE_FACELET[i].map((p) => s[p]);
    const key = [...cols].sort().join('');
    let found = -1;
    for (let j = 0; j < 12; j++) if ([...EDGE_COLOR[j]].sort().join('') === key) { found = j; break; }
    if (found < 0 || usedE.has(found)) return null;
    usedE.add(found);
    cube.ep[i] = found;
    cube.eo[i] = cols[0] === EDGE_COLOR[found][0] ? 0 : 1;
  }
  return cube;
}

// -------------------------------------------------------------- coordinates
const CNK: number[][] = [];
for (let n = 0; n <= 12; n++) {
  CNK[n] = [];
  for (let k = 0; k <= 12; k++) CNK[n][k] = k === 0 ? 1 : n === 0 ? 0 : (CNK[n - 1][k - 1] ?? 0) + (CNK[n - 1][k] ?? 0);
}
const cnk = (n: number, k: number) => (k < 0 || k > n ? 0 : CNK[n][k]);
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];

/** Ranking of the cubies start..end among all positions: combination * k! + permutation. */
function permCoord(corners: boolean, start: number, end: number, fromEnd = false) {
  const n = corners ? 8 : 12;
  const k = end - start + 1;
  const name = corners ? 'cp' : 'ep';
  return {
    get(cube: Cube): number {
      const perm = cube[name];
      const pos: number[] = [];
      const seq: number[] = [];
      for (let j = 0; j < n; j++) if (start <= perm[j] && perm[j] <= end) { pos.push(j); seq.push(perm[j] - start); }
      let a = 0;
      if (fromEnd) for (let i = 0; i < k; i++) a += cnk(n - 1 - pos[i], k - i);
      else for (let i = 0; i < k; i++) a += cnk(pos[i], i + 1);
      let b = 0;
      const used = new Array(k).fill(false);
      for (let i = 0; i < k; i++) {
        let smaller = 0;
        for (let v = 0; v < seq[i]; v++) if (!used[v]) smaller++;
        b = b * (k - i) + smaller;
        used[seq[i]] = true;
      }
      return a * FACT[k] + b;
    },
    set(cube: Cube, index: number): Cube {
      const perm = cube[name];
      for (let j = 0; j < n; j++) perm[j] = -1;
      let a = (index / FACT[k]) | 0;
      let b = index % FACT[k];
      const pos = new Array(k).fill(0);
      if (fromEnd) {
        const q = new Array(k).fill(0);
        for (let i = k - 1; i >= 0; i--) {
          let p = i;
          while (cnk(p + 1, i + 1) <= a) p++;
          q[i] = p;
          a -= cnk(p, i + 1);
        }
        for (let i = 0; i < k; i++) pos[k - 1 - i] = n - 1 - q[i];
      } else {
        for (let i = k - 1; i >= 0; i--) {
          let p = i;
          while (cnk(p + 1, i + 1) <= a) p++;
          pos[i] = p;
          a -= cnk(p, i + 1);
        }
      }
      const avail = Array.from({ length: k }, (_, i) => i);
      for (let i = 0; i < k; i++) {
        const fact = FACT[k - 1 - i];
        const pick = (b / fact) | 0;
        b -= pick * fact;
        perm[pos[i]] = start + avail.splice(pick, 1)[0];
      }
      return cube;
    },
  };
}

const COORD = {
  twist: {
    get(cube: Cube): number { let v = 0; for (let i = 0; i <= 6; i++) v = 3 * v + cube.co[i]; return v; },
    set(cube: Cube, twist: number): Cube {
      let parity = 0;
      for (let i = 6; i >= 0; i--) { const o = twist % 3; twist = (twist / 3) | 0; cube.co[i] = o; parity += o; }
      cube.co[7] = (3 - (parity % 3)) % 3;
      return cube;
    },
  },
  flip: {
    get(cube: Cube): number { let v = 0; for (let i = 0; i <= 10; i++) v = 2 * v + cube.eo[i]; return v; },
    set(cube: Cube, flip: number): Cube {
      let parity = 0;
      for (let i = 10; i >= 0; i--) { const o = flip % 2; flip = (flip / 2) | 0; cube.eo[i] = o; parity += o; }
      cube.eo[11] = (2 - (parity % 2)) % 2;
      return cube;
    },
  },
  URFtoDLF: permCoord(true, 0, 5),
  URtoUL: permCoord(false, 0, 2),
  UBtoDF: permCoord(false, 3, 5),
  URtoDF: permCoord(false, 0, 5),
  FRtoBR: permCoord(false, 8, 11, true),
};

function cornerParity(cube: Cube): number {
  let s = 0;
  for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (cube.cp[j] > cube.cp[i]) s++;
  return s % 2;
}

// ------------------------------------------------------------------- tables
const N_TWIST = 2187, N_FLIP = 2048, N_FRtoBR = 11880, N_SLICE1 = 495, N_SLICE2 = 24;
const N_URFtoDLF = 20160, N_URtoDF = 20160, N_URtoUL = 1320, N_UBtoDF = 1320;
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;
const NEXT1: Int8Array[] = [];
const NEXT2: Int8Array[] = [];
for (let last = 0; last < 7; last++) {
  const a: number[] = [];
  for (let face = 0; face < 6; face++) if (last === 6 || (face !== last && face !== last - 3)) for (let p = 0; p < 3; p++) a.push(face * 3 + p);
  NEXT1.push(Int8Array.from(a));
  NEXT2.push(Int8Array.from(MOVES2.filter((m) => last === 6 || (((m / 3) | 0) !== last && ((m / 3) | 0) !== last - 3))));
}
const PARITY_MOVE = new Int8Array(36);
for (let p = 0; p < 2; p++) for (let m = 0; m < 18; m++) PARITY_MOVE[p * 18 + m] = p ^ (m % 3 === 1 ? 0 : 1);

const T: Record<string, Int32Array | Uint8Array> = {};
function moveTable(corners: boolean, coord: keyof typeof COORD, size: number): Int32Array {
  const table = new Int32Array(size * 18);
  const cube = new Cube();
  for (let i = 0; i < size; i++) {
    COORD[coord].set(cube, i);
    for (let j = 0; j < 6; j++) {
      for (let k = 0; k < 3; k++) {
        if (corners) cube.cornerMultiply(BASIC[j]); else cube.edgeMultiply(BASIC[j]);
        table[i * 18 + j * 3 + k] = COORD[coord].get(cube);
      }
      if (corners) cube.cornerMultiply(BASIC[j]); else cube.edgeMultiply(BASIC[j]);
    }
  }
  return table;
}
function pruningTable(size: number, moves: number[], next: (i: number, m: number) => number): Uint8Array {
  const table = new Uint8Array(size).fill(255);
  table[0] = 0;
  let frontier = [0];
  for (let depth = 0; frontier.length > 0; depth++) {
    const nextFrontier: number[] = [];
    for (const i of frontier) {
      for (const m of moves) {
        const j = next(i, m);
        if (table[j] === 255) { table[j] = depth + 1; nextFrontier.push(j); }
      }
    }
    frontier = nextFrontier;
  }
  return table;
}

function initTables(): void {
  T.twist = moveTable(true, 'twist', N_TWIST);
  T.flip = moveTable(false, 'flip', N_FLIP);
  T.FRtoBR = moveTable(false, 'FRtoBR', N_FRtoBR);
  T.URFtoDLF = moveTable(true, 'URFtoDLF', N_URFtoDLF);
  T.URtoDF = moveTable(false, 'URtoDF', N_URtoDF);
  T.URtoUL = moveTable(false, 'URtoUL', N_URtoUL);
  T.UBtoDF = moveTable(false, 'UBtoDF', N_UBtoDF);
  const merge = new Int32Array(336 * 336);
  const a = new Cube();
  const b = new Cube();
  for (let x = 0; x < 336; x++) {
    for (let y = 0; y < 336; y++) {
      COORD.URtoUL.set(a, x);
      COORD.UBtoDF.set(b, y);
      let ok = true;
      for (let i = 0; i < 8; i++) {
        if (a.ep[i] !== -1) {
          if (b.ep[i] !== -1) { ok = false; break; }
          b.ep[i] = a.ep[i];
        }
      }
      merge[x * 336 + y] = ok ? COORD.URtoDF.get(b) : -1;
    }
  }
  T.merge = merge;
  const all = Array.from({ length: 18 }, (_, m) => m);
  const fr = T.FRtoBR as Int32Array;
  T.sliceTwist = pruningTable(N_SLICE1 * N_TWIST, all, (i, m) =>
    (T.twist as Int32Array)[((i / N_SLICE1) | 0) * 18 + m] * N_SLICE1 + ((fr[(i % N_SLICE1) * 24 * 18 + m] / 24) | 0));
  T.sliceFlip = pruningTable(N_SLICE1 * N_FLIP, all, (i, m) =>
    (T.flip as Int32Array)[((i / N_SLICE1) | 0) * 18 + m] * N_SLICE1 + ((fr[(i % N_SLICE1) * 24 * 18 + m] / 24) | 0));
  T.sliceURFtoDLFParity = pruningTable(N_SLICE2 * N_URFtoDLF * 2, MOVES2, (i, m) =>
    ((T.URFtoDLF as Int32Array)[(((i / 2 / N_SLICE2) | 0)) * 18 + m] * N_SLICE2 + fr[(((i / 2) | 0) % N_SLICE2) * 18 + m]) * 2 + PARITY_MOVE[(i % 2) * 18 + m]);
  T.sliceURtoDFParity = pruningTable(N_SLICE2 * N_URtoDF * 2, MOVES2, (i, m) =>
    ((T.URtoDF as Int32Array)[(((i / 2 / N_SLICE2) | 0)) * 18 + m] * N_SLICE2 + fr[(((i / 2) | 0) % N_SLICE2) * 18 + m]) * 2 + PARITY_MOVE[(i % 2) * 18 + m]);
}

// ------------------------------------------------------------------- search
const dist1 = (flip: number, twist: number, slice: number) =>
  Math.max((T.sliceFlip as Uint8Array)[N_SLICE1 * flip + slice], (T.sliceTwist as Uint8Array)[N_SLICE1 * twist + slice]);
const dist2 = (urtodf: number, urftodlf: number, frtobr: number, parity: number) =>
  Math.max(
    (T.sliceURtoDFParity as Uint8Array)[(N_SLICE2 * urtodf + frtobr) * 2 + parity],
    (T.sliceURFtoDLFParity as Uint8Array)[(N_SLICE2 * urftodlf + frtobr) * 2 + parity],
  );

class Search {
  path = new Int8Array(64);
  best: number[] | null = null;
  bestLen = 0;
  nodes = 0;
  stop = false;
  deadline = Infinity;

  flip0: number; twist0: number; slice0: number; frtobr0: number; parity0: number;
  urftodlf0: number; urtoul0: number; ubtodf0: number; budget: number;

  constructor(flip0: number, twist0: number, slice0: number, frtobr0: number, parity0: number,
    urftodlf0: number, urtoul0: number, ubtodf0: number, budget: number) {
    this.flip0 = flip0; this.twist0 = twist0; this.slice0 = slice0; this.frtobr0 = frtobr0;
    this.parity0 = parity0; this.urftodlf0 = urftodlf0; this.urtoul0 = urtoul0;
    this.ubtodf0 = ubtodf0; this.budget = budget;
  }

  private tick(): boolean {
    if (++this.nodes > this.budget) { this.stop = true; return false; }
    if ((this.nodes & 0xffff) === 0 && Date.now() > this.deadline) { this.stop = true; return false; }
    return true;
  }

  private phase2(depth: number, togo: number, urtodf: number, urftodlf: number, frtobr: number, parity: number, last: number): boolean {
    if (!this.tick()) return false;
    if (togo === 0) return dist2(urtodf, urftodlf, frtobr, parity) === 0;
    if (dist2(urtodf, urftodlf, frtobr, parity) > togo) return false;
    const next = NEXT2[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      this.path[depth] = m;
      if (this.phase2(depth + 1, togo - 1,
        (T.URtoDF as Int32Array)[urtodf * 18 + m],
        (T.URFtoDLF as Int32Array)[urftodlf * 18 + m],
        (T.FRtoBR as Int32Array)[frtobr * 18 + m],
        PARITY_MOVE[parity * 18 + m], (m / 3) | 0)) return true;
      if (this.stop) return false;
    }
    return false;
  }

  private startPhase2(d1: number, first: boolean): void {
    let urftodlf = this.urftodlf0;
    let frtobr = this.frtobr0;
    let parity = this.parity0;
    let urtoul = this.urtoul0;
    let ubtodf = this.ubtodf0;
    for (let i = 0; i < d1; i++) {
      const m = this.path[i];
      urftodlf = (T.URFtoDLF as Int32Array)[urftodlf * 18 + m];
      frtobr = (T.FRtoBR as Int32Array)[frtobr * 18 + m];
      parity = PARITY_MOVE[parity * 18 + m];
      urtoul = (T.URtoUL as Int32Array)[urtoul * 18 + m];
      ubtodf = (T.UBtoDF as Int32Array)[ubtodf * 18 + m];
    }
    const urtodf = (T.merge as Int32Array)[urtoul * 336 + ubtodf];
    const last = d1 === 0 ? 6 : (this.path[d1 - 1] / 3) | 0;
    const d2min = dist2(urtodf, urftodlf, frtobr, parity);
    for (let d2 = d2min; d1 + d2 < this.bestLen; d2++) {
      if (this.phase2(d1, d2, urtodf, urftodlf, frtobr, parity, last)) {
        this.best = Array.from(this.path.subarray(0, d1 + d2));
        this.bestLen = d1 + d2;
        if (first) this.stop = true;
        return;
      }
      if (this.stop) return;
    }
  }

  private phase1(depth: number, togo: number, flip: number, twist: number, slice: number, last: number, first: boolean): void {
    if (!this.tick()) return;
    const d = dist1(flip, twist, slice);
    if (togo === 0) {
      if (d === 0 && (depth === 0 || !IN_MOVES2[this.path[depth - 1]])) this.startPhase2(depth, first);
      return;
    }
    if (d > togo) return;
    if (depth + d >= this.bestLen) return;
    const next = NEXT1[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      this.path[depth] = m;
      this.phase1(depth + 1, togo - 1,
        (T.flip as Int32Array)[flip * 18 + m],
        (T.twist as Int32Array)[twist * 18 + m],
        ((T.FRtoBR as Int32Array)[slice * 24 * 18 + m] / 24) | 0, (m / 3) | 0, first);
      if (this.stop) return;
    }
  }

  /** first=true: stop at the first solution within maxLength. Otherwise improve until the budget is spent. */
  run(maxLength: number, first: boolean): void {
    this.bestLen = maxLength + 1;
    const d1min = dist1(this.flip0, this.twist0, this.slice0);
    for (let d1 = d1min; d1 < this.bestLen && !this.stop; d1++) {
      this.phase1(0, d1, this.flip0, this.twist0, this.slice0, 6, first);
    }
  }
}

function makeSearch(cube: Cube, budget: number): Search {
  const frtobr = COORD.FRtoBR.get(cube);
  return new Search(
    COORD.flip.get(cube), COORD.twist.get(cube), (frtobr / 24) | 0,
    frtobr, cornerParity(cube), COORD.URFtoDLF.get(cube),
    COORD.URtoUL.get(cube), COORD.UBtoDF.get(cube), budget,
  );
}

const invertMoves = (moves: number[]): number[] =>
  moves.slice().reverse().map((m) => ((m / 3) | 0) * 3 + (m % 3 === 1 ? 1 : 2 - (m % 3)));

function improve(cube: Cube, budget: number, deadline: number, bestLen: number): { moves: number[] | null; len: number; nodes: number } {
  const fwd = makeSearch(cube, budget);
  fwd.deadline = deadline;
  fwd.run(bestLen - 1, false);
  let moves = fwd.best;
  let len = fwd.best ? fwd.bestLen : bestLen;
  const remaining = budget - fwd.nodes;
  if (remaining > 0 && len > 16 && Date.now() < deadline) {
    const inv = makeSearch(cube.inverse(), remaining);
    inv.deadline = deadline;
    inv.run(len - 1, false);
    if (inv.best && inv.bestLen < len) { moves = invertMoves(inv.best); len = inv.bestLen; }
  }
  return { moves, len, nodes: fwd.nodes };
}

// Whole-cube rotations, so the two-phase search also runs with the FB and RL
// axes in the UD role. A rotation is a facelet permutation built from 3D
// facelet positions/normals; solution moves map back through its inverse.
type Vec = [number, number, number];
const FACELET_GEOM: { pos: Vec; n: Vec }[] = [];
for (let fi = 0; fi < 6; fi++) {
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 3; col++) {
      let pos: Vec; let n: Vec;
      if (fi === 0) { pos = [col - 1, 1, row - 1]; n = [0, 1, 0]; }
      else if (fi === 1) { pos = [1, 1 - row, 1 - col]; n = [1, 0, 0]; }
      else if (fi === 2) { pos = [col - 1, 1 - row, 1]; n = [0, 0, 1]; }
      else if (fi === 3) { pos = [col - 1, -1, 1 - row]; n = [0, -1, 0]; }
      else if (fi === 4) { pos = [-1, 1 - row, col - 1]; n = [-1, 0, 0]; }
      else { pos = [1 - col, 1 - row, -1]; n = [0, 0, -1]; }
      FACELET_GEOM.push({ pos, n });
    }
  }
}
const FACE_NORMALS: Vec[] = [[0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1]];
function buildRotation(rot: (v: Vec) => Vec): { perm: number[]; faceBack: number[] } {
  const key = (p: Vec, n: Vec) => p.join(',') + '|' + n.join(',');
  const indexOf = new Map<string, number>();
  FACELET_GEOM.forEach((g, i) => indexOf.set(key(g.pos, g.n), i));
  const perm = new Array(54).fill(0);
  FACELET_GEOM.forEach((g, i) => { perm[indexOf.get(key(rot(g.pos), rot(g.n)))!] = i; });
  const faceBack = new Array(6).fill(0);
  for (let f = 0; f < 6; f++) {
    const rn = rot(FACE_NORMALS[f]);
    const rf = FACE_NORMALS.findIndex((n) => n[0] === rn[0] && n[1] === rn[1] && n[2] === rn[2]);
    faceBack[rf] = f;
  }
  return { perm, faceBack };
}
const ROTATIONS = [
  buildRotation(([x, y, z]) => [x, -z, y]), // UD axis -> FB axis
  buildRotation(([x, y, z]) => [-y, x, z]), // UD axis -> RL axis
];
const rotateFacelets = (s: string, perm: number[]) => perm.map((src) => s[src]).join('');
const mapBackMoves = (moves: number[], faceBack: number[]) =>
  moves.map((m) => faceBack[(m / 3) | 0] * 3 + (m % 3));

const SOLVED_FACELETS = 'UUUUUUUUURRRRRRRRRFFFFFFFFFDDDDDDDDDLLLLLLLLLBBBBBBBBB';
function compose(a: Cube, b: Cube): Cube {
  const out = new Cube();
  for (let to = 0; to < 8; to++) { out.cp[to] = a.cp[b.cp[to]]; out.co[to] = (a.co[b.cp[to]] + b.co[to]) % 3; }
  for (let to = 0; to < 12; to++) { out.ep[to] = a.ep[b.ep[to]]; out.eo[to] = (a.eo[b.ep[to]] + b.eo[to]) % 2; }
  return out;
}
// The cubie state of the solved cube after each rotation, inverted: solving
// rotStateInv * rotatedCube to identity gives moves that take the rotated
// cube to its rotated-solved state, which maps back to a true solution.
const ROT_STATE_INV = ROTATIONS.map(({ perm }) => fromFacelets(rotateFacelets(SOLVED_FACELETS, perm))!.inverse());

function solveCube(cube: Cube, facelets: string, nodeBudget: number, deadline: number): number[] {
  // Fallback: first solution of at most 24 moves.
  const first = makeSearch(cube, Infinity);
  first.deadline = Infinity;
  first.run(24, true);
  let best = first.best ?? [];
  let bestLen = first.best ? first.bestLen : Infinity;
  if (bestLen <= 16) return best;

  // Improvement search on three axes; the UD axis gets half the budget.
  const shares = [0.5, 0.25, 0.25];
  for (let axis = 0; axis < 3 && bestLen > 16; axis++) {
    if (Date.now() >= deadline) break;
    const budget = Math.floor(nodeBudget * shares[axis]);
    if (axis === 0) {
      const r = improve(cube, budget, deadline, bestLen);
      if (r.moves && r.len < bestLen) { best = r.moves; bestLen = r.len; }
    } else {
      const { perm, faceBack } = ROTATIONS[axis - 1];
      const rotated = fromFacelets(rotateFacelets(facelets, perm));
      if (rotated === null) continue;
      const target = compose(ROT_STATE_INV[axis - 1], rotated);
      const r = improve(target, budget, deadline, bestLen);
      if (r.moves && r.len < bestLen) { best = mapBackMoves(r.moves, faceBack); bestLen = r.len; }
    }
  }
  return best;
}

// --------------------------------------------------------------------- main
const moveName = (m: number) => FACES[(m / 3) | 0] + (m % 3 === 1 ? '2' : m % 3 === 2 ? "'" : '');

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const NODE_BUDGET = 120_000_000;
const t0 = Date.now();
initTables();
const ids = readdirSync(I).sort();
for (let idx = 0; idx < ids.length; idx++) {
  const id = ids[idx];
  const facelets = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  const cube = fromFacelets(facelets);
  let moves: number[] = [];
  if (cube !== null) {
    const elapsed = Date.now() - t0;
    const remainingCubes = ids.length - idx;
    // Wall guard: keep the whole run under ~54 s; node budget is the normal stop.
    const capMs = Math.max(1200, (54_000 - elapsed) / remainingCubes);
    moves = solveCube(cube, facelets, NODE_BUDGET, Date.now() + capMs);
  }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
}
