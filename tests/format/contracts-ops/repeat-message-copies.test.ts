// Copies of one queue message when an id repeats: shared fields, joining and the place on screen.
import { enablePatches } from 'immer';
import { describe, expect, it } from 'vitest';
import type { Contract } from '@/common/types/model/contracts/contract';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import {
  addContractPart,
  joinQueueMessage,
  moveContractPart,
  partStep,
  removeContractPart,
  setContractValue,
  usageCount,
} from '@/model/contracts';
import { readContract } from '@/model/contracts/forms';
import { queueGroupOf } from '@/model/contracts/queue';
import { serializeContracts } from '@/storage/serialization';
import type { RawRecord } from '@/common/types/shared/raw-record';
import { graph, docOf, run, parts, show, getAddress, http, at } from './repeat-ids-graph';

enablePatches();

interface MessageHead {
  id: string;
  name: string;
  content: string;
}

function message({ id, name, content }: MessageHead, extra: RawRecord = {}): RawRecord {
  return {
    id,
    form: 'async',
    name,
    channel: 'orders',
    direction: 'forward',
    description: content,
    ...extra,
  };
}

describe('copies change in the same place', () => {
  const ids = { e1: ['x', 'y', 'z'], e2: ['p', 'p', 'q'], e3: ['z', 'q', 'q'] } as const;

  type Edge = keyof typeof ids;
  const letters = ['A', 'B', 'C'];
  const payload = (edge: Edge) => parts(ids[edge].map((id, i) => `${id}:${letters[i]}`).join(' '));
  const start = () =>
    docOf(
      Object.fromEntries(
        (Object.keys(ids) as Edge[]).map((edgeId) => [
          edgeId,
          [
            message(
              { id: `m_${edgeId}`, name: 'Order', content: 'same' },
              { payload: payload(edgeId) },
            ),
          ],
        ]),
      ),
    );
  const describeAt = (place: number) => (list: RawRecord[]) =>
    list.map((part, i) => (i === place ? { ...part, description: 'new' } : part));

  interface Change {
    edge: Edge;
    action: string;
    place: number;
    expected: (list: RawRecord[]) => RawRecord[];
  }

  const changes: Change[] = [
    { edge: 'e2', action: 'describe', place: 1, expected: describeAt(1) },
    {
      edge: 'e2',
      action: 'delete',
      place: 1,
      expected: ([first, , contract]) => [first!, contract!],
    },
    {
      edge: 'e2',
      action: 'move up',
      place: 1,
      expected: ([first, second, contract]) => [second!, first!, contract!],
    },
    { edge: 'e2', action: 'describe', place: 2, expected: describeAt(2) },
    {
      edge: 'e3',
      action: 'move down',
      place: 1,
      expected: ([first, second, contract]) => [first!, contract!, second!],
    },
    {
      edge: 'e1',
      action: 'delete',
      place: 1,
      expected: ([first, , contract]) => [first!, contract!],
    },
    {
      edge: 'e2',
      action: 'add',
      place: 0,
      expected: (list) => [...list, { id: 'new', name: '', type: 'string' }],
    },
  ];

  for (const { edge, action, place, expected } of changes) {
    it(`${edge}: ${action}, place ${place}`, () => {
      const address = { edgeId: edge, contractId: `m_${edge}` };
      const path = ['payload'];
      const partId = getAddress(payload(edge), place);
      const next = run(start(), (draft) => {
        if (action === 'describe') {
          const step = partStep(partId);

          setContractValue(draft, graph, {
            ...address,
            path: [...path, step, 'description'],
            value: 'new',
          });
        } else if (action === 'delete') {
          removeContractPart(draft, graph, { ...address, path, partId });
        } else if (action === 'add') {
          const part = { id: 'new', name: '', type: 'string' };

          addContractPart(draft, graph, { ...address, path, part });
        } else {
          moveContractPart(draft, graph, {
            ...address,
            path,
            partId,
            to: action === 'move up' ? 0 : 2,
          });
        }
      });

      for (const edgeId of Object.keys(ids) as Edge[]) {
        expect(at(next, edgeId)['payload'], edgeId).toEqual(expected(payload(edgeId)));
        expect(usageCount(graph, next, { edgeId, contractId: `m_${edgeId}` }), edgeId).toBe(3);
      }
    });
  }
});

