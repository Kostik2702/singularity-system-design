// SSD-822 (tester): S-1, 2, 3, 5, 7, 8, 17-22, 25, 29, 31 of the ticket. A way out chosen while "Reverse" waits for the
// contracts takes place after the reversal, by the rules of an ordinary edit; a refused reversal keeps the user here.
import { cleanup } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { somethingBegun } from '@/features/editor/screen/project-session';
import {
  ALL_WAYS,
  DIRECT,
  READ_C,
  REVERSED,
  WRITE_C,
  WRITE_S,
  calm,
  contractsText,
  holdWrite,
  pass,
  stand,
  type Stand,
  type Way,
} from './leave-wait';

vi.setConfig({ testTimeout: 30_000 });
// the code of the contracts is loaded before the clock is faked
beforeAll(() => import('@/features/editor/screen/session-contracts'));
beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const nothingYet = (t: Stand, way: Way) => {
  expect(t.taken(way)).toBe(false);
  expect(t.openId()).toBe(t.ids.alpha);
  expect(t.questions).toEqual([]);
  expect(t.calls().filter((c) => /^(write|remove)/.test(c))).toEqual([]);
  expect(t.reads(t.paths.beta)).toBe(0);
};

describe('S-1: the way out waits for the read, then goes once and unasked', () => {
  it.each(ALL_WAYS)('%s', async (way) => {
    const t = await stand();
    const held = await t.wait();

    await t.go(way);
    nothingYet(t, way);
    expect(await t.schemas()).toEqual(['Alpha', 'Beta', 'Gamma']);
    await t.release(held); // the clock stands still
    expect(await t.pair()).toEqual(REVERSED);
    expect(t.taken(way)).toBe(true);
    expect(t.questions).toEqual([]);
    expect(t.notices).toEqual([]);
    const calls = t.calls();
    const [c, s] = [calls.indexOf(WRITE_C), calls.indexOf(WRITE_S)];

    expect(c).toBeGreaterThan(-1);
    expect(s).toBeGreaterThan(c);

    if (way === 'to the projects') {
      expect(t.events).toHaveLength(1);
      expect(t.events).toEqual([`left at ${t.mark()}`]);
    } else {
      const next =
        way === 'open Beta' ? 'readText schemas/beta.json' : 'writeText schemas/delta.json';

      expect(calls.filter((x) => x === next)).toHaveLength(1);
      expect(calls.indexOf(next)).toBeGreaterThan(s);
      expect(t.onLeave).not.toHaveBeenCalled();
    }

    expect(calls.filter((x) => x === READ_C)).toHaveLength(1);
  });
});

describe('S-2: autosave off, one question and only after the read', () => {
  it.each([
    ['to the projects', 'save'],
    ['open Beta', 'save'],
    ['to the projects', 'discard'],
    ['create', 'discard'],
    ['open Beta', 'cancel'],
  ] as const)('%s, %s', async (way, answer) => {
    const t = await stand({ autosave: false });

    t.rename('Z');
    const held = await t.wait();

    await t.go(way);
    expect(t.question()).toBeNull();
    nothingYet(t, way);
    await t.release(held);
    expect(t.question()).toEqual({ name: 'Alpha', error: null });
    expect(t.from()).toBe('b');
    expect(await t.files()).toEqual(t.initial);
    await t.answer(answer);
    expect(t.questions).toHaveLength(1);
    expect(t.question()).toBeNull();
    expect(t.taken(way)).toBe(answer !== 'cancel');

    if (answer === 'save') {
      expect(await t.pair()).toEqual(REVERSED);
      expect((await t.schemaOnDisk()).nodes[0]!.name).toBe('Z');
    } else {
      await pass(5000);
      expect(await t.files()).toEqual(t.initial);
    }

    if (answer !== 'cancel') {
      return;
    }

    expect(t.openId()).toBe(t.ids.alpha);
    t.box.commands.undo();
    expect([t.from(), t.nameOfA()]).toEqual(['a', 'Z']);
    t.box.commands.undo();
    expect([t.from(), t.nameOfA()]).toEqual(['a', 'A']);
  });
});

