// SSD-949 (tester), through the session: what is confirmed while anything runs waits its turn (S-6, S-7), the way out
// goes last and the latest one counts (S-8), the question in the middle of the queue (S-9), what stays as it was (S-15).
// The mouse, the keys and the window of the export: tests/e2e/save/turn.spec.ts.
import { describe, expect, it } from 'vitest';
import { somethingBegun } from '@/features/editor/screen/project-session';
import { arrive, calm, DIR, four, type Four } from './support';

function spoil(world: Four, id: string) {
  return world.disk.inner.writeText(`${DIR}/${world.fileOf[id]!}`, '{ broken');
}

/** Every list of names the project went through, in order. */
function lists(world: Four) {
  return world.seen
    .map((state) => state.project.manifest.schemas.map((entry) => entry.name).join())
    .filter((names, i, all) => names !== all[i - 1]);
}

function reads(world: Four, id: string) {
  return world.disk.log.filter(
    (call) => call.op === 'readText' && call.path.endsWith(world.fileOf[id]!),
  ).length;
}

/** Nothing runs, nothing is asked and no schema is on its way. */
function free(world: Four) {
  expect(world.now()).toMatchObject({ isBusy: false, leaveQuestion: null });
  expect(world.now().isSwitching ?? false).toBe(false);
}

describe('S-6: what is confirmed waits its turn and is done once', () => {
  const ROWS: [
    string,
    (world: Four) => { gate: { reached(): boolean; release(): void }; list: string },
  ][] = [
    [
      'Y is being opened',
      (world) => {
        const gate = world.stop('readText', world.fileOf[world.y]!);

        world.session.select(world.y);

        return { gate, list: 'X,Y,W,V' };
      },
    ],
    [
      'X is being deleted',
      (world) => {
        const gate = world.stop('writeText', 'project.json');

        void world.session.remove(world.x);

        return { gate, list: 'Y,W,V' };
      },
    ],
    [
      'another one is being deleted',
      (world) => {
        const gate = world.stop('writeText', 'project.json');

        void world.session.remove(world.y);

        return { gate, list: 'X,W,V' };
      },
    ],
    [
      'Y is being renamed',
      (world) => {
        const gate = world.stop('writeText', 'project.json');

        void world.session.rename(world.y, 'Y2');

        return { gate, list: 'X,Y2,W,V' };
      },
    ],
    [
      'Y is being opened and is broken',
      (world) => {
        void spoil(world, world.y);
        const gate = world.stop('readText', world.fileOf[world.y]!);

        world.session.select(world.y);

        return { gate, list: 'X,Y,W,V' };
      },
    ],
  ];

  it.each(ROWS)('%s', async (name, start) => {
    const world = await four();
    const { gate, list } = start(world);

    await arrive(gate as never, name);
    const renamed = world.session.rename(world.w, 'W2');
    const removed = world.session.remove(world.v);
    const again = world.session.remove(world.v);
    const late = world.session.rename(world.v, 'V2');

    await calm();
    expect(await world.onDisk(), 'nothing is done ahead').toEqual(['X', 'Y', 'W', 'V']);
    gate.release();
    await calm();
    expect([(await renamed).ok, (await removed).ok, (await again).ok]).toEqual([true, true, true]);
    const refused = await late;

    expect(refused.ok).toBe(false);
    expect(refused).not.toMatchObject({ error: null });
    expect(world.now().notice?.kind).toBe('rename');
    const first = list === 'X,Y,W,V' ? [] : [list];
    const named = list.replace('W', 'W2');

    expect(lists(world).filter((listed) => listed !== 'X,Y,W,V')).toEqual([
      ...first,
      named,
      named.replace(',V', ''),
    ]);
    expect((await world.onDisk()).join()).toBe(named.replace(',V', ''));
    expect(world.disk.writesOf('project.json')).toBe(first.length + 2);
    // one after the other: the file of W is written before the file of V is taken away
    const at = (op: string, id: string) =>
      world.disk.log.findIndex((call) => call.op === op && call.path.endsWith(world.fileOf[id]!));

    expect(at('writeText', world.w)).toBeGreaterThan(-1);
    expect(at('remove', world.v)).toBeGreaterThan(at('writeText', world.w));
    free(world);
  });
});

