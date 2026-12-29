// SSD-801 S-25 (NFR-2, FR-10, FR-11): without failures the storage is asked for exactly what it was asked for before
// the ticket, in the same order. REFERENCE was recorded by this very file's `runPath` on commit
// 42eb96cd0bd3510ffc49f540727efb4aa2748d5b, the last one before SSD-801, and is written here literally. It is never
// recomputed by the code under test: a ticket that adds an operation changes the lines here by hand and says so.
// SSD-829 (NFR-1) added `readBytes schema`: one before each write of the schema or of its contracts.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StorageAdapter } from '../../../src/common/types/storage/adapter';
import { AUTOSAVE_DELAY_MS } from '../../../src/editor/persistence/persistence';
import { calm, closeWindow, leaveQ, reverse, untilReal, world, type World } from './support';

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
    'writeText contracts',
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
    'writeText contracts',
    'readText project.json',
    'writeText project.json',
  ],
  'reversed, "Save", undone, "Save"': [
    'readText project.json',
    'readBytes schema',
    'writeText contracts',
    'readText project.json',
    'writeText project.json',
    'readText project.json',
    'readBytes schema',
    'writeText schema',
    'readText project.json',
    'writeText project.json',
    'readText project.json',
    'readBytes schema',
    'writeText contracts',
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
    'writeText contracts',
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
    'writeText contracts',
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
  a: StorageAdapter,
  ops: string[],
  extra?: (op: string, p: string) => string | null,
) {
  return new Proxy(a, {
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

const editor = (w: World) => w.open().store.getState();
const rename = (w: World) =>
  void editor(w).dispatch({ type: 'updateNode', id: 'orders', patch: { name: 'Renamed' } });
const editContract = (w: World) =>
  void editor(w).dispatch({
    type: 'setContractValue',
    edgeId: 'in',
    contractId: 'b',
    path: ['title'],
    value: 'Edited',
  } as never);
const saved = (w: World) => untilReal(() => expect(w.open().persistence.status).toBe('saved'));
const pressSave = async (w: World) => {
  void w.open().persistence.save();
  await saved(w);
};

const PATHS: Record<string, { autosave?: boolean; walk: (w: World) => Promise<void> }> = {
  'a node renamed, "Save"': {
    walk: async (w) => {
      rename(w);
      await pressSave(w);
    },
  },
  'a contract edited, "Save"': {
    walk: async (w) => {
      editContract(w);
      await pressSave(w);
    },
  },
  'the schema and a contract edited, "Save"': {
    walk: async (w) => {
      rename(w);
      editContract(w);
      await pressSave(w);
    },
  },
  'reversed, "Save", undone, "Save"': {
    walk: async (w) => {
      reverse(w);
      await pressSave(w);
      editor(w).undo();
      await pressSave(w);
    },
  },
  'reversed, autosave after 1 s, to the projects': {
    autosave: true,
    walk: async (w) => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      reverse(w);
      await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
      await saved(w);
      w.session.leave();
      await untilReal(() => expect(w.onLeave).toHaveBeenCalledTimes(1));
    },
  },
  'reversed, the other schema opened, the answer "Save"': {
    walk: async (w) => {
      reverse(w);
      w.session.select(w.otherId!);
      await untilReal(() => expect(leaveQ(w)).not.toBeNull());
      w.session.answerLeave('save');
      await untilReal(() => expect(w.open().schemaId).toBe(w.otherId));
    },
  },
  'reversed, the window closed, the answer "Don\'t save"': {
    walk: async (w) => {
      reverse(w);
      const closing = closeWindow(w);

      await untilReal(() => expect(closing.kinds).toEqual(['unsaved']));
      closing.guard.answer('discard');
      await closing.done;
      expect(closing.closed()).toBe(true);
    },
  },
};

async function runPath(
  name: string,
  extra?: (w: World) => (op: string, p: string) => string | null,
) {
  const ops: string[] = [];
  // set after the opening, so that the control adds its line only to the walk
  const added: { more?: (op: string, p: string) => string | null } = {};
  const { autosave = false, walk } = PATHS[name]!;
  const w = await world({
    autosave,
    other: true,
    wrap: (a) => logged(a, ops, (op, p) => added.more?.(op, p) ?? null),
  });

  expect(ops.length, 'the log sees the opening').toBeGreaterThan(0);
  ops.length = 0;

  if (extra) {
    added.more = extra(w);
  }

  await walk(w);
  await calm();
  vi.useRealTimers();
  const other = w.session.getSnapshot().project.manifest.schemas.find((e) => e.id === w.otherId)!;
  const names: [string, string][] = [
    [w.cAbs, 'contracts'],
    [w.sAbs, 'schema'],
    [w.mAbs, 'project.json'],
    [`${w.dir}/${other.file}`, 'other schema'],
    [w.dir, '<project>'],
  ];

  return ops.map((op) => names.reduce((line, [abs, short]) => line.replace(abs, short), op));
}

afterEach(() => vi.useRealTimers());

describe('S-25: the journal of the storage without failures', () => {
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
      (w) => (op, p) => (op === 'writeText' && p === w.sAbs ? w.mAbs : null),
    );

    expect(read).not.toEqual(REFERENCE[name]);
    expect(read).toHaveLength(REFERENCE[name]!.length + 1);
  });
});
