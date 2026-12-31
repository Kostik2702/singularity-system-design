// Without failures the storage gets the same calls in the same order as before leaving waited for a save. REFERENCE was
// recorded by `runPath` on commit 42eb96cd0bd3510ffc49f540727efb4aa2748d5b, written literally and never recomputed;
// one `readBytes schema` was added since before each write. A new operation changes these lines by hand.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import { AUTOSAVE_DELAY_MS } from '@/editor/persistence/persistence';
import {
  calm,
  closeWindow,
  leaveQuestionOf,
  reverse,
  untilReal,
  createWorld,
  type World,
} from './support';
import { openState } from './open-state';

const REFERENCE: Record<string, readonly string[]> = {
  'a node renamed, "Save"': [
    'readText project.json',
    'readBytes schema',
    'writeText schema',
    'readText project.json',
    'writeText project.json',
  ],
  'a contract edited, "Save"': [
    'readText project.json',
    'readBytes schema',
    'fileMark contracts',
    'writeText contracts',
    'fileMark contracts',
    'readText project.json',
    'writeText project.json',
  ],
  'the schema and a contract edited, "Save"': [
    'readText project.json',
    'readBytes schema',
    'writeText schema',
    'readText project.json',
    'writeText project.json',
    'readText project.json',
    'readBytes schema',
    'fileMark contracts',
    'writeText contracts',
    'fileMark contracts',
    'readText project.json',
    'writeText project.json',
  ],
  'reversed, "Save", undone, "Save"': [
    'readText project.json',
    'readBytes schema',
    'fileMark contracts',
    'writeText contracts',
    'fileMark contracts',
    'readText project.json',
    'writeText project.json',
    'readText project.json',
    'readBytes schema',
    'writeText schema',
    'readText project.json',
    'writeText project.json',
    'readText project.json',
    'readBytes schema',
    'fileMark contracts',
    'writeText contracts',
    'fileMark contracts',
    'readText project.json',
    'writeText project.json',
    'readText project.json',
    'readBytes schema',
    'writeText schema',
    'readText project.json',
    'writeText project.json',
  ],
  'reversed, autosave after 1 s, to the projects': [
    'readText project.json',
    'readBytes schema',
    'fileMark contracts',
    'writeText contracts',
    'fileMark contracts',
    'readText project.json',
    'writeText project.json',
    'readText project.json',
    'readBytes schema',
    'writeText schema',
    'readText project.json',
    'writeText project.json',
  ],
  'reversed, the other schema opened, the answer "Save"': [
    'readText project.json',
    'readBytes schema',
    'fileMark contracts',
    'writeText contracts',
    'fileMark contracts',
    'readText project.json',
    'writeText project.json',
    'readText project.json',
    'readBytes schema',
    'writeText schema',
    'readText project.json',
    'writeText project.json',
    'readText other schema',
  ],
  'reversed, the window closed, the answer "Don\'t save"': [],
};

/** Every operation of the storage goes to `ops` as "operation + file", in the order of the calls. */
function logged(
  adapter: StorageAdapter,
  ops: string[],
  extra?: (op: string, path: string) => string | null,
) {
  return new Proxy(adapter, {
    get(target, key) {
      const member = Reflect.get(target, key) as unknown;

      if (typeof member !== 'function' || key === 'join') {
        return member;
      }

      return async (...args: unknown[]) => {
        ops.push(`${String(key)} ${String(args[0])}`);
        const more = extra?.(String(key), String(args[0]));
        const result: unknown = await (member as (...all: unknown[]) => unknown).apply(
          target,
          args,
        );

        if (more) {
          ops.push(`readText ${more}`);
          await target.readText(more);
        }

        return result;
      };
    },
  });
}

function rename(world: World) {
  openState(world).dispatch({ type: 'updateNode', id: 'orders', patch: { name: 'Renamed' } });
}

function editContract(world: World) {
  openState(world).dispatch({
    type: 'setContractValue',
    edgeId: 'in',
    contractId: 'b',
    path: ['title'],
    value: 'Edited',
  } as never);
}

