// @vitest-environment node
// SSD-804 (tester), S-20: the branch is changed under the open window. F with unsaved edits of the schema and of its
// contracts moves to a free name; the contracts of others on its way stay whole, at their place or in a copy.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createProjectSession } from '../../../src/features/editor/screen/project-session';
import {
  F,
  FILE_F,
  KINDS,
  M,
  O,
  PLACE,
  SHEET,
  cleanup,
  copies,
  latin,
  putBytes,
  shop,
  theirs,
} from '../../storage/other-branch/support';
import { schemaOf, text } from '../../storage/stale-project/support';

afterEach(cleanup);
const until = (check: () => void | Promise<void>) =>
  vi.waitFor(check, { timeout: 5000, interval: 10 });
const SHEET_2 = 'schemas/billing-2.json';
const PLACE_2 = 'schemas/billing-2.contracts.json';
const OTHERS = theirs('sch_g', 'third-branch');

describe.each(KINDS)('%s', (kind) => {
  it.each<[string, Record<string, string | Uint8Array>, string, string[]]>([
    ['no file of billing-2', {}, 'billing-2', []],
    ['the contracts of G alone', { [PLACE_2]: OTHERS }, 'billing-3', []],
    [
      'the schema file of F and the contracts of G',
      { [SHEET_2]: text(schemaOf(F.id, F.name)), [PLACE_2]: OTHERS },
      'billing-2',
      [latin(OTHERS)],
    ],
  ])('S-20 beside lies: %s', async (_l, beside, name, expected) => {
    const w = await shop(kind, [F, O]);

    await putBytes(w, PLACE, FILE_F);
    const { st, project } = await w.open();
    const session = createProjectSession({
      storage: st,
      initial: project,
      getAutosave: () => false,
      onLeave: vi.fn(),
    });

    session.start();
    await until(() => expect(session.getSnapshot().session?.schemaId).toBe(F.id));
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

    const sheetM = text(schemaOf(M.id, M.name));

    await w.put(SHEET, sheetM);

    for (const [rel, content] of Object.entries(beside)) {
      await putBytes(w, rel, content);
    }

    await w.edit((all) =>
      all.map((e) => (e.id === F.id ? { id: M.id, file: SHEET, name: M.name } : e)),
    );
    await open().persistence.save();

    // the pair may need the second save when the schema has moved in the first one
    if (open().persistence.status !== 'saved') {
      await open().persistence.save();
    }

    expect(open().persistence.status).toBe('saved');

    const places = Object.fromEntries(await w.places());

    expect(places).toEqual({
      [M.id]: SHEET,
      [O.id]: O.file,
      [F.id]: `schemas/${name}.json`,
    });
    const mine = JSON.parse(await w.get(`schemas/${name}.contracts.json`)) as {
      schemaId: string;
      edges: { e_1: { title?: string }[] };
    };

    expect(mine).toMatchObject({ schemaId: F.id, edges: { e_1: [{ title: 'edited' }] } });
    expect(JSON.parse(await w.get(`schemas/${name}.json`))).toMatchObject({
      id: F.id,
      layout: { nodes: { n_1: { x: 55, y: 7 } } },
    });
    const snap = await w.snap();

    expect(snap[SHEET]).toBe(latin(sheetM));
    expect(snap[PLACE]).toBe(latin(FILE_F));
    expect(await copies(w)).toEqual(expected);

    if (name === 'billing-3') {
      expect(snap[PLACE_2]).toBe(latin(OTHERS));
    }

    session.dispose();
  });
});
