// @vitest-environment node
// The branch changes under the open window: the contracts of others on the way of a moved schema must stay whole.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createProjectSession } from '@/features/editor/screen/project-session';
import {
  SCHEMA_F,
  FILE_F,
  KINDS,
  SCHEMA_M,
  SCHEMA_O,
  PLACE,
  SHEET,
  cleanup,
  copies,
  latin,
  putBytes,
  shop,
  theirs,
} from '@tests/storage/other-branch/support';
import { schemaOf, toJsonText } from '@tests/storage/stale-project/support';

afterEach(cleanup);

function until(check: () => void | Promise<void>) {
  return vi.waitFor(check, { timeout: 5000, interval: 10 });
}

const SHEET_2 = 'schemas/billing-2.json';
const PLACE_2 = 'schemas/billing-2.contracts.json';
const OTHERS = theirs('sch_g', 'third-branch');

describe.each(KINDS)('%s', (kind) => {
  interface SwitchCase {
    beside: Record<string, string | Uint8Array>;
    name: string;
    expected: string[];
  }

  /** A session on the schema of F with an unsaved move and an unsaved contract title. */
  async function openEditedSchema() {
    const world = await shop(kind, [SCHEMA_F, SCHEMA_O]);

    await putBytes(world, PLACE, FILE_F);
    const { storage, project } = await world.open();
    const session = createProjectSession({
      storage,
      initial: project,
      isAutosaveOn: () => false,
      onLeave: vi.fn(),
    });

    session.start();
    await until(() => expect(session.getSnapshot().session?.schemaId).toBe(SCHEMA_F.id));
    const open = () => session.getSnapshot().session!;

    await open().contracts.enter();
    const dispatch = (command: unknown) =>
      expect(
        open()
          .store.getState()
          .dispatch(command as never),
      ).toMatchObject({ ok: true });

    dispatch({ type: 'moveNodes', moves: [{ id: 'n_1', x: 55, y: 7 }] });
    dispatch({
      type: 'setContractValue',
      edgeId: 'e_1',
      contractId: 'c_0',
      path: ['title'],
      value: 'edited',
    });

    return { session, world, open };
  }

  /** The index now names M in the place of F, with `beside` already on the disk; then the session saves. */
  async function replaceFoundationAndSave(
    { world, open }: Awaited<ReturnType<typeof openEditedSchema>>,
    { beside, sheetM }: { beside: SwitchCase['beside']; sheetM: string },
  ) {
    await world.put(SHEET, sheetM);

    for (const [relativePath, content] of Object.entries(beside)) {
      await putBytes(world, relativePath, content);
    }

    await world.edit((all) =>
      all.map((entry) =>
        entry.id === SCHEMA_F.id ? { id: SCHEMA_M.id, file: SHEET, name: SCHEMA_M.name } : entry,
      ),
    );
    await open().persistence.save();

    // the pair may need the second save when the schema has moved in the first one
    if (open().persistence.status !== 'saved') {
      await open().persistence.save();
    }
  }

  it.each<[string, SwitchCase]>([
    ['no file of billing-2', { beside: {}, name: 'billing-2', expected: [] }],
    [
      'the contracts of G alone',
      { beside: { [PLACE_2]: OTHERS }, name: 'billing-3', expected: [] },
    ],
    [
      'the schema file of F and the contracts of G',
      {
        beside: { [SHEET_2]: toJsonText(schemaOf(SCHEMA_F.id, SCHEMA_F.name)), [PLACE_2]: OTHERS },
        name: 'billing-2',
        expected: [latin(OTHERS)],
      },
    ],
  ])('S-20 beside lies: %s', async (_, { beside, name, expected }) => {
    const edited = await openEditedSchema();
    const { session, world, open } = edited;
    const sheetM = toJsonText(schemaOf(SCHEMA_M.id, SCHEMA_M.name));

    await replaceFoundationAndSave(edited, { beside, sheetM });

    expect(open().persistence.status).toBe('saved');

    const places = Object.fromEntries(await world.places());

    expect(places).toEqual({
      [SCHEMA_M.id]: SHEET,
      [SCHEMA_O.id]: SCHEMA_O.file,
      [SCHEMA_F.id]: `schemas/${name}.json`,
    });
    const mine = JSON.parse(await world.get(`schemas/${name}.contracts.json`)) as {
      schemaId: string;
      edges: { e_1: { title?: string }[] };
    };

    expect(mine).toMatchObject({ schemaId: SCHEMA_F.id, edges: { e_1: [{ title: 'edited' }] } });
    expect(JSON.parse(await world.get(`schemas/${name}.json`))).toMatchObject({
      id: SCHEMA_F.id,
      layout: { nodes: { n_1: { x: 55, y: 7 } } },
    });
    const snap = await world.snap();

    expect(snap[SHEET]).toBe(latin(sheetM));
    expect(snap[PLACE]).toBe(latin(FILE_F));
    expect(await copies(world)).toEqual(expected);

    if (name === 'billing-3') {
      expect(snap[PLACE_2]).toBe(latin(OTHERS));
    }

    session.dispose();
  });
});
