// A random check of the chain view against the requirements, on seeded projects.
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { produce } from 'immer';
import { describe, expect, it } from 'vitest';
import type { ContractListModel } from '@/common/types/features/contracts/rows';
import type { ContractsSlice } from '@/common/types/features/contracts/slice';
import type { Contract } from '@/common/types/model/contracts/contract';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { ContractSelection } from '@/common/types/model/contracts/selection';
import { buildDetailModel, buildListModel } from '@/features/contracts/rows';
import { createContractsSliceSnapshot } from '@/features/contracts/slice';
import { createEdge, newStore, LiveContractsScreen } from '@/features/contracts/test-support';
import { duplicateContract, moveContract, removeContract } from '@/model/contracts';
import type { RawRecord } from '@/common/types/shared/raw-record';
import type { RawEdgeLists } from '@/model/fixtures-contracts';
import { createNode } from '@/model/fixtures-graph';
import {
  CHAIN,
  NODES,
  EDGES,
  message,
  createHttpContract,
  on,
  rowsNow,
  openRow,
  detail,
  marksIn,
  trail,
  fakeStore,
  installChain,
} from './chain-screen';

installChain();

// The model below is written from the requirements and takes nothing from the code of the view.

const QUEUE_NODES = [
  ...NODES,
  createNode('s3', 'service', 'Stock'),
  createNode('q2', 'queue', 'Q2'),
];
/** `e1`, `e3` and `e5` end at the queue `q`, `e2` and `e4` start there; `e6` has queues at both ends */
const QUEUE_EDGES = [
  ...EDGES,
  createEdge({ id: 'e3', type: 'async', from: 's3', to: 'q' }),
  createEdge({ id: 'e4', type: 'async', from: 'q', to: 's3' }),
  createEdge({ id: 'e5', type: 'http', from: 's1', to: 'q' }),
  createEdge({ id: 'e6', type: 'async', from: 'q', to: 'q2' }),
];
const TOWARD: Record<string, string> = {
  e1: 'forward',
  e2: 'backward',
  e3: 'forward',
  e4: 'backward',
  e5: 'forward',
};

function randomOf(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);

    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;

    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };

  return <Item,>(list: readonly Item[]): Item => list[Math.floor(next() * list.length)]!;
}

type Pick = ReturnType<typeof randomOf>;
const SIZES = [0, 1, 2, 3, 4, 5, 6, 7];

function randomLists(pick: Pick): RawEdgeLists {
  let count = 0;
  const record = (): unknown => {
    const id = pick(['x', 'x', 'y', 'z', 'constructor', '__proto__']);
    const mark = `u${count++}`;
    const base = message(id, pick(['F1', 'F1', 'F1', 'F2', 'F2', ' F1 ', '  ']), {
      mark,
      extra: {
        direction: pick(['forward', 'forward', 'backward']),
        channel: pick(['orders', 'orders', 'orders', 'orders', 'refunds', undefined]),
        ...pick<RawRecord>([{}, {}, {}, { title: `T${count}` }, { title: ' ' }]),
      },
    });

    if (base['channel'] === undefined) {
      delete base['channel'];
    }

    const noId = { ...base };

    delete noId['id'];

    return pick<() => unknown>([
      ...Array.from({ length: 8 }, () => () => base),
      () => createHttpContract(id),
      () => ({ ...base, form: 'soap' }),
      () => ({ ...base, payload: `<${mark}>` }),
      () => ({ ...base, direction: 'sideways' }),
      () => null,
      () => noId,
      () => ({ ...base, id: 7 }),
      () => 'junk',
    ])();
  };

  return Object.fromEntries(
    QUEUE_EDGES.map((queueEdge) => {
      const list: unknown[] = [];

      for (let i = pick(SIZES); i > 0; i--) {
        // The very same record twice: one object in two places
        list.push(list.length > 0 && pick([0, 0, 0, 0, 0, 1]) === 1 ? pick(list) : record());
      }

      return [queueEdge.id, list];
    }),
  );
}

interface Want {
  key: string;
  index: number;
  role: string | null;
  isRepeated: boolean;
  isMarked: boolean;
}

