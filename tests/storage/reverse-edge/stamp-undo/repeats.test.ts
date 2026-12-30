// Autosave, other changes and repeated saves after the last stamp of `project.json` failed.
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { TFunction } from 'i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import { ProjectOpError, projectErrorText } from '@/features/app-context/project-error-text';
import en from '@/i18n/locales/en.json';
import ru from '@/i18n/locales/ru.json';
import uk from '@/i18n/locales/uk.json';
import { StorageError } from '@/storage/errors';
import { advanceTime } from '@/storage/testing/tasks';
import {
  calm,
  closeWindow,
  direction,
  diskOf,
  half,
  leaveQuestionOf,
  reverse,
  untilReal,
  createWorld,
  type World,
  type WorldOptions,
} from '@tests/storage/reverse-edge/support';
import { openState } from '@tests/storage/reverse-edge/open-state';
import {
  AUTOSAVE_DELAY_MS,
  STRAIGHT,
  status,
  unsaved,
  save,
  schemaOnDisk,
  nameOnDisk,
  renameNode,
  fakeClock,
  failedAtLastStamp,
} from './reversal-steps';

afterEach(() => vi.useRealTimers());

describe('autosave with a stamp that never goes through', () => {
  it('writes once for an edit and once for its undo, and waits for the next edit', async () => {
    const world = await createWorld({ autosave: true });

    fakeClock();
    const disk = diskOf(world);

    disk.failing.add('S-stamp');
    const statuses: string[] = [];

    world.open().persistence.subscribe(() => statuses.push(status(world)));
    const minute = async () => {
      disk.written.length = 0;

      for (let index = 0; index < 60; index += 1) {
        await advanceTime(1000);
        await untilReal(() => expect(status(world)).not.toBe('saving'));
      }

      return [...disk.written];
    };

    renameNode(world);
    expect(await minute()).toEqual(['S']);
    expect(statuses).toEqual(['dirty', 'saving', 'error']);
    statuses.length = 0;
    openState(world).undo();
    expect(await minute()).toEqual(['S']);
    expect(await minute()).toEqual([]);
    // The undo does not take the error away: it turns only with the write itself
    expect(statuses).toEqual(['saving', 'error']);
  });
});

describe('what else changes the files of the schema after the last stamp failed', () => {
  it('the schema is renamed in the same session: the undone edit goes off the disk, the new name stays', async () => {
    const { world } = await failedAtLastStamp((world) => renameNode(world, 'Undone'));

    openState(world).undo();
    expect(await world.session.rename(world.id, 'New title')).toEqual({ ok: true });
    expect(await nameOnDisk(world)).toBe('Undone');
    expect(unsaved(world)).toBe(true);
    await save(world);
    expect(status(world)).toBe('saved');
    expect(await nameOnDisk(world)).toBe('orders');
    expect((await schemaOnDisk(world)).name).toBe('New title');
  });

  it('the file now holds another schema: it is not written over, and the schema stays unsaved after the undo', async () => {
    const { world, disk } = await failedAtLastStamp((world) => renameNode(world));
    const foreign = JSON.stringify({ ...(await schemaOnDisk(world)), id: 'sch_foreign' });

    await fs.writeFile(world.schemaAbsolutePath, foreign);
    openState(world).undo();
    await save(world);
    expect(await fs.readFile(world.schemaAbsolutePath, 'utf8')).toBe(foreign);
    expect(disk.written).toEqual([]);
    expect(status(world)).toBe('error');
    expect(unsaved(world)).toBe(true);
  });

  it('the entry is gone and its path is given away: the repeat takes the free name written before', async () => {
    const world = await createWorld();
    const raw = JSON.parse(await fs.readFile(world.manifestAbsolutePath, 'utf8')) as {
      schemas: { id: string }[];
    };
    const other = { ...raw.schemas.find((schema) => schema.id === world.id)!, id: 'sch_other' };

    await fs.writeFile(world.manifestAbsolutePath, JSON.stringify({ ...raw, schemas: [other] }));
    const theirs = JSON.stringify({ ...(await schemaOnDisk(world)), id: 'sch_other' });

    await fs.writeFile(world.schemaAbsolutePath, theirs);
    const folder = path.dirname(world.schemaAbsolutePath);
    const schemas = async () =>
      (await fs.readdir(folder)).filter((name) => !/\.(contracts|bak)\.json$/.test(name)).sort();
    const free = path.basename(world.schemaAbsolutePath).replace(/\.json$/, '-2.json');
    const freeName = async () =>
      (JSON.parse(await fs.readFile(path.join(folder, free), 'utf8')) as SchemaFile).nodes.find(
        (node) => node.id === 'orders',
      )!.name;

    world.adapter.failWrite = (filePath) => filePath === world.manifestAbsolutePath;
    renameNode(world);
    await save(world);
    expect(status(world)).toBe('error');
    expect(await schemas()).toEqual([path.basename(world.schemaAbsolutePath), free].sort());
    expect(await freeName()).toBe('Renamed');
    openState(world).undo();
    expect(unsaved(world)).toBe(true);
    await save(world);
    expect(await schemas()).toEqual([path.basename(world.schemaAbsolutePath), free].sort());

    world.adapter.failWrite = null;
    await save(world);
    expect(status(world)).toBe('saved');
    expect(await schemas()).toEqual([path.basename(world.schemaAbsolutePath), free].sort());
    expect(await freeName()).toBe('orders');
    expect(await fs.readFile(world.schemaAbsolutePath, 'utf8')).toBe(theirs);
    const entries = (
      JSON.parse(await fs.readFile(world.manifestAbsolutePath, 'utf8')) as {
        schemas: { id: string; file: string }[];
      }
    ).schemas;

    expect(entries.find((entry) => entry.id === world.id)?.file).toBe(`schemas/${free}`);
  });
});

