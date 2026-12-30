// @vitest-environment node
// SSD-893 (tester): scenarios S-1, S-3…S-7, S-9, S-10, S-13 and S-14 of the ticket, a session over a real folder. The
// open schema is X; `e1` is its edge, `e2` lies in the contracts file and not in the sheet.
import { execFileSync } from 'node:child_process';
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
  sheetOf,
  sweepRooms,
  until,
} from './orphan-room';
import type { Edges, Room } from './orphan-room';

afterEach(sweepRooms);

/** Entered with the lying edge read and `e1` edited, not saved yet. */
async function editedRoom(options: Parameters<typeof room>[0] = {}): Promise<Room> {
  const r = await room(options);

  await r.enter();
  expect(r.phase()).toBe('ready');
  r.title('mine');

  return r;
}

const OLD = latin(fileOf(BOTH));
/** Z is renamed in the window, so the window looks at project.json and learns that X is gone. */
const looksRound = async (r: Room) =>
  expect(await r.session.rename(Z.id, 'Z two')).toEqual({ ok: true });

describe('S-1: the first write lays a copy and shows the bar, the second does neither', () => {
  const GONE: Edges = { e1: [call('c1')], e9: [call('c9')] };
  const FROM: [string, () => Promise<Room>, Edges][] = [
    [
      'the branch of git that is open lacks e2, the contracts are in no commit',
      async () => {
        const r = await room({
          first: async ({ dir, put }) => {
            const git = (...args: string[]) =>
              execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
                cwd: dir,
                stdio: 'pipe',
                env: {
                  ...process.env,
                  GIT_CONFIG_GLOBAL: '/dev/null',
                  GIT_CONFIG_SYSTEM: '/dev/null',
                },
              }).toString();

            await put('.gitignore', '*.contracts.json\n');
            git('init', '-q', '-b', 'main');
            git('add', '-A');
            git('commit', '-qm', 'without e2');
            git('checkout', '-qb', 'feature');
            await put(X.file, sheetOf(['e1', 'e2']));
            git('commit', '-qam', 'e2');
            git('checkout', '-q', 'main');
            expect(git('status', '--porcelain')).toBe('');
          },
        });

        await r.enter();

        return r;
      },
      BOTH,
    ],
    [
      'e2 was added outside to both files while the window was open, before the view was entered',
      async () => {
        const r = await room({ file: { e1: [call('c1')] } });

        await r.w.put(X.file, sheetOf(['e1', 'e2']));
        await r.w.put(XC, fileOf(BOTH));
        await r.enter();

        return r;
      },
      BOTH,
    ],
    [
      'e2 was deleted in the application in the session before',
      async () => {
        const r = await room({ sheet: ['e1', 'e2'] });

        r.remove('e2');
        await r.save();
        expect(r.status()).toBe('saved');
        expect(await r.disk()).toBe(OLD);
        await r.restart();
        await r.enter();

        return r;
      },
      BOTH,
    ],
    [
      'e2 led to a note and was dropped when the schema was opened',
      async () => {
        const r = await room({ note: 'e2' });

        expect(r.editor().schema.edges.map((e) => e.id)).toEqual(['e1']);
        await r.enter();

        return r;
      },
      BOTH,
    ],
    [
      'between two entries the file was changed: another lying edge instead of e2',
      async () => {
        const r = await room();

        await r.enter();
        r.leave();
        await r.w.put(XC, fileOf(GONE));
        await r.enter();

        return r;
      },
      GONE,
    ],
    [
      'the first read was cancelled half-way by leaving the view',
      async () => {
        const r = await room();
        let go = () => {};
        const gate = new Promise<void>((resolve) => (go = resolve));

        r.calls.before('readText', XC, () => gate);
        const first = r.enter();

        await until(() => expect(r.onC()).toEqual([`readText ${XC}`]));
        r.leave();
        go();
        await first;
        expect(r.phase()).toBe('unloaded');
        await r.enter();

        return r;
      },
      BOTH,
    ],
    [
      'the file was damaged, was mended outside, "Try again"',
      async () => {
        const r = await room({ file: '{"formatVersion":1,' });

        await r.enter();
        expect(r.phase()).toBe('blocked');
        await r.w.put(XC, fileOf(BOTH));
        await r.open().contracts.retry();

        return r;
      },
      BOTH,
    ],
  ];

  it.each(FROM)('%s', async (_what, prepare, lay) => {
    const r = await prepare();

    expect(r.phase()).toBe('ready');
    const was = latin(fileOf(lay));

    expect(await r.disk()).toBe(was);
    r.title('mine');
    await r.save();
    expect(r.status()).toBe('saved');
    await keptOnce(r, was, { e1: ['mine'] });
    r.title('again');
    await r.save();
    expect(r.status()).toBe('saved');
    await keptOnce(r, was, { e1: ['again'] });
  });
});

