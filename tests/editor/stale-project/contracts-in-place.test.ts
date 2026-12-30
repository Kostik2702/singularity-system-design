// @vitest-environment node
// SSD-798, stage A (tester), from SSD-855: S-31, S-33 and the first two rows of S-34 of the ticket, AC-26, and what the
// session holds for its own after a refusal (G-39, K-4). Another program acts right after a write of the contracts of X.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { X, Z, contractsOf, schemaOf, text } from '@tests/storage/stale-project/support';
import { XC, edited, until } from './stage';
import type { Stage } from './stage';

afterEach(() => vi.useRealTimers());

const OF_Z = text(contractsOf(Z.id, '/put there'));
const GONE = text(contractsOf('sch_gone', '/of/gone'));
const NEWER = text({ ...contractsOf('sch_gone'), formatVersion: 99 });
const lose = async (s: Stage) => {
  await s.dropEntry();

  if (await s.w.has(XC)) {
    await s.w.remove(XC);
  }
};

/** The entry of X is dropped, and `there` is what lies at the path of its contracts. */
const replace = (s: Stage, there: string) => async () => {
  await s.dropEntry();
  await s.w.put(XC, there);
};

const writes = (s: Stage, from = 0) => s.calls(from).filter((c) => c === `writeText ${XC}`).length;
const reads = (s: Stage, from: number) => s.calls(from).filter((c) => c === `readBytes ${XC}`);
const title = (s: Stage): string | undefined => {
  const phase = s.editor().contracts;

  return phase.kind === 'ready'
    ? (phase.doc.edges.e_1?.[0] as { title?: string } | undefined)?.title
    : undefined;
};

describe('F5 of SSD-789: the contracts are erased once, the entry with them', () => {
  it('one save puts the edit on the disk, and the project opened anew has it', async () => {
    const s = await edited();

    s.afterWrite(() => lose(s));
    s.retitle('edited');
    await s.save();
    expect(s.status()).toBe('saved');
    expect(await s.titleOnDisk()).toBe('edited');
    expect(await s.w.fileOf(X.id)).toBe(X.file);
    expect(await s.copies()).toEqual([]);
    const { project } = await s.w.open();

    expect(project.manifest.schemas.map((e) => e.id).sort()).toEqual([X.id, Z.id].sort());
  });
});

describe('S-31 the contracts are erased in the repeat too: refused, the edit stays, nothing goes on by itself', () => {
  it.each<[string, boolean]>([
    ['autosave', true],
    ['"Save"', false],
  ])('%s', async (_label, autosave) => {
    const s = await edited({ autosave });

    vi.useFakeTimers();
    const go = async () => {
      if (autosave) {
        await vi.advanceTimersByTimeAsync(1500);
      } else {
        const saving = s.save();

        await vi.advanceTimersByTimeAsync(100);
        await saving;
      }
    };

    s.afterWrite(() => lose(s), 1);
    s.afterWrite(() => lose(s), 2);
    s.retitle('edited');
    await go();
    expect(s.status()).toBe('error');
    expect(s.error()).toMatchObject({ code: 'io', path: s.w.path('project.json') });
    expect(s.open().persistence.hasSettledContracts()).toBe(false);
    expect(title(s)).toBe('edited');
    expect(await s.w.fileOf(X.id)).toBeUndefined();
    expect(writes(s)).toBe(2);
    expect(await s.copies()).toEqual([]);

    const quiet = s.st.log.length;

    await vi.advanceTimersByTimeAsync(3000);
    expect(s.calls(quiet)).toEqual([]);
    expect(s.status()).toBe('error');

    if (autosave) {
      s.retitle('edited once more');
    }

    await go();
    expect(s.status()).toBe('saved');
    expect(await s.w.fileOf(X.id)).toBe(X.file);
    expect(await s.titleOnDisk()).toBe(autosave ? 'edited once more' : 'edited');
  });
});

