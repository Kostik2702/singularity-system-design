// SSD-949 (tester), through the session: what is confirmed while anything runs waits its turn (S-6, S-7), the way out
// goes last and the latest one counts (S-8), the question in the middle of the queue (S-9), what stays as it was (S-15).
// The mouse, the keys and the window of the export: tests/e2e/save/turn.spec.ts.
import { describe, expect, it } from 'vitest';
import { somethingBegun } from '../../../src/features/editor/screen/project-session';
import { arrive, calm, DIR, four, type Four } from './support';

const spoil = (w: Four, id: string) =>
  w.disk.inner.writeText(`${DIR}/${w.fileOf[id]!}`, '{ broken');
/** Every list of names the project went through, in order. */
const lists = (w: Four) =>
  w.seen
    .map((s) => s.project.manifest.schemas.map((e) => e.name).join())
    .filter((names, i, all) => names !== all[i - 1]);
const reads = (w: Four, id: string) =>
  w.disk.log.filter((c) => c.op === 'readText' && c.path.endsWith(w.fileOf[id]!)).length;
/** Nothing runs, nothing is asked and no schema is on its way. */
const free = (w: Four) => {
  expect(w.now()).toMatchObject({ busy: false, leaveQuestion: null });
  expect(w.now().switching ?? false).toBe(false);
};

describe('S-6: what is confirmed waits its turn and is done once', () => {
  const ROWS: [
    string,
    (w: Four) => { gate: { reached(): boolean; release(): void }; list: string },
  ][] = [
    [
      'Y is being opened',
      (w) => {
        const gate = w.stop('readText', w.fileOf[w.y]!);

        w.session.select(w.y);

        return { gate, list: 'X,Y,W,V' };
      },
    ],
    [
      'X is being deleted',
      (w) => {
        const gate = w.stop('writeText', 'project.json');

        void w.session.remove(w.x);

        return { gate, list: 'Y,W,V' };
      },
    ],
    [
      'another one is being deleted',
      (w) => {
        const gate = w.stop('writeText', 'project.json');

        void w.session.remove(w.y);

        return { gate, list: 'X,W,V' };
      },
    ],
    [
      'Y is being renamed',
      (w) => {
        const gate = w.stop('writeText', 'project.json');

        void w.session.rename(w.y, 'Y2');

        return { gate, list: 'X,Y2,W,V' };
      },
    ],
    [
      'Y is being opened and is broken',
      (w) => {
        void spoil(w, w.y);
        const gate = w.stop('readText', w.fileOf[w.y]!);

        w.session.select(w.y);

        return { gate, list: 'X,Y,W,V' };
      },
    ],
  ];

  it.each(ROWS)('%s', async (name, start) => {
    const w = await four();
    const { gate, list } = start(w);

    await arrive(gate as never, name);
    const renamed = w.session.rename(w.w, 'W2');
    const removed = w.session.remove(w.v);
    const again = w.session.remove(w.v);
    const late = w.session.rename(w.v, 'V2');

    await calm();
    expect(await w.onDisk(), 'nothing is done ahead').toEqual(['X', 'Y', 'W', 'V']);
    gate.release();
    await calm();
    expect([(await renamed).ok, (await removed).ok, (await again).ok]).toEqual([true, true, true]);
    const refused = await late;

    expect(refused.ok).toBe(false);
    expect(refused).not.toMatchObject({ error: null });
    expect(w.now().notice?.kind).toBe('rename');
    const first = list === 'X,Y,W,V' ? [] : [list];
    const named = list.replace('W', 'W2');

    expect(lists(w).filter((l) => l !== 'X,Y,W,V')).toEqual([
      ...first,
      named,
      named.replace(',V', ''),
    ]);
    expect((await w.onDisk()).join()).toBe(named.replace(',V', ''));
    expect(w.disk.writesOf('project.json')).toBe(first.length + 2);
    // one after the other: the file of W is written before the file of V is taken away
    const at = (op: string, id: string) =>
      w.disk.log.findIndex((c) => c.op === op && c.path.endsWith(w.fileOf[id]!));

    expect(at('writeText', w.w)).toBeGreaterThan(-1);
    expect(at('remove', w.v)).toBeGreaterThan(at('writeText', w.w));
    free(w);
  });
});

