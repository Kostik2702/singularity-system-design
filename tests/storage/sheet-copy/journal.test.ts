// Every call of the storage, in order: a save with no foreign version costs nothing more.
import { describe, expect, it } from 'vitest';
import {
  FIRST_COPY,
  FOREIGN,
  OPENED,
  SECOND_COPY,
  SECOND_FOREIGN,
  type SheetWindow,
  duringCall,
  openSheet,
  openWindow,
} from './support';

const ASKED = ['readText project.json', 'readBytes schemas/a.json'];
const WRITTEN = ['writeText schemas/a.json', 'readText project.json', 'writeText project.json'];

async function callsOfSave(window: SheetWindow): Promise<string[]> {
  const { world } = window;

  world.storage.log.length = 0;
  await window.editAndSave();

  return world.calls();
}

describe('the calls of a save', () => {
  it.each([
    ['the sheet as it was opened', OPENED],
    ['the same sheet with CRLF', OPENED.replace(/\n/g, '\r\n')],
  ])('over %s are the five there were', async (_name, lying) => {
    const { world, window } = await openSheet();

    await world.put('a.json', lying);

    expect(await callsOfSave(window)).toEqual([...ASKED, ...WRITTEN]);
  });

  it('over a foreign version take a list, a copy and one more read', async () => {
    const { world, window } = await openSheet();

    await world.put('a.json', FOREIGN);

    expect(await callsOfSave(window)).toEqual([
      ...ASKED,
      'list schemas',
      `writeBytes schemas/${FIRST_COPY}`,
      'readBytes schemas/a.json',
      ...WRITTEN,
    ]);
  });

  it('over two versions take one more list and copy, and no more reads', async () => {
    const { world, window } = await openSheet();

    await world.put('a.json', FOREIGN);
    const calls = await duringCall(
      world,
      { op: 'writeBytes' },
      { save: () => callsOfSave(window), change: () => world.put('a.json', SECOND_FOREIGN) },
    );

    expect(calls).toEqual([
      ...ASKED,
      'list schemas',
      `writeBytes schemas/${FIRST_COPY}`,
      'readBytes schemas/a.json',
      'list schemas',
      `writeBytes schemas/${SECOND_COPY}`,
      ...WRITTEN,
    ]);
  });

  it('after a refused write read the ready copy instead of a list and a write', async () => {
    const { world, window } = await openSheet();

    await world.put('a.json', FOREIGN);
    world.storage.failOn('writeText', { match: world.path('a.json') });
    await window.editAndSave();

    expect(await callsOfSave(window)).toEqual([
      ...ASKED,
      `readBytes schemas/${FIRST_COPY}`,
      'readBytes schemas/a.json',
      ...WRITTEN,
    ]);
  });
});

it('the sheet is read once when it is opened', async () => {
  const { world } = await openSheet();

  await openWindow(world);

  expect(world.touching('a.json')).toEqual(['readText schemas/a.json']);
});
