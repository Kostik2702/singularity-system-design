// A way out chosen while "Reverse" waits for the contracts takes place after the reversal, by the rules of an ordinary
// edit; a refused reversal keeps the user here.
import { cleanup } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { somethingBegun } from '@/features/editor/screen/project-session';
import {
  ALL_WAYS,
  DIRECT,
  READ_CONTRACTS,
  REVERSED,
  WRITE_CONTRACTS,
  WRITE_SCHEMA,
  calm,
  contractsText,
  holdWrite,
  pass,
  stand,
  type Stand,
  type Way,
} from './leave-wait';

vi.setConfig({ testTimeout: 30_000 });
// The code of the contracts is loaded before the clock is faked
beforeAll(() => import('@/features/editor/screen/session-contracts'));

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function nothingYet(rig: Stand, way: Way) {
  expect(rig.taken(way)).toBe(false);
  expect(rig.openId()).toBe(rig.ids.alpha);
  expect(rig.questions).toEqual([]);
  expect(rig.calls().filter((call) => /^(write|remove)/.test(call))).toEqual([]);
  expect(rig.reads(rig.paths.beta)).toBe(0);
}

describe('S-1: the way out waits for the read, then goes once and unasked', () => {
  it.each(ALL_WAYS)('%s', async (way) => {
    const rig = await stand();
    const held = await rig.wait();

    await rig.go(way);
    nothingYet(rig, way);
    expect(await rig.schemas()).toEqual(['Alpha', 'Beta', 'Gamma']);
    await rig.release(held); // The clock stands still
    expect({
      // The clock stands still
      pair: await rig.pair(),
      isWayTaken: rig.taken(way),
      questions: rig.questions,
      notices: rig.notices,
    }).toEqual({
      pair: REVERSED,
      isWayTaken: true,
      questions: [],
      notices: [],
    });
    const calls = rig.calls();
    const [contractsAt, schemaAt] = [calls.indexOf(WRITE_CONTRACTS), calls.indexOf(WRITE_SCHEMA)];

    expect(contractsAt).toBeGreaterThan(-1);
    expect(schemaAt).toBeGreaterThan(contractsAt);

    if (way === 'to the projects') {
      expect(rig.events).toEqual([`left at ${rig.mark()}`]);
    } else {
      const next =
        way === 'open Beta' ? 'readText schemas/beta.json' : 'writeText schemas/delta.json';

      expect(calls.filter((call) => call === next)).toHaveLength(1);
      expect(calls.indexOf(next)).toBeGreaterThan(schemaAt);
      expect(rig.onLeave).not.toHaveBeenCalled();
    }

    expect(calls.filter((call) => call === READ_CONTRACTS)).toHaveLength(1);
  });
});

function expectHistoryWalk(rig: Stand) {
  expect(rig.openId()).toBe(rig.ids.alpha);
  rig.box.commands.undo();
  expect([rig.from(), rig.nameOfSchemaA()]).toEqual(['a', 'Z']);
  rig.box.commands.undo();
  expect([rig.from(), rig.nameOfSchemaA()]).toEqual(['a', 'A']);
}

describe('S-2: autosave off, one question and only after the read', () => {
  it.each([
    ['to the projects', 'save'],
    ['open Beta', 'save'],
    ['to the projects', 'discard'],
    ['create', 'discard'],
    ['open Beta', 'cancel'],
  ] as const)('%s, %s', async (way, answer) => {
    const rig = await stand({ autosave: false });

    rig.rename('Z');
    const held = await rig.wait();

    await rig.go(way);
    expect(rig.question()).toBeNull();
    nothingYet(rig, way);
    await rig.release(held);
    expect(rig.question()).toEqual({ name: 'Alpha', error: null });
    expect(rig.from()).toBe('b');
    expect(await rig.files()).toEqual(rig.initial);
    await rig.answer(answer);
    expect(rig.questions).toHaveLength(1);
    expect(rig.question()).toBeNull();
    expect(rig.taken(way)).toBe(answer !== 'cancel');

    if (answer === 'save') {
      expect(await rig.pair()).toEqual(REVERSED);
      expect((await rig.schemaOnDisk()).nodes[0]!.name).toBe('Z');
    } else {
      await pass(5000);
      expect(await rig.files()).toEqual(rig.initial);
    }

    if (answer === 'cancel') {
      expectHistoryWalk(rig);
    }
  });
});