function saved(world: World) {
  return untilReal(() => expect(world.open().persistence.status).toBe('saved'));
}

async function pressSave(world: World) {
  void world.open().persistence.save();
  await saved(world);
}

const PATHS: Record<string, { autosave?: boolean; walk: (world: World) => Promise<void> }> = {
  'a node renamed, "Save"': {
    walk: async (world) => {
      rename(world);
      await pressSave(world);
    },
  },
  'a contract edited, "Save"': {
    walk: async (world) => {
      editContract(world);
      await pressSave(world);
    },
  },
  'the schema and a contract edited, "Save"': {
    walk: async (world) => {
      rename(world);
      editContract(world);
      await pressSave(world);
    },
  },
  'reversed, "Save", undone, "Save"': {
    walk: async (world) => {
      reverse(world);
      await pressSave(world);
      openState(world).undo();
      await pressSave(world);
    },
  },
  'reversed, autosave after 1 s, to the projects': {
    autosave: true,
    walk: async (world) => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      reverse(world);
      await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
      await saved(world);
      world.session.leave();
      await untilReal(() => expect(world.onLeave).toHaveBeenCalledTimes(1));
    },
  },
  'reversed, the other schema opened, the answer "Save"': {
    walk: async (world) => {
      reverse(world);
      world.session.select(world.otherId!);
      await untilReal(() => expect(leaveQuestionOf(world)).not.toBeNull());
      world.session.answerLeave('save');
      await untilReal(() => expect(world.open().schemaId).toBe(world.otherId));
    },
  },
  'reversed, the window closed, the answer "Don\'t save"': {
    walk: async (world) => {
      reverse(world);
      const closing = closeWindow(world);

      await untilReal(() => expect(closing.kinds).toEqual(['unsaved']));
      closing.guard.answer('discard');
      await closing.done;
      expect(closing.closed()).toBe(true);
    },
  },
};

async function runPath(
  name: string,
  extra?: (world: World) => (op: string, path: string) => string | null,
) {
  const ops: string[] = [];
  // Set after the opening, so that the control adds its line only to the walk
  const added: { more?: (op: string, path: string) => string | null } = {};
  const { autosave = false, walk } = PATHS[name]!;
  const world = await createWorld({
    autosave,
    hasOtherSchema: true,
    wrap: (switched) => logged(switched, ops, (op, path) => added.more?.(op, path) ?? null),
  });

  expect(ops.length, 'the log sees the opening').toBeGreaterThan(0);
  ops.length = 0;

  if (extra) {
    added.more = extra(world);
  }

  await walk(world);
  await calm();
  vi.useRealTimers();
  const other = world.session
    .getSnapshot()
    .project.manifest.schemas.find((entry) => entry.id === world.otherId)!;
  const names: [string, string][] = [
    [world.contractsAbsolutePath, 'contracts'],
    [world.schemaAbsolutePath, 'schema'],
    [world.manifestAbsolutePath, 'project.json'],
    [`${world.dir}/${other.file}`, 'other schema'],
    [world.dir, '<project>'],
  ];

  return ops.map((op) => {
    let line = op;

    for (const [absolute, short] of names) {
      line = line.replace(absolute, short);
    }

    return line;
  });
}

afterEach(() => vi.useRealTimers());

describe('the journal of the storage without failures', () => {
  it('has a reference for every path', () => {
    expect(Object.keys(REFERENCE)).toEqual(Object.keys(PATHS));
  });

  it.each(Object.keys(PATHS))('%s', async (name) => {
    expect(await runPath(name)).toEqual(REFERENCE[name]);
  });

  it('the control: one more reading of project.json after a write shows as one more line', async () => {
    const name = 'a node renamed, "Save"';
    const read = await runPath(
      name,
      (world) => (op, path) =>
        op === 'writeText' && path === world.schemaAbsolutePath ? world.manifestAbsolutePath : null,
    );

    expect(read).not.toEqual(REFERENCE[name]);
    expect(read).toHaveLength(REFERENCE[name]!.length + 1);
  });
});