function objectOf(raw: unknown): RawRecord {
  return typeof raw === 'object' && raw !== null ? (raw as RawRecord) : {};
}

function idAt(raw: unknown): string | null {
  const id = objectOf(raw)['id'];

  return typeof id === 'string' && id !== '' ? id : null;
}

function isRepeat(list: readonly unknown[], i: number) {
  return idAt(list[i]) !== null && list.slice(0, i).some((raw) => idAt(raw) === idAt(list[i]));
}

function keyAt(edgeId: string, list: readonly unknown[], i: number) {
  return idAt(list[i]) === null || isRepeat(list, i)
    ? `${edgeId}#${i}`
    : `${edgeId}/${idAt(list[i])}`;
}

function isMessage(raw: unknown) {
  return objectOf(raw)['form'] === 'async' && idAt(raw) !== null;
}

function keyOfMessage(raw: unknown) {
  const response = objectOf(raw);

  return JSON.stringify([response['name'], response['channel'] ?? '']);
}

function named(raw: unknown) {
  return String(objectOf(raw)['name']).trim() !== '';
}

function wantRow(edgeId: string, list: readonly unknown[], i: number): Want {
  const raw = objectOf(list[i]);
  const isKnown = isMessage(raw) && ['forward', 'backward'].includes(String(raw['direction']));
  const toward = TOWARD[edgeId];
  const twin = (other: unknown, otherIndex: number) => {
    if (otherIndex === i || !isMessage(other)) {
      return false;
    }

    const isSameName = keyOfMessage(other) === keyOfMessage(raw);

    return isSameName && objectOf(other)['direction'] === raw['direction'];
  };

  const roleOf = () => {
    if (!isKnown || toward === undefined) {
      return null;
    }

    return raw['direction'] === toward ? 'publishes' : 'reads';
  };

  return {
    key: keyAt(edgeId, list, i),
    index: i,
    role: roleOf(),
    isRepeated: isRepeat(list, i),
    isMarked: isMessage(raw) && named(raw) && list.some(twin),
  };
}

function got(row: ContractListModel['rows'][number]): Want {
  return {
    key: row.key,
    index: row.index,
    role: row.role,
    isRepeated: row.hasDuplicateId,
    isMarked: row.isDuplicateMessage,
  };
}

function wantGroups(edgeId: string, list: readonly unknown[]) {
  const all = list.map((_, i) => wantRow(edgeId, list, i));

  if (TOWARD[edgeId] === undefined) {
    return [['all', all]] as [string, Want[]][];
  }

  const groups = ['publishes', 'reads', 'other'].map((key): [string, Want[]] => [
    key,
    all.filter((wanted) => (wanted.role ?? 'other') === key),
  ]);

  return groups.filter(([, rows]) => rows.length > 0);
}

interface ChainCase {
  lists: RawEdgeLists;
  want: Pair[];
}

interface Pair {
  name: string;
  channel: string;
  publisher: { edgeId: string; index: number };
  read: { edgeId: string; index: number };
}

function wantChain(lists: RawEdgeLists, [first, second]: readonly [string, string]): Pair[] {
  const find = (edgeId: string, role: string, key: string) =>
    lists[edgeId]!.findIndex(
      (raw, i) =>
        wantRow(edgeId, lists[edgeId]!, i).role === role && named(raw) && keyOfMessage(raw) === key,
    );
  const pairs: Pair[] = [];

  for (const [from, to] of [
    [first, second],
    [second, first],
  ] as const) {
    for (const [i, raw] of lists[from]!.entries()) {
      const key = keyOfMessage(raw);

      if (!isMessage(raw) || find(from, 'publishes', key) !== i) {
        continue;
      }

      const readIndex = find(to, 'reads', key);

      if (readIndex < 0) {
        continue;
      }

      const [name, channel] = JSON.parse(key) as [string, string];

      pairs.push({
        name,
        channel,
        publisher: { edgeId: from, index: i },
        read: { edgeId: to, index: readIndex },
      });
    }
  }

  // Names and channels are ASCII here, so string order is code point order; on a tie the first connection leads
  const cmp = (left: string, right: string) => {
    if (left < right) {
      return -1;
    }

    if (left > right) {
      return 1;
    }

    return 0;
  };

  return pairs
    .map((pair, i) => ({ pair, i }))
    .sort(
      (left, right) =>
        cmp(left.pair.name, right.pair.name) ||
        cmp(left.pair.channel, right.pair.channel) ||
        left.i - right.i,
    )
    .map(({ pair: view }) => view);
}

