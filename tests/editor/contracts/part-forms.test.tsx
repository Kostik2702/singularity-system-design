// SSD-774, S-6: every «Add» button of the contract form still adds its part, and the part outlives a save and a new
// session over the same storage. The keys and the lists are typed from ux.md §2.3 and the scenario by hand.
import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it } from 'vitest';
import { readContract } from '@/model/contracts/forms';
import { createProjectSession } from '@/features/editor/screen/project-session';
import { mount } from '@/features/contracts/test-support';
import { openProject } from '@/storage/projects';
import { unwrap } from '@/storage/testing/results';
import { docOf, settleAll, createWorld, type World } from '@tests/editor/session-contracts/support';

type Raw = Record<string, unknown>;
type Open = ReturnType<World['open']>;

afterEach(cleanup);

const id = expect.stringMatching(/^p_/) as unknown;
const FIELD = [{ id, name: '', type: 'string' }];
const ERROR = [{ id }];

const FORMS: [string, number, string[], Raw][] = [
  [
    'http',
    6,
    ['Add response'],
    {
      pathParams: FIELD,
      query: FIELD,
      headers: FIELD,
      body: FIELD,
      responses: [{ id, headers: FIELD, body: FIELD }],
    },
  ],
  [
    'grpc',
    3,
    ['Add error'],
    {
      metadata: FIELD,
      request: { fields: FIELD },
      response: { fields: FIELD },
      errors: [{ id, status: 'UNKNOWN' }],
    },
  ],
  [
    'websocket',
    2,
    ['Add reply', 'Add error'],
    {
      message: { name: '', direction: 'forward', fields: FIELD },
      replies: [{ id, name: '', direction: 'backward', fields: FIELD }],
      errors: ERROR,
    },
  ],
  ['async', 2, ['Add error'], { headers: FIELD, payload: FIELD, errors: ERROR }],
  ['data', 3, ['Add error'], { condition: FIELD, data: FIELD, result: FIELD, errors: ERROR }],
  ['generic', 2, ['Add error'], { input: FIELD, output: FIELD, errors: ERROR }],
];

function contractOf(open: Open): Raw {
  const phase = open.store.getState().contracts;

  if (phase.kind !== 'ready') {
    throw new Error(`The contracts are ${phase.kind}`);
  }

  return phase.doc.edges['e1']![0] as unknown as Raw;
}

it.each(FORMS)('S-6 %s: every «Add» adds one part', async (form, blocks, cards, expected) => {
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

  const again = createProjectSession({
    storage: world.storage,
    initial: unwrap(await openProject(world.storage, world.project.dir)),
    isAutosaveOn: () => false,
    onLeave: () => undefined,
  });

  again.start();
  await settleAll();
  const opened = again.getSnapshot().session!;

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
