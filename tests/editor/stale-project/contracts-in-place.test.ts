// @vitest-environment node
// Another program acts right after a write of the contracts of X: what is refused, and what the session holds
// for its own after a refusal.
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  SCHEMA_X,
  SCHEMA_Z,
  contractsOf,
  schemaOf,
  toJsonText,
} from '@tests/storage/stale-project/support';
import { CONTRACTS_PATH_X, edited, waitUntil } from './stage';
import type { Stage } from './stage';

afterEach(() => vi.useRealTimers());

const OF_SCHEMA_Z = toJsonText(contractsOf(SCHEMA_Z.id, '/put there'));
const GONE = toJsonText(contractsOf('sch_gone', '/of/gone'));
const NEWER = toJsonText({ ...contractsOf('sch_gone'), formatVersion: 99 });

async function lose(stage: Stage) {
  await stage.dropEntry();

  const isThere = await stage.world.has(CONTRACTS_PATH_X);

  if (isThere) {
    await stage.world.remove(CONTRACTS_PATH_X);
  }
}

/** The entry of X is dropped, and `there` is what lies at the path of its contracts. */
function replace(stage: Stage, there: string) {
  return async () => {
    await stage.dropEntry();
    await stage.world.put(CONTRACTS_PATH_X, there);
  };
}

function writes(stage: Stage, from = 0) {
  return stage.calls(from).filter((call) => call === `writeText ${CONTRACTS_PATH_X}`).length;
}

function reads(stage: Stage, from: number) {
  return stage.calls(from).filter((call) => call === `readBytes ${CONTRACTS_PATH_X}`);
}

function title(stage: Stage): string | undefined {
  const phase = stage.editor().contracts;

  return phase.kind === 'ready'
    ? (phase.doc.edges.e_1?.[0] as { title?: string } | undefined)?.title
    : undefined;
}

describe('the contracts are erased once, the entry with them', () => {
  it('one save puts the edit on the disk, and the project opened anew has it', async () => {
    const stage = await edited();

    stage.afterWrite(() => lose(stage));
    stage.retitle('edited');
    await stage.save();
    expect(stage.status()).toBe('saved');
    expect(await stage.titleOnDisk()).toBe('edited');
    expect(await stage.world.fileOf(SCHEMA_X.id)).toBe(SCHEMA_X.file);
    expect(await stage.copies()).toEqual([]);
    const { project } = await stage.world.open();

    expect(project.manifest.schemas.map((entry) => entry.id).sort()).toEqual(
      [SCHEMA_X.id, SCHEMA_Z.id].sort(),
    );
  });
});

async function expectEditKept(stage: Stage) {
  expect(stage.status()).toBe('error');
  expect(stage.error()).toMatchObject({ code: 'io', path: stage.world.path('project.json') });
  expect(stage.open().persistence.hasSettledContracts()).toBe(false);
  expect(title(stage)).toBe('edited');
  expect(await stage.world.fileOf(SCHEMA_X.id)).toBeUndefined();
  expect(writes(stage)).toBe(2);
  expect(await stage.copies()).toEqual([]);
}

describe('the contracts are erased in the repeat too: refused, the edit stays, nothing goes on by itself', () => {
  it.each<[string, boolean]>([
    ['autosave', true],
    ['"Save"', false],
  ])('%s', async (_label, autosave) => {
    const stage = await edited({ autosave });

    vi.useFakeTimers();
    const go = async () => {
      if (autosave) {
        await vi.advanceTimersByTimeAsync(1500);
      } else {
        const saving = stage.save();

        await vi.advanceTimersByTimeAsync(100);
        await saving;
      }
    };

    stage.afterWrite(() => lose(stage), 1);
    stage.afterWrite(() => lose(stage), 2);
    stage.retitle('edited');
    await go();
    await expectEditKept(stage);

    const quiet = stage.storage.log.length;

    await vi.advanceTimersByTimeAsync(3000);
    expect(stage.calls(quiet)).toEqual([]);
    expect(stage.status()).toBe('error');

    if (autosave) {
      stage.retitle('edited once more');
    }

    await go();
    expect(stage.status()).toBe('saved');
    expect(await stage.world.fileOf(SCHEMA_X.id)).toBe(SCHEMA_X.file);
    expect(await stage.titleOnDisk()).toBe(autosave ? 'edited once more' : 'edited');
  });
});