describe('an entry with a different makeup is a different message', () => {
  it.each<[string, RawRecord[]]>([
    ['reverse order', parts('p:B p:A')],
    ['shorter', parts('p:A')],
    ['longer', parts('p:A p:B p:C')],
    ['required: false', parts('p:A p:B', (mark) => (mark === 'B' ? { required: false } : {}))],
  ])('%s', (_name, other) => {
    const same = () => parts('p:A p:B');
    const doc = docOf({
      e1: [message({ id: 'm1', name: 'Order', content: 'd' }, { payload: same() })],
      e2: [message({ id: 'm2', name: 'Order', content: 'd' }, { payload: same() })],
      e3: [message({ id: 'm3', name: 'Order', content: 'd' }, { payload: other })],
    });

    expect(queueGroupOf(graph, doc, { edgeId: 'e2', contractId: 'm2' })).toMatchObject({
      hasConflict: true,
      copies: [{ edgeId: 'e1' }, { edgeId: 'e2' }],
    });
    const next = run(doc, (draft) =>
      setContractValue(draft, graph, {
        edgeId: 'e2',
        contractId: 'm2',
        path: ['payload', 1, 'description'],
        value: 'new',
      }),
    );
    const [first, second] = same();

    for (const edgeId of ['e1', 'e2']) {
      expect(at(next, edgeId)['payload']).toEqual([first, { ...second, description: 'new' }]);
    }

    expect(next.edges['e3']).toBe(doc.edges['e3']);
  });
});

/** Places of the records that differ from the original, like `e1[1]` */
function changed(before: ContractsFile, after: ContractsFile): string[] {
  return Object.keys(before.edges).flatMap((edgeId) =>
    before.edges[edgeId]!.flatMap((contract, i) => {
      const isSame = JSON.stringify(contract) === JSON.stringify(after.edges[edgeId]![i]);

      return isSame ? [] : [`${edgeId}[${i}]`];
    }),
  );
}