describe('S-3: a save runs or autosave is switched while the reversal waits', () => {
  // Autosave off; the node is renamed and "Save" pressed, its write is parked; the way out before or after the press
  describe.each(['saved, then the way out', 'the way out, then saved'])('%s', (order) => {
    async function saving() {
      const rig = await stand({ autosave: false });
      const isSavedFirst = order === 'saved, then the way out';

      if (!isSavedFirst) {
        rig.rename('Z');
      }

      const held = await rig.wait();

      if (isSavedFirst) {
        rig.rename('Z');
      }

      const write = holdWrite(rig, rig.paths.schema);

      if (!isSavedFirst) {
        await rig.go('to the projects');
      }

      rig.box.commands.save();
      await write.reached;

      if (isSavedFirst) {
        await rig.go('to the projects');
      }

      const still = () => {
        expect(rig.questions).toEqual([]);
        expect(rig.onLeave).not.toHaveBeenCalled();
      };

      still();

      return { rig, held, write, still };
    }

    const named = async (rig: Stand) => expect((await rig.schemaOnDisk()).nodes[0]!.name).toBe('Z');

    it('the save ends first: it has no reversal in it, one question after the read', async () => {
      const { rig, held, write, still } = await saving();

      await rig.release(write);
      still();
      await rig.release(held);
      expect(rig.questions).toHaveLength(1);
      expect(rig.question()).not.toBeNull();
      expect(rig.onLeave).not.toHaveBeenCalled();
      expect(rig.from()).toBe('b');
      expect(await rig.pair()).toEqual(DIRECT);
      await named(rig);
    });

    it('the read ends first: the save under way takes the reversal, nothing is left to ask about', async () => {
      const { rig, held, write, still } = await saving();

      await rig.release(held);
      expect(rig.from()).toBe('b');
      still();
      await rig.release(write);
      expect(rig.questions).toEqual([]);
      expect(rig.onLeave).toHaveBeenCalledTimes(1);
      expect(await rig.pair()).toEqual(REVERSED);
      await named(rig);
    });
  });

  it('control: an ordinary edit made while "Save" writes is taken by the same save', async () => {
    const rig = await stand({ autosave: false });

    rig.rename('Z');
    const write = holdWrite(rig, rig.paths.schema);

    rig.box.commands.save();
    await write.reached;
    rig.dispatch({ type: 'updateNode', id: 'b', patch: { name: 'Y' } });
    await rig.release(write);
    expect((await rig.schemaOnDisk()).nodes.map((node) => node.name)).toEqual(['Z', 'Y']);
    await rig.go('to the projects');
    expect(rig.questions).toEqual([]);
    expect(rig.onLeave).toHaveBeenCalledTimes(1);
  });

  it('autosave is switched off during the wait: one question', async () => {
    const rig = await stand();
    const held = await rig.wait();

    await rig.go('open Beta');
    rig.setting.autosave = false;
    await rig.release(held);
    expect(rig.questions).toHaveLength(1);
    expect(rig.openId()).toBe(rig.ids.alpha);
    expect(await rig.pair()).toEqual(DIRECT);
  });

  it('an edit that still reaches the sheet during the wait is written with the reversal', async () => {
    const rig = await stand();
    const held = await rig.wait();

    await rig.go('open Beta');
    // The palette is shut while the screen is busy; a drag begun before ends in the model
    rig.dispatch({ type: 'moveNodes', moves: [{ id: 'a', x: 48, y: 96 }] });
    await rig.release(held);
    expect(rig.questions).toEqual([]);
    expect(rig.openId()).toBe(rig.ids.beta);
    expect(await rig.pair()).toEqual(REVERSED);
    const { layout } = await rig.doc<{ layout: { nodes: Record<'a', object> } }>(rig.paths.schema);

    expect(layout.nodes.a).toEqual({ x: 48, y: 96 });
  });

  it('autosave is switched on during the wait: no question', async () => {
    const rig = await stand({ autosave: false });
    const held = await rig.wait();

    await rig.go('open Beta');
    rig.setting.autosave = true;
    await rig.release(held);
    expect(rig.questions).toEqual([]);
    expect(rig.openId()).toBe(rig.ids.beta);
    expect(await rig.pair()).toEqual(REVERSED);
  });
});

