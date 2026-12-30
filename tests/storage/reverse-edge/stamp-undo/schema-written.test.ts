// The stamp of `project.json` fails: what the editor takes to be on disk, also after a repeat or a replacement.
import { promises as fs } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import { StorageError } from '@/storage/errors';
import { loadSchema, openProject, saveSchema } from '@/storage/projects';
import { clockAt } from '@/storage/testing/clock';
import { unwrap } from '@/storage/testing/results';
import {
  bytes,
  direction,
  diskOf,
  half,
  leaveQuestionOf,
  reverse,
  untilReal,
  createWorld,
  POINT_NAMES,
  type Point,
  type World,
} from '@tests/storage/reverse-edge/support';
import { openState } from '@tests/storage/reverse-edge/open-state';
import {
  STRAIGHT,
  REVERSED,
  HALF,
  status,
  unsaved,
  save,
  renameNode,
  failedAtLastStamp,
} from './reversal-steps';

afterEach(() => vi.useRealTimers());

describe('"the schema file is written" says what is on disk', () => {
  const NEWER = JSON.stringify({ formatVersion: 99, schemas: [] });
  /** Runs `act` right before the second reading of project.json: the one after the schema file. */
  const beforeSecondRead = (world: World, act: () => Promise<void>) => {
    let reads = 0;

    world.adapter.beforeRead = async (filePath) => {
      if (filePath === world.manifestAbsolutePath && ++reads === 2) {
        await act();
      }
    };
  };

  interface RefusalCase {
    arrange: (world: World) => Promise<void> | void;
    isSchemaWritten: boolean;
    code: string;
  }

  const rows: [string, RefusalCase][] = [
    [
      'project.json is of a newer version before the write',
      {
        arrange: (world) => fs.writeFile(world.manifestAbsolutePath, NEWER),
        isSchemaWritten: false,
        code: 'manifest_unreadable',
      },
    ],
    [
      'the schema file cannot be written',
      {
        arrange: (world) => {
          world.adapter.failWrite = (filePath) => filePath === world.schemaAbsolutePath;
        },
        isSchemaWritten: false,
        code: 'io',
      },
    ],
    [
      'the schema file cannot be read before the write',
      {
        arrange: (world) => {
          const { readBytes } = world.adapter;

          world.adapter.readBytes = (filePath) =>
            filePath === world.schemaAbsolutePath
              ? Promise.reject(new StorageError('io', `io: ${filePath}`, { path: filePath }))
              : readBytes.call(world.adapter, filePath);
        },
        isSchemaWritten: false,
        code: 'io',
      },
    ],
    [
      'project.json is damaged before the write',
      {
        arrange: (world) => fs.writeFile(world.manifestAbsolutePath, '{'),
        isSchemaWritten: true,
        code: 'manifest_unreadable',
      },
    ],
    [
      'project.json turns into a newer version after the schema file',
      {
        arrange: (world) =>
          beforeSecondRead(world, () => fs.writeFile(world.manifestAbsolutePath, NEWER)),
        isSchemaWritten: true,
        code: 'manifest_unreadable',
      },
    ],
    [
      'project.json cannot be read after the schema file',
      {
        arrange: (world) => {
          let reads = 0;

          world.adapter.failRead = (filePath) =>
            filePath === world.manifestAbsolutePath && ++reads === 2;
        },
        isSchemaWritten: true,
        code: 'manifest_unreadable',
      },
    ],
    [
      'project.json cannot be written',
      {
        arrange: (world) => {
          world.adapter.failWrite = (filePath) => filePath === world.manifestAbsolutePath;
        },
        isSchemaWritten: true,
        code: 'io',
      },
    ],
  ];

  it.each(rows)('%s', async (_title, { arrange, isSchemaWritten, code }) => {
    const world = await createWorld();
    const project = unwrap(await openProject(world.adapter, world.dir));
    const schema = unwrap(await loadSchema(world.adapter, project, world.id));
    const before = (await bytes(world)).schemaText;

    await arrange(world);
    const result = await saveSchema(
      { adapter: world.adapter, project },
      { ...schema, name: 'Edited' },
      clockAt('2026-02-01T00:00:00.000Z'),
    );

    if (result.ok) {
      return expect.fail('the save went through');
    }

    expect(result.error.code).toBe(code);
    expect(result.error.isSchemaWritten).toBe(isSchemaWritten ? true : undefined);
    const after = (await bytes(world)).schemaText;

    if (isSchemaWritten) {
      expect((JSON.parse(after) as SchemaFile).name).toBe('Edited');
    } else {
      expect(after).toBe(before);
    }
  });

  it('there is no such schema in the project', async () => {
    const world = await createWorld();
    const project = unwrap(await openProject(world.adapter, world.dir));
    const schema = unwrap(await loadSchema(world.adapter, project, world.id));
    const before = await bytes(world);
    const result = await saveSchema(
      { adapter: world.adapter, project },
      { ...schema, id: 'sch_none' },
      clockAt('2026-02-01T00:00:00.000Z'),
    );

    expect(result).toMatchObject({ ok: false, error: { code: 'schema_not_found' } });
    expect(result).not.toHaveProperty('error.schemaWritten');
    expect(await bytes(world)).toEqual(before);
    expect(world.adapter.writes).toEqual([]);
  });
});