describe('a repeated contract id does not send an edit into another message', () => {
  const other = (id: string, form: string): RawRecord => ({ id, form, description: 'B' });

  it.each<
    [
      string,
      { edges: Record<string, unknown[]>; edgeId: string; contractId: string; expected: string[] },
    ]
  >([
    [
      'the edited record is the first of two with one id on its edge',
      {
        edges: {
          e1: [message({ id: 'm2', name: 'Order', content: 'B' })],
          e2: [
            message({ id: 'm1', name: 'Order', content: 'A' }),
            message({ id: 'm1', name: 'Order', content: 'B' }),
          ],
        },
        edgeId: 'e2',
        contractId: 'm1',
        expected: ['e2[0]'],
      },
    ],
    [
      'the copy is a repeat of an id on the other edge',
      {
        edges: {
          e1: [
            message({ id: 'm1', name: 'Paid', content: 'A' }),
            message({ id: 'm1', name: 'Order', content: 'B' }),
          ],
          e2: [message({ id: 'm2', name: 'Order', content: 'B' })],
        },
        edgeId: 'e2',
        contractId: 'm2',
        expected: ['e1[1]', 'e2[0]'],
      },
    ],
    [
      'the edited record is an HTTP one, the first of its id',
      {
        edges: {
          e1: [
            { ...http({}), id: 'm1', description: 'B' },
            message({ id: 'm1', name: 'Order', content: 'B' }),
          ],
          e2: [message({ id: 'm2', name: 'Order', content: 'B' })],
        },
        edgeId: 'e1',
        contractId: 'm1',
        expected: ['e1[0]'],
      },
    ],
    [
      'the copy repeats the id of a record of a newer form',
      {
        edges: {
          e1: [other('m1', 'future'), message({ id: 'm1', name: 'Order', content: 'B' })],
          e2: [message({ id: 'm2', name: 'Order', content: 'B' })],
        },
        edgeId: 'e2',
        contractId: 'm2',
        expected: ['e1[1]', 'e2[0]'],
      },
    ],
    [
      'the copy is the third record of its edge',
      {
        edges: {
          e1: [
            message({ id: 'm1', name: 'Paid', content: 'A' }),
            message({ id: 'm1', name: 'Sent', content: 'C' }),
            message({ id: 'm1', name: 'Order', content: 'B' }),
          ],
          e2: [message({ id: 'm2', name: 'Order', content: 'B' })],
        },
        edgeId: 'e2',
        contractId: 'm2',
        expected: ['e1[2]', 'e2[0]'],
      },
    ],
    [
      'broken entries lie before the repeated id',
      {
        edges: {
          e1: [
            null,
            message({ id: 'm1', name: 'Paid', content: 'A' }),
            { form: 'async', name: 'x' },
            message({ id: 'm1', name: 'Order', content: 'B' }),
          ],
          e2: [message({ id: 'm2', name: 'Order', content: 'B' })],
        },
        edgeId: 'e2',
        contractId: 'm2',
        expected: ['e1[3]', 'e2[0]'],
      },
    ],
    [
      'a repeated id on each edge, the edit is of a third record',
      {
        edges: {
          e1: [
            message({ id: 'm2', name: 'Paid', content: 'A' }),
            message({ id: 'm2', name: 'Order', content: 'B' }),
          ],
          e2: [
            message({ id: 'm1', name: 'Paid', content: 'D' }),
            message({ id: 'm1', name: 'Order', content: 'B' }),
            message({ id: 'm3', name: 'Order', content: 'B' }),
          ],
        },
        edgeId: 'e2',
        contractId: 'm3',
        expected: ['e1[1]', 'e2[1]', 'e2[2]'],
      },
    ],
  ])('%s', (_label, { edges, edgeId, contractId, expected }) => {
    const doc = docOf(edges);
    const next = run(doc, (draft) =>
      setContractValue(draft, graph, { edgeId, contractId, path: ['description'], value: 'new' }),
    );

    expect(changed(doc, next)).toEqual(expected);
  });
});

describe('clearing a shared field when a copy is a repeat of an id', () => {
  // A cleared key is removed by replacing the whole record, and the replacement must land on the copy, not on the first
  // one
  const full = (id: string, name: string, mark: string): RawRecord =>
    message(
      { id, name, content: `d${mark}` },
      {
        title: `t${mark}`,
        example: `x${mark}`,
        payload: parts('p:A p:B', () => ({ description: `f${mark}` })),
      },
    );
  const start = () =>
    docOf({
      e1: [full('m1', 'Paid', 'A'), full('m3', 'Sent', 'C'), full('m1', 'Order', 'B')],
      e2: [full('m2', 'Order', 'B')],
    });
  const without = (raw: RawRecord, key: string): RawRecord =>
    Object.fromEntries(Object.entries(raw).filter(([keyName]) => keyName !== key));

  it.each(['description', 'example', 'title', 'channel', 'payload'])('key %s', (key) => {
    const doc = start();
    const next = run(doc, (draft) =>
      setContractValue(draft, graph, {
        edgeId: 'e2',
        contractId: 'm2',
        path: [key],
        value: key === 'payload' ? undefined : '',
      }),
    );
    const expected = docOf({
      e1: [at(doc, 'e1', 0), at(doc, 'e1', 1), without(at(doc, 'e1', 2), key)],
      e2: [without(at(doc, 'e2'), key)],
    });

    expect(serializeContracts(next)).toBe(serializeContracts(expected));
    expect(next.edges['e1']![0]).toBe(doc.edges['e1']![0]);
    expect(usageCount(graph, next, { edgeId: 'e2', contractId: 'm2' })).toBe(2);
  });

  it('description of the second payload part: cleared in both copies, the first entry and first parts unchanged', () => {
    const doc = start();
    const path = ['payload', 1, 'description'];
    const next = run(doc, (draft) =>
      setContractValue(draft, graph, { edgeId: 'e2', contractId: 'm2', path, value: '' }),
    );

    expect(changed(doc, next)).toEqual(['e1[2]', 'e2[0]']);

    for (const raw of [at(next, 'e1', 2), at(next, 'e2')]) {
      const [first, second] = full('x', 'Order', 'B')['payload'] as RawRecord[];

      expect(raw['payload']).toEqual([first, without(second!, 'description')]);
    }
  });
});