describe('S-33 the contracts of Z are not written over by the next save either', () => {
  it.each<[string, (s: Stage) => void, boolean, string]>([
    ['nothing is changed', () => {}, false, 'edited'],
    ['the field is edited once more', (s) => s.retitle('again'), false, 'again'],
    ['a node is moved', (s) => s.move(77), true, 'edited'],
  ])('%s', async (_label, then, entry, expected) => {
    const s = await edited();

    s.afterWrite(replace(s, OF_Z));
    s.retitle('edited');
    await s.save();
    expect(s.status()).toBe('error');
    expect(s.error()).toMatchObject({ code: 'schema_mismatch' });

    for (let i = 0; i < 2; i += 1) {
      then(s);
      await s.save();
      expect(s.status()).toBe('error');
      expect(s.error()).toMatchObject({ code: 'schema_mismatch' });
      expect(await s.w.get(XC)).toBe(OF_Z);
      expect(await s.copies()).toEqual([]);
      expect((await s.w.fileOf(X.id)) !== undefined).toBe(entry);

      if (entry) {
        expect((await s.nodeOnDisk()).x).toBe(77);
      }

      expect(title(s)).toBe(expected);
      expect(s.open().persistence.hasSettledContracts()).toBe(false);
    }

    await s.w.remove(XC);
    await s.save();
    expect(s.status()).toBe('saved');
    expect(await s.w.fileOf(X.id)).toBe(X.file);
    expect(await s.titleOnDisk()).toBe(expected);
  });
});

describe('S-34 a reversal under the same interference: no half that can be kept', () => {
  const FORWARD = { from: 'n_1', responsibility: 'A' };
  /** The pair a reversal leaves on the disk when nobody interferes. */
  const reversed = async () => {
    const s = await edited();

    s.reverse();
    await s.save();
    expect(s.status()).toBe('saved');
    const pair = (await s.pair())!;

    expect(pair.from).toBe('n_2');
    expect(pair.responsibility).not.toBe('A');

    return pair;
  };

  it.each<[string, (s: Stage) => void, string | null]>([
    [
      'the contracts are erased after every write',
      (s) => {
        s.afterWrite(() => lose(s), 1);
        s.afterWrite(() => lose(s), 2);
      },
      null,
    ],
    ['the file of the live Z is there', (s) => s.afterWrite(replace(s, OF_Z)), OF_Z],
  ])('%s', async (_label, meddle, there) => {
    const s = await edited();

    expect(await s.pair()).toEqual(FORWARD);
    const sheet = await s.w.get(X.file);

    meddle(s);
    s.reverse();
    await s.save();
    expect(s.status()).toBe('error');
    expect(await s.w.get(X.file)).toBe(sheet);
    expect((await s.w.has(XC)) ? await s.w.get(XC) : null).toBe(there);
    expect((await s.leave()).hasHalfSavedLink ?? false).toBe(false);
    s.session.answerLeave('cancel');
    await until(() => expect(s.question()).toBeNull());
    expect(s.onLeave).not.toHaveBeenCalled();

    if (there !== null) {
      await s.w.remove(XC);
    }

    await s.save();
    expect(s.status()).toBe('saved');
    expect(await s.pair()).toEqual(await reversed());
    expect(await s.w.fileOf(X.id)).toBe(X.file);
  });

  it('AC-26 the repeat wrote the contracts, project.json refused: a half, "Don’t save" is closed', async () => {
    const s = await edited();

    s.afterWrite(async () => {
      await lose(s);
      s.st.break('writeText', 'project.json');
    });
    s.reverse();
    await s.save();
    expect(s.status()).toBe('error');
    expect(writes(s)).toBe(2);
    const { responsibility } = await reversed();

    expect(await s.pair()).toEqual({ from: 'n_1', responsibility });
    expect((await s.leave()).hasHalfSavedLink).toBe(true);
    s.session.answerLeave('discard');
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(s.question()).not.toBeNull();
    expect(s.onLeave).not.toHaveBeenCalled();
    s.session.answerLeave('cancel');
    await until(() => expect(s.question()).toBeNull());

    s.st.mend();
    await s.save();
    expect(s.status()).toBe('saved');
    expect(await s.pair()).toEqual(await reversed());
    expect(await s.w.fileOf(X.id)).toBe(X.file);
  });
});

