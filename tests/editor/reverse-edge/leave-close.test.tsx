// SSD-822 (tester): S-9…S-15, 26, 27, 28, 32 of the ticket. The window (the real guard) waits for a reversal that waits for
// the contracts, asks after 5 seconds, and tells of a refusal before it closes.
import { cleanup } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProjectOpError } from '@/features/app-context';
import { DIRECT, REVERSED, calm, holdWrite, pass, stand, type Stand } from './leave-wait';

vi.setConfig({ testTimeout: 30_000 });
beforeAll(() => import('@/features/editor/screen/session-contracts'));
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const CORRUPT = { contracts: '{ not json' };

type Closing = ReturnType<Stand['closeWindow']>;

/** The window is closed over the waiting reversal; `slow`: five seconds have gone and it asks. */
async function closing(options: Parameters<typeof stand>[0], slow = false, edit = false) {
  const rig = await stand(options);

  if (edit) {
    rig.rename('Z');
  }

  const held = await rig.wait();
  const close = rig.closeWindow();

  await calm();

  if (slow) {
    await pass(5000);
    expect(rig.window()).toBe('slow');
  }

  expect(close.state).toBe('deciding');

  return { rig, held, close };
}

function gone(rig: Stand, close: Closing, asked: string[]) {
  expect(close.state).toBe('closed');
  expect(rig.window()).toBeNull();
  expect(rig.windowAsked).toEqual(asked);
  expect(rig.questions).toEqual([]);
}

describe('S-9: the window closes after the reversal', () => {
  it('autosave on: no question, both parts are written', async () => {
    const { rig, held, close } = await closing({});

    await pass(4000);
    expect(rig.windowAsked).toEqual([]);
    expect(close.state).toBe('deciding');
    await rig.release(held);
    gone(rig, close, []);
    expect(await rig.pair()).toEqual(REVERSED);
  });
  it.each(['discard', 'save'] as const)('autosave off: one question, "%s"', async (answer) => {
    const { rig, held, close } = await closing({ autosave: false });

    await pass(4000);
    expect(rig.windowAsked).toEqual([]);
    await rig.release(held);
    expect(rig.window()).toBe('unsaved');
    expect(close.state).toBe('deciding');
    await rig.answerWindow(answer);
    gone(rig, close, ['unsaved']);

    if (answer === 'save') {
      expect(await rig.pair()).toEqual(REVERSED);
    } else {
      expect(await rig.files()).toEqual(rig.initial);
    }
  });
});

describe('S-10: the read never ends', () => {
  it('no way out and no question in the app; the window asks every 5 seconds and can be closed', async () => {
    const rig = await stand();
    const held = await rig.wait();

    await rig.go('open Beta');
    await pass(60_000);
    expect(rig.openId()).toBe(rig.ids.alpha);
    expect(rig.questions).toEqual([]);
    const close = rig.closeWindow();

    await pass(4999);
    expect(rig.window()).toBeNull();
    await pass(1);
    expect(rig.window()).toBe('slow');
    const second = rig.closeWindow();

    await calm();
    expect(second.state).toBe('stays');
    expect(rig.windowAsked).toEqual(['slow']);
    await rig.answerWindow('wait');
    expect(rig.window()).toBeNull();
    await pass(5000);
    expect(rig.window()).toBe('slow');
    expect(rig.windowAsked).toEqual(['slow', 'slow']);
    await rig.answerWindow('discard');
    expect(close.state).toBe('closed');
    expect(await rig.files()).toEqual(rig.initial);
    await rig.release(held);
    await pass(60_000);
    expect(await rig.files()).toEqual(rig.initial);
    expect(rig.from()).toBe('a');
    expect(rig.notices).toEqual([]);
  });
});

describe('S-11: the read ends under "wait or close"', () => {
  it('autosave on: the question goes by itself, the window closes', async () => {
    const { rig, held, close } = await closing({}, true);

    await rig.release(held);
    gone(rig, close, ['slow']);
    expect(await rig.pair()).toEqual(REVERSED);
  });
  it('autosave off: the usual question takes its place', async () => {
    const { rig, held, close } = await closing({ autosave: false }, true);

    await rig.release(held);
    expect(rig.window()).toBe('unsaved');
    expect(rig.windowAsked).toEqual(['slow', 'unsaved']);
    expect(close.state).toBe('deciding');
    await pass(20_000);
    expect(rig.windowAsked).toEqual(['slow', 'unsaved']);
  });
  it.each(['the answer, then the read', 'the read, then the answer'])(
    'autosave off, "close anyway" in the same task: %s',
    async (order) => {
      const { rig, held, close } = await closing({ autosave: false }, true);

      if (order === 'the read, then the answer') {
        held.release();
      }

      rig.guard.answer('discard');

      if (order === 'the answer, then the read') {
        held.release();
      }

      await calm();
      gone(rig, close, ['slow']);
      await pass(20_000);
      expect(await rig.files()).toEqual(rig.initial);
      expect(rig.windowAsked).toEqual(['slow']);
    },
  );
  it('autosave on, "wait" and the end of the read in the same task', async () => {
    const { rig, held, close } = await closing({}, true);

    rig.guard.answer('wait');
    held.release();
    await calm();
    gone(rig, close, ['slow']);
    expect(await rig.pair()).toEqual(REVERSED);
  });
});