/** How the read ends badly: what lies on the disk, and what the read itself does. */
interface Refusal {
  contracts?: Parameters<typeof stand>[0];
  end?: 'io' | 'null' | 'throw';
}

function newerContractsText(ids: { alpha: string }) {
  return contractsText(ids.alpha, {}, { formatVersion: 999 });
}

const REFUSALS: Record<string, Refusal> = {
  corrupt: { contracts: { contracts: '{ not json' } },
  io: { end: 'io' },
  missing: { contracts: { contracts: null } },
  foreign: { contracts: { contracts: (ids) => contractsText(ids.beta) } },
  newer: { contracts: { contracts: newerContractsText } },
  'unknown form': { contracts: { contracts: (ids) => contractsText(ids.alpha, { form: 'zzz' }) } },
  'no chunk': { end: 'null' },
  thrown: { end: 'throw' },
};

interface RefusingOptions {
  isAutosaveOn: boolean;
  hasEdit?: boolean;
}

/** The reversal waits and will be refused; `end` ends the read. */
async function refusing(what: string, { isAutosaveOn, hasEdit = false }: RefusingOptions) {
  const { contracts, end } = REFUSALS[what]!;
  const rig = await stand({ autosave: isAutosaveOn, ...contracts });

  if (hasEdit) {
    rig.rename('Z');
  }

  if (end === 'null' || end === 'throw') {
    let finish = () => {};

    rig.alpha.contracts.withContracts = () =>
      new Promise<never>((resolve, reject) => {
        finish = () => (end === 'null' ? resolve(null as never) : reject(new Error('boom')));
      });

    await rig.press();
    expect(rig.box.commands.isReversePending).toBe(true);

    return {
      rig,
      end: async () => {
        finish();
        await calm();
      },
    };
  }

  const held = await rig.wait();

  return {
    rig,
    end: async () => {
      if (end === 'io') {
        held.fail();
      } else {
        held.release();
      }

      await calm();
    },
  };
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
    const { rig, end } = await refusing(what, { isAutosaveOn: false, hasEdit: true });

    await rig.go(way);
    await end();
    expect(rig.taken(way)).toBe(false);
    expect(rig.openId()).toBe(rig.ids.alpha);
    expect(rig.notice()?.kind).toBe(kind);
    expect(rig.questions).toEqual([]);
    expect(rig.from()).toBe('a');
    expect(await rig.files()).toEqual(rig.initial);
    expect(await rig.schemas()).toEqual(['Alpha', 'Beta', 'Gamma']);
    expect(rig.box.commands.isReversePending).toBe(false);
    const reads = rig.reads();

    // In the same call
    if (way === 'open Beta') {
      rig.session.select(rig.ids.beta);
    } else if (way === 'create') {
      void rig.session.create('Delta');
    } else {
      rig.session.leave();
    }

    expect(rig.question()).toEqual({ name: 'Alpha', error: null });
    await calm();
    expect(rig.reads()).toBe(reads);
  });
});

describe('S-7: a refusal leaves nothing behind', () => {
  async function refused() {
    const { rig, end } = await refusing('corrupt', { isAutosaveOn: true });

    await rig.go('open Beta');
    await end();
    expect(rig.openId()).toBe(rig.ids.alpha);
    expect(rig.notice()?.kind).toBe('reverseBlocked');

    return rig;
  }

  it('Beta opens at once and shows no bar of the reversal', async () => {
    const rig = await refused();

    await rig.go('open Beta');
    expect(rig.openId()).toBe(rig.ids.beta);
    expect(rig.notice()).toBeNull();
  });

  it('the window closes unasked', async () => {
    const rig = await refused();
    const closing = rig.closeWindow();

    await calm();
    expect(closing.state).toBe('closed');
    expect(rig.windowAsked).toEqual([]);
  });

  it('the page goes away without a warning', async () => {
    const rig = await refused();

    expect(rig.unload()).toBe(false);
  });

  it('the file is mended: the next reversal is waited for again', async () => {
    const rig = await refused();

    await rig.storage.inner.writeText(rig.paths.contracts, contractsText(rig.ids.alpha));
    const held = rig.storage.hold('readText', (path) => path === rig.paths.contracts);

    await rig.press();
    await held.reached;
    await rig.go('open Beta');
    expect(rig.openId()).toBe(rig.ids.alpha);
    await rig.release(held);
    expect(rig.openId()).toBe(rig.ids.beta);
    expect(await rig.pair()).toEqual(REVERSED);
  });
});

