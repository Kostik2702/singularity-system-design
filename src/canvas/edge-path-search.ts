import type { RouteGrid } from '../common/types/canvas/route-grid';
import type { GridSearch, RouteRun } from '../common/types/canvas/route-search';
import { Frontier } from './edge-path-frontier';
import { apart } from './edge-path-grid';
import { DX, DY } from './edge-path-legs';

/** The quarter turns of the next step, from the direction it comes in: straight on, one side, the other. */
const TURNS = [0, 1, 3] as const;

/** The states of the cheapest way to the target, without the moves in `closed` ((passed * total + v) * 4 + d). */
export function searchWay(run: RouteRun, closed: ReadonlySet<number>): number[] | null {
  const { grid, spent, most } = run;
  const from = new Int32Array(grid.states);
  const search: GridSearch = { closed, done: new Uint8Array(grid.states), queue: new Frontier() };
  const { done, queue } = search;

  queue.push(
    apart(grid, grid.start, grid.aims[0]!) + grid.rest[0]!,
    0,
    0,
    0,
    0,
    grid.startState,
    -1,
  );

  while (!queue.empty) {
    const item = queue.pop();
    const state = queue.state[item]!;

    if (done[state] === 1) {
      continue;
    }

    if (++run.steps > most) {
      return null;
    }

    spent.total++;
    done[state] = 1;
    from[state] = queue.from[item]!;

    if (isArrival(grid, state)) {
      return wayTo(from, state);
    }

    pushMoves(grid, search, item, state);
  }

  return null;
}

/** Whether the state is at the target, entered from outside with every bend passed. */
function isArrival({ total, goal, arrival, last }: RouteGrid, state: number): boolean {
  const vertex = Math.floor(state / 4) % total;

  return vertex === goal && state % 4 === arrival && Math.floor(state / 4 / total) === last;
}

function wayTo(from: Int32Array, state: number): number[] {
  const way: number[] = [];

  for (let at = state; at !== -1; at = from[at]!) {
    way.push(at);
  }

  return way.reverse();
}

// straight on; a turn is made at once together with the first step after it, so it can never be a U-turn
function pushMoves(grid: RouteGrid, search: GridSearch, item: number, state: number): void {
  const { total, start } = grid;
  const heading = state % 4;
  const vertex = Math.floor(state / 4) % total;
  const passed = Math.floor(state / 4 / total);

  for (let turn = 0; turn < (vertex === start ? 1 : 3); turn++) {
    const next = stateAfter(grid, search, vertex, passed, (heading + TURNS[turn]!) % 4);

    if (next !== -1) {
      pushMove(grid, search.queue, item, next, turn !== 0);
    }
  }
}

/** The state the move from `vertex` in direction `turnedTo` leads to; -1 when it is not to be made. */
function stateAfter(
  grid: RouteGrid,
  search: GridSearch,
  vertex: number,
  passed: number,
  turnedTo: number,
): number {
  const { total, last } = grid;

  if (
    grid.open[vertex * 4 + turnedTo] !== 1 ||
    search.closed.has((passed * total + vertex) * 4 + turnedTo)
  ) {
    return -1;
  }

  const next = vertex + grid.step[turnedTo]!;

  if (next === grid.start) {
    return -1;
  }

  // the target is entered once, from outside, when every bend has been passed
  if (next === grid.goal && (turnedTo !== grid.arrival || passed !== last)) {
    return -1;
  }

  const reached = passed < last && next === grid.stops[passed] ? passed + 1 : passed;
  const nextState = (reached * total + next) * 4 + turnedTo;

  return search.done[nextState] === 1 ? -1 : nextState;
}

/** Puts the way of `item`, one step longer, into the queue with what it then costs. */
function pushMove(
  grid: RouteGrid,
  queue: Frontier,
  item: number,
  nextState: number,
  turned: boolean,
): void {
  const { xs, ys, ny, total, beyond } = grid;
  const state = queue.state[item]!;
  const heading = state % 4;
  const vertex = Math.floor(state / 4) % total;
  const next = Math.floor(nextState / 4) % total;
  const reached = Math.floor(nextState / 4 / total);
  const hx = xs[Math.floor(vertex / ny)]!;
  const hy = ys[vertex % ny]!;
  const further =
    queue.length[item]! + Math.abs(xs[Math.floor(next / ny)]! - hx) + Math.abs(ys[next % ny]! - hy);
  let turnOff = 0;

  if (turned) {
    turnOff = heading % 2 === 0 ? grid.offX[Math.floor(vertex / ny)]! : grid.offY[vertex % ny]!;
  }

  queue.push(
    further + apart(grid, next, grid.aims[reached]!) + grid.rest[reached]!,
    further,
    queue.corners[item]! + (turned ? 1 : 0),
    queue.off[item]! + turnOff,
    queue.late[item]! + (turned ? beyond - DX[heading]! * hx - DY[heading]! * hy : 0),
    nextState,
    state,
  );
}
