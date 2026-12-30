// The keys and lists are typed by hand from docs/contracts/ux.md, and the part must outlive a new session.
import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it } from 'vitest';
import { readContract } from '@/model/contracts/forms';
import { createProjectSession } from '@/features/editor/screen/project-session';
import { mount } from '@/features/contracts/test-support';
import { openProject } from '@/storage/projects';
import { unwrap } from '@/storage/testing/results';
import { docOf, createWorld, type World } from '@tests/editor/session-contracts/support';
import type { RawRecord } from '@/common/types/shared/raw-record';
import { nextTask } from '@/storage/testing/tasks';

type Open = ReturnType<World['open']>;

afterEach(cleanup);

const id = expect.stringMatching(/^p_/) as unknown;
const FIELD = [{ id, name: '', type: 'string' }];
const ERROR = [{ id }];

interface FormCase {
  blocks: number;
  cards: string[];
  expected: RawRecord;
}

const FORMS: [string, FormCase][] = [
  [
    'http',
    {
      blocks: 6,
      cards: ['Add response'],
      expected: {
        pathParams: FIELD,
        query: FIELD,
        headers: FIELD,
        body: FIELD,
        responses: [{ id, headers: FIELD, body: FIELD }],
      },
    },
  ],
  [
    'grpc',
    {
      blocks: 3,
      cards: ['Add error'],
      expected: {
        metadata: FIELD,
        request: { fields: FIELD },
        response: { fields: FIELD },
        errors: [{ id, status: 'UNKNOWN' }],
      },
    },
  ],
  [
    'websocket',
    {
      blocks: 2,
      cards: ['Add reply', 'Add error'],
      expected: {
        message: { name: '', direction: 'forward', fields: FIELD },
        replies: [{ id, name: '', direction: 'backward', fields: FIELD }],
        errors: ERROR,
      },
    },
  ],
  [
    'async',
    {
      blocks: 2,
      cards: ['Add error'],
      expected: { headers: FIELD, payload: FIELD, errors: ERROR },
    },
  ],
  [
    'data',
    {
      blocks: 3,
      cards: ['Add error'],
      expected: { condition: FIELD, data: FIELD, result: FIELD, errors: ERROR },
    },
  ],
  [
    'generic',
    { blocks: 2, cards: ['Add error'], expected: { input: FIELD, output: FIELD, errors: ERROR } },
  ],
];

function contractOf(open: Open): RawRecord {
  const phase = open.store.getState().contracts;

  if (phase.kind !== 'ready') {
    throw new Error(`The contracts are ${phase.kind}`);
  }

  return phase.doc.edges['e1']![0] as unknown as RawRecord;
}

/** A second session over the same storage: what was saved is read from the disk. */
async function openAgain(world: Awaited<ReturnType<typeof createWorld>>) {
  const again = createProjectSession({
    storage: world.storage,
    initial: unwrap(await openProject(world.storage, world.project.dir)),
    isAutosaveOn: () => false,
    onLeave: () => undefined,
  });

  again.start();
  await nextTask();

  return again.getSnapshot().session!;
}

it.each(FORMS)('S-6 %s: every «Add» adds one part', async (form, { blocks, cards, expected }) => {
  const user = userEvent.setup();
  const world = await createWorld({ index: {}, contracts: ({ alpha }) => docOf(alpha, {}) });
  const { store } = world.open();

  await world.open().contracts.enter();
  const typed = store.getState().dispatch({ type: 'updateEdge', id: 'e1', patch: { type: form } });

  expect(typed).toEqual({ ok: true });
  mount(store, { kind: 'edge', edgeId: 'e1' });
  await user.click(await screen.findByRole('button', { name: 'Add contract' }));
  expect(contractOf(world.open())['form']).toBe(form);

  for (const name of cards) {
    await user.click(screen.getByRole('button', { name }));
  }

  const count = screen.getAllByRole('button', { name: /^Add field: / }).length;

  expect(count).toBe(blocks);

  for (let i = 0; i < count; i += 1) {
    await user.click(screen.getAllByRole('button', { name: /^Add field: / })[i]!);
  }

  expect(contractOf(world.open())).toMatchObject(expected);
  expect(within(screen.getByRole('status')).queryByText(/could not be applied/)).toBeNull();
  const made = structuredClone(contractOf(world.open()));

  await world.open().persistence.save();
  expect(world.contractsWriteCalls()).toHaveLength(1);
  cleanup();

  const opened = await openAgain(world);

  expect(opened.store).not.toBe(store);
  await opened.contracts.enter();
  expect(contractOf(opened)).toEqual(made);
  expect(readContract(contractOf(opened)).isKnown).toBe(true);
  mount(opened.store, { kind: 'edge', edgeId: 'e1' });
  await user.click(
    (await screen.findByTestId('contract-row')).querySelector<HTMLElement>('[data-row-key]')!,
  );
  await user.click(await screen.findByRole('button', { name: 'Edit' }));
  expect(screen.getAllByRole('button', { name: /^Add field: / })).toHaveLength(blocks);
});