describe('S-7: the notice of a failure is not taken off by the next operation', () => {
  it.each([
    ['the opening of Y', 'load'],
    ['the deletion of X', 'delete'],
  ] as const)('%s', async (name, kind) => {
    const w = await four();
    const gate =
      kind === 'load' ? w.stop('readText', w.fileOf[w.y]!) : w.stop('writeText', 'project.json');

    if (kind === 'load') {
      w.session.select(w.y);
    } else {
      void w.session.remove(w.x);
    }

    await arrive(gate, name);
    const renamed = w.session.rename(w.w, 'W2');

    gate.fail();
    await calm();
    expect((await renamed).ok).toBe(true);
    const kinds = w.seen.map((s) => s.notice?.kind ?? null);

    expect(new Set(kinds.slice(kinds.indexOf(kind)))).toEqual(new Set([kind]));
    expect(w.now().notice?.kind).toBe(kind);
    expect(await w.onDisk()).toEqual(['X', 'Y', 'W2', 'V']);
    expect(w.open()).toBe(w.x);
    free(w);
  });
});

describe('S-8: the way out goes last, the latest one counts', () => {
  interface Row {
    name: string;
    prepare?: (w: Four) => Promise<unknown> | void;
    /** The first call of the disk that is kept until everything is pressed. */
    gate: (w: Four) => ReturnType<Four['stop']>;
    acts: ((w: Four) => unknown)[];
    open: 'x' | 'y' | 'w' | 'v' | 'out';
    list: string;
    notice?: string;
  }
  const manifest = (w: Four) => w.stop('writeText', 'project.json');
  const readY = (w: Four) => w.stop('readText', w.fileOf[w.y]!);
  const writeX = (w: Four) => w.stop('writeText', w.fileOf[w.x]!);
  const failNext = (w: Four) => w.disk.failOn('writeText', 'project.json', 1);
  const name = (id: 'w' | 'v', to: string) => (w: Four) => w.session.rename(w[id], to);
  const remove = (id: 'x' | 'w' | 'v') => (w: Four) => w.session.remove(w[id]);
  const choose = (id: 'x' | 'y' | 'v') => (w: Four) => w.session.select(w[id]);
  const leave = (w: Four) => w.session.leave();
  const ROWS: Row[] = [
    {
      name: 'Y, the name W, V',
      gate: readY,
      acts: [choose('y'), name('w', 'W2'), choose('v')],
      open: 'v',
      list: 'X,Y,W2,V',
    },
    {
      name: 'Y, back to X',
      gate: readY,
      acts: [choose('y'), choose('x')],
      open: 'x',
      list: 'X,Y,W,V',
    },
    {
      name: 'W deleted, the name V, "to the projects"',
      gate: manifest,
      acts: [remove('w'), name('v', 'V2'), leave],
      open: 'out',
      list: 'X,Y,V2',
    },
    {
      name: 'Y is broken, the name W, V',
      prepare: (w) => spoil(w, w.y),
      gate: readY,
      acts: [choose('y'), name('w', 'W2'), choose('v')],
      open: 'v',
      list: 'X,Y,W2,V',
    },
    {
      name: 'Y, the name W refused, V deleted, "to the projects"',
      prepare: failNext,
      gate: readY,
      acts: [choose('y'), name('w', 'W2'), remove('v'), leave],
      open: 'y',
      list: 'X,Y,W',
      notice: 'rename',
    },
    {
      name: 'X deleted and refused, the name W, V',
      prepare: failNext,
      gate: manifest,
      acts: [remove('x'), name('w', 'W2'), choose('v')],
      open: 'x',
      list: 'X,Y,W2,V',
      notice: 'delete',
    },
    {
      name: 'Y, V deleted, the row of V',
      gate: readY,
      acts: [choose('y'), remove('v'), choose('v')],
      open: 'y',
      list: 'X,Y,W',
    },
    {
      name: 'X deleted, the row of X',
      gate: manifest,
      acts: [remove('x'), choose('x')],
      open: 'y',
      list: 'Y,W,V',
    },
    {
      name: '"to the projects" while X is written, Y',
      prepare: (w) => w.edit('N'),
      gate: writeX,
      acts: [leave, choose('y')],
      open: 'y',
      list: 'X,Y,W,V',
    },
    {
      name: '"to the projects" while X is written, X',
      prepare: (w) => w.edit('N'),
      gate: writeX,
      acts: [leave, choose('x')],
      open: 'x',
      list: 'X,Y,W,V',
    },
    {
      name: '"to the projects" twice while X is written',
      prepare: (w) => w.edit('N'),
      gate: writeX,
      acts: [leave, leave],
      open: 'out',
      list: 'X,Y,W,V',
    },
  ];

  it.each(ROWS)('$name', async (row) => {
    const w = await four();

    await row.prepare?.(w);
    const gate = row.gate(w);

    for (const act of row.acts) {
      void act(w);
    }

    await arrive(gate, 'the first call');
    expect(w.onLeave).not.toHaveBeenCalled();
    gate.release();
    await calm();
    expect((await w.onDisk()).join()).toBe(row.list);
    expect(w.names().join()).toBe(row.list);
    expect(w.onLeave).toHaveBeenCalledTimes(row.open === 'out' ? 1 : 0);

    if (row.open !== 'out') {
      expect(w.nameOf(w.open()!)).toBe(w.nameOf(w[row.open]));
    }

    expect(w.now().notice?.kind ?? null).toBe(row.notice ?? null);

    if (row.gate === writeX) {
      expect(await w.nodesOnDisk(w.x)).toContain('N');

      if (row.open === 'x') {
        expect(w.shown()).toContain('N');
      }
    }

    free(w);
  });

  /** V is not deleted and that is told; the name W is still being written. */
  async function refusedInQueue(before: (w: Four) => void = () => {}) {
    const w = await four();
    const first = manifest(w);

    void w.session.remove(w.v);
    await arrive(first, 'the deletion');
    before(w);
    void w.session.rename(w.w, 'W2');
    const second = manifest(w);

    first.fail();
    await arrive(second, 'the name');
    await calm();
    expect(w.now().notice?.kind).toBe('delete');

    return { w, second };
  }

  it('V not deleted and told, the name W is being written, Y', async () => {
    const { w, second } = await refusedInQueue();

    w.session.select(w.y);
    second.release();
    await calm();
    expect(w.open()).toBe(w.y);
    expect(await w.onDisk()).toEqual(['X', 'Y', 'W2', 'V']);
    free(w);
  });
  it('the same, "to the projects"', async () => {
    const { w, second } = await refusedInQueue();

    w.session.leave();
    second.release();
    await calm();
    expect(w.onLeave).toHaveBeenCalledTimes(1);
  });
  it('the same, Y was chosen before the refusal too: the click after it counts, twice is once', async () => {
    const { w, second } = await refusedInQueue((w) => w.session.select(w.y));

    w.session.select(w.y);
    w.session.select(w.y);
    second.release();
    await calm();
    expect(w.open()).toBe(w.y);
    expect(reads(w, w.y)).toBe(1);
    expect(await w.onDisk()).toEqual(['X', 'Y', 'W2', 'V']);
    free(w);
  });
  it('the press that chose Y came before the refusal: the click is off, the next one counts', async () => {
    const mouse = (type: 'mousedown' | 'mouseup') =>
      document.dispatchEvent(
        new MouseEvent(type, { bubbles: true, buttons: type === 'mousedown' ? 1 : 0 }),
      );
    const w = await four();
    const first = manifest(w);

    // the press on the row of Y takes the focus out of the field of W
    mouse('mousedown');
    void w.session.rename(w.w, 'W2');
    await arrive(first, 'the name of W');
    void w.session.rename(w.v, 'V2');
    const second = manifest(w);

    first.fail();
    await calm();
    mouse('mouseup');
    w.session.select(w.y);
    await arrive(second, 'the name of V');
    await calm();
    expect(w.now().notice?.kind).toBe('rename');
    mouse('mousedown');
    mouse('mouseup');
    w.session.select(w.y);
    second.release();
    await calm();
    expect(w.open()).toBe(w.y);
    expect(await w.onDisk()).toEqual(['X', 'Y', 'W', 'V2']);
    free(w);
  });
  it('two refusals in a row: Y waits for the click after the second one', async () => {
    const { w, second } = await refusedInQueue((w) => w.session.select(w.y));

    w.session.select(w.y);
    void w.session.rename(w.v, 'V2');
    const third = manifest(w);

    second.fail();
    await arrive(third, 'the name of V');
    await calm();
    expect(w.now().notice?.kind).toBe('rename');
    expect(w.open()).toBe(w.x);
    w.session.select(w.y);
    third.release();
    await calm();
    expect(w.open()).toBe(w.y);
    expect(reads(w, w.y)).toBe(1);
    expect(await w.onDisk()).toEqual(['X', 'Y', 'W', 'V2']);
    free(w);
  });
  it('control: two refusals, Y chosen before the second one only, nothing opens', async () => {
    const { w, second } = await refusedInQueue();

    w.session.select(w.y);
    second.fail();
    await calm();
    expect(w.open()).toBe(w.x);
    expect(reads(w, w.y)).toBe(0);
    free(w);
  });
  it('the same, "to the projects" was pressed before the refusal too', async () => {
    const { w, second } = await refusedInQueue((w) => w.session.leave());

    w.session.leave();
    second.release();
    await calm();
    expect(w.onLeave).toHaveBeenCalledTimes(1);
  });
  it('control: chosen before the refusal only, nothing opens', async () => {
    const { w, second } = await refusedInQueue((w) => w.session.select(w.y));

    second.release();
    await calm();
    expect(w.open()).toBe(w.x);
    expect(w.now().notice?.kind).toBe('delete');
    free(w);
  });

  describe('Y is chosen and deleted while X is being written', () => {
    /** Every notice that was ever shown, and how many questions there were. */
    const shownIn = (w: Four) => ({
      notices: w.seen.map((s) => s.notice?.kind ?? null).filter((k) => k !== null),
      questions: w.seen.filter(
        (s, i) => s.leaveQuestion !== null && (w.seen[i - 1]?.leaveQuestion ?? null) === null,
      ).length,
    });

    async function chosenAndDeleted() {
      const w = await four();

      w.edit('N');
      const sheet = w.stop('writeText', w.fileOf[w.x]!);

      w.session.select(w.y);
      await arrive(sheet, 'the write of X');
      const list = w.stop('writeText', 'project.json');
      const removed = w.session.remove(w.y);

      return { w, sheet, list, removed };
    }

    it.each([
      ['save', 'while Y is being deleted'],
      ['save', 'after Y is deleted'],
      ['discard', 'while Y is being deleted'],
      ['discard', 'after Y is deleted'],
    ] as const)('X refused, "%s" %s: passed over without a word', async (answer, when) => {
      const { w, sheet, list, removed } = await chosenAndDeleted();

      w.disk.failOn('writeText', w.fileOf[w.x]!);
      sheet.fail();
      await arrive(list, 'the deletion');
      await calm();
      expect(w.now().leaveQuestion?.name).toBe('X');
      w.disk.mend();

      if (when === 'after Y is deleted') {
        list.release();
        await calm();
        expect(await w.onDisk()).toEqual(['X', 'W', 'V']);
      }

      w.session.answerLeave(answer);
      list.release();
      await calm();
      expect((await removed).ok).toBe(true);
      expect(shownIn(w)).toEqual({ notices: [], questions: 1 });
      expect(w.open()).toBe(w.x);
      expect(w.shown()).toContain('N');
      // nobody left X, so its changes are not given up
      expect((await w.nodesOnDisk(w.x)).includes('N')).toBe(answer === 'save');
      expect(w.unsaved()).toBe(answer === 'discard');
      expect(await w.onDisk()).toEqual(['X', 'W', 'V']);
      free(w);
    });
    it('X written, no question: Y opens, is deleted, and the next one takes its place (G-13)', async () => {
      const { w, sheet, list, removed } = await chosenAndDeleted();

      sheet.release();
      await calm();
      list.release();
      await calm();
      expect((await removed).ok).toBe(true);
      expect(shownIn(w)).toEqual({ notices: [], questions: 0 });
      expect(await w.nodesOnDisk(w.x)).toContain('N');
      expect(await w.onDisk()).toEqual(['X', 'W', 'V']);
      expect(w.open()).toBe(w.w);
      free(w);
    });
  });
});

