// @vitest-environment node
// SSD-893 (tester): beyond the scenarios of the ticket. The contracts of an edge that the sheet lacks (`e2`) are never
// written over without a copy, whatever call of the disk fails, whatever comes back and whatever the edge is called.
import { afterEach, describe, expect, it } from 'vitest';
import {
  BAK,
  BOTH,
  X,
  XC,
  Z,
  call,
  fileOf,
  keptOnce,
  latin,
  room,
  sweepRooms,
  until,
} from './orphan-room';
import type { Room } from './orphan-room';

afterEach(sweepRooms);
const OLD = latin(fileOf(BOTH));
const ONE = { e1: [call('c1')] };

describe('every call of the disk fails in turn, then another one at the repeat', () => {
  const edit = async (r: Room) => {
    await r.enter();
    r.title('mine');
  };

  const turn = async (r: Room) => {
    await r.open().contracts.withContracts(() => r.dispatch({ type: 'reverseEdge', id: 'e1' }));
  };

  it.each([
    ['an edit', edit, { e1: ['mine'] }, 8],
    ['a reversal', turn, { e1: ['c1'] }, 12],
  ] as const)(
    '%s',
    async (_what, act, titles, least) => {
      /** Two saves with a failure at call `first` and `second` of each (0: none), and a save on a sound disk. */
      const run = async (first: number, second: number) => {
        const r = await room();

        await act(r);
        const reached: number[] = [];
        let unread = false;

        for (const n of [first, second]) {
          const from = r.calls.log.length;

          r.calls.fails = (entry, at) => {
            unread ||= at - from === n && entry === `readBytes ${BAK}`;

            return at - from === n;
          };

          await r.save();
          reached.push(r.calls.log.length - from);
          const label = `${first}, ${second}: ${r.calls.log.slice(from).join(' | ')}`;

          expect(await r.lost(), label).toEqual([]);
          // the bar is there when the contracts are, and not before
          const landed = !(await r.disk())!.includes('"c2"');

          expect(r.bars().length, label).toBe(landed ? 1 : 0);
        }

        r.calls.fails = null;
        await r.save();
        expect(r.status()).toBe('saved');

        if (unread) {
          // the copy made before could not be looked at: another one is made, nothing is lost
          expect(await r.copies()).toEqual([OLD, OLD]);
          expect(r.bars()).toHaveLength(1);
          expect(await r.titles()).toEqual(titles);
        } else {
          await keptOnce(r, OLD, titles);
        }

        return reached;
      };

      const [calls] = await run(0, 0);

      expect(calls).toBeGreaterThanOrEqual(least);

      for (let first = 1; first <= calls!; first += 1) {
        const [, next] = await run(first, 0);

        for (let second = 1; second <= next!; second += 1) {
          await run(first, second);
        }
      }
    },
    120_000,
  );
});

describe('"Start over" in a session that saw the lying edge', () => {
  it('the copy with e2 is put back afterwards: the next write copies it again', async () => {
    const r = await room();

    await r.enter();
    r.leave();
    await r.w.put(XC, '{"broken');
    await r.enter();
    expect(r.phase()).toBe('blocked');
    await r.open().contracts.startOver();
    expect(r.shown).toMatchObject([{ kind: 'contractsStartedOver' }]);
    expect(await r.copies()).toEqual(['{"broken']);
    await r.w.put(XC, fileOf(BOTH));
    r.dispatch({ type: 'addContract', edgeId: 'e1', contract: call('new') });
    await r.save();
    expect(r.status()).toBe('saved');
    expect(await r.lost()).toEqual([]);
    expect((await r.copies()).toSorted()).toEqual([OLD, '{"broken'].toSorted());
    expect(await r.titles()).toEqual({ e1: ['new'] });
    expect(r.bars()).toMatchObject([{ hasDropped: true }]);
  });
  it('the file is sound and has e2 by the moment of "Start over": it is copied, and once more when put back', async () => {
    const r = await room({ file: '{"broken' });

    await r.enter();
    await r.w.put(XC, fileOf(BOTH));
    await r.open().contracts.startOver();
    expect(await r.copies()).toEqual([OLD]);
    await r.w.move((await r.copyNames())[0]!, XC);
    r.dispatch({ type: 'addContract', edgeId: 'e1', contract: call('new') });
    await r.save();
    expect(await r.copies()).toEqual([OLD]);
    expect(await r.titles()).toEqual({ e1: ['new'] });
  });
});

