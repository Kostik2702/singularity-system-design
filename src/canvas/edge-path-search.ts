import type { RouteGrid } from '../common/types/canvas/route-grid';
import type { GridSearch, RouteRun } from '../common/types/canvas/route-search';
import { Frontier } from './edge-path-frontier';
import { apart } from './edge-path-grid';
import { DX, DY, HEADING_COUNT } from './edge-path-legs';

/** Three quarter turns one way are one the other way. */
const OTHER_SIDE_TURN = 3;

/** The quarter turns of the next step, from the direction it comes in: straight on, one side, the other. */
const TURNS = [0, 1, OTHER_SIDE_TURN] as const;

/** The states of the cheapest way to the target, without the moves in `closed` ((passed * total + v) * 4 + d). */
export function searchWay(run: RouteRun, closed: ReadonlySet<number>): number[] | null {
  const { grid, spent } = run;
  const { most } = run.attempt;
  const from = new Int32Array(grid.states);
  const done = new Uint8Array(grid.states);
  const queue = new Frontier();
  const search: GridSearch = { grid, closed, done, queue };
  const first = queue.add(grid.startState, -1);

  // the other costs of a new entry are 0
  queue.ahead[first] = apart(grid, grid.start, grid.aims[0]!) + grid.rest[0]!;
  queue.push(first);

  while (!queue.empty) {
    const item = queue.pop();
    const state = queue.state[item]!;

    if (done[state] === 1) {
      continue;
    }

    run.steps++;

    if (run.steps > most) {
      return null;
    }

    spent.total++;
    done[state] = 1;
    from[state] = queue.from[item]!;

    if (isArrival(grid, state)) {
      return wayTo(from, state);
    }

    pushMoves(search, item, state);
  }

  return null;
}

/** Whether the state is at the target, entered from outside with every bend passed. */
function isArrival({ total, goal, arrival, last }: RouteGrid, state: number): boolean {
  const vertex = Math.floor(state / HEADING_COUNT) % total;

  return (
    vertex === goal &&
    state % HEADING_COUNT === arrival &&
    Math.floor(state / HEADING_COUNT / total) === last
  );
}

function wayTo(from: Int32Array, state: number): number[] {
  const way: number[] = [];

  for (let at = state; at !== -1; at = from[at]!) {
    way.push(at);
  }

  return way.reverse();
}

// straight on; a turn is made at once together with the first step after it, so it can never be a U-turn
function pushMoves(search: GridSearch, item: number, state: number): void {
  const { total, start } = search.grid;
  const heading = state % HEADING_COUNT;
  const vertex = Math.floor(state / HEADING_COUNT) % total;
  const turns = vertex === start ? 1 : TURNS.length;

  for (let turn = 0; turn < turns; turn++) {
    const next = stateAfter(search, state, (heading + TURNS[turn]!) % HEADING_COUNT);

    if (next !== -1) {
      pushMove(search, item, next);
    }
  }
}

/** The state the move from the vertex of `state` in direction `turnedTo` leads to; -1 when it is not to be made. */
function stateAfter(search: GridSearch, state: number, turnedTo: number): number {
  const { grid, closed, done } = search;
  const { total, last } = grid;
  // the vertex and the bends passed, without the heading
  const place = Math.floor(state / HEADING_COUNT);
  const vertex = place % total;

  if (
    grid.open[vertex * HEADING_COUNT + turnedTo] !== 1 ||
    closed.has(place * HEADING_COUNT + turnedTo)
  ) {
    return -1;
  }

  const next = vertex + grid.step[turnedTo]!;

  if (next === grid.start) {
    return -1;
  }

  const passed = Math.floor(state / HEADING_COUNT / total);

  // the target is entered once, from outside, when every bend has been passed
  if (next === grid.goal && (turnedTo !== grid.arrival || passed !== last)) {
    return -1;
  }

  const reached = passed < last && next === grid.stops[passed] ? passed + 1 : passed;
  const nextState = (reached * total + next) * HEADING_COUNT + turnedTo;

  return done[nextState] === 1 ? -1 : nextState;
}

/** Puts the way of `item`, one step longer, into the queue with what it then costs. */
function pushMove(search: GridSearch, item: number, nextState: number): void {
  const { grid, queue } = search;
  const { xs, ys, ny, total, beyond } = grid;
  const state = queue.state[item]!;
  const heading = state % HEADING_COUNT;
  // every turn changes the heading
  const isTurn = nextState % HEADING_COUNT !== heading;
  const vertex = Math.floor(state / HEADING_COUNT) % total;
  const next = Math.floor(nextState / HEADING_COUNT) % total;
  const reached = Math.floor(nextState / HEADING_COUNT / total);
  const hx = xs[Math.floor(vertex / ny)]!;
  const hy = ys[vertex % ny]!;
  const further =
    queue.length[item]! + Math.abs(xs[Math.floor(next / ny)]! - hx) + Math.abs(ys[next % ny]! - hy);
  let turnOff = 0;

  if (isTurn) {
    turnOff = heading % 2 === 0 ? grid.offX[Math.floor(vertex / ny)]! : grid.offY[vertex % ny]!;
  }

  const id = queue.add(nextState, state);

  queue.ahead[id] = further + apart(grid, next, grid.aims[reached]!) + grid.rest[reached]!;
  queue.length[id] = further;
  queue.corners[id] = queue.corners[item]! + (isTurn ? 1 : 0);
  queue.off[id] = queue.off[item]! + turnOff;
  queue.late[id] =
    queue.late[item]! + (isTurn ? beyond - DX[heading]! * hx - DY[heading]! * hy : 0);
  queue.push(id);
}