describe('S-3: a save runs or autosave is switched while the reversal waits', () => {
  // autosave off; the node is renamed and "Save" pressed, its write is parked; the way out before or after the press
  describe.each(['saved, then the way out', 'the way out, then saved'])('%s', (order) => {
    async function saving() {
      const t = await stand({ autosave: false });
      const first = order === 'saved, then the way out';

      if (!first) {
        t.rename('Z');
      }

      const held = await t.wait();

      if (first) {
        t.rename('Z');
      }

      const write = holdWrite(t, t.paths.schema);

      if (!first) {
        await t.go('to the projects');
      }

      t.box.commands.save();
      await write.reached;

      if (first) {
        await t.go('to the projects');
      }

      const still = () => {
        expect(t.questions).toEqual([]);
        expect(t.onLeave).not.toHaveBeenCalled();
      };

      still();

      return { t, held, write, still };
    }

    const named = async (t: Stand) => expect((await t.schemaOnDisk()).nodes[0]!.name).toBe('Z');

    it('the save ends first: it has no reversal in it, one question after the read', async () => {
      const { t, held, write, still } = await saving();

      await t.release(write);
      still();
      await t.release(held);
      expect(t.questions).toHaveLength(1);
      expect(t.question()).not.toBeNull();
      expect(t.onLeave).not.toHaveBeenCalled();
      expect(t.from()).toBe('b');
      expect(await t.pair()).toEqual(DIRECT);
      await named(t);
    });
    it('the read ends first: the save under way takes the reversal, nothing is left to ask about', async () => {
      const { t, held, write, still } = await saving();

      await t.release(held);
      expect(t.from()).toBe('b');
      still();
      await t.release(write);
      expect(t.questions).toEqual([]);
      expect(t.onLeave).toHaveBeenCalledTimes(1);
      expect(await t.pair()).toEqual(REVERSED);
      await named(t);
    });
  });
  it('control: an ordinary edit made while "Save" writes is taken by the same save', async () => {
    const t = await stand({ autosave: false });

    t.rename('Z');
    const write = holdWrite(t, t.paths.schema);

    t.box.commands.save();
    await write.reached;
    t.dispatch({ type: 'updateNode', id: 'b', patch: { name: 'Y' } });
    await t.release(write);
    expect((await t.schemaOnDisk()).nodes.map((n) => n.name)).toEqual(['Z', 'Y']);
    await t.go('to the projects');
    expect(t.questions).toEqual([]);
    expect(t.onLeave).toHaveBeenCalledTimes(1);
  });

  it('autosave is switched off during the wait: one question', async () => {
    const t = await stand();
    const held = await t.wait();

    await t.go('open Beta');
    t.setting.autosave = false;
    await t.release(held);
    expect(t.questions).toHaveLength(1);
    expect(t.openId()).toBe(t.ids.alpha);
    expect(await t.pair()).toEqual(DIRECT);
  });

  it('an edit that still reaches the sheet during the wait is written with the reversal', async () => {
    const t = await stand();
    const held = await t.wait();

    await t.go('open Beta');
    // the palette is shut while the screen is busy (SSD-837); a drag begun before ends in the model
    t.dispatch({ type: 'moveNodes', moves: [{ id: 'a', x: 48, y: 96 }] });
    await t.release(held);
    expect(t.questions).toEqual([]);
    expect(t.openId()).toBe(t.ids.beta);
    expect(await t.pair()).toEqual(REVERSED);
    const { layout } = await t.doc<{ layout: { nodes: { a: object } } }>(t.paths.schema);

    expect(layout.nodes.a).toEqual({ x: 48, y: 96 });
  });

  it('autosave is switched on during the wait: no question', async () => {
    const t = await stand({ autosave: false });
    const held = await t.wait();

    await t.go('open Beta');
    t.setting.autosave = true;
    await t.release(held);
    expect(t.questions).toEqual([]);
    expect(t.openId()).toBe(t.ids.beta);
    expect(await t.pair()).toEqual(REVERSED);
  });
});