describe('S-12: the reversal is refused while the window waits', () => {
  it.each([
    ['before 5 seconds', 'cancel'],
    ['under "wait or close"', 'cancel'],
    ['before 5 seconds', 'discard'],
  ] as const)('%s; "%s"', async (when, answer) => {
    const slow = when !== 'before 5 seconds';
    const { rig, held, close } = await closing(CORRUPT, slow);

    await rig.release(held);
    expect(rig.window()).toBe('operation');
    expect(rig.windowAsked).toEqual([...(slow ? ['slow'] : []), 'operation']);
    // not told as a failed write
    expect(rig.guard.getState().error).toBeInstanceOf(Error);
    expect(rig.guard.getState().error).not.toBeInstanceOf(ProjectOpError);
    await rig.answerWindow(answer);
    expect(await rig.files()).toEqual(rig.initial);

    if (answer === 'discard') {
      expect(close.state).toBe('closed');

      return;
    }

    expect(close.state).toBe('stays');
    expect(rig.openId()).toBe(rig.ids.alpha);
    expect(rig.notice()?.kind).toBe('reverseBlocked');
    const asked = [...rig.windowAsked];
    const again = rig.closeWindow();

    await calm();
    expect(again.state).toBe('closed');
    expect(rig.windowAsked).toEqual(asked);
  });
});

describe('S-13: a way out and the close wait for one read', () => {
  it.each([
    ['open Beta, then close', 'reversed', 'unsaved'],
    ['close, then to the projects', 'reversed', 'unsaved'],
    ['open Beta, then close', 'refused', 'operation'],
  ] as const)('%s: %s', async (order, end, asked) => {
    const rig = await stand({ autosave: false, ...(end === 'refused' ? CORRUPT : {}) });
    const held = await rig.wait();

    if (order === 'open Beta, then close') {
      await rig.go('open Beta');
    }

    const close = rig.closeWindow();

    await calm();

    if (order !== 'open Beta, then close') {
      await rig.go('to the projects');
    }

    await rig.release(held);
    expect(rig.window()).toBe(asked);
    expect(rig.question()).toBeNull();
    await rig.answerWindow('cancel');
    expect(close.state).toBe('stays');
    expect(rig.windowAsked).toEqual([asked]);
    expect(rig.openId()).toBe(rig.ids.alpha);
    expect(rig.onLeave).not.toHaveBeenCalled();
    expect(rig.question()).toBeNull();
    expect(rig.from()).toBe(end === 'reversed' ? 'b' : 'a');
    expect(rig.alpha.persistence.hasUnsavedChanges()).toBe(end === 'reversed');

    if (end === 'refused') {
      expect(rig.notice()?.kind).toBe('reverseBlocked');
    }

    expect(await rig.files()).toEqual(rig.initial);
  });
});

describe('S-14: "Reverse" pressed while the window waits for a long write', () => {
  it('the window waits for the read as well', async () => {
    const rig = await stand();

    rig.rename('Z');
    const write = holdWrite(rig, rig.paths.schema);

    rig.box.commands.save();
    await write.reached;
    const close = rig.closeWindow();

    await calm();
    // the read queues up behind the write
    const held = rig.storage.hold('readText', (path) => path === rig.paths.contracts);

    await rig.press();
    await calm();
    expect(rig.reads()).toBe(0);
    expect(close.state).toBe('deciding');
    await rig.release(write);
    await held.reached;
    await calm();
    expect(rig.box.commands.isReversePending).toBe(true);
    expect(close.state).toBe('deciding');
    expect(rig.windowAsked).toEqual([]);
    await rig.release(held);
    gone(rig, close, []);
    expect(await rig.pair()).toEqual(REVERSED);
    expect((await rig.schemaOnDisk()).nodes[0]!.name).toBe('Z');
  });
});

describe('S-15: the tab of a browser is closed', () => {
  it.each([true, false])('the reversal waits, autosave %s: a warning', async (autosave) => {
    const rig = await stand({ autosave });
    const held = await rig.wait();

    expect(rig.unload()).toBe(true);
    await rig.release(held); // the user stayed
    await pass(1000);
    expect(rig.from()).toBe('b');
    expect(await rig.pair()).toEqual(autosave ? REVERSED : DIRECT);
    expect(rig.alpha.persistence.hasUnsavedChanges()).toBe(!autosave);
  });
  it('reversed and saved: no warning, no call', async () => {
    const rig = await stand();

    await rig.release(await rig.wait());
    await pass(1000);
    expect(await rig.pair()).toEqual(REVERSED);
    const mark = rig.mark();

    expect(rig.unload()).toBe(false);
    await calm();
    expect(rig.calls(mark)).toEqual([]);
  });
  it('the contracts are read for their view, no reversal: no warning, no call', async () => {
    const rig = await stand();
    const held = rig.storage.hold('readText', (path) => path === rig.paths.contracts);

    void rig.alpha.contracts.enter();
    await held.reached;
    const mark = rig.mark();

    expect(rig.unload()).toBe(false);
    await calm();
    expect(rig.calls(mark)).toEqual([]);
  });
});