describe('the schema is gone and comes back, the contracts with e2', () => {
  const PARTS = ['entry', 'sheet', 'contracts'] as const;
  const some = [1, 2, 3, 4, 5, 6, 7].map((bits) => PARTS.filter((_p, i) => bits & (1 << i)));
  const cases = some.flatMap((gone) =>
    [false, true].flatMap((edited) => [false, true].map((back) => ({ gone, edited, back }))),
  );

  it.each(cases)(
    'gone: $gone, edited before: $edited, brought back: $back',
    async ({ gone, edited, back }) => {
      const r = await room();

      await r.enter();

      if (edited) {
        r.title('before');
        await r.save();
        await r.w.put(XC, fileOf(BOTH));
      }

      const entries = await r.w.entries();
      const sheet = await r.w.get(X.file);

      if (gone.includes('entry')) {
        await r.w.edit((all) => all.filter((e) => e.id !== X.id));
      }

      if (gone.includes('sheet')) {
        await r.w.remove(X.file);
      }

      if (gone.includes('contracts')) {
        await r.w.remove(XC);
      }

      await r.session.rename(Z.id, 'Z two');

      if (back) {
        if (gone.includes('sheet')) {
          await r.w.put(X.file, sheet);
        }

        if (gone.includes('contracts')) {
          await r.w.put(XC, fileOf(BOTH));
        }

        if (gone.includes('entry')) {
          await r.w.edit(() => entries);
        }
      }

      await r.save();
      expect(await r.lost()).toEqual([]);
      r.title('mine');
      await r.save();

      if (r.status() === 'error') {
        await r.save();
      }

      expect(r.status()).toBe('saved');
      expect(await r.lost()).toEqual([]);
      expect(await r.titles()).toEqual({ e1: ['mine'] });
      // e2 is in one copy for every time it lay on the disk when the window wrote
      const lay = back || !gone.includes('contracts');

      expect(await r.copies()).toEqual(Array(Number(edited) + Number(lay)).fill(OLD));
      expect(r.bars()).toHaveLength(Number(edited) + Number(lay));
      expect(r.bars().every((bar) => bar.hasDropped)).toBe(true);
    },
  );
});

it('autosave: an edit while the first write is under way is written too, the copy is one', async () => {
  const r = await room({ autosave: true });

  await r.enter();
  r.calls.before('writeText', XC, () => r.title('second'));
  r.title('first');
  await until(async () => expect(await r.titles()).toEqual({ e1: ['second'] }));
  await until(() => expect(r.status()).toBe('saved'));
  await keptOnce(r, OLD, { e1: ['second'] });
});

it('the window closes right after the edit, autosave is on: the copy is there', async () => {
  const r = await room({ autosave: true });

  await r.enter();
  r.title('mine');
  r.session.dispose();
  await until(async () => expect(await r.titles()).toEqual({ e1: ['mine'] }));
  expect(await r.copies()).toEqual([OLD]);
});

describe('an edge of this session beside the lying one', () => {
  const LAY = { ...BOTH, e3: [call('c3')] };
  const WAS = latin(fileOf(LAY));

  it.each([
    ['nothing fails', false],
    ['the write with the edge deleted fails and is repeated', true],
  ])(
    'deleted, written, brought back by "Undo": its contracts are whole; %s',
    async (_what, broken) => {
      const r = await room({ sheet: ['e1', 'e3'], file: LAY });

      await r.enter();
      r.remove('e3');
      r.title('mine');

      if (broken) {
        r.calls.failNext('writeText', XC);
      }

      await r.save();
      expect(r.status()).toBe(broken ? 'error' : 'saved');

      if (broken) {
        await r.save();
      }

      // the contracts of an edge deleted in this session stay in the file until the next one (FR-89)
      await keptOnce(r, WAS, { e1: ['mine'], e3: ['c3'] });
      r.editor().undo();
      r.editor().undo();
      expect(r.editor().schema.edges.map((e) => e.id)).toEqual(['e1', 'e3']);

      if (broken) {
        r.calls.failNext('writeText', XC);
      }

      await r.save();

      if (broken) {
        await r.save();
      }

      expect(r.status()).toBe('saved');
      await keptOnce(r, WAS, { e1: ['c1'], e3: ['c3'] });
      // deleted once more, a refusal, the repeat: e3 is of this session, no copy is made for it
      r.remove('e3');
      r.title('late');
      r.calls.failNext('readBytes', XC);
      await r.save();
      expect(r.status()).toBe('error');
      await r.save();
      expect(r.status()).toBe('saved');
      await keptOnce(r, WAS, { e1: ['late'], e3: ['c3'] });
    },
  );
});

describe('the file is replaced by one that says the same in other bytes', () => {
  const tight = (edges: object) => JSON.stringify({ formatVersion: 1, schemaId: X.id, edges });

  it('before the first write: the copy is the bytes that lie there', async () => {
    const r = await room();

    await r.enter();
    await r.w.put(XC, tight(BOTH));
    r.title('mine');
    await r.save();
    await keptOnce(r, latin(tight(BOTH)), { e1: ['mine'] });
  });
  it('after it, what the window wrote in other spaces: nothing to copy', async () => {
    const r = await room();

    await r.enter();
    r.title('mine');
    await r.save();
    await r.w.put(XC, tight({ e1: [call('c1', 'mine')] }));
    r.title('again');
    await r.save();
    expect(r.status()).toBe('saved');
    await keptOnce(r, OLD, { e1: ['again'] });
  });
});