describe('the first pass wrote the schema file and the repeat fails, whatever project.json names by then', () => {
  interface Entry {
    id: string;
    file: string;
  }
  const entries = async (world: World, change: (all: Entry[]) => Entry[]) => {
    const raw = JSON.parse(await fs.readFile(world.manifestAbsolutePath, 'utf8')) as {
      schemas: Entry[];
    };

    await fs.writeFile(
      world.manifestAbsolutePath,
      JSON.stringify({ ...raw, schemas: change(raw.schemas) }),
    );
  };

  const inSchemas = (world: World, name: string) =>
    path.join(path.dirname(world.schemaAbsolutePath), name);
  const goesTo = (world: World, name: string) =>
    entries(world, (all) =>
      all.map((entry) => (entry.id === world.id ? { ...entry, file: `schemas/${name}` } : entry)),
    );
  /** Another program moves the files, with what was just written, and names the new place in project.json. */
  const move = async (world: World) => {
    await fs.rename(world.schemaAbsolutePath, inSchemas(world, 'moved.json'));
    await fs.rename(world.contractsAbsolutePath, inSchemas(world, 'moved.contracts.json'));
    await goesTo(world, 'moved.json');
  };

  /** Runs the acts right before the readings of project.json with these numbers (2: after the first write). */
  const atReads = (world: World, acts: Record<number, () => Promise<void>>) => {
    let reads = 0;

    world.adapter.beforeRead = async (filePath) => {
      if (filePath === world.manifestAbsolutePath) {
        await acts[++reads]?.();
      }
    };
  };

  /** Each gives back what puts the disk right. */
  const rows: [string, (world: World) => Promise<() => Promise<void> | void>][] = [
    [
      'the file it was moved to cannot be written',
      async (world) => {
        atReads(world, { 2: () => move(world) });
        world.adapter.failWrite = (filePath) => filePath === inSchemas(world, 'moved.json');

        return () => {
          world.adapter.failWrite = null;
        };
      },
    ],
    [
      'the file it was moved to cannot be read',
      async (world) => {
        atReads(world, { 2: () => move(world) });
        const { readBytes } = world.adapter;

        world.adapter.readBytes = (filePath) =>
          filePath === inSchemas(world, 'moved.json')
            ? Promise.reject(new StorageError('io', `io: ${filePath}`, { path: filePath }))
            : readBytes.call(world.adapter, filePath);

        return () => {
          world.adapter.readBytes = readBytes;
        };
      },
    ],
    [
      'project.json turns into a newer version',
      async (world) => {
        let good = '';

        atReads(world, {
          2: () => move(world),
          3: async () => {
            good = await fs.readFile(world.manifestAbsolutePath, 'utf8');
            await fs.writeFile(
              world.manifestAbsolutePath,
              JSON.stringify({ formatVersion: 99, schemas: [] }),
            );
          },
        });

        return () => fs.writeFile(world.manifestAbsolutePath, good);
      },
    ],
    [
      'project.json names a third file',
      async (world) => {
        const third = async () => {
          await fs.copyFile(inSchemas(world, 'moved.json'), inSchemas(world, 'third.json'));
          await fs.copyFile(
            inSchemas(world, 'moved.contracts.json'),
            inSchemas(world, 'third.contracts.json'),
          );
          await goesTo(world, 'third.json');
        };

        atReads(world, { 2: () => move(world), 4: third });

        return () => {};
      },
    ],
    [
      'its path is given to another schema and the free name cannot be written',
      async (world) => {
        const free = world.schemaAbsolutePath.replace(/\.json$/, '-2.json');

        atReads(world, {
          2: () =>
            entries(world, (all) =>
              all.map((entry) => (entry.id === world.id ? { ...entry, id: 'sch_other' } : entry)),
            ),
        });
        world.adapter.failWrite = (filePath) => filePath === free;

        return () => {
          world.adapter.failWrite = null;
        };
      },
    ],
  ];

  it.each(rows)('%s', async (_what, arrange) => {
    const world = await createWorld();
    const putRight = await arrange(world);

    renameNode(world);
    await save(world);
    expect(status(world)).toBe('error');
    const error = world.open().persistence.lastError as ProjectOpError;

    expect(error.projectError.isSchemaWritten).toBe(true);

    openState(world).undo();
    expect(status(world)).toBe('error');
    expect(unsaved(world)).toBe(true);

    world.adapter.beforeRead = null;
    await putRight();
    await save(world);
    expect(status(world)).toBe('saved');
    expect(unsaved(world)).toBe(false);
    const raw = JSON.parse(await fs.readFile(world.manifestAbsolutePath, 'utf8')) as {
      schemas: Entry[];
    };
    const file = raw.schemas.find((entry) => entry.id === world.id)!.file;
    const named = JSON.parse(await fs.readFile(path.join(world.dir, file), 'utf8')) as SchemaFile;

    expect(named.nodes.find((node) => node.id === 'orders')!.name).toBe('orders');
    world.adapter.writes.length = 0;
    await save(world);
    expect(world.adapter.writes).toEqual([]);
  });

  it('autosave tries once for an edit and once for its undo while the file cannot be written', async () => {
    const world = await createWorld({ autosave: true });

    await rows[0]![1](world);
    fakeClock();
    const minute = async () => {
      world.adapter.writes.length = 0;

      for (let index = 0; index < 60; index += 1) {
        await advanceTime(1000);
        await untilReal(() => expect(status(world)).not.toBe('saving'));
      }

      return world.adapter.writes.map((write) => write.replace(/[^ ]*\//, ''));
    };

    renameNode(world);
    expect(await minute()).toEqual([path.basename(world.schemaAbsolutePath), 'FAIL moved.json']);
    openState(world).undo();
    expect(await minute()).toEqual(['FAIL moved.json']);
    expect(await minute()).toEqual([]);
    expect(status(world)).toBe('error');
  });
});

async function expectNoDiscardOverHalf(world: World, pair: () => Promise<unknown>) {
  const halfway = { from: 'orders', dir: 'backward', agree: false };

  world.session.leave();
  expect(leaveQuestionOf(world)).toEqual({
    name: 'Orders',
    error: null,
    hasHalfSavedLink: true,
  });
  world.session.answerLeave('discard');
  await calm();
  expect(world.onLeave).not.toHaveBeenCalled();
  world.session.answerLeave('cancel');
  await calm();
  const closing = closeWindow(world);

  await untilReal(() => expect(closing.kinds).toEqual(['unsaved']));
  expect(closing.guard.getState().hasHalfSavedLink).toBe(true);
  closing.guard.answer('discard');
  await calm();
  expect(closing.decided()).toBe(false);
  closing.guard.answer('cancel');
  await closing.done;
  expect(await pair()).toEqual(halfway);
}

async function expectDiscardGivesUp(world: World, pair: () => Promise<unknown>) {
  renameNode(world, 'Given up');
  world.session.leave();
  expect(leaveQuestionOf(world)).toEqual({ name: 'Orders', error: null });
  world.session.answerLeave('discard');
  await untilReal(() => expect(world.onLeave).toHaveBeenCalledTimes(1));
  expect(await pair()).toEqual(STRAIGHT);
}

describe('the pair is moved between the contracts and the schema of a reversal', () => {
  /** The reversal is held at the schema, the contracts are written; another program moves both files. */
  async function movedBetween(how: string, options: WorldOptions = {}) {
    const world = await createWorld(options);
    const to = path.join(path.dirname(world.schemaAbsolutePath), 'moved.json');
    const toContractsPath = to.replace(/\.json$/, '.contracts.json');
    const disk = diskOf(world);
    const held = disk.hold('S');

    reverse(world);
    const saving = save(world);

    await held.reached;
    await fs.rename(world.schemaAbsolutePath, to);
    await fs.rename(world.contractsAbsolutePath, toContractsPath);
    const raw = JSON.parse(await fs.readFile(world.manifestAbsolutePath, 'utf8')) as {
      schemas: { id: string; file: string }[];
    };
    const schemas = raw.schemas.map((schema) =>
      schema.id === world.id ? { ...schema, file: 'schemas/moved.json' } : schema,
    );

    await fs.writeFile(world.manifestAbsolutePath, JSON.stringify({ ...raw, schemas }));
    const { failWrite } = world.adapter;
    const { readBytes } = world.adapter;

    if (how === 'written') {
      world.adapter.failWrite = (filePath) => filePath === to;
    } else {
      world.adapter.readBytes = (filePath) =>
        filePath === to
          ? Promise.reject(new StorageError('io', `io: ${filePath}`, { path: filePath }))
          : readBytes.call(world.adapter, filePath);
    }

    return {
      world,
      held,
      saving,
      /** The files project.json names now. */
      pair: () =>
        direction({ ...world, schemaAbsolutePath: to, contractsAbsolutePath: toContractsPath }),
      putRight: () => {
        world.adapter.failWrite = failWrite;
        world.adapter.readBytes = readBytes;
      },
    };
  }

  it.each(['written', 'read'])(
    'the new file cannot be %s: no "Don\'t save" over the half, the next save brings the pair together',
    async (how) => {
      const { world, held, saving, pair, putRight } = await movedBetween(how);

      held.release();
      await saving;
      const halfway = { from: 'orders', dir: 'backward', agree: false };

      expect(status(world)).toBe('error');
      expect(await pair()).toEqual(halfway);

      await expectNoDiscardOverHalf(world, pair);

      putRight();
      openState(world).undo();
      expect(status(world)).toBe('error');
      expect(unsaved(world)).toBe(true);
      await save(world);
      expect(status(world)).toBe('saved');
      expect(unsaved(world)).toBe(false);
      expect(await pair()).toEqual(STRAIGHT);

      await expectDiscardGivesUp(world, pair);
    },
  );

  it('autosave writes the undone reversal by itself, once', async () => {
    const { world, held, saving, pair, putRight } = await movedBetween('written');

    held.release();
    await saving;
    fakeClock();
    world.settings.autosave = true;
    putRight();
    openState(world).undo();
    const seen: string[] = [];

    world.open().persistence.subscribe(() => seen.push(status(world)));
    world.adapter.writes.length = 0;
    await advanceTime(AUTOSAVE_DELAY_MS);
    await untilReal(() => expect(status(world)).toBe('saved'));
    expect(await pair()).toEqual(STRAIGHT);
    expect(seen).toEqual(['saving', 'saved']);
    const names = () => world.adapter.writes.map((write) => path.basename(write));
    const once = ['moved.contracts.json', 'project.json', 'moved.json', 'project.json'];

    expect(names().filter((name) => once.includes(name))).toEqual(once);
    const { length } = world.adapter.writes;

    await advanceTime(60_000);
    await calm();
    expect(world.adapter.writes).toHaveLength(length);
  });

  it('the schema was replaced in the editor meanwhile: the new one is not unsaved', async () => {
    const { world, held, saving } = await movedBetween('written');

    openState(world).replaceSchema({ ...openState(world).schema, name: 'Another one' });
    held.release();
    await saving;
    expect(half(world)).toBe(false);
    expect(unsaved(world)).toBe(false);
    expect(status(world)).toBe('saved');
    world.adapter.writes.length = 0;
    await save(world);
    expect(world.adapter.writes).toEqual([]);
  });
});

describe('the text of the error stays as it was', () => {
  const locales = { en, ru, uk };
  const translate = (language: keyof typeof locales) =>
    ((key: string, { path: file }: { path: string }) => {
      const [group, name] = key.split('.') as ['errors', keyof typeof en.errors];

      return locales[language][group][name].replace('{{path}}', file);
    }) as unknown as TFunction;
  // Literal beginnings, by hand from the locales of the commit before the ticket
  const COULD_NOT_WRITE = {
    en: 'Check that the folder is writable and try again. File: ',
    ru: 'Проверьте, что папка доступна для записи, и попробуйте ещё раз. Файл: ',
    uk: 'Перевірте, що тека доступна для запису, і спробуйте ще раз. Файл: ',
  };
  const WRITTEN = {
    en: 'The changes to the diagram were written to its own file, but project.json cannot be read',
    ru: 'Изменения схемы записаны в её файл, но project.json не читается',
    uk: 'Зміни схеми записано в її файл, але project.json не читається',
  };
  const failure = (world: World) => {
    const error = world.open().persistence.lastError;

    if (!(error instanceof ProjectOpError)) {
      return expect.fail('no project error');
    }

    expect(error.projectError.isSchemaWritten).toBe(true);

    return error.projectError;
  };

  it.each(['en', 'ru', 'uk'] as const)('%s', async (language) => {
    const { world, disk } = await failedAtLastStamp((world) => renameNode(world));

    expect(projectErrorText(translate(language), failure(world), 'write')).toBe(
      `${COULD_NOT_WRITE[language]}${world.manifestAbsolutePath}`,
    );
    disk.failing.clear();
    await fs.writeFile(world.manifestAbsolutePath, '{');
    await save(world);
    const said = projectErrorText(translate(language), failure(world), 'write');

    expect(said.startsWith(WRITTEN[language])).toBe(true);
    expect(said.endsWith(world.manifestAbsolutePath)).toBe(true);
  });
});
