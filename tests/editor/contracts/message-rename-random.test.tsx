// The random comparison counts groups and content by its own model (`expectedRename`), not by the application.
import { cleanup } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EditorStore } from '@/common/types/editor/store';
import { queueMessages } from '@/model/contracts';
import type { RawRecord } from '@/common/types/shared/raw-record';
import type { RawEdgeLists } from '@/model/fixtures-contracts';
import { readyDoc } from '@/editor/core/test-support';
import { field, message, storeOf, rename, send } from './message-rename';

vi.mock('@/model/contracts', async (original) =>
  (await import('./queue-messages-spy')).withQueueMessagesSpy(original),
);

afterEach(cleanup);

// A random comparison with the suite's own model
const OWN = ['id', 'form', 'direction', 'responsibility', 'channel', 'name'];
const QUEUE_EDGES = ['e1', 'e2', 'e3', 'e4'];

/** The ids of parts and the order of keys mean nothing */
function contentKey(response: RawRecord): string {
  return JSON.stringify(
    Object.keys(response)
      .filter((keyName) => !OWN.includes(keyName))
      .sort()
      .map((keyName) => [
        keyName,
        Array.isArray(response[keyName])
          ? (response[keyName] as RawRecord[]).map(({ name, type }) => [name, type])
          : response[keyName],
      ]),
  );
}

function isEmpty(response: RawRecord): boolean {
  return Object.keys(response).every(
    (keyName) =>
      OWN.includes(keyName) ||
      response[keyName] === '' ||
      (response[keyName] as unknown[]).length === 0,
  );
}

function label(response: RawRecord): string {
  return JSON.stringify([response['name'] ?? '', response['channel'] ?? '']);
}

function isNamed(response: RawRecord): boolean {
  return String(response['name'] ?? '').trim() !== '';
}

interface ResponseTarget {
  edgeId: string;
  id: string;
}

interface TextChange {
  key: string;
  value: string;
}

function expectedRename(
  edges: RawEdgeLists,
  { edgeId, id }: ResponseTarget,
  { key, value }: TextChange,
): RawEdgeLists {
  const next = structuredClone(edges) as Record<string, RawRecord[]>;
  const all = QUEUE_EDGES.flatMap((queueEdgeId) => next[queueEdgeId] ?? []);
  const mine = next[edgeId]!.find((response) => response['id'] === id)!;
  const same = (left: RawRecord, right: RawRecord) =>
    label(left) === label(right) && contentKey(left) === contentKey(right);
  const old = { ...mine };

  for (const response of isNamed(old) ? all.filter((entry) => same(entry, old)) : [mine]) {
    response[key] = value;
  }

  if (!isNamed(mine) || !isEmpty(mine)) {
    return next;
  }

  const source = all.find((response) => label(response) === label(mine) && !isEmpty(response));

  if (source === undefined) {
    return next;
  }

  const blank = { ...mine };
  const shared = Object.fromEntries(
    Object.entries(source).filter(([keyName]) => !OWN.includes(keyName)),
  );

  for (const response of all.filter((entry) => same(entry, blank))) {
    for (const keyName of Object.keys(response)) {
      if (!OWN.includes(keyName)) {
        delete response[keyName];
      }
    }

    Object.assign(response, structuredClone(shared));
  }

  return next;
}

function expectedSizes(edges: RawEdgeLists): number[] {
  const sizes = new Map<string, number>();

  for (const response of QUEUE_EDGES.flatMap(
    (queueEdgeId) => (edges[queueEdgeId] ?? []) as RawRecord[],
  )) {
    if (!isNamed(response)) {
      continue;
    }

    const keyName = label(response) + contentKey(response);

    sizes.set(keyName, (sizes.get(keyName) ?? 0) + 1);
  }

  return [...sizes.values()].sort((left, right) => left - right);
}

/**
 * Byte for byte, edges in the order of the schema: undoing the removal of the last contract of an edge puts its key at
 * the end of `edges`, and the order of the edges in the document means nothing.
 */
function ordered(store: EditorStore) {
  return JSON.stringify(
    QUEUE_EDGES.map((queueEdgeId) => [queueEdgeId, readyDoc(store).edges[queueEdgeId]]),
  );
}

type Random = (total: number) => number;

interface RandomRun {
  nextRandom: Random;
  pick: <Item>(list: readonly Item[]) => Item;
  store: EditorStore;
  clock: { time: number };
  seed: number;
}

interface Totals {
  joins: number;
  shared: number;
  renames: number;
}

interface Picked {
  step: number;
  edges: Record<string, RawRecord[]>;
  edgeId: string;
  id: string;
}

function seededRandom(seed: number): Random {
  let state = seed;

  return (total) => {
    state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0;

    return ((state ^ (state >>> 12)) >>> 0) % total;
  };
}

function startRun(seed: number): RandomRun {
  const nextRandom = seededRandom(seed);
  const pick = <Item,>(list: readonly Item[]): Item => list[nextRandom(list.length)]!;
  const clock = { time: 0 };
  let inkCount = 0;
  const make = (): RawRecord => {
    const id = nextRandom(8) === 0 ? 'dup' : `r${inkCount++}`;
    const name = pick(['M', 'New', 'X', '']);
    const extra: RawRecord = {};

    if (nextRandom(3) === 0) {
      extra['description'] = pick(['one', 'two']);
    }

    if (nextRandom(4) === 0) {
      extra['payload'] = [field(pick(['f', 'g']), `p${inkCount}`)];
    }

    return message(id, name, { extra });
  };

  const store = storeOf(
    Object.fromEntries(
      QUEUE_EDGES.map((queueEdgeId) => [
        queueEdgeId,
        Array.from({ length: 1 + nextRandom(3) }, make),
      ]),
    ),
    () => clock.time,
  );

  return { nextRandom, pick, store, clock, seed };
}