async function expectStillRefused(stage: Stage) {
  expect(stage.status()).toBe('error');
  expect(stage.error()).toMatchObject({ code: 'schema_mismatch' });
  expect(await stage.world.get(CONTRACTS_PATH_X)).toBe(OF_SCHEMA_Z);
  expect(await stage.copies()).toEqual([]);
}

describe('the contracts of Z are not written over by the next save either', () => {
  const NEXT_STEPS: [string, (stage: Stage) => void, boolean, string][] = [
    ['nothing is changed', () => {}, false, 'edited'],
    ['the field is edited once more', (stage) => stage.retitle('again'), false, 'again'],
    ['a node is moved', (stage) => stage.move(77), true, 'edited'],
  ];

  it.each(
    NEXT_STEPS.map(
      ([label, then, hasEntry, expected]) => [label, { then, hasEntry, expected }] as const,
    ),
  )('%s', async (_label, { then, hasEntry, expected }) => {
    const stage = await edited();

    stage.afterWrite(replace(stage, OF_SCHEMA_Z));
    stage.retitle('edited');
    await stage.save();
    expect(stage.status()).toBe('error');
    expect(stage.error()).toMatchObject({ code: 'schema_mismatch' });

    for (let i = 0; i < 2; i += 1) {
      then(stage);
      await stage.save();
      await expectStillRefused(stage);
      const file = await stage.world.fileOf(SCHEMA_X.id);

      expect(file !== undefined).toBe(hasEntry);

      if (hasEntry) {
        expect((await stage.nodeOnDisk()).x).toBe(77);
      }

      expect(title(stage)).toBe(expected);
      expect(stage.open().persistence.hasSettledContracts()).toBe(false);
    }

    await stage.world.remove(CONTRACTS_PATH_X);
    await stage.save();
    expect(stage.status()).toBe('saved');
    expect(await stage.world.fileOf(SCHEMA_X.id)).toBe(SCHEMA_X.file);
    expect(await stage.titleOnDisk()).toBe(expected);
  });
});

describe('a reversal under the same interference: no half that can be kept', () => {
  const FORWARD = { from: 'n_1', responsibility: 'A' };
  /** The pair a reversal leaves on the disk when nobody interferes. */
  const reversed = async () => {
    const stage = await edited();

    stage.reverse();
    await stage.save();
    expect(stage.status()).toBe('saved');
    const pair = (await stage.pair())!;

    expect(pair.from).toBe('n_2');
    expect(pair.responsibility).not.toBe('A');

    return pair;
  };

  it.each<[string, (stage: Stage) => void, string | null]>([
    [
      'the contracts are erased after every write',
      (stage) => {
        stage.afterWrite(() => lose(stage), 1);
        stage.afterWrite(() => lose(stage), 2);
      },
      null,
    ],
    [
      'the file of the live Z is there',
      (stage) => stage.afterWrite(replace(stage, OF_SCHEMA_Z)),
      OF_SCHEMA_Z,
    ],
  ])('%s', async (_label, meddle, there) => {
    const stage = await edited();

    expect(await stage.pair()).toEqual(FORWARD);
    const sheet = await stage.world.get(SCHEMA_X.file);

    meddle(stage);
    stage.reverse();
    await stage.save();
    expect(stage.status()).toBe('error');
    expect(await stage.world.get(SCHEMA_X.file)).toBe(sheet);
    const isThere = await stage.world.has(CONTRACTS_PATH_X);
    const lies = isThere ? await stage.world.get(CONTRACTS_PATH_X) : null;

    expect(lies).toBe(there);
    expect((await stage.leave()).hasHalfSavedLink ?? false).toBe(false);
    stage.session.answerLeave('cancel');
    await waitUntil(() => expect(stage.question()).toBeNull());
    expect(stage.onLeave).not.toHaveBeenCalled();

    if (there !== null) {
      await stage.world.remove(CONTRACTS_PATH_X);
    }

    await stage.save();
    expect(stage.status()).toBe('saved');
    expect(await stage.pair()).toEqual(await reversed());
    expect(await stage.world.fileOf(SCHEMA_X.id)).toBe(SCHEMA_X.file);
  });

  it('the repeat wrote the contracts, project.json refused: a half, "Don’t save" is closed', async () => {
    const stage = await edited();

    stage.afterWrite(async () => {
      await lose(stage);
      stage.storage.break('writeText', 'project.json');
    });

    stage.reverse();
    await stage.save();
    expect(stage.status()).toBe('error');
    expect(writes(stage)).toBe(2);
    const { responsibility } = await reversed();

    expect(await stage.pair()).toEqual({ from: 'n_1', responsibility });
    expect((await stage.leave()).hasHalfSavedLink).toBe(true);
    stage.session.answerLeave('discard');
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(stage.question()).not.toBeNull();
    expect(stage.onLeave).not.toHaveBeenCalled();
    stage.session.answerLeave('cancel');
    await waitUntil(() => expect(stage.question()).toBeNull());

    stage.storage.mend();
    await stage.save();
    expect(stage.status()).toBe('saved');
    expect(await stage.pair()).toEqual(await reversed());
    expect(await stage.world.fileOf(SCHEMA_X.id)).toBe(SCHEMA_X.file);
  });
});