describe('joining a message next to a repeated id', () => {
  // `joinQueueMessage` replaces the whole record too
  const empty = (id: string, name: string): RawRecord => {
    const raw = message({ id, name, content: '' });

    delete raw['description'];

    return raw;
  };

  it('the first entry with this id gets the content in its place, neighbours and the repeat unchanged', () => {
    const doc = docOf({
      e1: [
        message({ id: 'm9', name: 'Paid', content: 'A' }),
        empty('m1', 'Order'),
        message({ id: 'm1', name: 'Sent', content: 'C' }),
      ],
      e2: [message({ id: 'm2', name: 'Order', content: 'B' })],
    });
    const next = run(doc, (draft) =>
      joinQueueMessage(draft, graph, { edgeId: 'e1', contractId: 'm1' }),
    );

    expect(next.edges['e1']).toEqual([
      message({ id: 'm9', name: 'Paid', content: 'A' }),
      message({ id: 'm1', name: 'Order', content: 'B' }),
      message({ id: 'm1', name: 'Sent', content: 'C' }),
    ]);
    expect(next.edges['e2']).toBe(doc.edges['e2']);
  });

  it('the source is a repeat entry of another edge: its content is taken, not that of the first one with this id', () => {
    const doc = docOf({
      e1: [
        message({ id: 'm1', name: 'Paid', content: 'A' }),
        message({ id: 'm1', name: 'Order', content: 'B' }),
      ],
      e2: [message({ id: 'm9', name: 'Sent', content: 'C' }), empty('m2', 'Order')],
    });
    const next = run(doc, (draft) =>
      joinQueueMessage(draft, graph, { edgeId: 'e2', contractId: 'm2' }),
    );

    expect(next.edges['e2']).toEqual([
      message({ id: 'm9', name: 'Sent', content: 'C' }),
      message({ id: 'm2', name: 'Order', content: 'B' }),
    ]);
    expect(next.edges['e1']).toBe(doc.edges['e1']);
  });
});

describe('an entry and its repeat are copies of one message', () => {
  it.each<[string, { edgeId: string; contractId: string; key: string }]>([
    ['e2, description', { edgeId: 'e2', contractId: 'm2', key: 'description' }],
    ['the first e1, description', { edgeId: 'e1', contractId: 'm1', key: 'description' }],
    ['e2, name', { edgeId: 'e2', contractId: 'm2', key: 'name' }],
    ['the first e1, channel', { edgeId: 'e1', contractId: 'm1', key: 'channel' }],
  ])('%s', (_name, { edgeId, contractId, key }) => {
    const doc = docOf({
      e1: [
        message({ id: 'm1', name: 'Order', content: 'A' }),
        message({ id: 'm1', name: 'Order', content: 'A' }),
      ],
      e2: [message({ id: 'm2', name: 'Order', content: 'A' })],
    });
    const next = run(doc, (draft) =>
      setContractValue(draft, graph, { edgeId, contractId, path: [key], value: 'new' }),
    );

    expect(changed(doc, next)).toEqual(['e1[0]', 'e1[1]', 'e2[0]']);
    expect(
      Object.values(next.edges).map((list) => (list as Contract[]).map((contract) => contract.id)),
    ).toEqual([['m1', 'm1'], ['m2']]);
    expect(queueGroupOf(graph, next, { edgeId, contractId })).toMatchObject({ hasConflict: false });
    // 2 because a repeated id on one link counts that link once
    expect(usageCount(graph, next, { edgeId, contractId })).toBe(2);
  });
});

