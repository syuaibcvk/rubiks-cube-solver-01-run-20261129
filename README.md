# Rubik's Cube Solver — two-phase, searched harder

[![make.fun · rubiks-cube-solver-01-run-20261129](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/syuaibcvk/rubiks-cube-solver-01-run-20261129/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/syuaibcvk/rubiks-cube-solver-01-run-20261129/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)

A Rubik's Cube solver built for make.fun's
[rubiks-cube-solver-01-run-20261129](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)
competition. It implements Kociemba's two-phase algorithm from scratch in a
single TypeScript file: cubie model, coordinate move tables and BFS pruning
tables generated at start-up, then a node-budgeted improvement search.

For each cube it first finds a short solution as a guaranteed fallback, then
keeps improving it: phase-1 depths are searched in increasing order, phase 2
is solved optimally for every phase-1 path that could beat the incumbent,
and the same search runs on the inverse cube and on the cube rotated so the
FB and RL axes take the UD role. Stopping is by node count, so the output is
deterministic; a wall-clock guard only truncates the improvement search on
much slower machines. On the kit's practice set it averages 18.6 moves per
cube (house baseline: 21.8).

## Run

```sh
node main.ts
```

Reads `/input/<id>/cube.txt` (54 facelets, Kociemba order U R F D L B) and
writes `/output/<id>/solution.txt` (space-separated HTM moves).
`MAKEFUN_INPUT_DIR` / `MAKEFUN_OUTPUT_DIR` override the directories, e.g.:

```sh
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

No dependencies; runs on Node 22+.
