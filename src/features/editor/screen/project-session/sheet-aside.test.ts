// A sheet another program writes while its diagram is open: the session has to say what it knows of it.
import { describe, expect, it } from 'vitest';
import type { ProjectSession } from '@/common/types/features/editor/session/project-session';
import { nextTask } from '@/storage/testing/tasks';
import { opened, setup } from '@/features/editor/screen/testing/opened-project';

const SCHEMAS = '/p/chat/schemas';
const SHEET = `${SCHEMAS}/alpha.json`;
const MANIFEST = '/p/chat/project.json';

type Room = Awaited<ReturnType<typeof setup>>;

function idOf({ ids }: Room, index: number) {
  return String(ids[index]);
}

function addNode(session: ProjectSession, id: string) {
  opened(session)
    .store.getState()
    .dispatch({
      type: 'addNode',
      args: { id, type: 'cache', name: id, position: { x: 0, y: 0 } },
    });
}

async function editAndSave({ session }: Room, id: string) {
  addNode(session, id);
  await opened(session).persistence.saveAll();
}

async function changeOutside({ storage }: Room, mark = 'theirs') {
  const sheet = JSON.parse(await storage.readText(SHEET)) as object;
  const foreign = JSON.stringify({ ...sheet, 'x-team': mark });

  await storage.writeText(SHEET, foreign);

  return foreign;
}

async function copiesIn({ storage }: Room) {
  const entries = await storage.list(SCHEMAS);
  const copies = entries.filter(({ name }) => name.endsWith('.bak.json'));

  return Promise.all(copies.map(({ name }) => storage.readText(`${SCHEMAS}/${name}`)));
}

function barOf({ session }: Room) {
  return session.getSnapshot().sheetAside;
}

const BAR = {
  kind: 'sheetAside',
  name: 'Alpha',
  path: expect.stringMatching(/^\/p\/chat\/schemas\/alpha\..+\.bak\.json$/),
};

describe('the sheet changed outside while the diagram is open', () => {
  it('is kept in a copy when the autosave writes over it, and the bar names the copy', async () => {
    const room = await setup({ autosave: true });
    const foreign = await changeOutside(room);

    addNode(room.session, 'n1');
    await opened(room.session).persistence.flush();

    expect(await copiesIn(room)).toEqual([foreign]);
    expect(await room.nodesOnDisk(idOf(room, 0))).toEqual(['n1']);
    expect(barOf(room)).toEqual(BAR);
  });

  it('is kept also when changed while the write waited for its turn', async () => {
    const room = await setup();
    const held = room.storage.hold('writeText', (path) => path === MANIFEST);
    const renaming = room.session.rename(idOf(room, 1), 'Gamma');

    await held.reached;
    const saving = editAndSave(room, 'n1');
    const foreign = await changeOutside(room);

    held.release();
    await renaming;
    await saving;

    expect(await copiesIn(room)).toEqual([foreign]);
  });

  it('gets a copy for every new version and none for the saves in between', async () => {
    const room = await setup();
    const first = await changeOutside(room, 'first');

    await editAndSave(room, 'n1');
    await editAndSave(room, 'n2');
    const second = await changeOutside(room, 'second');

    await editAndSave(room, 'n3');

    const copies = await copiesIn(room);

    expect(copies.sort()).toEqual([first, second].sort());
  });
});

describe('the writes of the window itself', () => {
  it('make no copy after the opening, twice in a row', async () => {
    const room = await setup();

    await editAndSave(room, 'n1');
    await editAndSave(room, 'n2');

    expect({ copies: await copiesIn(room), bar: barOf(room) }).toEqual({ copies: [], bar: null });
  });

  it('make no copy of a diagram just created', async () => {
    const room = await setup();

    await room.session.create('Gamma');
    await editAndSave(room, 'n1');
    const names = (await room.storage.list(SCHEMAS)).map(({ name }) => name);

    expect(names.filter((name) => name.endsWith('.bak.json'))).toEqual([]);
    expect(barOf(room)).toBeNull();
  });

  it('make no copy after the open diagram was renamed', async () => {
    const room = await setup();

    await room.session.rename(idOf(room, 0), 'Gamma');
    await editAndSave(room, 'n1');

    expect({ copies: await copiesIn(room), bar: barOf(room) }).toEqual({ copies: [], bar: null });
  });

  it.each([
    ['the sheet', SHEET],
    ['project.json only', MANIFEST],
  ])('make no copy when repeated after a refusal of %s', async (_, refused) => {
    const room = await setup();

    await editAndSave(room, 'n1');
    room.storage.failOn('writeText', { match: (path) => path === refused });
    await editAndSave(room, 'n2');
    await editAndSave(room, 'n3');

    expect({ copies: await copiesIn(room), bar: barOf(room) }).toEqual({ copies: [], bar: null });
    expect(await room.nodesOnDisk(idOf(room, 0))).toEqual(['n1', 'n2', 'n3']);
  });
});

describe('the bar of the copy', () => {
  it('is shown when the sheet has landed and project.json was refused', async () => {
    const room = await setup();

    await changeOutside(room);
    room.storage.failOn('writeText', { match: (path) => path === MANIFEST });
    await editAndSave(room, 'n1');

    expect(opened(room.session).persistence.lastError).not.toBeNull();
    expect(barOf(room)).toEqual(BAR);
  });

  it('waits for the write that lays the sheet, which names the copy already made', async () => {
    const room = await setup();
    const foreign = await changeOutside(room);

    room.storage.failOn('writeText', { match: (path) => path === SHEET });
    await editAndSave(room, 'n1');
    const barAfterRefusal = barOf(room);

    await opened(room.session).persistence.saveAll();

    expect(barAfterRefusal).toBeNull();
    expect(barOf(room)).toEqual(BAR);
    expect(await copiesIn(room)).toEqual([foreign]);
  });

  it('is closed by its own command, which leaves the other message', async () => {
    const room = await setup();

    await changeOutside(room);
    await editAndSave(room, 'n1');
    room.session.report({ kind: 'viewFailed' });
    room.session.closeSheetAside();

    expect(room.session.getSnapshot()).toMatchObject({
      sheetAside: null,
      notice: { kind: 'viewFailed' },
    });
  });

  it('put by the write on the way out stands over the next diagram until the next action', async () => {
    const room = await setup();

    addNode(room.session, 'n1');
    await changeOutside(room);
    room.session.select(idOf(room, 1));
    await nextTask();
    room.session.answerLeave('save');
    await nextTask();

    const over = { schemaId: opened(room.session).schemaId, bar: barOf(room) };

    room.session.select(idOf(room, 0));
    await nextTask();

    expect(over).toEqual({ schemaId: room.ids[1], bar: BAR });
    expect(barOf(room)).toBeNull();
  });

  it('leaves no text of the sheet in the state of the session', async () => {
    const room = await setup();

    await editAndSave(room, 'n1');
    const written = await room.storage.readText(SHEET);
    const { session, ...rest } = room.session.getSnapshot();

    expect(JSON.stringify(rest)).not.toContain(JSON.stringify(written).slice(1, -1));
    expect(Object.values(session ?? {})).not.toContain(written);
  });
});