describe('S-26: the read ends under "wait or close" and a write goes on', () => {
  it.each(['contracts', 'schema'] as const)('of the %s file: asked until its end', async (what) => {
    const { rig, held, close } = await closing({}, true);
    const write = holdWrite(rig, rig.paths[what]);

    await rig.release(held);
    await write.reached;
    expect(rig.window()).toBe('slow');
    expect(close.state).toBe('deciding');
    await rig.release(write);
    gone(rig, close, ['slow']);
    expect(await rig.pair()).toEqual(REVERSED);
  });
  it('of the contracts file, and it fails: the usual question with the reason', async () => {
    const { rig, held, close } = await closing({}, true);
    const write = holdWrite(rig, rig.paths.contracts);

    await rig.release(held);
    await write.reached;
    expect(rig.windowAsked).toEqual(['slow']);
    rig.storage.failOn('writeText', {
      match: (path) => path === rig.paths.contracts,
      times: Infinity,
    });
    write.fail();
    await calm();
    expect(rig.windowAsked).toEqual(['slow', 'unsaved']);
    expect(rig.guard.getState().error).toBeInstanceOf(ProjectOpError);
    expect(close.state).toBe('deciding');
    expect(await rig.files()).toEqual(rig.initial);
  });
});

describe('S-27, S-32: "close anyway", and the window did not close', () => {
  const step = (rig: Stand) => rig.editor().canUndo;

  it('the read ended while it was closing: nothing is changed, "Reverse" works again', async () => {
    const { rig, held, close } = await closing({}, true);

    await rig.answerWindow('discard');
    expect(close.state).toBe('closed');
    await rig.release(held);
    rig.guard.onCloseFailed();
    await pass(1000);
    expect(rig.from()).toBe('a');
    expect(step(rig)).toBe(false);
    expect(await rig.files()).toEqual(rig.initial);
    expect(rig.notices).toEqual([]);
    expect(rig.box.commands.isReversePending).toBe(false);
    await rig.press();
    await pass(1000);
    expect(await rig.pair()).toEqual(REVERSED);
    const again = rig.closeWindow();

    await calm();
    expect(again.state).toBe('closed');
    expect(rig.windowAsked).toEqual(['slow']);
  });
  it('the read ended after that: the reversal is made by itself, one step', async () => {
    const { rig, held } = await closing({}, true);

    await rig.answerWindow('discard');
    rig.guard.onCloseFailed();
    expect(rig.box.commands.isReversePending).toBe(true);
    await rig.release(held);
    await pass(1000);
    expect(await rig.pair()).toEqual(REVERSED);
    expect(rig.notices).toEqual([]);
    const again = rig.closeWindow();

    await calm();
    expect(again.state).toBe('closed');
    expect(rig.windowAsked).toEqual(['slow']);
    rig.guard.onCloseFailed(); // a closed window takes no step
    rig.box.commands.undo();
    expect(rig.from()).toBe('a');
    expect(step(rig)).toBe(false);
  });
});

describe('S-28: refused at the close, and there are other edits', () => {
  it.each(['save', 'discard', 'cancel'] as const)('two questions, then "%s"', async (answer) => {
    const { rig, held, close } = await closing({ autosave: false, ...CORRUPT }, false, true);

    await rig.release(held);
    expect(rig.windowAsked).toEqual(['operation']);
    await rig.answerWindow('discard');
    expect(close.state).toBe('deciding');
    expect(rig.windowAsked).toEqual(['operation', 'unsaved']);
    await rig.answerWindow(answer);
    expect(rig.window()).toBeNull();
    expect(rig.windowAsked).toEqual(['operation', 'unsaved']);
    expect(close.state).toBe(answer === 'cancel' ? 'stays' : 'closed');
    const files = await rig.files();

    expect(files.contracts).toBe(rig.initial.contracts);

    if (answer === 'save') {
      const schema = await rig.schemaOnDisk();

      expect([schema.nodes[0]!.name, schema.edges[0]!.from.node]).toEqual(['Z', 'a']);

      return;
    }

    expect(files.schema).toBe(rig.initial.schema);

    if (answer === 'discard') {
      return;
    }

    expect(rig.nameOfSchemaA()).toBe('Z');
    expect(rig.alpha.persistence.hasUnsavedChanges()).toBe(true);
    expect(rig.notice()?.kind).toBe('reverseBlocked');
  });
});
