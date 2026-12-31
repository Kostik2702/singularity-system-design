// The write of the contracts asked of the storage directly: every call in order, and the runs that are repeated.
import { describe, expect, it } from 'vitest';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { ContractsBase } from '@/common/types/storage/projects/contracts/contracts';
import { loadContracts, saveContracts, setAsideContracts } from '@/storage/projects';
import {
  SCHEMA_X,
  at,
  contractsOf,
  memoryWorld,
  ok,
  toJsonText,
} from '@tests/storage/stale-project/support';

const FILE = 'schemas/x.contracts.json';
const MOVED = 'schemas/moved.contracts.json';
const DAMAGED = '{"formatVersion":1,';

/** A window that read the contracts of X; `log` is every call since then. */
async function openRead() {
  const world = await memoryWorld();

  await world.put(FILE, toJsonText(contractsOf(SCHEMA_X.id, '/read')));
  const { storage, project } = await world.open();
  const place = { adapter: storage, project };
  const loaded = ok(await loadContracts(place, SCHEMA_X.id, { shouldAskMark: true }));

  if (loaded.kind !== 'ours') {
    return expect.fail(`the file is ${loaded.kind}`);
  }

  const base: ContractsBase = { ...loaded, file: FILE, mark: loaded.mark ?? null };

  storage.log = [];

  return {
    world,
    storage,
    place,
    base,
    save: (doc: ContractsFile, from: ContractsBase = base) =>
      saveContracts(place, { schemaId: SCHEMA_X.id, doc, base: from }, at),
    log: () => storage.log.map(({ op, path }) => `${op} ${path.slice(world.dir.length + 1)}`),
    copies: async () => {
      const names = (await world.names()).filter((name) => name.endsWith('.bak.json'));

      return Promise.all(names.map((name) => world.get(`schemas/${name}`)));
    },
  };
}

type Read = Awaited<ReturnType<typeof openRead>>;

/** X and its contracts get another name, in project.json too. */
async function renameOutside({ world }: Read): Promise<void> {
  await world.move(SCHEMA_X.file, 'schemas/moved.json');
  await world.move(FILE, MOVED);
  await world.edit((all) =>
    all.map((entry) =>
      entry.id === SCHEMA_X.id ? { ...entry, file: 'schemas/moved.json' } : entry,
    ),
  );
}

it('the mark is the last call before the write and the first one after it', async () => {
  const read = await openRead();

  expect(await read.save(contractsOf(SCHEMA_X.id, '/mine'))).toMatchObject({ ok: true });
  const log = read.log();
  const write = log.indexOf(`writeText ${FILE}`);

  expect(log.slice(write - 1, write + 2)).toEqual([
    `fileMark ${FILE}`,
    `writeText ${FILE}`,
    `fileMark ${FILE}`,
  ]);
  expect(log.filter((call) => call.includes('contracts'))).toHaveLength(3);
  expect(log.at(-1)).toBe('writeText project.json');
});

describe('the run is repeated because the file moved under it', () => {
  it('a save makes no copy of its own write', async () => {
    const read = await openRead();
    const mine = contractsOf(SCHEMA_X.id, '/mine');

    read.storage.before({ op: 'readText', ends: 'project.json', nth: 2 }, () =>
      renameOutside(read),
    );
    const answer = await read.save(mine);

    expect(answer).toMatchObject({ ok: true, value: { aside: null } });
    expect(read.log().filter((call) => call.startsWith('writeText schemas'))).toEqual([
      `writeText ${FILE}`,
      `writeText ${MOVED}`,
    ]);
    expect(await read.copies()).toEqual([]);
    expect(JSON.parse(await read.world.get(MOVED))).toEqual(mine);
  });

  it('a save after another change makes one copy of the change', async () => {
    const read = await openRead();
    const theirs = toJsonText(contractsOf(SCHEMA_X.id, '/theirs'));

    await read.world.put(FILE, theirs);
    read.storage.before({ op: 'readText', ends: 'project.json', nth: 2 }, () =>
      renameOutside(read),
    );
    const answer = await read.save(contractsOf(SCHEMA_X.id, '/mine'));

    expect(answer).toMatchObject({ ok: true, value: { isChanged: true } });
    expect(await read.copies()).toEqual([theirs]);
  });

  it('"Start over" names the copy of the file the person saw', async () => {
    const read = await openRead();

    await read.world.put(FILE, DAMAGED);
    read.storage.before({ op: 'readText', ends: 'project.json', nth: 2 }, () =>
      renameOutside(read),
    );
    const answer = ok(await setAsideContracts(read.place, SCHEMA_X.id, at));

    expect(await read.world.inner.readText(answer.aside ?? '')).toBe(DAMAGED);
    expect(await read.copies()).toContain(DAMAGED);
  });
});