/** How the read ends badly: what lies on the disk, and what the read itself does. */
type Refusal = { contracts?: Parameters<typeof stand>[0]; end?: 'io' | 'null' | 'throw' };
const NEWER = (ids: { alpha: string }) => contractsText(ids.alpha, {}, { formatVersion: 999 });
const REFUSALS: Record<string, Refusal> = {
  corrupt: { contracts: { contracts: '{ not json' } },
  io: { end: 'io' },
  missing: { contracts: { contracts: null } },
  foreign: { contracts: { contracts: (ids) => contractsText(ids.beta) } },
  newer: { contracts: { contracts: NEWER } },
  'unknown form': { contracts: { contracts: (ids) => contractsText(ids.alpha, { form: 'zzz' }) } },
  'no chunk': { end: 'null' },
  thrown: { end: 'throw' },
};

/** The reversal waits and will be refused; `end` ends the read. */
async function refusing(what: string, autosave: boolean, edit = false) {
  const { contracts, end } = REFUSALS[what]!;
  const t = await stand({ autosave, ...contracts });

  if (edit) {
    t.rename('Z');
  }

  if (end === 'null' || end === 'throw') {
    let finish = () => {};

    t.alpha.contracts.withContracts = () =>
      new Promise<never>((resolve, reject) => {
        finish = () => (end === 'null' ? resolve(null as never) : reject(new Error('boom')));
      });
    await t.press();
    expect(t.box.commands.isReversePending).toBe(true);

    return { t, end: async () => (finish(), await calm()) };
  }

  const held = await t.wait();

  return { t, end: async () => (end === 'io' ? held.fail() : held.release(), await calm()) };
}

describe('S-5: a refused reversal keeps the user here with the reason; the next way out goes', () => {
  it.each([
    ['corrupt', 'to the projects', 'reverseBlocked'],
    ['io', 'open Beta', 'reverseBlocked'],
    ['missing', 'create', 'reverseBlocked'],
    ['foreign', 'to the projects', 'reverseBlocked'],
    ['newer', 'open Beta', 'reverseNewerVersion'],
    ['unknown form', 'create', 'reverseUnknownForm'],
    ['no chunk', 'to the projects', 'rejected'],
    ['thrown', 'open Beta', 'rejected'],
  ] as const)('%s, %s: %s', async (what, way, kind) => {
    const { t, end } = await refusing(what, false, true);

    await t.go(way);
    await end();
    expect(t.taken(way)).toBe(false);
    expect(t.openId()).toBe(t.ids.alpha);
    expect(t.notice()?.kind).toBe(kind);
    expect(t.questions).toEqual([]);
    expect(t.from()).toBe('a');
    expect(await t.files()).toEqual(t.initial);
    expect(await t.schemas()).toEqual(['Alpha', 'Beta', 'Gamma']);
    expect(t.box.commands.isReversePending).toBe(false);
    const reads = t.reads();

    // in the same call
    if (way === 'open Beta') {
      t.session.select(t.ids.beta);
    } else if (way === 'create') {
      void t.session.create('Delta');
    } else {
      t.session.leave();
    }

    expect(t.question()).toEqual({ name: 'Alpha', error: null });
    await calm();
    expect(t.reads()).toBe(reads);
  });
});

describe('S-7: a refusal leaves nothing behind', () => {
  async function refused() {
    const { t, end } = await refusing('corrupt', true);

    await t.go('open Beta');
    await end();
    expect(t.openId()).toBe(t.ids.alpha);
    expect(t.notice()?.kind).toBe('reverseBlocked');

    return t;
  }

  it('Beta opens at once and shows no bar of the reversal', async () => {
    const t = await refused();

    await t.go('open Beta');
    expect(t.openId()).toBe(t.ids.beta);
    expect(t.notice()).toBeNull();
  });
  it('the window closes unasked', async () => {
    const t = await refused();
    const closing = t.closeWindow();

    await calm();
    expect(closing.state).toBe('closed');
    expect(t.windowAsked).toEqual([]);
  });
  it('the page goes away without a warning', async () => {
    const t = await refused();

    expect(t.unload()).toBe(false);
  });
  it('the file is mended: the next reversal is waited for again', async () => {
    const t = await refused();

    await t.storage.inner.writeText(t.paths.contracts, contractsText(t.ids.alpha));
    const held = t.storage.hold('readText', (p) => p === t.paths.contracts);

    await t.press();
    await held.reached;
    await t.go('open Beta');
    expect(t.openId()).toBe(t.ids.alpha);
    await t.release(held);
    expect(t.openId()).toBe(t.ids.beta);
    expect(await t.pair()).toEqual(REVERSED);
  });
});