describe('S-8, S-25: a way out postponed behind another operation', () => {
  /** Alpha is being renamed, its first write is parked. */
  async function renaming(contracts?: string) {
    const rig = await stand(contracts === undefined ? {} : { contracts });
    const held = await rig.wait();
    const write = rig.storage.hold('writeText');
    let result: unknown = null;

    void rig.session.rename(rig.ids.alpha, 'Renamed').then((outcome) => {
      result = outcome;
    });

    await write.reached;
    await calm();

    return { rig, held, write, result: () => result };
  }

  const renamed = async (rig: Stand) =>
    expect(await rig.schemas()).toEqual(['Renamed', 'Beta', 'Gamma']);

  it('renamed, then refused: Alpha stays with the reason', async () => {
    const { rig, held, write, result } = await renaming('{ not json');

    await rig.go('open Beta');
    await rig.release(write);
    expect(result()).toEqual({ ok: true });
    expect(rig.openId()).toBe(rig.ids.alpha);
    await rig.release(held);
    expect(rig.openId()).toBe(rig.ids.alpha);
    expect(rig.notice()?.kind).toBe('reverseBlocked');
    await renamed(rig);
  });

  it('reversed, then renamed: Beta opens, both are on the disk', async () => {
    const { rig, held, write } = await renaming();

    await rig.go('open Beta');
    await rig.release(held);
    expect(rig.openId()).toBe(rig.ids.alpha);
    await rig.release(write);
    expect(rig.openId()).toBe(rig.ids.beta);
    await renamed(rig);
    expect((await rig.schemaOnDisk()).name).toBe('Renamed');
    expect(await rig.pair()).toEqual(REVERSED);
  });

  it('refused, then Beta chosen, then renamed: Beta opens without a bar', async () => {
    const { rig, held, write } = await renaming('{ not json');

    await rig.release(held);
    expect(rig.notice()?.kind).toBe('reverseBlocked');
    await rig.go('open Beta');
    await rig.release(write);
    await renamed(rig);
    expect(rig.openId()).toBe(rig.ids.beta);
    expect(rig.notice()).toBeNull();
  });

  it('Beta chosen, then refused, then renamed: Alpha stays with the reason', async () => {
    const { rig, held, write } = await renaming('{ not json');

    await rig.go('open Beta');
    await rig.release(held);
    await rig.release(write);
    await renamed(rig);
    expect(rig.openId()).toBe(rig.ids.alpha);
    expect(rig.notice()?.kind).toBe('reverseBlocked');
    expect(rig.reads(rig.paths.beta)).toBe(0);
  });

  // Nothing has told the reason by then: the read threw, or gave no result when the sheet was gone. The second is kept
  // on the session only: in the app a chunk that does not come leaves the contracts view shut and the sheet in place.
  it.each([
    ['thrown', false],
    ['no chunk', true],
  ])(
    'Beta chosen, then refused untold (%s), then renamed: the reason is told',
    async (what, isGone) => {
      const { rig, end } = await refusing(what, { isAutosaveOn: true });
      const write = rig.storage.hold('writeText');

      void rig.session.rename(rig.ids.alpha, 'Renamed');
      await write.reached;
      await rig.go('open Beta');

      if (isGone) {
        rig.view.unmount();
      }

      await end();
      expect(rig.notices).toEqual([]);
      await rig.release(write);
      await renamed(rig);
      expect(rig.openId()).toBe(rig.ids.alpha);
      expect(rig.notice()?.kind).toBe('rejected');
      expect(rig.reads(rig.paths.beta)).toBe(0);
      await rig.go('open Beta');
      expect(rig.openId()).toBe(rig.ids.beta);
      expect(rig.notice()).toBeNull();
    },
  );

  it.each([
    ['refused', '{ not json'],
    ['reversed', undefined],
  ])('a schema is created, Beta chosen, the reversal is %s', async (end, contracts) => {
    const rig = await stand(contracts === undefined ? {} : { contracts });
    const held = await rig.wait();

    await rig.go('create');
    await rig.go('open Beta');
    expect(await rig.schemas()).toEqual(['Alpha', 'Beta', 'Gamma']);
    await rig.release(held);

    if (end === 'refused') {
      expect(await rig.schemas()).toEqual(['Alpha', 'Beta', 'Gamma']);
      expect(rig.openId()).toBe(rig.ids.alpha);
      expect(rig.notice()?.kind).toBe('reverseBlocked');

      return;
    }

    expect(await rig.schemas()).toEqual(['Alpha', 'Beta', 'Gamma', 'Delta']);
    expect(rig.openId()).toBe(rig.ids.beta);
    expect(await rig.pair()).toEqual(REVERSED);
  });
});

