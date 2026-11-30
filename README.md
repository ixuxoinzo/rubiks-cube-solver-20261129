# Rubik's Cube solver — make.fun bounty rubiks-cube-solver-01-run-20261129

A from-scratch two-phase (Kociemba) solver for 3x3x3 cubes, written for the
make.fun bounty "Build the best Rubik's Cube solver". Node 22 runs
`node main.ts`; it reads `/input/<id>/cube.txt` (a 54-letter Kociemba facelet
string) and writes `/output/<id>/solution.txt` (a move string, half-turn
metric) for every instance in the set.

## How it works

- **Cubie model** with the six quarter-turns as cubie tables; facelet strings
  are parsed into cubie form and back.
- **Two-phase search**: phase 1 reaches the subgroup H (corner twist 0, edge
  flip 0, slice edges in the slice) using coordinates twist (2187), flip
  (2048) and slice set (495); phase 2 finishes inside H using corner
  permutation (40320), UD-edge permutation (40320) and slice permutation (24).
- **Tables are built at run time** by breadth-first search (move tables from
  representative cubes, pruning tables for phase 1 and phase 2), so the
  repository stays small and ships no lookup data.
- **Search**: iterative deepening over the total length (guarantee pass at 22
  moves, then one move shorter at a time), with admissible pruning, an
  anti-commutation move order, and a per-try node cap on phase-2 attempts.
- **Six independent draws per cube**: three two-phase axes (U/D, B/F, R/L,
  via whole-cube rotations) times the cube and its inverse — the shortest
  verified solution wins.
- **Deterministic**: the search is budgeted by node count only, never by the
  wall clock, so two executions write the same bytes.

## Practice-set result (kit's scorer)

Score **695,474** (house baseline two-phase 1.0.0: 564,967), average solution
18.8 moves against par 14.9, all 10 instances solved, ~21 s for the set on
one local CPU. Fresh random sets drawn with the kit's scramble rule score
701,562 / 735,151 / 722,885.

## Files

- `main.ts` — entry point: I/O only.
- `solver.mjs` — the whole solver (model, tables, search, driver).
- `README.md`, `LICENSE` — this file, MIT licence.