function labelOf(pair: Pair) {
  return pair.channel === '' ? pair.name.trim() : `${pair.name.trim()} @ ${pair.channel}`;
}

const PAIRS = [
  ['e1', 'e2'],
  ['e2', 'e1'],
  ['e1', 'e4'],
  ['e3', 'e5'],
] as const;

function randomProject(pick: ReturnType<typeof randomOf>) {
  let doc = {
    formatVersion: 1,
    schemaId: 's',
    edges: randomLists(pick),
  } as unknown as ContractsFile;
  const store = fakeStore(() => doc, QUEUE_EDGES, QUEUE_NODES);
  // One snapshot per selection, as the screen has, so the caches between edits are checked too
  const snaps = new Map<string, () => ContractsSlice>();
  const snapshot = (selection: ContractSelection) => {
    const key = JSON.stringify(selection);

    if (!snaps.has(key)) {
      snaps.set(key, createContractsSliceSnapshot(store, selection));
    }

    return snaps.get(key)!();
  };

  const start = doc;
  const listsNow = () =>
    Object.fromEntries(
      QUEUE_EDGES.map((queueEdge) => [queueEdge.id, (doc.edges[queueEdge.id] ?? []) as unknown[]]),
    );
  const graph = { nodes: QUEUE_NODES, edges: QUEUE_EDGES };

  /** `false` means the drawn connection had nothing to edit */
  const edit = (newId: string) => {
    const edgeId = pick(['e1', 'e2']);
    const list = listsNow()[edgeId]!;
    const contractId = list.length === 0 ? null : idAt(pick(list));

    if (contractId === null) {
      return false;
    }

    const run = pick<(draft: ContractsFile) => void>([
      (draft) => removeContract(draft, graph, { edgeId, contractId }),
      (draft) =>
        moveContract(draft, graph, { edgeId, contractId, to: pick(list.map((_, i) => i)) }),
      (draft) =>
        duplicateContract(draft, graph, {
          edgeId,
          contractId,
          newId,
          titleSuffix: '(copy)',
          queueNameSuffix: 'Copy',
        }),
    ]);

    doc = produce(doc, (draft) => run(draft as unknown as ContractsFile));

    return true;
  };

  const revert = () => {
    doc = start;
  };

  return { listsNow, snapshot, edit, revert };
}

/** Button 0 leads to e1, button 1 to e2 */
function buttonsOf(want: Pair[]) {
  return want.flatMap((pair, i) =>
    ([0, 1] as const).map((button) => {
      const edgeId = button === 0 ? 'e1' : 'e2';

      return { i, button, pair, at: pair.publisher.edgeId === edgeId ? pair.publisher : pair.read };
    }),
  );
}