describe('S-17: the latest way out counts (SSD-949, G-6)', () => {
  const second: Record<string, (rig: Stand) => void> = {
    'open Gamma': (rig) => rig.session.select(rig.ids.gamma),
    'to the projects': (rig) => rig.session.leave(),
    create: (rig) => {
      void rig.session.create('Delta');
    },
    'open Beta': (rig) => rig.session.select(rig.ids.beta),
  };

  it.each([
    ['open Beta', 'open Gamma'],
    ['open Beta', 'to the projects'],
    ['to the projects', 'create'],
    ['open Beta', 'open Beta'],
    ['create', 'to the projects'],
  ] as const)('%s, then %s', async (first, then) => {
    const rig = await stand();
    const held = await rig.wait();

    await rig.go(first);
    second[then]!(rig);
    await calm();
    await rig.release(held);
    expect(await rig.pair()).toEqual(REVERSED);
    expect(rig.reads(rig.paths.gamma)).toBe(then === 'open Gamma' ? 1 : 0);
    expect(rig.reads(rig.paths.beta)).toBe(first === 'open Beta' ? 1 : 0);
    const isLeaving = first === 'to the projects' || then === 'to the projects';

    expect(rig.onLeave).toHaveBeenCalledTimes(isLeaving ? 1 : 0);

    if (!isLeaving) {
      expect(rig.openId()).toBe(then === 'open Gamma' ? rig.ids.gamma : rig.ids.beta);
    }

    const names = ['Alpha', 'Beta', 'Gamma'];

    if (first === 'create') {
      names.push('Delta');
    }

    expect(await rig.schemas()).toEqual(names);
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
    const rig = await stand(end === 'refused' ? { contracts: '{ not json' } : {});
    const beta = await rig.text(rig.paths.beta);
    const held = await rig.wait();
    const record = holdWrite(rig, rig.paths.manifest);
    const next = rig.storage.hold('readText', (path) => path === rig.paths.beta);

    void rig.session.remove(rig.ids.alpha);
    await record.reached;

    if (when === 'while project.json is written') {
      await rig.release(held);
    }

    record.release();
    await next.reached;
    await pass(1000);

    if (when === 'while Beta is read') {
      await rig.release(held);
    }

    await pass(1000);
    await rig.release(next);
    expect(rig.openId()).toBe(rig.ids.beta);

    if (when === 'when Beta is open') {
      await rig.release(held);
    }

    await pass(5000);
    expect(rig.notice()).toBeNull();
    expect(await rig.files()).toEqual({ schema: null, contracts: null });
    expect(await rig.text(rig.paths.beta)).toBe(beta);
    expect(await rig.schemas()).toEqual(['Beta', 'Gamma']);

    if (way === 'leave') {
      await rig.go('to the projects');
      expect(rig.onLeave).toHaveBeenCalledTimes(1);
      expect(rig.questions).toEqual([]);

      return;
    }

    const closing = rig.closeWindow();

    await calm();
    expect(closing.state).toBe('closed');
    expect(rig.windowAsked).toEqual([]);
  });
});