describe('S-3: what lies on the disk at the moment of the write is copied', () => {
  it('the file was replaced, e2 is still in it: the copy is the new file', async () => {
    const r = await editedRoom();
    // a BOM, CRLF and a key the application does not know: the copy is bytes, not a document written anew
    const theirs = `\uFEFF${fileOf({ e1: [call('c1', 'theirs')], e2: [call('c2', 'new')] }, X.id, { 'x-team': 'ї' }).replaceAll('\n', '\r\n')}`;

    await r.w.put(XC, theirs);
    await r.save();
    await keptOnce(r, latin(theirs), { e1: ['mine'] });
  });
  it('the file was replaced, e2 is not in it any more: no copy, no bar', async () => {
    const r = await editedRoom();

    await r.w.put(XC, fileOf({ e1: [call('c1', 'theirs')] }));
    await r.save();
    expect(r.status()).toBe('saved');
    expect(await r.copies()).toEqual([]);
    expect(r.shown).toEqual([]);
    expect(await r.titles()).toEqual({ e1: ['mine'] });
  });
  it('project.json gave the schema another file name: the copy is of the file that is written', async () => {
    const r = await editedRoom();
    const C2 = 'schemas/moved.contracts.json';
    const theirs = fileOf({ ...BOTH, e2: [call('c2', 'in the new place')] });

    await r.w.move(X.file, 'schemas/moved.json');
    await r.w.remove(XC);
    await r.w.put(C2, theirs);
    await r.w.edit((all) =>
      all.map((e) => (e.id === X.id ? { ...e, file: 'schemas/moved.json' } : e)),
    );
    await r.save();
    expect(r.status()).toBe('saved');
    await keptOnce(r, latin(theirs), { e1: ['mine'] }, C2);
    expect((await r.copyNames())[0]).toMatch(/^schemas\/moved\.contracts\./);
    expect(await r.w.has(XC)).toBe(false);
  });
});

describe('S-4: the copy cannot be made - the file is whole', () => {
  it.each([
    ['the read of the contracts file', 'readBytes', XC],
    ['the list of the folder', 'list', 'schemas'],
    ['the write of the copy', 'writeBytes', BAK],
  ] as const)('%s fails', async (_what, op, file) => {
    const r = await editedRoom();

    r.calls.failNext(op, file);
    await r.save();
    expect(await r.disk()).toBe(OLD);
    expect(await r.copies()).toEqual([]);
    expect(r.status()).toBe('error');
    expect(r.error()).toBe('io');
    expect(r.open().persistence.hasUnsavedChanges()).toBe(true);
    expect(r.bars()).toEqual([]);
    await r.save();
    expect(r.status()).toBe('saved');
    await keptOnce(r, OLD, { e1: ['mine'] });
  });
});

