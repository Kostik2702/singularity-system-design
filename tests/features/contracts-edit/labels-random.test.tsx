// A random check of the number of connections written on the contract labels.
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { EditorStore } from '@/common/types/editor/store';
import { createEdge, contractsDocOf } from '@/features/contracts/test-support';
import { usageCount } from '@/model/contracts';
import type { RawRecord } from '@/common/types/shared/raw-record';
import { seededRandom } from '@/model/fixtures-random';
import {
  show,
  on,
  undo,
  rowsNow,
  field,
  markdown,
  queueEdges,
  queueStore,
  message,
  PUBLISH_EDGE,
  READ,
  used,
  question,
  installLabels,
} from './labels-screen';

installLabels();

// A second count of the connections, written from the requirements and independent of the product.

const EDGES = [
  ...queueEdges,
  { ...createEdge({ id: 'e5', type: 'http', from: 's2', to: 'q' }) }, // The connection type does not matter
  { ...createEdge({ id: 'e6', type: 'async', from: 's1', to: 's2' }) }, // Not a queue connection
].map((edge) => ({ ...edge, name: `NAME-${edge.id}` }));

interface Place {
  edgeId: string;
  at: number;
  raw: RawRecord;
}

function isQueueMessage(raw: RawRecord): boolean {
  if (raw === null || typeof raw !== 'object' || raw['form'] !== 'async') {
    return false;
  }

  const hasId = typeof raw['id'] === 'string' && raw['id'] !== '';

  return hasId && ['forward', 'backward'].includes(raw['direction'] as string);
}

/** A queue message counts even when the record cannot be read in full */
function messages(edges: Record<string, unknown[]>): Place[] {
  return EDGES.filter((edge) => edge.id !== 'e6').flatMap(({ id: edgeId }) =>
    (edges[edgeId] ?? [])
      .map((raw, at) => ({ edgeId, at, raw: raw as RawRecord }))
      .filter(({ raw }) => isQueueMessage(raw)),
  );
}

function same(left: RawRecord, right: RawRecord) {
  const isSameTitle =
    left['name'] === right['name'] && (left['channel'] ?? '') === (right['channel'] ?? '');

  return (
    isSameTitle &&
    left['description'] === right['description'] &&
    JSON.stringify(left['payload']) === JSON.stringify(right['payload'])
  );
}

function groupOf(edges: Record<string, unknown[]>, me: RawRecord) {
  return messages(edges).filter((place) => same(place.raw, me));
}

function linksIn(group: readonly Place[]) {
  return new Set(group.map((place) => place.edgeId));
}

function randomFile(nextRandom: () => number): Record<string, unknown[]> {
  const pick = <Item,>(list: readonly Item[]): Item =>
    list[Math.floor(nextRandom() * list.length)]!;
  const record = (): unknown => {
    if (nextRandom() < 0.08) {
      return pick([null, 7, 'text', { form: 'async', name: 'A' }]);
    }

    const raw = message(pick(['x', 'y', 'z', 't']), pick(['A', 'A', 'B']), {
      direction: pick([PUBLISH_EDGE, READ]),
      extra: {
        description: pick(['d', 'd', 'd', 'other']),
      },
    });

    if (nextRandom() < 0.15) {
      delete raw['channel'];
    }

    // An unreadable record with its own key, which is not compared as content: a copy of the same message
    if (nextRandom() < 0.12) {
      raw['responsibility'] = 5;
    }

    if (nextRandom() < 0.08) {
      raw['payload'] = 'broken';
    }

    if (nextRandom() < 0.06) {
      raw['direction'] = 'sideways';
    }

    if (nextRandom() < 0.06) {
      raw['id'] = '';
    }

    if (nextRandom() < 0.06) {
      raw['form'] = 'soap';
    }

    return raw;
  };

  const edges = Object.fromEntries(
    EDGES.map((edge) => [edge.id, Array.from({ length: Math.floor(nextRandom() * 4) }, record)]),
  );

  edges['e1'] = [message('t', 'A', { direction: pick([PUBLISH_EDGE, READ]) }), ...edges['e1']!];

  return edges;
}

function linkedSections(text: string): number {
  const sections = text.split(/^### /m).slice(1);
  const own = sections.filter((section) => /^.*NAME-e\d/.test(section));
  const anchor = /\]\(#([^)]+)\)/.exec(
    own.find((section) => section.split('\n')[0]!.includes('NAME-e1'))!,
  )![1]!;

  expect(
    text.split(`<a id="${anchor}"></a>`).length,
    'there is not exactly one description in the queue section',
  ).toBe(2);

  return own.filter((section) => section.includes(`](#${anchor})`)).length;
}