describe('S-8, S-25: a way out postponed behind another operation', () => {
  /** Alpha is being renamed, its first write is parked. */
  async function renaming(contracts?: string) {
    const t = await stand(contracts === undefined ? {} : { contracts });
    const held = await t.wait();
    const write = t.storage.hold('writeText');
    let result: unknown = null;

    void t.session.rename(t.ids.alpha, 'Renamed').then((r) => (result = r));
    await write.reached;
    await calm();

    return { t, held, write, result: () => result };
  }

  const renamed = async (t: Stand) =>
    expect(await t.schemas()).toEqual(['Renamed', 'Beta', 'Gamma']);

  it('renamed, then refused: Alpha stays with the reason', async () => {
    const { t, held, write, result } = await renaming('{ not json');

    await t.go('open Beta');
    await t.release(write);
    expect(result()).toEqual({ ok: true });
    expect(t.openId()).toBe(t.ids.alpha);
    await t.release(held);
    expect(t.openId()).toBe(t.ids.alpha);
    expect(t.notice()?.kind).toBe('reverseBlocked');
    await renamed(t);
  });
  it('reversed, then renamed: Beta opens, both are on the disk', async () => {
    const { t, held, write } = await renaming();

    await t.go('open Beta');
    await t.release(held);
    expect(t.openId()).toBe(t.ids.alpha);
    await t.release(write);
    expect(t.openId()).toBe(t.ids.beta);
    await renamed(t);
    expect((await t.schemaOnDisk()).name).toBe('Renamed');
    expect(await t.pair()).toEqual(REVERSED);
  });
  it('refused, then Beta chosen, then renamed: Beta opens without a bar', async () => {
    const { t, held, write } = await renaming('{ not json');

    await t.release(held);
    expect(t.notice()?.kind).toBe('reverseBlocked');
    await t.go('open Beta');
    await t.release(write);
    await renamed(t);
    expect(t.openId()).toBe(t.ids.beta);
    expect(t.notice()).toBeNull();
  });
  it('Beta chosen, then refused, then renamed: Alpha stays with the reason', async () => {
    const { t, held, write } = await renaming('{ not json');

    await t.go('open Beta');
    await t.release(held);
    await t.release(write);
    await renamed(t);
    expect(t.openId()).toBe(t.ids.alpha);
    expect(t.notice()?.kind).toBe('reverseBlocked');
    expect(t.reads(t.paths.beta)).toBe(0);
  });
  // Nothing has told the reason by then: the read threw, or gave no result when the sheet was gone. The second is kept
  // on the session only: in the app a chunk that does not come leaves the contracts view shut and the sheet in place.
  it.each([
    ['thrown', false],
    ['no chunk', true],
  ])(
    'Beta chosen, then refused untold (%s), then renamed: the reason is told',
    async (what, gone) => {
      const { t, end } = await refusing(what, true);
      const write = t.storage.hold('writeText');

      void t.session.rename(t.ids.alpha, 'Renamed');
      await write.reached;
      await t.go('open Beta');

      if (gone) {
        t.view.unmount();
      }

      await end();
      expect(t.notices).toEqual([]);
      await t.release(write);
      await renamed(t);
      expect(t.openId()).toBe(t.ids.alpha);
      expect(t.notice()?.kind).toBe('rejected');
      expect(t.reads(t.paths.beta)).toBe(0);
      await t.go('open Beta');
      expect(t.openId()).toBe(t.ids.beta);
      expect(t.notice()).toBeNull();
    },
  );
  it.each([
    ['refused', '{ not json'],
    ['reversed', undefined],
  ])('a schema is created, Beta chosen, the reversal is %s', async (end, contracts) => {
    const t = await stand(contracts === undefined ? {} : { contracts });
    const held = await t.wait();

    await t.go('create');
    await t.go('open Beta');
    expect(await t.schemas()).toEqual(['Alpha', 'Beta', 'Gamma']);
    await t.release(held);

    if (end === 'refused') {
      expect(await t.schemas()).toEqual(['Alpha', 'Beta', 'Gamma']);
      expect(t.openId()).toBe(t.ids.alpha);
      expect(t.notice()?.kind).toBe('reverseBlocked');

      return;
    }

    expect(await t.schemas()).toEqual(['Alpha', 'Beta', 'Gamma', 'Delta']);
    expect(t.openId()).toBe(t.ids.beta);
    expect(await t.pair()).toEqual(REVERSED);
  });
});