describe('S-5: one loss is one copy and one bar', () => {
  const again = async (r: Room) => {
    r.title('again');
    await r.save();
    expect(r.status()).toBe('saved');
    await keptOnce(r, OLD, { e1: ['again'] });
  };

  it('the view was left and entered again in the middle of the write', async () => {
    const r = await editedRoom();
    let back: Promise<void> | undefined;

    r.calls.before('writeText', XC, () => {
      r.leave();
      back = r.enter();
    });
    await r.save();
    expect(back).toBeDefined();
    await back;
    await keptOnce(r, OLD, { e1: ['mine'] });
    await again(r);
  });
  it('the copy is there, the contracts failed: the bar waits for the write that passes', async () => {
    const r = await editedRoom();

    r.calls.failNext('writeText', XC);
    await r.save();
    expect(r.status()).toBe('error');
    expect(await r.copies()).toEqual([OLD]);
    expect(await r.disk()).toBe(OLD);
    expect(r.bars()).toEqual([]);
    await r.save();
    expect(r.status()).toBe('saved');
    await keptOnce(r, OLD, { e1: ['mine'] });
    await again(r);
  });
  it.each([
    ['the read of project.json before the mark', 'readText'],
    ['the write of project.json', 'writeText'],
  ] as const)(
    'the contracts are there, %s failed: the bar comes with the error',
    async (_w, op) => {
      const r = await editedRoom();

      r.calls.before('writeText', XC, () => r.calls.failNext(op, 'project.json'));
      await r.save();
      expect(r.status()).toBe('error');
      await keptOnce(r, OLD, { e1: ['mine'] });
      await r.save();
      expect(r.status()).toBe('saved');
      await keptOnce(r, OLD, { e1: ['mine'] });
      await again(r);
    },
  );
  it('autosave, another schema was chosen in the middle of the write: the bar is over that one', async () => {
    const r = await editedRoom({ autosave: true });

    r.calls.before('writeText', XC, () => r.session.select(Z.id));
    void r.open().persistence.save();
    await until(() => expect(r.open().schemaId).toBe(Z.id));
    expect(await r.copies()).toEqual([OLD]);
    await until(() => expect(r.bars()).toHaveLength(1));
    expect(r.notice()).toMatchObject({ kind: 'contractsAside', hasDropped: true });
    await keptOnce(r, OLD, { e1: ['mine'] });
    r.session.select(X.id);
    await until(() => expect(r.open().schemaId).toBe(X.id));
    await r.enter();
    await again(r);
  });
});

describe('S-6: a refusal and the return of the schema do not call the copy off', () => {
  it('the write was refused: another schema lay in the place of the sheet; it came back', async () => {
    const r = await editedRoom();
    const sheet = await r.w.get(X.file);

    await r.w.put(X.file, sheetOf(['e1'], 'sch_other'));
    await r.save();
    expect(r.status()).toBe('error');
    expect(r.error()).toBe('schema_mismatch');
    expect(await r.disk()).toBe(OLD);
    expect(await r.copies()).toEqual([]);
    await r.w.put(X.file, sheet);
    r.title('again');
    await r.save();
    expect(r.status()).toBe('saved');
    await keptOnce(r, OLD, { e1: ['again'] });
  });
  it('the sheet was gone and came back, "Save" left both files as they lay', async () => {
    const r = await room();

    await r.enter();
    const sheet = await r.w.get(X.file);

    await r.w.edit((all) => all.filter((e) => e.id !== X.id));
    await r.w.remove(X.file);
    await looksRound(r);
    await r.w.put(X.file, sheet);
    const from = r.calls.log.length;

    await r.save();
    expect(r.status()).toBe('saved');
    // the window looked at the file with e2 and left it
    expect(r.onC(from)).toContain(`readBytes ${XC}`);
    expect(await r.disk()).toBe(OLD);
    expect(await r.w.get(X.file)).toBe(sheet);
    expect(await r.copies()).toEqual([]);
    r.title('mine');
    await r.save();
    expect(r.status()).toBe('saved');
    await keptOnce(r, OLD, { e1: ['mine'] });
  });
  it('e2 came with the files that were brought back, "Save" left them as they lay', async () => {
    const r = await room({ file: { e1: [call('c1')] } });

    await r.enter();
    const sheet = await r.w.get(X.file);

    await r.w.edit((all) => all.filter((e) => e.id !== X.id));
    await r.w.remove(X.file);
    await r.w.remove(XC);
    await looksRound(r);
    await r.w.put(X.file, sheet);
    await r.w.put(XC, fileOf(BOTH));
    const from = r.calls.log.length;

    await r.save();
    expect(r.status()).toBe('saved');
    expect(r.onC(from)).toContain(`readBytes ${XC}`);
    expect(await r.disk()).toBe(OLD);
    expect(await r.copies()).toEqual([]);
    r.title('mine');
    await r.save();
    expect(r.status()).toBe('saved');
    await keptOnce(r, OLD, { e1: ['mine'] });
  });
});