// `filled`: how many copies without content the rename has given the content of the joined group
function renameAndCompare(run: RandomRun, { step, edges, edgeId, id }: Picked, totals: Totals) {
  const { nextRandom, pick, store, seed } = run;
  const key = nextRandom(5) === 0 ? 'channel' : 'name';
  const value = key === 'name' ? pick(['M', 'New', 'X']) : pick(['orders', 'refunds']);
  const want = expectedRename(edges, { edgeId, id }, { key, value });

  expect(send(store, rename({ edgeId, contractId: id }, value, key)).ok).toBe(true);
  expect(readyDoc(store).edges, `seed ${seed} step ${step}`).toEqual(want);
  // Unnamed messages are shared with nobody, so they are left out of the groups
  const got = queueMessages(store.getState().schema, readyDoc(store), 'q').filter(
    (group) => group.key.name !== '',
  );

  expect(got.map((group) => group.copies.length).sort((left, right) => left - right)).toEqual(
    expectedSizes(want),
  );
  totals.renames++;
  countFilled(edges, want, totals);
}

function countFilled(edges: Picked['edges'], want: RawEdgeLists, totals: Totals) {
  const filled = QUEUE_EDGES.flatMap((queueEdgeId) =>
    (edges[queueEdgeId] ?? []).filter(
      (edge, i) => isEmpty(edge) && !isEmpty(want[queueEdgeId]![i] as RawRecord),
    ),
  ).length;

  if (filled > 0) {
    totals.joins++;
  }

  if (filled > 1) {
    totals.shared++;
  }
}

/** A removal, an added part, or a removed or moved part of the picked message. */
function changeOtherwise(run: RandomRun, { step, edges, edgeId, id }: Picked, kind: number) {
  const { pick, store, seed } = run;
  const mine = edges[edgeId]!.find((edge) => edge['id'] === id)!;
  const parts = (mine['payload'] ?? []) as RawRecord[];
  const base = { edgeId, contractId: id };

  if (kind === 6) {
    send(store, { type: 'removeContract', ...base });
  } else if (kind === 7) {
    const part = field(pick(['f', 'g']), `n${seed}_${step}`) as { id: string };

    send(store, { type: 'addContractPart', ...base, path: ['payload'], part });
  } else if (parts.length > 0) {
    const partId = String(pick(parts)['id']);

    send(
      store,
      kind === 8
        ? { type: 'removeContractPart', ...base, path: ['payload'], partId }
        : { type: 'moveContractPart', ...base, path: ['payload'], partId, to: 0 },
    );
  }
}

/** One random change; false when no message is left to change. */
function randomStep(run: RandomRun, step: number, totals: Totals) {
  const { nextRandom, pick, store, clock } = run;

  clock.time += nextRandom(700);
  const edges = readyDoc(store).edges as unknown as Record<string, RawRecord[]>;
  const live = QUEUE_EDGES.filter((queueEdgeId) => (edges[queueEdgeId]?.length ?? 0) > 0);

  if (live.length === 0) {
    return false;
  }

  const edgeId = pick(live);
  const id = String(pick(edges[edgeId]!)['id']);
  const kind = nextRandom(10);

  if (kind < 6) {
    renameAndCompare(run, { step, edges, edgeId, id }, totals);
  } else {
    changeOtherwise(run, { step, edges, edgeId, id }, kind);
  }

  return true;
}

/** Makes up to `limit` changes and returns the document after each one that changed it. */
function makeSteps(run: RandomRun, limit: number, totals: Totals) {
  const states = [ordered(run.store)];

  for (let step = 0; step < limit; step++) {
    const before = ordered(run.store);
    const isChanged = randomStep(run, step, totals);

    if (!isChanged) {
      break;
    }

    if (ordered(run.store) !== before) {
      states.push(ordered(run.store));
    }
  }

  return states;
}

describe('random edits, joins and deletions', () => {
  it('each confirmation is one step, undoing all is byte for byte, groups match its own model', () => {
    const totals = { joins: 0, shared: 0, renames: 0 };

    for (let seed = 1; seed <= 300; seed++) {
      const run = startRun(seed);
      const { store } = run;
      const states = makeSteps(run, 25, totals);

      for (let i = states.length - 2; i >= 0; i--) {
        store.getState().undo();
        expect(ordered(store), `seed ${seed} undo to ${i}`).toBe(states[i]);
      }

      expect(store.getState().canUndo).toBe(false);

      while (store.getState().canRedo) {
        store.getState().redo();
      }

      expect(ordered(store)).toBe(states[states.length - 1]);
    }

    // Control: the seeds did join, several copies at once among them
    expect(totals.renames).toBeGreaterThan(2000);
    expect(totals.joins).toBeGreaterThan(200);
    expect(totals.shared).toBeGreaterThan(30);
  }, 60_000);
});