describe('S-17: the latest way out counts (SSD-949, G-6)', () => {
  const second: Record<string, (t: Stand) => void> = {
    'open Gamma': (t) => t.session.select(t.ids.gamma),
    'to the projects': (t) => t.session.leave(),
    create: (t) => void t.session.create('Delta'),
    'open Beta': (t) => t.session.select(t.ids.beta),
  };

  it.each([
    ['open Beta', 'open Gamma'],
    ['open Beta', 'to the projects'],
    ['to the projects', 'create'],
    ['open Beta', 'open Beta'],
    ['create', 'to the projects'],
  ] as const)('%s, then %s', async (first, then) => {
    const t = await stand();
    const held = await t.wait();

    await t.go(first);
    second[then]!(t);
    await calm();
    await t.release(held);
    expect(await t.pair()).toEqual(REVERSED);
    expect(t.reads(t.paths.gamma)).toBe(then === 'open Gamma' ? 1 : 0);
    expect(t.reads(t.paths.beta)).toBe(first === 'open Beta' ? 1 : 0);
    const left = first === 'to the projects' || then === 'to the projects';

    expect(t.onLeave).toHaveBeenCalledTimes(left ? 1 : 0);

    if (!left) {
      expect(t.openId()).toBe(then === 'open Gamma' ? t.ids.gamma : t.ids.beta);
    }

    expect(await t.schemas()).toEqual([
      'Alpha',
      'Beta',
      'Gamma',
      ...(first === 'create' ? ['Delta'] : []),
    ]);
  });
});

describe('S-18: the open schema is deleted while the reversal waits', () => {
  const cases = [
    ['reversed', 'while project.json is written'],
    ['refused', 'while project.json is written'],
    ['reversed', 'while Beta is read'],
    ['refused', 'while Beta is read'],
    ['refused', 'when Beta is open'],
    ['never', 'never'],
  ] as const;

  it.each(
    cases.flatMap(([end, when]) => [[end, when, 'leave'] as const, [end, when, 'close'] as const]),
  )('the read ends: %s, %s; then %s', async (end, when, way) => {
    const t = await stand(end === 'refused' ? { contracts: '{ not json' } : {});
    const beta = await t.text(t.paths.beta);
    const held = await t.wait();
    const record = holdWrite(t, t.paths.manifest);
    const next = t.storage.hold('readText', (p) => p === t.paths.beta);

    void t.session.remove(t.ids.alpha);
    await record.reached;

    if (when === 'while project.json is written') {
      await t.release(held);
    }

    record.release();
    await next.reached;
    await pass(1000);

    if (when === 'while Beta is read') {
      await t.release(held);
    }

    await pass(1000);
    await t.release(next);
    expect(t.openId()).toBe(t.ids.beta);

    if (when === 'when Beta is open') {
      await t.release(held);
    }

    await pass(5000);
    expect(t.notice()).toBeNull();
    expect(await t.files()).toEqual({ schema: null, contracts: null });
    expect(await t.text(t.paths.beta)).toBe(beta);
    expect(await t.schemas()).toEqual(['Beta', 'Gamma']);

    if (way === 'leave') {
      await t.go('to the projects');
      expect(t.onLeave).toHaveBeenCalledTimes(1);
      expect(t.questions).toEqual([]);

      return;
    }

    const closing = t.closeWindow();

    await calm();
    expect(closing.state).toBe('closed');
    expect(t.windowAsked).toEqual([]);
  });
});