interface Shape {
  form: string;
  base: RawRecord;
}

describe('the place on screen equals the place in the file', () => {
  // The screen takes the place from the contract as read, so a part that reading could skip makes the whole contract
  // unreadable: editing is closed and places cannot shift.
  const LISTS: Record<string, [RawRecord, string[]]> = {
    http: [{ method: 'GET', path: '/x' }, ['pathParams', 'query', 'headers', 'body', 'responses']],
    grpc: [
      { service: 's', method: 'm', call: 'unary' },
      ['metadata', 'request.fields', 'response.fields', 'errors'],
    ],
    websocket: [
      { message: { name: 'm', direction: 'forward' } },
      ['message.fields', 'replies', 'errors'],
    ],
    async: [{ name: 'n', direction: 'forward' }, ['headers', 'payload', 'errors']],
    data: [{ operation: 'read', object: 'o' }, ['condition', 'data', 'result', 'errors']],
    generic: [{ operation: 'o' }, ['input', 'output', 'errors']],
  };
  const good = ({ id, mark }: { id?: unknown; mark: string }): RawRecord => ({
    id,
    name: mark,
    type: 'string',
    status: undefined,
    direction: 'forward',
    mark,
  });
  const cases = Object.entries(LISTS).flatMap(([form, [base, lists]]) =>
    lists.map((path): [string, string, RawRecord] => [form, path, base]),
  );
  const contractWith = ({ form, base }: Shape, path: string, list: unknown[]): RawRecord => {
    const contract = structuredClone({ id: 'c', form, ...base }) as RawRecord;
    const keys = path.split('.');
    let holder = contract;

    for (const keyName of keys.slice(0, -1)) {
      holder = (holder[keyName] ??= {}) as RawRecord;
    }

    const status = form === 'grpc' && path === 'errors' ? 'INTERNAL' : undefined;

    holder[keys.at(-1)!] = list.map((part) => {
      if (part === null || typeof part !== 'object' || Array.isArray(part)) {
        return part;
      }

      return JSON.parse(JSON.stringify({ ...part, status })) as RawRecord;
    });

    return contract;
  };

  it.each(cases)('%s, %s', (form, path, base) => {
    const known = (list: unknown[]) =>
      readContract(contractWith({ form, base }, path, list)).isKnown;

    // Control: a repeated id is readable, also with an unknown key
    expect(known([good({ id: 'p', mark: 'A' }), good({ id: 'p', mark: 'B' })])).toBe(true);

    for (const bad of [
      null,
      'text',
      5,
      [],
      good({ mark: 'X' }),
      good({ id: 1, mark: 'X' }),
      good({ id: '', mark: 'X' }),
    ]) {
      expect(
        known([good({ id: 'p', mark: 'A' }), bad, good({ id: 'p', mark: 'B' })]),
        JSON.stringify(bad),
      ).toBe(false);
    }
  });

  it('a copy with a part without an id changes in the same place as the open entry', () => {
    const noId = parts('p:A p:B').map((part) => {
      delete part['id'];

      return part;
    });
    const doc = docOf({
      e1: [message({ id: 'm1', name: 'Order', content: 'd' }, { payload: noId })],
      e2: [message({ id: 'm2', name: 'Order', content: 'd' }, { payload: parts('p:A p:B') })],
    });
    const inSecondEdge = { edgeId: 'e2', contractId: 'm2', path: ['payload'], partId: 1 };
    const next = run(doc, (draft) => removeContractPart(draft, graph, inSecondEdge));

    expect(at(next, 'e1')['payload']).toEqual([noId[0]]);
    expect(show(at(next, 'e2')['payload'])).toBe('p:A');
  });
});