describe('project.json is damaged between the contracts and the schema', () => {
  it('the undone reversal is written only when project.json is right again', async () => {
    const world = await createWorld();
    const disk = diskOf(world);
    const held = disk.hold('S');

    reverse(world);
    const saving = save(world);

    await held.reached;
    const good = await fs.readFile(world.manifestAbsolutePath, 'utf8');

    await fs.writeFile(world.manifestAbsolutePath, '{broken');
    held.release();
    await saving;
    expect(status(world)).toBe('error');
    expect(await direction(world)).toEqual(REVERSED);

    openState(world).undo();
    const before = await bytes(world);

    await save(world);
    expect(await bytes(world)).toEqual(before);
    expect(await fs.readFile(world.manifestAbsolutePath, 'utf8')).toBe('{broken');
    expect(await direction(world)).toEqual(REVERSED);
    expect(status(world)).toBe('error');

    await fs.writeFile(world.manifestAbsolutePath, good);
    await save(world);
    expect(await direction(world)).toEqual(STRAIGHT);
    expect(status(world)).toBe('saved');
  });
});

describe('the repeat after the undo fails once more', () => {
  it.each<[string, { point: Point; pair: typeof STRAIGHT; isOffered: boolean }]>([
    [POINT_NAMES.C, { point: 'C', pair: REVERSED, isOffered: true }],
    [POINT_NAMES['C-stamp'], { point: 'C-stamp', pair: HALF, isOffered: false }],
    [POINT_NAMES.S, { point: 'S', pair: HALF, isOffered: false }],
    [POINT_NAMES['S-stamp'], { point: 'S-stamp', pair: STRAIGHT, isOffered: true }],
  ])('at %s', async (_name, { point, pair, isOffered }) => {
    const { world, disk } = await failedAtLastStamp();

    openState(world).undo();
    disk.failing.add(point);
    await save(world);
    expect(await direction(world)).toEqual(pair);
    expect(status(world)).toBe('error');
    world.session.leave();
    expect(leaveQuestionOf(world)).not.toBeNull();
    expect(leaveQuestionOf(world)!.hasHalfSavedLink !== true).toBe(isOffered);

    disk.failing.clear();
    world.session.answerLeave('save');
    await untilReal(() => expect(world.onLeave).toHaveBeenCalledTimes(1));
    expect(await direction(world)).toEqual(STRAIGHT);
  });
});

describe('the mark of the old schema does not go over to the one that replaced it in the editor', () => {
  it.each<[string, (world: World) => void]>([
    ['an ordinary edit', (world) => renameNode(world)],
    ['a reversal', reverse],
  ])('%s', async (_what, edit) => {
    const world = await createWorld();
    const disk = diskOf(world);
    const held = disk.hold('S');

    edit(world);
    const saving = save(world);

    await held.reached;
    openState(world).replaceSchema({ ...openState(world).schema, name: 'Another one' });
    disk.failing.add('S-stamp');
    held.release();
    await saving;
    expect(disk.written.at(-1)).toBe('S');
    expect(half(world)).toBe(false);
    expect(unsaved(world)).toBe(false);

    disk.failing.clear();
    disk.written.length = 0;
    await save(world);
    expect(disk.written).toEqual([]);
  });
});
