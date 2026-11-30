// Rubik's Cube solver entry: reads /input/<id>/cube.txt, writes
// /output/<id>/solution.txt for every instance. Deterministic: the search is
// budgeted by node count, never by the wall clock.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { initTables, solveAll, moveName } from './solver.mjs';

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
initTables();
const ids = readdirSync(I).sort();
const cubes = ids.map((id) => readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
const solutions = solveAll(cubes);
for (let i = 0; i < ids.length; i++) {
  mkdirSync(join(O, ids[i]), { recursive: true });
  writeFileSync(join(O, ids[i], 'solution.txt'), solutions[i].map(moveName).join(' ') + '\n');
}
