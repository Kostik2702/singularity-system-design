// What the window knows after a save, asked by the next save: a wrong answer is a copy of its own sheet or a loss.
import { describe, expect, it } from 'vitest';
import { SCHEMA_A, SCHEMA_B } from '@tests/storage/contracts/delete-schema-owner/documents';
import {
  FIRST_COPY,
  FOREIGN,
  NO_COPY,
  OPENED,
  duringCall,
  oneCopyOf,
  openSheet,
  outcomeOf,
} from './support';

describe('its own write that landed and answered with an error stays known', () => {
  it.each([
    ['the sheet it opened', { lying: OPENED, expected: NO_COPY }],
    ['a foreign version', { lying: FOREIGN, expected: oneCopyOf(FOREIGN) }],
  ])('after one more refused save over %s', async (_name, { lying, expected }) => {
    const { world, window } = await openSheet();

    await world.put('a.json', lying);
    world.storage.failOn('writeText', { match: world.path('a.json'), isAfterInner: true });
    const landed = await window.editAndSave();

    world.storage.failOn('writeText', { match: world.path('a.json') });
    const refused = await window.editAndSave();
    const saved = await window.editAndSave();

    expect([landed.ok, refused.ok, saved.ok]).toEqual([false, false, true]);
    expect(await outcomeOf(window)).toEqual(expected);
  });
});

describe('the name is given to another schema in the middle of the save', () => {
  it.each(['readBytes', 'list'] as const)(
    'a refused %s on the way to the next name leaves the opened sheet known',
    async (op) => {
      const { world, window } = await openSheet();

      const refused = await duringCall(
        world,
        { op: 'writeText', path: world.path('a.json') },
        {
          save: () => window.editAndSave(),
          change: async () => {
            await world.put('a-2.json', OPENED);
            await world.writeEntries([[SCHEMA_B[0], SCHEMA_A[1]]]);
            world.storage.failOn(op);
          },
        },
      );
      const saved = await window.editAndSave();

      expect([refused.ok, saved.ok]).toEqual([false, true]);
      expect(await outcomeOf(window, 'a-2.json')).toEqual(NO_COPY);
    },
  );
});

describe('the copy made before a refusal', () => {
  it('waits for the sheet to land and is named then', async () => {
    const { world, window } = await openSheet();

    await world.put('a.json', FOREIGN);
    world.storage.failOn('writeText', { match: world.path('a.json') });
    const refused = await window.editAndSave();

    expect(refused.sheet).not.toHaveProperty('copy');
    expect(window.known.aside).toEqual({ path: world.path(FIRST_COPY) });
    await window.editAndSave();

    expect(await outcomeOf(window)).toEqual(oneCopyOf(FOREIGN));
    expect(window.known).not.toHaveProperty('aside');
  });
});