async function expectRefusal(stage: Stage, { code, place }: { code: string; place?: string }) {
  if (place === undefined) {
    expect(stage.error()).toMatchObject({ code });

    return;
  }

  // The schema could not be written, its reason is told, and nothing of X is on the disk
  expect(stage.error()).toMatchObject({ code: 'io', path: stage.world.path(place) });
  expect(await stage.world.has(CONTRACTS_PATH_X)).toBe(false);
  expect(await stage.world.fileOf(SCHEMA_X.id)).toBeUndefined();
}

/** The other program goes on: X is whole again, and another file lies where its contracts were. */
async function comeBackBeside(stage: Stage, there: string) {
  await stage.world.put(SCHEMA_X.file, toJsonText(schemaOf(SCHEMA_X.id, SCHEMA_X.name)));
  await stage.world.edit((all) => [
    ...all.filter((entry) => entry.id !== SCHEMA_X.id && entry.id !== 'sch_y'),
    { id: SCHEMA_X.id, file: SCHEMA_X.file, name: SCHEMA_X.name },
  ]);
  await stage.world.put(CONTRACTS_PATH_X, there);
}

async function expectOwnAgain(stage: Stage) {
  expect(stage.status()).toBe('saved');
  const all = await stage.copies();

  expect(await Promise.all(all.map((name) => stage.world.get(`schemas/${name}`)))).toEqual([GONE]);
  expect(await stage.titleOnDisk()).toBe('edited');
  // And now it is its own: the next write reads nothing and copies nothing
  const from = stage.storage.log.length;

  stage.retitle('later');
  await stage.save();
  expect(stage.status()).toBe('saved');
  expect(reads(stage, from)).toEqual([]);
  expect(await stage.copies()).toEqual(all);
}

async function expectRefusedOver(stage: Stage, there: string) {
  expect(stage.status()).toBe('error');
  expect(await stage.world.get(CONTRACTS_PATH_X)).toBe(there);
  expect(await stage.copies()).toEqual([]);
}