describe('S-9: X is not written and the question comes in the middle of the queue', () => {
  async function asked(then?: (w: Four) => void) {
    const w = await four();

    w.edit('N');
    const sheet = w.stop('writeText', w.fileOf[w.x]!);

    w.session.select(w.y);
    await arrive(sheet, 'the write of X');
    const list = w.stop('writeText', 'project.json');
    const renamed = w.session.rename(w.w, 'W2');

    then?.(w);
    w.disk.failOn('writeText', w.fileOf[w.x]!);
    sheet.fail();
    await arrive(list, 'the name');
    await calm();
    expect(w.now().leaveQuestion?.name).toBe('X');

    return { w, list, renamed };
  }

  it.each(['discard', 'save', 'cancel'] as const)(
    'Y, the name W; "%s" while it is written',
    async (answer) => {
      const { w, list, renamed } = await asked();

      if (answer === 'save') {
        w.disk.mend();
      }

      w.session.answerLeave(answer);
      expect(w.now().leaveQuestion).toBeNull();
      await calm();
      list.release();
      await calm();
      expect((await renamed).ok).toBe(true);
      expect(await w.onDisk()).toEqual(['X', 'Y', 'W2', 'V']);
      expect(w.open()).toBe(answer === 'cancel' ? w.x : w.y);
      expect((await w.nodesOnDisk(w.x)).includes('N')).toBe(answer === 'save');

      if (answer === 'cancel') {
        expect([w.shown().includes('N'), w.unsaved()]).toEqual([true, true]);
      } else {
        expect(reads(w, w.y)).toBe(1);
      }

      free(w);
    },
  );
  it.each(['v', 'out'] as const)('Y, the name W, then %s; "discard"', async (way) => {
    const { w, list } = await asked((w) =>
      way === 'v' ? w.session.select(w.v) : w.session.leave(),
    );

    list.release();
    await calm();
    expect(w.now().leaveQuestion?.name).toBe('X');
    w.session.answerLeave('discard');
    await calm();
    expect(reads(w, w.y)).toBe(0);

    if (way === 'v') {
      expect(w.open()).toBe(w.v);
    }

    expect(w.onLeave).toHaveBeenCalledTimes(way === 'out' ? 1 : 0);
    expect(await w.nodesOnDisk(w.x)).not.toContain('N');
    expect(await w.onDisk()).toEqual(['X', 'Y', 'W2', 'V']);
  });
});