describe('S-13: the copy was put back in its place while the window was open', () => {
  it.each([
    ['the view was not left', ['e1'], () => {}],
    [
      'the view was left and entered again',
      ['e1'],
      async (r: Room) => {
        r.leave();
        await r.enter();
      },
    ],
    [
      'another edge of this session with contracts was deleted between the edits',
      ['e1', 'e3'],
      (r: Room) => r.remove('e3'),
    ],
  ] as const)('%s', async (_what, sheet, more) => {
    const lay = sheet.length === 2 ? { ...BOTH, e3: [call('c3')] } : BOTH;
    const r = await editedRoom({ sheet, file: lay });

    await r.save();
    expect(await r.copies()).toEqual([latin(fileOf(lay))]);
    const [copy] = await r.copyNames();

    await r.w.move(copy!, XC);
    expect(await r.copies()).toEqual([]);
    await more(r);
    r.title('last');
    await r.save();
    expect(r.status()).toBe('saved');
    expect(await r.copies()).toEqual([latin(fileOf(lay))]);
    expect(r.bars()).toHaveLength(2);
    expect(r.notice()).toEqual({
      kind: 'contractsAside',
      path: r.w.path((await r.copyNames())[0]!),
      hasDropped: true,
    });
    expect((await r.titles()).e1).toEqual(['last']);
    expect(Object.keys(await r.titles())).not.toContain('e2');
  });
});

describe('S-14: an edge deleted in this session is not a lying one, though the file is read before the write', () => {
  const OWN: Edges = { e1: [call('c1')], e3: [call('c3')] };
  const quiet = async (r: Room, rel = XC) => {
    expect(r.status()).toBe('saved');
    expect(await r.copies()).toEqual([]);
    expect(r.bars()).toEqual([]);
    expect((await r.titles(rel)).e1).toEqual(['mine']);
  };

  it('the write before was refused, another schema lay in the place of the sheet', async () => {
    const r = await room({ sheet: ['e1', 'e3'], file: OWN });

    await r.enter();
    r.remove('e3');
    r.title('first');
    const sheet = await r.w.get(X.file);

    await r.w.put(X.file, sheetOf(['e1'], 'sch_other'));
    await r.save();
    expect(r.error()).toBe('schema_mismatch');
    await r.w.put(X.file, sheet);
    r.title('mine');
    const from = r.calls.log.length;

    await r.save();
    expect(r.onC(from)).toContain(`readBytes ${XC}`);
    await quiet(r);
  });
  it('the schema got another file name together with its contracts', async () => {
    const r = await room({ sheet: ['e1', 'e3'], file: OWN });

    await r.enter();
    r.remove('e3');
    await r.w.move(X.file, 'schemas/moved.json');
    await r.w.move(XC, 'schemas/moved.contracts.json');
    await r.w.edit((all) =>
      all.map((e) => (e.id === X.id ? { ...e, file: 'schemas/moved.json' } : e)),
    );
    r.title('mine');
    await r.save();
    expect(r.onC()).toContain('readBytes schemas/moved.contracts.json');
    await quiet(r, 'schemas/moved.contracts.json');
  });
});

describe('S-7: nothing to erase - no copy, no bar, no read more', () => {
  const READ = `readText ${XC}`;
  const WRITE = `writeText ${XC}`;
  const edit = async (r: Room, title: string) => {
    r.title(title);
    await r.save();
    expect(r.status()).toBe('saved');
    expect(await r.titles()).toMatchObject({ e1: [title] });
  };

  it.each<[string, Parameters<typeof room>[0], (r: Room) => Promise<void>, string[]]>([
    [
      'every edge of the file is in the sheet: two edits',
      { sheet: ['e1', 'e2'] },
      async (r) => {
        await r.enter();
        await edit(r, 'mine');
        await edit(r, 'again');
      },
      [READ, WRITE, WRITE],
    ],
    [
      'the list of the lying edge is empty',
      { file: { e1: [call('c1')], e2: [] } },
      async (r) => {
        await r.enter();
        await edit(r, 'mine');
      },
      [READ, WRITE],
    ],
    [
      'e2 is deleted before the view is entered',
      { sheet: ['e1', 'e2'] },
      async (r) => {
        r.remove('e2');
        await r.enter();
        await edit(r, 'mine');
      },
      [READ, WRITE],
    ],
    [
      'e2 is deleted after the view is entered',
      { sheet: ['e1', 'e2'] },
      async (r) => {
        await r.enter();
        r.remove('e2');
        await edit(r, 'mine');
      },
      [READ, WRITE],
    ],
    [
      'a lying edge, the contracts are only looked at and exported',
      {},
      async (r) => {
        await r.enter();
        r.leave();
        expect(await r.open().contracts.readForExport()).toMatchObject({ ok: true });
        await r.save();
        expect(await r.disk()).toBe(OLD);
      },
      [READ, READ],
    ],
  ])('%s', async (_what, options, act, journal) => {
    const r = await room(options);

    await act(r);
    expect(r.onC()).toEqual(journal);
    expect(await r.copies()).toEqual([]);
    expect(r.shown).toEqual([]);
  });
  it('a lying edge: the first write adds a read, a list and a copy, every one after it a read', async () => {
    const r = await room();

    await r.enter();
    await edit(r, 'one');
    await edit(r, 'two');
    await edit(r, 'three');
    const LOOK = `readBytes ${XC}`;

    expect(r.onC()).toEqual([
      READ,
      ...[LOOK, 'list schemas', `writeBytes ${BAK}`, WRITE],
      ...[LOOK, WRITE],
      ...[LOOK, WRITE],
    ]);
  });
});