describe('after a refusal of a repeat nothing at the path is taken for its own, until a write passes', () => {
  /**
   * What refuses the repeat, and what then lies at the path. The last two say that X is gone, and one save passes with
   * the schema; the refusal stands only when the file named here, the new place of X, cannot be written.
   */
  const REFUSALS: [string, (stage: Stage) => () => Promise<unknown>, string?][] = [
    ['schema_mismatch', (stage) => replace(stage, OF_SCHEMA_Z)],
    ['newer_version', (stage) => replace(stage, NEWER)],
    [
      'manifest_unreadable',
      (stage) => async () => {
        await lose(stage);
        // The read of the stamp passes: it is the one this runs before; the first one of the repeat does not
        stage.storage.before({ op: 'readText', ends: 'project.json', nth: 1 }, async () =>
          stage.storage.break('readText', 'project.json'),
        );
      },
    ],
    [
      'io',
      (stage) => async () => {
        await lose(stage);
        stage.storage.break('writeText', CONTRACTS_PATH_X);
      },
    ],
    [
      'schema_not_found',
      (stage) => async () => {
        await lose(stage);
        await stage.world.remove(SCHEMA_X.file);
      },
      SCHEMA_X.file,
    ],
    [
      'contracts_path_conflict',
      (stage) => async () => {
        await lose(stage);

        // The repeat finds the place free; Y takes it before the stamp of the repeat
        stage.storage.before({ op: 'readText', ends: 'project.json', nth: 2 }, async () => {
          await stage.world.put(SCHEMA_X.file, toJsonText(schemaOf('sch_y', 'x')));
          await stage.world.edit((all) => [
            ...all,
            { id: 'sch_y', file: SCHEMA_X.file, name: 'x' },
          ]);
        });
      },
      'schemas/x-2.json',
    ],
  ];
  const THERE: [string, string][] = [
    ['of the live Z', OF_SCHEMA_Z],
    ['of a gone schema', GONE],
    ['of a newer version', NEWER],
  ];

  it.each(
    REFUSALS.flatMap(([code, act, place]) =>
      THERE.map(
        ([label, there]) =>
          [
            `${code}, then a file ${label}: not a byte of it is lost`,
            { code, act, there, place },
          ] as const,
      ),
    ),
  )('%s', async (_name, { code, act, there, place }) => {
    const stage = await edited();

    if (place !== undefined) {
      stage.storage.break('writeText', place);
    }

    stage.afterWrite(act(stage));
    stage.retitle('edited');
    await stage.save();
    expect(stage.status()).toBe('error');

    await expectRefusal(stage, { code, place });

    stage.storage.mend();
    stage.storage.forget();
    await comeBackBeside(stage, there);

    await stage.save();

    await (there === GONE ? expectOwnAgain(stage) : expectRefusedOver(stage, there));
  });

  it.each(REFUSALS.filter(([, , place]) => place !== undefined))(
    '%s of the repeat, X is gone: one save puts the schema and its contracts on the disk',
    async (code, act, place) => {
      const stage = await edited();

      stage.afterWrite(act(stage));
      stage.retitle('edited');
      await stage.save();
      expect(stage.status()).toBe('saved');
      expect(await stage.world.fileOf(SCHEMA_X.id)).toBe(place);
      expect(JSON.parse(await stage.world.get(place!)).id).toBe(SCHEMA_X.id);
      expect(await stage.titleOnDisk(place!.replace('.json', '.contracts.json'))).toBe('edited');
      expect(await stage.copies()).toEqual([]);

      if (code === 'contracts_path_conflict') {
        expect(await stage.world.get(SCHEMA_X.file)).toBe(toJsonText(schemaOf('sch_y', 'x')));
        expect(await stage.world.has(CONTRACTS_PATH_X)).toBe(false);
      }

      await stage.world.healthy();
    },
  );

  it('the refusals follow one another: the doubt holds through an ordinary one', async () => {
    const stage = await edited();

    stage.afterWrite(replace(stage, OF_SCHEMA_Z));
    stage.retitle('edited');
    await stage.save();
    await stage.world.remove(CONTRACTS_PATH_X);
    stage.storage.break('writeText', CONTRACTS_PATH_X);
    await stage.save();
    expect(stage.error()).toMatchObject({ code: 'io', path: stage.world.path(CONTRACTS_PATH_X) });
    stage.storage.mend();
    await stage.world.put(CONTRACTS_PATH_X, OF_SCHEMA_Z);
    await stage.save();
    expect(stage.error()).toMatchObject({ code: 'schema_mismatch' });
    expect(await stage.world.get(CONTRACTS_PATH_X)).toBe(OF_SCHEMA_Z);
  });

  it.each<[string, (stage: Stage) => unknown]>([
    [
      'the contracts cannot be written',
      (stage) => stage.storage.break('writeText', CONTRACTS_PATH_X),
    ],
    ['project.json cannot be read', (stage) => stage.storage.break('readText', 'project.json')],
    ['project.json cannot be written', (stage) => stage.storage.break('writeText', 'project.json')],
    ['x.json cannot be read', (stage) => stage.storage.break('readBytes', SCHEMA_X.file)],
  ])(
    'an ordinary refusal leaves the base: %s, no read and no copy after it',
    async (_, arrange) => {
      const stage = await edited();

      arrange(stage);
      stage.retitle('edited');
      await stage.save();
      expect(stage.status()).toBe('error');
      stage.storage.mend();
      const from = stage.storage.log.length;

      await stage.save();
      expect(stage.status()).toBe('saved');
      expect(stage.calls(from)).toEqual([
        'readText project.json',
        `readBytes ${SCHEMA_X.file}`,
        `fileMark ${CONTRACTS_PATH_X}`,
        `writeText ${CONTRACTS_PATH_X}`,
        `fileMark ${CONTRACTS_PATH_X}`,
        'readText project.json',
        'writeText project.json',
      ]);
      expect(await stage.copies()).toEqual([]);
    },
  );

  it('the contracts became empty meanwhile: the file of Z stays, then the empty document lands', async () => {
    const stage = await edited();

    stage.dispatch({ type: 'removeContract', edgeId: 'e_1', contractId: 'c_1' });

    // The number of contracts changed too, so the sheet is written first
    stage.storage.before({ op: 'writeText', ends: CONTRACTS_PATH_X, nth: 1 }, () => {
      stage.storage.before({ op: 'readText', ends: 'project.json', nth: 1 }, async () => {
        await replace(stage, OF_SCHEMA_Z)();
      });
    });

    await stage.save();
    expect(stage.error()).toMatchObject({ code: 'schema_mismatch' });
    await stage.save();
    expect(await stage.world.get(CONTRACTS_PATH_X)).toBe(OF_SCHEMA_Z);
    await stage.world.remove(CONTRACTS_PATH_X);
    await stage.save();
    expect(stage.status()).toBe('saved');
    expect(JSON.parse(await stage.world.get(CONTRACTS_PATH_X))).toMatchObject({
      schemaId: SCHEMA_X.id,
      edges: {},
    });
  });

  it('project.json names another file for X by then: what lies there is read by the same rules', async () => {
    for (const [there, status] of [
      [OF_SCHEMA_Z, 'error'],
      [GONE, 'saved'],
    ] as const) {
      const stage = await edited();

      stage.afterWrite(replace(stage, OF_SCHEMA_Z));
      stage.retitle('edited');
      await stage.save();
      expect(stage.status()).toBe('error');
      await stage.world.move(SCHEMA_X.file, 'schemas/moved.json');
      await stage.world.put('schemas/moved.contracts.json', there);
      await stage.world.edit((all) => [
        ...all,
        { id: SCHEMA_X.id, file: 'schemas/moved.json', name: SCHEMA_X.name },
      ]);
      await stage.save();
      expect(stage.status()).toBe(status);
      const all = await stage.copies();

      expect(await Promise.all(all.map((name) => stage.world.get(`schemas/${name}`)))).toEqual(
        there === GONE ? [GONE] : [],
      );
      // The file left at the first path is of Z: nobody takes it away
      expect(await stage.world.get(CONTRACTS_PATH_X)).toBe(OF_SCHEMA_Z);

      if (status === 'error') {
        expect(await stage.world.get('schemas/moved.contracts.json')).toBe(OF_SCHEMA_Z);
      } else {
        expect(await stage.titleOnDisk('schemas/moved.contracts.json')).toBe('edited');
      }
    }
  });

  it('another schema is opened and X again: the contracts are what is on the disk, and the doubt is gone', async () => {
    const stage = await edited();

    stage.afterWrite(replace(stage, OF_SCHEMA_Z));
    stage.retitle('edited');
    await stage.save();
    stage.move(5);
    await stage.save(); // The entry is back with the sheet, the contracts are refused
    stage.session.select(SCHEMA_Z.id);
    await waitUntil(() => expect(stage.question()).not.toBeNull());
    stage.session.answerLeave('discard');
    await waitUntil(() => expect(stage.open().schemaId).toBe(SCHEMA_Z.id));
    stage.session.select(SCHEMA_X.id);
    await waitUntil(() => expect(stage.open().schemaId).toBe(SCHEMA_X.id));
    await stage.open().contracts.enter();
    expect(stage.editor().contracts).toMatchObject({ kind: 'blocked', block: { code: 'foreign' } });
    expect(await stage.world.get(CONTRACTS_PATH_X)).toBe(OF_SCHEMA_Z);

    await stage.world.put(CONTRACTS_PATH_X, toJsonText(contractsOf(SCHEMA_X.id, '/back')));
    await stage.open().contracts.retry();
    expect(stage.editor().contracts.kind).toBe('ready');
    const from = stage.storage.log.length;

    stage.retitle('anew');
    await stage.save();
    expect(stage.status()).toBe('saved');
    expect(reads(stage, from)).toEqual([]);
    expect(await stage.titleOnDisk()).toBe('anew');
  });
});

describe('x.json is of another: the answer has no repeat, and the doubt is there too', () => {
  it('put right with a foreign contracts file beside it: that file is not written over', async () => {
    const stage = await edited();
    const sheet = await stage.world.get(SCHEMA_X.file);

    await stage.world.put(SCHEMA_X.file, toJsonText(schemaOf(SCHEMA_Z.id, 'z')));
    stage.retitle('edited');
    await stage.save();
    expect(stage.error()).toMatchObject({ code: 'schema_mismatch' });
    await stage.world.put(SCHEMA_X.file, sheet);
    await stage.world.put(CONTRACTS_PATH_X, OF_SCHEMA_Z);
    await stage.save();
    expect(stage.error()).toMatchObject({ code: 'schema_mismatch' });
    expect(await stage.world.get(CONTRACTS_PATH_X)).toBe(OF_SCHEMA_Z);
  });
});