describe('S-19: an operation after which Alpha is still open does not drop the reversal', () => {
  it('the delete of Alpha failed', async () => {
    const rig = await stand();
    const held = await rig.wait();

    rig.storage.failOn('writeText', { match: (path) => path === rig.paths.manifest });
    expect(await rig.session.remove(rig.ids.alpha)).toMatchObject({ ok: false });
    await calm();
    await rig.release(held);
    await pass(1000);
    expect(rig.openId()).toBe(rig.ids.alpha);
    expect(rig.notice()?.kind).toBe('delete');
    expect(await rig.pair()).toEqual(REVERSED);
  });

  it('Beta deleted', async () => {
    const rig = await stand();
    const held = await rig.wait();

    expect(await rig.session.remove(rig.ids.beta)).toEqual({ ok: true });
    await rig.release(held);
    await pass(1000);
    expect(await rig.text(rig.paths.beta)).toBeNull();
    expect(rig.notices).toEqual([]);
    expect(await rig.pair()).toEqual(REVERSED);
  });

  it('Alpha renamed', async () => {
    const rig = await stand();
    const held = await rig.wait();

    expect(await rig.session.rename(rig.ids.alpha, 'New')).toEqual({ ok: true });
    await rig.release(held);
    await pass(1000);
    expect((await rig.schemas())[0]).toBe('New');
    expect((await rig.schemaOnDisk()).name).toBe('New');
    expect(await rig.pair()).toEqual(REVERSED);
  });
});

describe('S-20: the edge is gone by the end of the read', () => {
  it.each([
    ['e1', 'open Beta'],
    ['the node A', 'create'],
    ['e1', 'close'],
  ] as const)('%s removed, %s', async (what, way) => {
    const rig = await stand();
    const held = await rig.wait();

    rig.dispatch(
      what === 'e1' ? { type: 'removeEdges', ids: ['e1'] } : { type: 'removeNodes', ids: ['a'] },
    );

    if (way === 'close') {
      const closing = rig.closeWindow();

      await calm();
      expect(closing.state).toBe('deciding');
      await rig.release(held);
      expect(closing.state).toBe('closed');
      expect(rig.windowAsked).toEqual([]);
    } else {
      await rig.go(way);
      expect(rig.taken(way)).toBe(false);
      await rig.release(held);
      expect(rig.taken(way)).toBe(true);
      expect(rig.notice()).toBeNull();
    }

    expect((await rig.schemaOnDisk()).edges).toEqual([]);
  });
});

describe('S-21: the reversed edge has a twin', () => {
  it.each(['open Beta', 'create'] as const)('%s: no bar over the other schema', async (way) => {
    const rig = await stand({ hasTwin: true });
    const held = await rig.wait();

    await rig.go(way);
    await rig.release(held);
    expect(rig.taken(way)).toBe(true);
    expect(rig.notices).toEqual(['duplicateEdgeRetyped']); // It was shown, and it is gone
    expect(rig.notice()).toBeNull();
    expect((await rig.schemaOnDisk()).edges.map((edge) => edge.from.node)).toEqual(['b', 'b']);
  });

  it('autosave off, "Cancel": the bar stays over Alpha', async () => {
    const rig = await stand({ hasTwin: true, autosave: false });
    const held = await rig.wait();

    await rig.go('open Beta');
    await rig.release(held);
    await rig.answer('cancel');
    expect(rig.openId()).toBe(rig.ids.alpha);
    expect(rig.notice()?.kind).toBe('duplicateEdgeRetyped');
  });

  it('the bar about a copy of the contracts file, made by the save, stays over Beta', async () => {
    const rig = await stand({ hasTwin: true });
    const held = await rig.wait();

    await rig.go('open Beta');
    // From outside: project.json gives Alpha another file, and a broken contracts file lies beside that one
    const manifest = await rig.doc<{ schemas: { id: string; file: string }[] }>(rig.paths.manifest);

    manifest.schemas[0]!.file = 'schemas/moved.json';
    const at = (file: string) => rig.paths.manifest.replace('project.json', file);

    await rig.storage.inner.writeText(at('schemas/moved.json'), rig.initial.schema!);
    await rig.storage.inner.writeText(at('schemas/moved.contracts.json'), '{ broken');
    await rig.storage.inner.writeText(rig.paths.manifest, JSON.stringify(manifest));
    await rig.release(held);
    expect(rig.openId()).toBe(rig.ids.beta);
    expect(rig.notices).toEqual(['duplicateEdgeRetyped', 'contractsAside']);
    expect(rig.notice()?.kind).toBe('contractsAside');
  });
});