describe('S-9: what lies in the place of the file is not of this schema - the write is refused', () => {
  it.each([
    [
      'contracts of X of a newer format',
      fileOf(BOTH, X.id, { formatVersion: 99 }),
      'newer_version',
    ],
    ['contracts of another schema of the project', fileOf(BOTH, Z.id), 'schema_mismatch'],
  ])('%s', async (_what, theirs, code) => {
    const r = await editedRoom();

    await r.w.put(XC, theirs);
    await r.save();
    expect(await r.disk()).toBe(latin(theirs));
    expect(await r.copies()).toEqual([]);
    expect(r.bars()).toEqual([]);
    expect(r.status()).toBe('error');
    expect(r.error()).toBe(code);
    expect(r.open().persistence.hasUnsavedChanges()).toBe(true);
    const phase = r.editor().contracts;

    expect(phase.kind === 'ready' && phase.doc.edges.e1).toMatchObject([{ title: 'mine' }]);
  });
});

describe('S-10: an edge is turned round while a lying edge is in the file', () => {
  const FULL = [
    `readBytes ${XC}`,
    `writeBytes ${BAK}`,
    `writeText ${XC}`,
    'writeText project.json',
    `writeText ${X.file}`,
    'writeText project.json',
  ];
  const halves = async (r: Room) => {
    const sheet = JSON.parse(await r.w.get(X.file)) as { edges: { from: { node: string } }[] };
    const doc = JSON.parse(await r.w.get(XC)) as { edges: { e1: { responsibility: object }[] } };

    return { from: sheet.edges[0]!.from.node, side: doc.edges.e1[0]!.responsibility };
  };

  const WAS = { from: 'n_1', side: { from: 'A' } };
  const TURNED = { from: 'n_2', side: { to: 'A' } };

  it.each<[string, ((r: Room) => void) | null, object, number, number]>([
    ['nothing', null, TURNED, 1, 1],
    ['the copy', (r) => r.calls.failNext('writeBytes', BAK), WAS, 0, 0],
    ['the contracts', (r) => r.calls.failNext('writeText', XC), WAS, 1, 0],
    [
      'project.json after the contracts',
      (r) => r.calls.before('writeText', XC, () => r.calls.failNext('writeText', 'project.json')),
      { ...WAS, side: TURNED.side },
      1,
      1,
    ],
    [
      'the sheet',
      (r) => r.calls.failNext('writeText', X.file),
      { ...WAS, side: TURNED.side },
      1,
      1,
    ],
  ])('fails: %s', async (_what, fail, after, copies, bars) => {
    const r = await room();

    await r.open().contracts.withContracts(() => r.dispatch({ type: 'reverseEdge', id: 'e1' }));
    const from = r.calls.log.length;

    fail?.(r);
    await r.save();
    expect(await halves(r)).toEqual(after);
    expect(await r.copies()).toEqual(Array(copies).fill(OLD));
    expect(r.bars()).toHaveLength(bars);
    expect(r.status()).toBe(fail === null ? 'saved' : 'error');

    if (fail === null) {
      expect(
        r.calls.log.slice(from).filter((c) => /^write/.test(c) || c === `readBytes ${XC}`),
      ).toEqual(FULL);
    }

    await r.save();
    expect(r.status()).toBe('saved');
    expect(await halves(r)).toEqual(TURNED);
    await keptOnce(r, OLD, { e1: ['c1'] });
  });
});