describe('S-9: what follows "Cancel", and the ways out that were called off', () => {
  /** X is not written on the way to Y; `then` is done while it is written; W is being renamed under the question. */
  async function asked(then?: (w: Four) => void) {
    const w = await four();

    w.edit('N');
    const sheet = w.stop('writeText', w.fileOf[w.x]!);

    w.session.select(w.y);
    await arrive(sheet, 'the write of X');
    then?.(w);
    const list = w.stop('writeText', 'project.json');

    void w.session.rename(w.w, 'W2');
    w.disk.failOn('writeText', w.fileOf[w.x]!);
    sheet.fail();
    await arrive(list, 'the name');
    await calm();
    expect(w.now().leaveQuestion?.name).toBe('X');

    return { w, list };
  }

  it('"Cancel", then the same Y twice while the name is written: Y opens, read once', async () => {
    const { w, list } = await asked();

    w.session.answerLeave('cancel');
    w.disk.mend();
    w.session.select(w.y);
    w.session.select(w.y);
    list.release();
    await calm();
    expect(w.open()).toBe(w.y);
    expect(reads(w, w.y)).toBe(1);
    expect(await w.nodesOnDisk(w.x)).toContain('N');
    expect(await w.onDisk()).toEqual(['X', 'Y', 'W2', 'V']);
    free(w);
  });
  it('"Cancel", the same Y, X is refused again: asked again, and the answer goes to Y', async () => {
    const { w, list } = await asked();

    w.session.answerLeave('cancel');
    w.session.select(w.y);
    list.release();
    await calm();
    expect(w.now().leaveQuestion?.name).toBe('X');
    w.session.answerLeave('discard');
    await calm();
    expect(w.open()).toBe(w.y);
    expect(await w.nodesOnDisk(w.x)).not.toContain('N');
    free(w);
  });

  /** "To the projects" is pressed and called off by something begun, both while X is written. */
  const calledOff = (w: Four) => {
    w.session.leave();
    somethingBegun();
  };

  it.each([
    ['discard', 'under the write of the name'],
    ['save', 'under the write of the name'],
    ['discard', 'after it'],
    ['save', 'after it'],
  ] as const)(
    'Y, "to the projects" called off; "%s" %s: the answer goes to Y (FR-10)',
    async (answer, when) => {
      const { w, list } = await asked(calledOff);

      if (answer === 'save') {
        w.disk.mend();
      }

      if (when === 'after it') {
        list.release();
        await calm();
      }

      w.session.answerLeave(answer);
      list.release();
      await calm();
      expect(w.open()).toBe(w.y);
      expect(w.onLeave).not.toHaveBeenCalled();
      expect((await w.nodesOnDisk(w.x)).includes('N')).toBe(answer === 'save');
      expect(await w.onDisk()).toEqual(['X', 'Y', 'W2', 'V']);
      free(w);
    },
  );
  it('Y, V, "to the projects" called off: one way out is kept in mind, the answer goes to Y', async () => {
    const { w, list } = await asked((w) => {
      w.session.select(w.v);
      calledOff(w);
    });

    list.release();
    w.session.answerLeave('discard');
    await calm();
    expect(w.open()).toBe(w.y);
    expect(w.onLeave).not.toHaveBeenCalled();
    free(w);
  });
  it.each(['discard', 'save'] as const)(
    'both ways out are off, Y by the refused name; "%s": X stays and keeps its changes',
    async (answer) => {
      const { w, list } = await asked(calledOff);

      list.fail();
      await calm();
      expect(w.now().notice?.kind).toBe('rename');

      if (answer === 'save') {
        w.disk.mend();
      }

      w.session.answerLeave(answer);
      await calm();
      expect(w.onLeave).not.toHaveBeenCalled();
      expect(w.open()).toBe(w.x);
      expect(w.shown()).toContain('N');
      expect(w.unsaved()).toBe(answer === 'discard');
      expect((await w.nodesOnDisk(w.x)).includes('N')).toBe(answer === 'save');
      expect(w.now().notice?.kind).toBe('rename');
      free(w);
    },
  );
});