describe('random check against the requirements', () => {
  let met = { rows: 0, repeats: 0, chainRepeats: 0, peerRepeats: 0, marked: 0 };

  function chainRow(lists: RawEdgeLists, { publisher, read }: Pair) {
    const readers = lists[read.edgeId]!;
    const peer = { edgeId: read.edgeId, contractId: idAt(readers[read.index]) };

    if (isRepeat(readers, read.index)) {
      Object.assign(peer, { index: read.index });
    }

    return {
      ...wantRow(publisher.edgeId, lists[publisher.edgeId]!, publisher.index),
      edgeId: publisher.edgeId,
      peer,
    };
  }

  function expectChainTexts(model: ContractListModel, { lists, want }: ChainCase) {
    for (const [i, row] of model.rows.entries()) {
      const raw = objectOf(lists[row.edgeId]![row.index]);
      const title = String(raw['title'] ?? '').trim();

      // A damaged record that is not a duplicate is shown by its form instead
      if (row.hasDuplicateId || row.read.isKnown) {
        expect(row.steps[0]!.label).toBe(labelOf(want[i]!));
        expect(row.description.title).toBe(title === '' ? labelOf(want[i]!) : title);
      }

      if (row.hasDuplicateId) {
        met.chainRepeats++;
      }

      if (row.peer!.index !== undefined) {
        met.peerRepeats++;
      }
    }
  }

  function compareChains(
    lists: RawEdgeLists,
    snapshot: (selection: ContractSelection) => ContractsSlice,
  ) {
    for (const edges of PAIRS) {
      const model = buildListModel(snapshot({ kind: 'chain', queueId: 'q', edges: [...edges] }))!;
      const want = wantChain(lists, edges);

      expect(
        model.rows.map((row) => ({ ...got(row), edgeId: row.edgeId, peer: row.peer })),
      ).toEqual(
        want.map((pair) => {
          return chainRow(lists, pair);
        }),
      );

      expectChainTexts(model, { lists, want });

      expect(new Set(model.rows.map((row) => row.key)).size).toBe(model.rows.length);
    }
  }

  function compare(
    lists: RawEdgeLists,
    snapshot: (selection: ContractSelection) => ContractsSlice,
  ) {
    for (const { id } of QUEUE_EDGES) {
      const slice = snapshot(on(id));
      const model = buildListModel(slice)!;
      const want = wantGroups(id, lists[id]!);

      expect(model.groups.map((group) => [group.key, group.rows.map(got)])).toEqual(want);
      const keys = model.rows.map((row) => row.key);

      expect(new Set(keys).size).toBe(keys.length);

      for (const wanted of want.flatMap(([, rows]) => rows)) {
        const one = buildDetailModel(slice, wanted.key)!;

        expect([one.keys, got(one.row!)]).toEqual([keys, wanted]);
        expect(one.row!.read.isKnown ? '' : one.row!.read.raw).toEqual(
          one.row!.read.isKnown ? '' : lists[id]![wanted.index],
        );
        met.rows++;

        if (wanted.isRepeated) {
          met.repeats++;
        }

        if (wanted.isMarked) {
          met.marked++;
        }
      }
    }

    compareChains(lists, snapshot);
  }

  it.each([1, 2, 3, 4])('lists and chains, before and after edits, seed %i', (seed) => {
    met = { rows: 0, repeats: 0, chainRepeats: 0, peerRepeats: 0, marked: 0 };
    const pick = randomOf(seed);

    for (let round = 0; round < 150; round++) {
      const { listsNow, snapshot, edit, revert } = randomProject(pick);

      compare(listsNow(), snapshot);

      for (let step = 0; step < 2; step++) {
        if (edit(`n${round}-${step}`)) {
          compare(listsNow(), snapshot);
        }
      }

      revert();
      compare(listsNow(), snapshot);
    }

    // Control: the comparison met what it was written for
    for (const count of Object.values(met)) {
      expect(count).toBeGreaterThan(20);
    }
  });

  it.each([11, 12, 13])('screen: every chain row and both transitions, seed %i', async (seed) => {
    const pick = randomOf(seed);
    const user = userEvent.setup();
    let repeats = 0;

    for (let round = 0; round < 60; round++) {
      const lists = randomLists(pick);
      const want = wantChain(lists, ['e1', 'e2']);
      const store = newStore(QUEUE_NODES, QUEUE_EDGES, lists as Record<string, Contract[]>);
      const markOf = (at: Pair['publisher']) =>
        /<u\d+>/.exec(JSON.stringify(lists[at.edgeId]![at.index]))![0];

      for (const { i, button, pair, at } of buttonsOf(want)) {
        const view = render(<LiveContractsScreen store={store} first={CHAIN} />);

        expect(await rowsNow()).toHaveLength(want.length);
        await openRow(user, i);
        expect(marksIn(detail())).toEqual([markOf(pair.publisher)]);
        await user.click(screen.getAllByRole('button', { name: /^Open on connection/ })[button]!);
        expect(trail()).toContain(button === 0 ? 'Orders → Q' : 'Q → Billing');
        expect(marksIn(detail())).toEqual([markOf(at)]);

        if (isRepeat(lists[at.edgeId]!, at.index)) {
          repeats++;
        }

        view.unmount();
      }
    }

    expect(repeats).toBeGreaterThan(0);
  });
});