describe('after a refusal of a repeat nothing at the path is taken for its own, until a write passes', () => {
  /**
   * What refuses the repeat, and what then lies at the path. The last two say that X is gone, and one save passes with
   * the schema (SSD-798, FR-2); the refusal stands only when the file named here, the new place of X, cannot be written.
   */
  const REFUSALS: [string, (s: Stage) => () => Promise<unknown>, string?][] = [
    ['schema_mismatch', (s) => replace(s, OF_Z)],
    ['newer_version', (s) => replace(s, NEWER)],
    [
      'manifest_unreadable',
      (s) => async () => {
        await lose(s);
        // the read of the stamp passes: it is the one this runs before; the first one of the repeat does not
        s.st.before('readText', 'project.json', 1, async () =>
          s.st.break('readText', 'project.json'),
        );
      },
    ],
    [
      'io',
      (s) => async () => {
        await lose(s);
        s.st.break('writeText', XC);
      },
    ],
    [
      'schema_not_found',
      (s) => async () => {
        await lose(s);
        await s.w.remove(X.file);
      },
      X.file,
    ],
    [
      'contracts_path_conflict',
      (s) => async () => {
        await lose(s);
        // the repeat finds the place free; Y takes it before the stamp of the repeat
        s.st.before('readText', 'project.json', 2, async () => {
          await s.w.put(X.file, text(schemaOf('sch_y', 'x')));
          await s.w.edit((all) => [...all, { id: 'sch_y', file: X.file, name: 'x' }]);
        });
      },
      'schemas/x-2.json',
    ],
  ];
  const THERE: [string, string][] = [
    ['of the live Z', OF_Z],
    ['of a gone schema', GONE],
    ['of a newer version', NEWER],
  ];

  it.each(
    REFUSALS.flatMap(([code, act, place]) =>
      THERE.map(([l, there]) => [code, l, act, there, place] as const),
    ),
  )('%s, then a file %s: not a byte of it is lost', async (code, _l, act, there, place) => {
    const s = await edited();

    if (place !== undefined) {
      s.st.break('writeText', place);
    }

    s.afterWrite(act(s));
    s.retitle('edited');
    await s.save();
    expect(s.status()).toBe('error');

    if (place === undefined) {
      expect(s.error()).toMatchObject({ code });
    } else {
      // the schema could not be written, its reason is told, and nothing of X is on the disk
      expect(s.error()).toMatchObject({ code: 'io', path: s.w.path(place) });
      expect(await s.w.has(XC)).toBe(false);
      expect(await s.w.fileOf(X.id)).toBeUndefined();
    }

    s.st.mend();
    s.st.forget();
    // the other program goes on: X is whole again, and another file lies where its contracts were
    await s.w.put(X.file, text(schemaOf(X.id, X.name)));
    await s.w.edit((all) => [
      ...all.filter((e) => e.id !== X.id && e.id !== 'sch_y'),
      { id: X.id, file: X.file, name: X.name },
    ]);
    await s.w.put(XC, there);

    await s.save();

    if (there === GONE) {
      expect(s.status()).toBe('saved');
      const all = await s.copies();

      expect(await Promise.all(all.map((n) => s.w.get(`schemas/${n}`)))).toEqual([GONE]);
      expect(await s.titleOnDisk()).toBe('edited');
      // and now it is its own: the next write reads nothing and copies nothing
      const from = s.st.log.length;

      s.retitle('later');
      await s.save();
      expect(s.status()).toBe('saved');
      expect(reads(s, from)).toEqual([]);
      expect(await s.copies()).toEqual(all);
    } else {
      expect(s.status()).toBe('error');
      expect(await s.w.get(XC)).toBe(there);
      expect(await s.copies()).toEqual([]);
    }
  });

  it.each(REFUSALS.filter(([, , place]) => place !== undefined))(
    '%s of the repeat, X is gone: one save puts the schema and its contracts on the disk (S-40)',
    async (code, act, place) => {
      const s = await edited();

      s.afterWrite(act(s));
      s.retitle('edited');
      await s.save();
      expect(s.status()).toBe('saved');
      expect(await s.w.fileOf(X.id)).toBe(place);
      expect(JSON.parse(await s.w.get(place!)).id).toBe(X.id);
      expect(await s.titleOnDisk(place!.replace('.json', '.contracts.json'))).toBe('edited');
      expect(await s.copies()).toEqual([]);

      if (code === 'contracts_path_conflict') {
        expect(await s.w.get(X.file)).toBe(text(schemaOf('sch_y', 'x')));
        expect(await s.w.has(XC)).toBe(false);
      }

      await s.w.healthy();
    },
  );

  it('the refusals follow one another: the doubt holds through an ordinary one', async () => {
    const s = await edited();

    s.afterWrite(replace(s, OF_Z));
    s.retitle('edited');
    await s.save();
    await s.w.remove(XC);
    s.st.break('writeText', XC);
    await s.save();
    expect(s.error()).toMatchObject({ code: 'io', path: s.w.path(XC) });
    s.st.mend();
    await s.w.put(XC, OF_Z);
    await s.save();
    expect(s.error()).toMatchObject({ code: 'schema_mismatch' });
    expect(await s.w.get(XC)).toBe(OF_Z);
  });

  it.each<[string, (s: Stage) => unknown]>([
    ['the contracts cannot be written', (s) => s.st.break('writeText', XC)],
    ['project.json cannot be read', (s) => s.st.break('readText', 'project.json')],
    ['project.json cannot be written', (s) => s.st.break('writeText', 'project.json')],
    ['x.json cannot be read', (s) => s.st.break('readBytes', X.file)],
  ])(
    'an ordinary refusal leaves the base: %s, no read and no copy after it',
    async (_l, arrange) => {
      const s = await edited();

      arrange(s);
      s.retitle('edited');
      await s.save();
      expect(s.status()).toBe('error');
      s.st.mend();
      const from = s.st.log.length;

      await s.save();
      expect(s.status()).toBe('saved');
      expect(s.calls(from)).toEqual([
        'readText project.json',
        `readBytes ${X.file}`,
        `writeText ${XC}`,
        'readText project.json',
        'writeText project.json',
      ]);
      expect(await s.copies()).toEqual([]);
    },
  );

  it('the contracts became empty meanwhile: the file of Z stays, then the empty document lands', async () => {
    const s = await edited();

    s.dispatch({ type: 'removeContract', edgeId: 'e_1', contractId: 'c_1' });
    // the number of contracts changed too, so the sheet is written first
    s.st.before('writeText', XC, 1, () => {
      s.st.before('readText', 'project.json', 1, async () => void (await replace(s, OF_Z)()));
    });
    await s.save();
    expect(s.error()).toMatchObject({ code: 'schema_mismatch' });
    await s.save();
    expect(await s.w.get(XC)).toBe(OF_Z);
    await s.w.remove(XC);
    await s.save();
    expect(s.status()).toBe('saved');
    expect(JSON.parse(await s.w.get(XC))).toMatchObject({ schemaId: X.id, edges: {} });
  });

  it('project.json names another file for X by then: what lies there is read by the same rules', async () => {
    for (const [there, status] of [
      [OF_Z, 'error'],
      [GONE, 'saved'],
    ] as const) {
      const s = await edited();

      s.afterWrite(replace(s, OF_Z));
      s.retitle('edited');
      await s.save();
      expect(s.status()).toBe('error');
      await s.w.move(X.file, 'schemas/moved.json');
      await s.w.put('schemas/moved.contracts.json', there);
      await s.w.edit((all) => [...all, { id: X.id, file: 'schemas/moved.json', name: X.name }]);
      await s.save();
      expect(s.status()).toBe(status);
      const all = await s.copies();

      expect(await Promise.all(all.map((n) => s.w.get(`schemas/${n}`)))).toEqual(
        there === GONE ? [GONE] : [],
      );
      // the file left at the first path is of Z: nobody takes it away
      expect(await s.w.get(XC)).toBe(OF_Z);

      if (status === 'error') {
        expect(await s.w.get('schemas/moved.contracts.json')).toBe(OF_Z);
      } else {
        expect(await s.titleOnDisk('schemas/moved.contracts.json')).toBe('edited');
      }
    }
  });

  it('another schema is opened and X again: the contracts are what is on the disk, and the doubt is gone', async () => {
    const s = await edited();

    s.afterWrite(replace(s, OF_Z));
    s.retitle('edited');
    await s.save();
    s.move(5);
    await s.save(); // the entry is back with the sheet, the contracts are refused
    s.session.select(Z.id);
    await until(() => expect(s.question()).not.toBeNull());
    s.session.answerLeave('discard');
    await until(() => expect(s.open().schemaId).toBe(Z.id));
    s.session.select(X.id);
    await until(() => expect(s.open().schemaId).toBe(X.id));
    await s.open().contracts.enter();
    expect(s.editor().contracts).toMatchObject({ kind: 'blocked', block: { code: 'foreign' } });
    expect(await s.w.get(XC)).toBe(OF_Z);

    await s.w.put(XC, text(contractsOf(X.id, '/back')));
    await s.open().contracts.retry();
    expect(s.editor().contracts.kind).toBe('ready');
    const from = s.st.log.length;

    s.retitle('anew');
    await s.save();
    expect(s.status()).toBe('saved');
    expect(reads(s, from)).toEqual([]);
    expect(await s.titleOnDisk()).toBe('anew');
  });
});

describe('x.json is of another: the answer has no repeat, and the doubt is there too (K-4)', () => {
  it('put right with a foreign contracts file beside it: that file is not written over', async () => {
    const s = await edited();
    const sheet = await s.w.get(X.file);

    await s.w.put(X.file, text(schemaOf(Z.id, 'z')));
    s.retitle('edited');
    await s.save();
    expect(s.error()).toMatchObject({ code: 'schema_mismatch' });
    await s.w.put(X.file, sheet);
    await s.w.put(XC, OF_Z);
    await s.save();
    expect(s.error()).toMatchObject({ code: 'schema_mismatch' });
    expect(await s.w.get(XC)).toBe(OF_Z);
  });
});