describe('S-15: nothing changes without a second action', () => {
  it.each(['whole', 'broken'] as const)('a double click on the row of a %s Y', async (kind) => {
    const w = await four();

    if (kind === 'broken') {
      await spoil(w, w.y);
    }

    w.session.select(w.y);
    w.session.select(w.y);
    await calm();
    expect(reads(w, w.y)).toBe(1);
    const kinds = w.seen.map((s) => s.notice?.kind ?? null).filter((k, i, all) => k !== all[i - 1]);

    expect(kinds).toEqual(kind === 'broken' ? [null, 'load'] : [null]);
    expect(w.open()).toBe(kind === 'broken' ? w.x : w.y);
    free(w);
  });
  it('a double click with a turn of the disk between the two', async () => {
    const w = await four();

    await spoil(w, w.y);
    const gate = w.stop('readText', w.fileOf[w.y]!);

    w.session.select(w.y);
    await arrive(gate, 'the read');
    w.session.select(w.y);
    gate.release();
    await calm();
    expect(reads(w, w.y)).toBe(1);
  });
});

describe('S-16: a creation, then a name, a deletion and Y', () => {
  it('all is done in order, the new one is in the list and Y is open', async () => {
    const w = await four();
    const gate = w.stop('writeText', 'project.json');
    const done = [w.session.create('Zulu'), w.session.rename(w.w, 'W2'), w.session.remove(w.v)];

    w.session.select(w.y);
    await arrive(gate, 'the creation');
    gate.release();
    await calm();
    expect((await Promise.all(done)).map((r) => r.ok)).toEqual([true, true, true]);
    expect(lists(w).slice(-3)).toEqual(['X,Y,W,V,Zulu', 'X,Y,W2,V,Zulu', 'X,Y,W2,Zulu']);
    expect(w.open()).toBe(w.y);
  });
});