describe('S-7: the notice of a failure is not taken off by the next operation', () => {
  it.each([
    ['the opening of Y', 'load'],
    ['the deletion of X', 'delete'],
  ] as const)('%s', async (name, kind) => {
    const world = await four();
    const gate =
      kind === 'load'
        ? world.stop('readText', world.fileOf[world.y]!)
        : world.stop('writeText', 'project.json');

    if (kind === 'load') {
      world.session.select(world.y);
    } else {
      void world.session.remove(world.x);
    }

    await arrive(gate, name);
    const renamed = world.session.rename(world.w, 'W2');

    gate.fail();
    await calm();
    expect((await renamed).ok).toBe(true);
    const kinds = world.seen.map((state) => state.notice?.kind ?? null);

    expect(new Set(kinds.slice(kinds.indexOf(kind)))).toEqual(new Set([kind]));
    expect(world.now().notice?.kind).toBe(kind);
    expect(await world.onDisk()).toEqual(['X', 'Y', 'W2', 'V']);
    expect(world.open()).toBe(world.x);
    free(world);
  });
});

describe('S-8: the way out goes last, the latest one counts', () => {
  interface Row {
    name: string;
    prepare?: (world: Four) => Promise<unknown> | void;
    /** The first call of the disk that is kept until everything is pressed. */
    gate: (world: Four) => ReturnType<Four['stop']>;
    acts: ((world: Four) => unknown)[];
    open: 'x' | 'y' | 'w' | 'v' | 'out';
    list: string;
    notice?: string;
  }
  const manifest = (world: Four) => world.stop('writeText', 'project.json');
  const readY = (world: Four) => world.stop('readText', world.fileOf[world.y]!);
  const writeX = (world: Four) => world.stop('writeText', world.fileOf[world.x]!);
  const failNext = (world: Four) => world.disk.failOn('writeText', 'project.json', 1);
  const name = (id: 'w' | 'v', to: string) => (world: Four) => world.session.rename(world[id], to);
  const remove = (id: 'x' | 'w' | 'v') => (world: Four) => world.session.remove(world[id]);
  const choose = (id: 'x' | 'y' | 'v') => (world: Four) => world.session.select(world[id]);
  const leave = (world: Four) => world.session.leave();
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
      prepare: (world) => spoil(world, world.y),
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
      prepare: (world) => world.edit('N'),
      gate: writeX,
      acts: [leave, choose('y')],
      open: 'y',
      list: 'X,Y,W,V',
    },
    {
      name: '"to the projects" while X is written, X',
      prepare: (world) => world.edit('N'),
      gate: writeX,
      acts: [leave, choose('x')],
      open: 'x',
      list: 'X,Y,W,V',
    },
    {
      name: '"to the projects" twice while X is written',
      prepare: (world) => world.edit('N'),
      gate: writeX,
      acts: [leave, leave],
      open: 'out',
      list: 'X,Y,W,V',
    },
  ];

  it.each(ROWS)('$name', async (row) => {
    const world = await four();

    await row.prepare?.(world);
    const gate = row.gate(world);

    for (const act of row.acts) {
      void act(world);
    }

    await arrive(gate, 'the first call');
    expect(world.onLeave).not.toHaveBeenCalled();
    gate.release();
    await calm();
    expect((await world.onDisk()).join()).toBe(row.list);
    expect(world.names().join()).toBe(row.list);
    expect(world.onLeave).toHaveBeenCalledTimes(row.open === 'out' ? 1 : 0);

    if (row.open !== 'out') {
      expect(world.nameOf(world.open()!)).toBe(world.nameOf(world[row.open]));
    }

    expect(world.now().notice?.kind ?? null).toBe(row.notice ?? null);

    if (row.gate === writeX) {
      expect(await world.nodesOnDisk(world.x)).toContain('N');

      if (row.open === 'x') {
        expect(world.shown()).toContain('N');
      }
    }

    free(world);
  });

  /** V is not deleted and that is told; the name W is still being written. */
  async function refusedInQueue(before: (world: Four) => void = () => {}) {
    const world = await four();
    const first = manifest(world);

    void world.session.remove(world.v);
    await arrive(first, 'the deletion');
    before(world);
    void world.session.rename(world.w, 'W2');
    const second = manifest(world);

    first.fail();
    await arrive(second, 'the name');
    await calm();
    expect(world.now().notice?.kind).toBe('delete');

    return { w: world, second };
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
    const { w, second } = await refusedInQueue((world) => world.session.select(world.y));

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
    const world = await four();
    const first = manifest(world);

    // the press on the row of Y takes the focus out of the field of W
    mouse('mousedown');
    void world.session.rename(world.w, 'W2');
    await arrive(first, 'the name of W');
    void world.session.rename(world.v, 'V2');
    const second = manifest(world);

    first.fail();
    await calm();
    mouse('mouseup');
    world.session.select(world.y);
    await arrive(second, 'the name of V');
    await calm();
    expect(world.now().notice?.kind).toBe('rename');
    mouse('mousedown');
    mouse('mouseup');
    world.session.select(world.y);
    second.release();
    await calm();
    expect(world.open()).toBe(world.y);
    expect(await world.onDisk()).toEqual(['X', 'Y', 'W', 'V2']);
    free(world);
  });
  it('two refusals in a row: Y waits for the click after the second one', async () => {
    const { w, second } = await refusedInQueue((world) => world.session.select(world.y));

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
    const { w, second } = await refusedInQueue((world) => world.session.leave());

    w.session.leave();
    second.release();
    await calm();
    expect(w.onLeave).toHaveBeenCalledTimes(1);
  });
  it('control: chosen before the refusal only, nothing opens', async () => {
    const { w, second } = await refusedInQueue((world) => world.session.select(world.y));

    second.release();
    await calm();
    expect(w.open()).toBe(w.x);
    expect(w.now().notice?.kind).toBe('delete');
    free(w);
  });

  describe('Y is chosen and deleted while X is being written', () => {
    /** Every notice that was ever shown, and how many questions there were. */
    const shownIn = (world: Four) => ({
      notices: world.seen
        .map((state) => state.notice?.kind ?? null)
        .filter((kind) => kind !== null),
      questions: world.seen.filter(
        (state, i) =>
          state.leaveQuestion !== null && (world.seen[i - 1]?.leaveQuestion ?? null) === null,
      ).length,
    });

    async function chosenAndDeleted() {
      const world = await four();

      world.edit('N');
      const sheet = world.stop('writeText', world.fileOf[world.x]!);

      world.session.select(world.y);
      await arrive(sheet, 'the write of X');
      const list = world.stop('writeText', 'project.json');
      const removed = world.session.remove(world.y);

      return { w: world, sheet, list, removed };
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
  async function asked(then?: (world: Four) => void) {
    const world = await four();

    world.edit('N');
    const sheet = world.stop('writeText', world.fileOf[world.x]!);

    world.session.select(world.y);
    await arrive(sheet, 'the write of X');
    const list = world.stop('writeText', 'project.json');
    const renamed = world.session.rename(world.w, 'W2');

    then?.(world);
    world.disk.failOn('writeText', world.fileOf[world.x]!);
    sheet.fail();
    await arrive(list, 'the name');
    await calm();
    expect(world.now().leaveQuestion?.name).toBe('X');

    return { w: world, list, renamed };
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
    const { w, list } = await asked((world) =>
      way === 'v' ? world.session.select(world.v) : world.session.leave(),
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
  async function asked(then?: (world: Four) => void) {
    const world = await four();

    world.edit('N');
    const sheet = world.stop('writeText', world.fileOf[world.x]!);

    world.session.select(world.y);
    await arrive(sheet, 'the write of X');
    then?.(world);
    const list = world.stop('writeText', 'project.json');

    void world.session.rename(world.w, 'W2');
    world.disk.failOn('writeText', world.fileOf[world.x]!);
    sheet.fail();
    await arrive(list, 'the name');
    await calm();
    expect(world.now().leaveQuestion?.name).toBe('X');

    return { w: world, list };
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
  const calledOff = (world: Four) => {
    world.session.leave();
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
    const { w, list } = await asked((world) => {
      world.session.select(world.v);
      calledOff(world);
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
    const world = await four();

    if (kind === 'broken') {
      await spoil(world, world.y);
    }

    world.session.select(world.y);
    world.session.select(world.y);
    await calm();
    expect(reads(world, world.y)).toBe(1);
    const kinds = world.seen
      .map((state) => state.notice?.kind ?? null)
      .filter((noticeKind, i, all) => noticeKind !== all[i - 1]);

    expect(kinds).toEqual(kind === 'broken' ? [null, 'load'] : [null]);
    expect(world.open()).toBe(kind === 'broken' ? world.x : world.y);
    free(world);
  });
  it('a double click with a turn of the disk between the two', async () => {
    const world = await four();

    await spoil(world, world.y);
    const gate = world.stop('readText', world.fileOf[world.y]!);

    world.session.select(world.y);
    await arrive(gate, 'the read');
    world.session.select(world.y);
    gate.release();
    await calm();
    expect(reads(world, world.y)).toBe(1);
  });
});

describe('S-16: a creation, then a name, a deletion and Y', () => {
  it('all is done in order, the new one is in the list and Y is open', async () => {
    const world = await four();
    const gate = world.stop('writeText', 'project.json');
    const done = [
      world.session.create('Zulu'),
      world.session.rename(world.w, 'W2'),
      world.session.remove(world.v),
    ];

    world.session.select(world.y);
    await arrive(gate, 'the creation');
    gate.release();
    await calm();
    expect((await Promise.all(done)).map((result) => result.ok)).toEqual([true, true, true]);
    expect(lists(world).slice(-3)).toEqual(['X,Y,W,V,Zulu', 'X,Y,W2,V,Zulu', 'X,Y,W2,Zulu']);
    expect(world.open()).toBe(world.y);
  });
});

describe('the window is closed in the middle of the queue', () => {
  it('it waits for all that is confirmed and for the write of X', async () => {
    const world = await four();

    world.edit('N');
    const gate = world.stop('writeText', world.fileOf[world.x]!);

    world.session.select(world.y);
    await arrive(gate, 'the write of X');
    void world.session.rename(world.w, 'W2');
    void world.session.remove(world.v);
    let closed = false;

    void world.session.unsavedWork.flush().then(() => {
      closed = true;
    });
    await calm();
    expect(closed).toBe(false);
    gate.release();
    await calm();
    expect(closed).toBe(true);
    expect(await world.onDisk()).toEqual(['X', 'Y', 'W2']);
    expect(await world.nodesOnDisk(world.x)).toContain('N');
    free(world);
  });
  it('X refused: the question of the way out goes, the changes stay for the question of the window', async () => {
    const world = await four();

    world.edit('N');
    const gate = world.stop('writeText', world.fileOf[world.x]!);

    world.session.select(world.y);
    await arrive(gate, 'the write of X');
    void world.session.rename(world.w, 'W2');
    world.session.leave();
    let closed = false;

    void world.session.unsavedWork.flush().then(() => {
      closed = true;
    });
    world.disk.failOn('writeText', world.fileOf[world.x]!);
    gate.fail();
    await calm();
    expect(closed).toBe(true);
    expect(world.now().leaveQuestion).toBeNull();
    expect(world.onLeave).not.toHaveBeenCalled();
    expect([
      world.open(),
      world.shown().includes('N'),
      world.session.unsavedWork.hasUnsavedChanges(),
    ]).toEqual([world.x, true, true]);
    expect(await world.onDisk()).toEqual(['X', 'Y', 'W2', 'V']);
  });
});