describe('S-19: an operation after which Alpha is still open does not drop the reversal', () => {
  it('the delete of Alpha failed', async () => {
    const t = await stand();
    const held = await t.wait();

    t.storage.failOn('writeText', { match: (p) => p === t.paths.manifest });
    expect(await t.session.remove(t.ids.alpha)).toMatchObject({ ok: false });
    await calm();
    await t.release(held);
    await pass(1000);
    expect(t.openId()).toBe(t.ids.alpha);
    expect(t.notice()?.kind).toBe('delete');
    expect(await t.pair()).toEqual(REVERSED);
  });
  it('Beta deleted', async () => {
    const t = await stand();
    const held = await t.wait();

    expect(await t.session.remove(t.ids.beta)).toEqual({ ok: true });
    await t.release(held);
    await pass(1000);
    expect(await t.text(t.paths.beta)).toBeNull();
    expect(t.notices).toEqual([]);
    expect(await t.pair()).toEqual(REVERSED);
  });
  it('Alpha renamed', async () => {
    const t = await stand();
    const held = await t.wait();

    expect(await t.session.rename(t.ids.alpha, 'New')).toEqual({ ok: true });
    await t.release(held);
    await pass(1000);
    expect((await t.schemas())[0]).toBe('New');
    expect((await t.schemaOnDisk()).name).toBe('New');
    expect(await t.pair()).toEqual(REVERSED);
  });
});

describe('S-20: the edge is gone by the end of the read', () => {
  it.each([
    ['e1', 'open Beta'],
    ['the node A', 'create'],
    ['e1', 'close'],
  ] as const)('%s removed, %s', async (what, way) => {
    const t = await stand();
    const held = await t.wait();

    t.dispatch(
      what === 'e1' ? { type: 'removeEdges', ids: ['e1'] } : { type: 'removeNodes', ids: ['a'] },
    );

    if (way === 'close') {
      const closing = t.closeWindow();

      await calm();
      expect(closing.state).toBe('deciding');
      await t.release(held);
      expect(closing.state).toBe('closed');
      expect(t.windowAsked).toEqual([]);
    } else {
      await t.go(way);
      expect(t.taken(way)).toBe(false);
      await t.release(held);
      expect(t.taken(way)).toBe(true);
      expect(t.notice()).toBeNull();
    }

    expect((await t.schemaOnDisk()).edges).toEqual([]);
  });
});

describe('S-21: the reversed edge has a twin', () => {
  it.each(['open Beta', 'create'] as const)('%s: no bar over the other schema', async (way) => {
    const t = await stand({ twin: true });
    const held = await t.wait();

    await t.go(way);
    await t.release(held);
    expect(t.taken(way)).toBe(true);
    expect(t.notices).toEqual(['duplicateEdgeRetyped']); // it was shown, and it is gone
    expect(t.notice()).toBeNull();
    expect((await t.schemaOnDisk()).edges.map((e) => e.from.node)).toEqual(['b', 'b']);
  });
  it('autosave off, "Cancel": the bar stays over Alpha', async () => {
    const t = await stand({ twin: true, autosave: false });
    const held = await t.wait();

    await t.go('open Beta');
    await t.release(held);
    await t.answer('cancel');
    expect(t.openId()).toBe(t.ids.alpha);
    expect(t.notice()?.kind).toBe('duplicateEdgeRetyped');
  });
  it('the bar about a copy of the contracts file, made by the save, stays over Beta', async () => {
    const t = await stand({ twin: true });
    const held = await t.wait();

    await t.go('open Beta');
    // from outside: project.json gives Alpha another file, and a broken contracts file lies beside that one
    const manifest = await t.doc<{ schemas: { id: string; file: string }[] }>(t.paths.manifest);

    manifest.schemas[0]!.file = 'schemas/moved.json';
    const at = (file: string) => t.paths.manifest.replace('project.json', file);

    await t.storage.inner.writeText(at('schemas/moved.json'), t.initial.schema!);
    await t.storage.inner.writeText(at('schemas/moved.contracts.json'), '{ broken');
    await t.storage.inner.writeText(t.paths.manifest, JSON.stringify(manifest));
    await t.release(held);
    expect(t.openId()).toBe(t.ids.beta);
    expect(t.notices).toEqual(['duplicateEdgeRetyped', 'contractsAside']);
    expect(t.notice()?.kind).toBe('contractsAside');
  });
});