describe('the window is closed in the middle of the queue', () => {
  it('it waits for all that is confirmed and for the write of X', async () => {
    const w = await four();

    w.edit('N');
    const gate = w.stop('writeText', w.fileOf[w.x]!);

    w.session.select(w.y);
    await arrive(gate, 'the write of X');
    void w.session.rename(w.w, 'W2');
    void w.session.remove(w.v);
    let closed = false;

    void w.session.unsavedWork.flush().then(() => (closed = true));
    await calm();
    expect(closed).toBe(false);
    gate.release();
    await calm();
    expect(closed).toBe(true);
    expect(await w.onDisk()).toEqual(['X', 'Y', 'W2']);
    expect(await w.nodesOnDisk(w.x)).toContain('N');
    free(w);
  });
  it('X refused: the question of the way out goes, the changes stay for the question of the window', async () => {
    const w = await four();

    w.edit('N');
    const gate = w.stop('writeText', w.fileOf[w.x]!);

    w.session.select(w.y);
    await arrive(gate, 'the write of X');
    void w.session.rename(w.w, 'W2');
    w.session.leave();
    let closed = false;

    void w.session.unsavedWork.flush().then(() => (closed = true));
    w.disk.failOn('writeText', w.fileOf[w.x]!);
    gate.fail();
    await calm();
    expect(closed).toBe(true);
    expect(w.now().leaveQuestion).toBeNull();
    expect(w.onLeave).not.toHaveBeenCalled();
    expect([w.open(), w.shown().includes('N'), w.session.unsavedWork.hasUnsavedChanges()]).toEqual([
      w.x,
      true,
      true,
    ]);
    expect(await w.onDisk()).toEqual(['X', 'Y', 'W2', 'V']);
  });
});