describe('S-22: the save after the wait fails', () => {
  it.each([
    ['contracts', 'discard'],
    ['contracts', 'save'],
    ['schema', 'save'],
  ] as const)('of the %s file; "%s"', async (what, answer) => {
    const rig = await stand();
    const held = await rig.wait();

    await rig.go('open Beta');
    rig.storage.failOn('writeText', { match: (path) => path === rig.paths[what], times: Infinity });
    await rig.release(held);
    expect(rig.openId()).toBe(rig.ids.alpha);
    expect(rig.questions).toHaveLength(1);
    expect(rig.question()!.error).toBeInstanceOf(Error);
    expect(rig.question()!.hasHalfSavedLink ?? false).toBe(what === 'schema');
    rig.storage.clearFailures();
    await rig.answer(answer);
    expect(rig.openId()).toBe(rig.ids.beta);

    if (answer === 'save') {
      expect(await rig.pair()).toEqual(REVERSED);
    } else {
      expect(await rig.files()).toEqual(rig.initial);
    }
  });
});

function renameOrDelete(rig: Stand, what: string) {
  if (what === 'renames Alpha') {
    return rig.session.rename(rig.ids.alpha, 'New');
  }

  return rig.session.remove(what === 'deletes Alpha' ? rig.ids.alpha : rig.ids.beta);
}

describe('S-29: a delete or a rename while the way out waits is done after it (SSD-949, G-5)', () => {
  it.each([
    ['open Beta', 'deletes Alpha'],
    ['open Beta', 'deletes Beta'],
    ['to the projects', 'renames Alpha'],
  ] as const)('%s; the user %s', async (way, what) => {
    const rig = await stand();
    const held = await rig.wait();

    await rig.go(way);
    const mark = rig.mark();

    // The pencil and the bin: "to the projects" pressed before them is off
    somethingBegun();
    const result = renameOrDelete(rig, what);

    await calm();
    expect(rig.calls(mark)).toEqual([]);
    expect(rig.notices).toEqual([]);
    await rig.release(held);
    expect(await result).toEqual({ ok: true });
    await calm();
    expect(rig.notices).toEqual([]);
    expect(rig.onLeave).not.toHaveBeenCalled();

    if (what !== 'deletes Alpha') {
      expect(await rig.pair()).toEqual(REVERSED);
    }

    expect(await rig.schemas()).toEqual(
      {
        'deletes Alpha': ['Beta', 'Gamma'],
        'deletes Beta': ['Alpha', 'Gamma'],
        'renames Alpha': ['New', 'Beta', 'Gamma'],
      }[what],
    );
    // Beta opens, and once deleted gives its place to the next one
    expect(rig.openId()).toBe(
      {
        'deletes Alpha': rig.ids.beta,
        'deletes Beta': rig.ids.gamma,
        'renames Alpha': rig.ids.alpha,
      }[what],
    );
  });
});

describe('S-31: the rename failed while the pointer was still down', () => {
  it('the reason of the rename stays, the next click opens Beta', async () => {
    const rig = await stand();
    const held = await rig.wait();

    rig.storage.failOn('writeText', {
      match: (path) => path === rig.paths.manifest || path === rig.paths.schema,
    });
    document.dispatchEvent(new Event('pointerdown'));
    let result: unknown = null;

    void rig.session.rename(rig.ids.alpha, 'New').then((outcome) => {
      result = outcome;
    });

    await calm();
    expect(rig.notice()?.kind).toBe('rename');
    expect(result).toBeNull(); // It is held by the pointer
    document.dispatchEvent(new Event('pointerup'));
    rig.session.select(rig.ids.beta);
    await pass(0);
    expect(result).toMatchObject({ ok: false });
    await rig.release(held);
    await pass(1000);
    expect(rig.openId()).toBe(rig.ids.alpha);
    expect(rig.notice()?.kind).toBe('rename');
    expect(rig.reads(rig.paths.beta)).toBe(0);
    expect(await rig.pair()).toEqual(REVERSED);
    await rig.go('open Beta');
    expect(rig.openId()).toBe(rig.ids.beta);
  });
});