describe('S-22: the save after the wait fails', () => {
  it.each([
    ['contracts', 'discard'],
    ['contracts', 'save'],
    ['schema', 'save'],
  ] as const)('of the %s file; "%s"', async (what, answer) => {
    const t = await stand();
    const held = await t.wait();

    await t.go('open Beta');
    t.storage.failOn('writeText', { match: (p) => p === t.paths[what], times: Infinity });
    await t.release(held);
    expect(t.openId()).toBe(t.ids.alpha);
    expect(t.questions).toHaveLength(1);
    expect(t.question()!.error).toBeInstanceOf(Error);
    expect(t.question()!.hasHalfSavedLink ?? false).toBe(what === 'schema');
    t.storage.clearFailures();
    await t.answer(answer);
    expect(t.openId()).toBe(t.ids.beta);

    if (answer === 'save') {
      expect(await t.pair()).toEqual(REVERSED);
    } else {
      expect(await t.files()).toEqual(t.initial);
    }
  });
});

describe('S-29: a delete or a rename while the way out waits is done after it (SSD-949, G-5)', () => {
  it.each([
    ['open Beta', 'deletes Alpha'],
    ['open Beta', 'deletes Beta'],
    ['to the projects', 'renames Alpha'],
  ] as const)('%s; the user %s', async (way, what) => {
    const t = await stand();
    const held = await t.wait();

    await t.go(way);
    const mark = t.mark();

    // the pencil and the bin: "to the projects" pressed before them is off (G-23)
    somethingBegun();
    const result =
      what === 'renames Alpha'
        ? t.session.rename(t.ids.alpha, 'New')
        : t.session.remove(what === 'deletes Alpha' ? t.ids.alpha : t.ids.beta);

    await calm();
    expect(t.calls(mark)).toEqual([]);
    expect(t.notices).toEqual([]);
    await t.release(held);
    expect(await result).toEqual({ ok: true });
    await calm();
    expect(t.notices).toEqual([]);
    expect(t.onLeave).not.toHaveBeenCalled();

    if (what !== 'deletes Alpha') {
      expect(await t.pair()).toEqual(REVERSED);
    }

    expect(await t.schemas()).toEqual(
      {
        'deletes Alpha': ['Beta', 'Gamma'],
        'deletes Beta': ['Alpha', 'Gamma'],
        'renames Alpha': ['New', 'Beta', 'Gamma'],
      }[what],
    );
    // Beta opens, and once deleted gives its place to the next one
    expect(t.openId()).toBe(
      { 'deletes Alpha': t.ids.beta, 'deletes Beta': t.ids.gamma, 'renames Alpha': t.ids.alpha }[
        what
      ],
    );
  });
});

describe('S-31: the rename failed while the pointer was still down', () => {
  it('the reason of the rename stays, the next click opens Beta', async () => {
    const t = await stand();
    const held = await t.wait();

    t.storage.failOn('writeText', { match: (p) => p === t.paths.manifest || p === t.paths.schema });
    document.dispatchEvent(new Event('pointerdown'));
    let result: unknown = null;

    void t.session.rename(t.ids.alpha, 'New').then((r) => (result = r));
    await calm();
    expect(t.notice()?.kind).toBe('rename');
    expect(result).toBeNull(); // it is held by the pointer
    document.dispatchEvent(new Event('pointerup'));
    t.session.select(t.ids.beta);
    await pass(0);
    expect(result).toMatchObject({ ok: false });
    await t.release(held);
    await pass(1000);
    expect(t.openId()).toBe(t.ids.alpha);
    expect(t.notice()?.kind).toBe('rename');
    expect(t.reads(t.paths.beta)).toBe(0);
    expect(await t.pair()).toEqual(REVERSED);
    await t.go('open Beta');
    expect(t.openId()).toBe(t.ids.beta);
  });
});
