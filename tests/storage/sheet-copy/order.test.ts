// The write queue of the project, and a sheet of an older version of the format.
import { afterEach, describe, expect, it } from 'vitest';
import { renameSchema } from '@/storage/projects';
import { SCHEMA_MIGRATIONS } from '@/storage/migrations';
import { SCHEMA_B } from '@tests/storage/contracts/delete-schema-owner/documents';
import {
  FIRST_COPY,
  FOREIGN,
  NO_COPY,
  at,
  changedSheet,
  oneCopyOf,
  openSheet,
  outcomeOf,
} from './support';

// The table is empty until the second version of the format
function migrateFromZero(): void {
  Object.assign(SCHEMA_MIGRATIONS, { 0: (file: object) => file });
}

afterEach(() => {
  Reflect.deleteProperty(SCHEMA_MIGRATIONS, 0);
});

describe('the writes of the project keep their order while a copy is made', () => {
  it('a rename called after the save starts when the save is done', async () => {
    const { world, window } = await openSheet();

    await world.put('a.json', FOREIGN);
    const saving = window.editAndSave();
    const renaming = renameSchema(
      { adapter: world.storage, project: window.project },
      { schemaId: SCHEMA_B[0], name: 'Later' },
      at,
    );

    await Promise.all([saving, renaming]);
    const calls = world.calls();
    const lastOfSave = calls.indexOf('writeText project.json');

    expect(calls.slice(0, lastOfSave)).toContain(`writeBytes schemas/${FIRST_COPY}`);
    expect(calls.slice(0, lastOfSave).filter((call) => call.includes('b.json'))).toEqual([]);
    expect(calls.slice(lastOfSave).some((call) => call.endsWith('schemas/b.json'))).toBe(true);
    expect(await outcomeOf(window)).toEqual(oneCopyOf(FOREIGN));
  });

  it('a file changed while the save waits in the queue is copied', async () => {
    const { world, window } = await openSheet();
    const held = world.storage.hold('writeText', (path) => path === world.manifest);
    const renaming = renameSchema(
      { adapter: world.storage, project: window.project },
      { schemaId: SCHEMA_B[0], name: 'Long' },
      at,
    );

    await held.reached;
    const saving = window.editAndSave();

    await world.put('a.json', FOREIGN);
    held.release();
    await Promise.all([renaming, saving]);

    expect(await outcomeOf(window)).toEqual(oneCopyOf(FOREIGN));
  });
});

describe('a sheet of an older version of the format', () => {
  const OLDER = changedSheet((doc) => Object.assign(doc, { formatVersion: 0 }));

  it.each([
    ['as it was opened', OLDER],
    ['with CRLF', OLDER.replace(/\n/g, '\r\n')],
  ])('%s is known, and the save writes it in the version of today', async (_name, lying) => {
    migrateFromZero();
    const { world, window } = await openSheet({ sheet: OLDER });

    await world.put('a.json', lying);
    await window.editAndSave();

    expect(window.schema.formatVersion).toBe(1);
    expect(await outcomeOf(window)).toEqual(NO_COPY);
  });

  it('changed by another program is copied in its own version', async () => {
    migrateFromZero();
    const { world, window } = await openSheet({ sheet: OLDER });
    const lying = OLDER.replace('"Billing"', '"Payments"');

    await world.put('a.json', lying);
    await window.editAndSave();

    expect(await outcomeOf(window)).toEqual(oneCopyOf(lying));
  });
});