describe('names of the prototype', () => {
  it.each(['constructor', 'hasOwnProperty', 'toString'])('the lying edge is "%s"', async (id) => {
    const lay = fileOf({ e1: [call('c1')], [id]: [call('c2')] });
    const r = await room({ file: lay });

    await r.enter();
    r.title('mine');
    await r.save();
    await keptOnce(r, latin(lay), { e1: ['mine'] });
    r.title('again');
    await r.save();
    await keptOnce(r, latin(lay), { e1: ['again'] });
    expect(({} as Record<string, unknown>).title).toBeUndefined();
  });
  it('"__proto__" is a damaged file: at the entry it is not read, before a write it is copied', async () => {
    const lay = fileOf(BOTH).replace('"e2"', '"__proto__"');
    const at = await room({ file: lay });

    await at.enter();
    expect(at.phase()).toBe('blocked');
    const r = await room();

    await r.enter();
    await r.w.put(XC, lay);
    r.title('mine');
    await r.save();
    expect(r.status()).toBe('saved');
    expect(await r.copies()).toEqual([latin(lay)]);
    expect(await r.titles()).toEqual({ e1: ['mine'] });
    expect(r.bars()).toHaveLength(1);
  });
});

describe('the reason goes with the copy that is named', () => {
  const add = (r: Room) => r.dispatch({ type: 'addContract', edgeId: 'e1', contract: call('new') });
  const bar = async (r: Room, was: string) => {
    const snap = await r.w.snap();
    const [last] = r.bars();

    expect(r.bars()).toHaveLength(1);
    expect(snap[last!.path!.slice(r.dir.length + 1)]).toBe(latin(was));

    return last!.hasDropped === true;
  };

  const start = async () => {
    const r = await room({ file: null });

    await r.enter();
    add(r);

    return r;
  };

  it.each([
    ['has e2', BOTH, true],
    ['has the edges of the sheet alone', ONE, false],
  ])('no file at the entry, one that %s appeared', async (_what, edges, dropped) => {
    const r = await start();

    await r.w.put(XC, fileOf(edges));
    await r.save();
    expect(await bar(r, fileOf(edges))).toBe(dropped);
  });
  it.each([
    ['without e2, then with it', ONE, BOTH, true],
    ['with e2, then without it', BOTH, ONE, false],
  ])('two copies, the write failed between them: %s', async (_what, one, two, dropped) => {
    const r = await start();

    await r.w.put(XC, fileOf(one));
    r.calls.failNext('writeText', XC);
    await r.save();
    expect(r.status()).toBe('error');
    await r.w.put(XC, fileOf(two));
    await r.save();
    expect(r.status()).toBe('saved');
    expect(await r.copies()).toHaveLength(2);
    expect(await bar(r, fileOf(two))).toBe(dropped);
    expect(await r.lost()).toEqual([]);
  });
});

it('the sheet is lost in the middle of the session, its contracts with e2 lie there: written after a copy', async () => {
  const r = await room({ file: ONE });

  await r.enter();
  r.title('one');
  await r.save();
  expect(r.shown).toEqual([]);
  await r.w.remove(X.file);
  await r.w.put(XC, fileOf(BOTH));
  r.title('mine');
  await r.save();

  if (r.status() === 'error') {
    await r.save();
  }

  expect(r.status()).toBe('saved');
  expect(await r.lost()).toEqual([]);
  await keptOnce(r, OLD, { e1: ['mine'] });
  expect(JSON.parse(await r.w.get(X.file))).toMatchObject({ id: X.id });
});

it('the copy was made, the write failed, e2 is gone from the file at the repeat: the bar names that copy and its reason', async () => {
  const r = await room();

  await r.enter();
  r.title('mine');
  r.calls.failNext('writeText', XC);
  await r.save();
  expect(r.status()).toBe('error');
  expect(r.bars()).toEqual([]);
  await r.w.put(XC, fileOf(ONE));
  await r.save();
  expect(r.status()).toBe('saved');
  await keptOnce(r, OLD, { e1: ['mine'] });
});

it('e2 is seen first by a write that fails: the next write looks at the file though the schema is back in its place', async () => {
  const r = await room({ file: ONE });

  await r.enter();
  const entries = await r.w.entries();
  const sheet = await r.w.get(X.file);

  await r.w.edit((all) => all.filter((e) => e.id !== X.id));
  await r.w.remove(X.file);
  await r.w.put(XC, fileOf(BOTH));
  r.title('mine');
  r.calls.failNext('writeBytes', BAK);
  await r.save();
  expect(r.status()).toBe('error');
  expect(await r.copies()).toEqual([]);
  expect(await r.disk()).toBe(OLD);
  await r.w.put(X.file, sheet);
  await r.w.edit(() => entries);
  await r.save();

  if (r.status() === 'error') {
    await r.save();
  }

  expect(r.status()).toBe('saved');
  expect(await r.lost()).toEqual([]);
  await keptOnce(r, OLD, { e1: ['mine'] });
});