async function openFile(seed: number) {
  const edges = randomFile(seededRandom(seed * 7919));
  const store = queueStore(edges as Record<string, RawRecord[]>, EDGES);
  const before = structuredClone(contractsDocOf(store));
  const group = groupOf(edges, edges['e1']![0] as RawRecord);

  return { store, before, group, links: linksIn(group).size, label: `seed ${seed}` };
}

type OpenedFile = Awaited<ReturnType<typeof openFile>>;

async function editFirstMessage(store: EditorStore) {
  show(store, 'e1');
  await rowsNow();
  fireEvent.click(document.querySelector('[data-row-key="e1/t"]')!);
  fireEvent.click(screen.getByRole('button', { name: 'Изменить' }));
}

/** A text without a number speaks of one connection */
function numberIn(element: Element | null) {
  return Number(/на(?: всех)? (\d+) /.exec(element?.textContent ?? '')?.[1] ?? 1);
}

function expectCounts(links: number, label: string) {
  expect(numberIn(used()), label).toBe(links);
  const hints = screen.queryAllByText(/^Изменится на всех/);

  expect(hints.map(numberIn), label).toEqual(links > 1 ? [links, links] : []);
}

function renameMessage() {
  fireEvent.change(field('name'), { target: { value: 'B' } });
  fireEvent.blur(field('name'));
}

function confirmRename({ store, before, links, label }: OpenedFile) {
  expect(numberIn(question()), label).toBe(links);
  expect(contractsDocOf(store), label).toEqual(before);
  fireEvent.click(screen.getByRole('button', { name: 'Переименовать' }));
}

function expectRenamed({ store, group, label }: OpenedFile) {
  const after = contractsDocOf(store).edges as unknown as Record<string, unknown[]>;
  const isOld = (place: Place) =>
    group.some((otherPlace) => otherPlace.edgeId === place.edgeId && otherPlace.at === place.at);
  const grown = groupOf(after, on(store)[0]!);

  expect(grown.filter(isOld).length, `${label}: the name in all records`).toBe(group.length);
  const joined = grown.filter((place) => !isOld(place));
  const others = linksIn(joined);

  others.delete('e1');
  const told = screen.queryByText(/^Сообщение совпало с сообщением/);

  if (joined.length === 0) {
    expect(told, label).toBeNull();

    return { grown, notice: 'silent' as const };
  }

  expect(numberIn(told), label).toBe(Math.max(1, others.size));

  return { grown, notice: noticeOf(others.size) };
}

function noticeOf(others: number): 'inside' | 'one' | 'more' {
  if (others === 0) {
    return 'inside';
  }

  return others === 1 ? 'one' : 'more';
}

describe('random check of the edge count', () => {
  it('2000 files: usageCount equals the second count', () => {
    const seen = new Map<number, number>();
    let repeated = 0;

    for (let seed = 1; seed <= 2000; seed++) {
      const edges = randomFile(seededRandom(seed));
      const store = queueStore(edges as Record<string, RawRecord[]>, EDGES);
      const group = groupOf(edges, edges['e1']![0] as RawRecord);
      const links = linksIn(group).size;

      expect(
        usageCount(store.getState().schema, contractsDocOf(store), {
          edgeId: 'e1',
          contractId: 't',
        }),
        `seed ${seed}`,
      ).toBe(links);
      seen.set(links, (seen.get(links) ?? 0) + 1);

      if (group.length > links) {
        repeated++;
      }
    }

    // Control: the sample met every case
    for (const count of [1, 2, 3, 4, 5]) {
      expect(seen.get(count) ?? 0, `edges ${count}`).toBeGreaterThan(5);
    }

    expect(repeated).toBeGreaterThan(500);
  });

  it('80 files: notice, hint, question and export give one number; the announcement counts records', async () => {
    const met = { silent: 0, one: 0, inside: 0, more: 0, asked: 0, twins: 0 };

    for (let seed = 1; seed <= 80; seed++) {
      const file = await openFile(seed);
      const { store, before, group, links, label } = file;

      expect(linkedSections(await markdown(store)), label).toBe(links);
      await editFirstMessage(store);
      expectCounts(links, label);

      renameMessage();

      if (links > 1) {
        met.asked++;
        confirmRename(file);
      } else {
        expect(question(), label).toBeNull();

        if (group.length > 1) {
          met.twins++;
        }
      }

      const { grown, notice } = expectRenamed(file);

      met[notice]++;
      expect(numberIn(used()), label).toBe(linksIn(grown).size);
      undo(store);
      expect(contractsDocOf(store), label).toEqual(before);
      expect(store.getState().canUndo, label).toBe(false);
      cleanup();
    }

    for (const [name, count] of Object.entries(met)) {
      expect(count, name).toBeGreaterThan(2);
    }
  }, 60_000);
});
