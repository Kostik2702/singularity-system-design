// SSD-603 (tester, T-full), check of SSD-602: `reuseAside` is kept only when it is a copy of THIS schema's contracts
// file — in the folder of that file, named `<stem>.<YYYYMMDDTHHMMSSZ>[-n].bak.json` (without case) — and holds the
// same bytes; any other path is neither read nor written and a copy of its own is made. Boundaries from the
// criteria: the project folder, a neighbour folder, `..` and `//` in the path, the copy of another schema with the
// same bytes, a nested schema, the name's case (accepted) and the folder's case, `-2` / `-10`, a stamp of 13 and 15
// digits, lookalike names. On MemoryStorage and on the real file system (NodeFsAdapter in a temp folder). Oracles:
// the criteria; files and bytes read past the product (storage.inner), calls on the reuse path from storage.log.
import { promises as fs } from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import type { Project } from '@/common/types/storage/project';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import {
  contractsFileOf,
  createProject,
  createSchema,
  isReservedContractsName,
  saveContracts,
  setAsideContracts,
} from '@/storage/projects';
import { serializeContracts } from '@/storage/serialization';
import { unwrap } from '@/storage/testing/results';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { NodeFsAdapter } from '@tests/storage/node-fs-adapter';
import { docOf, http } from '@tests/editor/session-contracts/support';

const BACKUP = /\.bak\.json$/i;
// a stamp no clock of this file makes (the writes run at 2020-01-02 12:0x local time)
const OLD = '20190101T000000Z';

function at(min: number) {
  return () => new Date(2020, 0, 2, 12, min);
}

const temps: string[] = [];

afterEach(async () => {
  for (const dir of temps.splice(0)) {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

type Backend = 'memory' | 'disk';

async function createWorld(kind: Backend) {
  let inner: StorageAdapter = new MemoryStorage();
  let root = '';

  if (kind === 'disk') {
    root = await fs.mkdtemp(nodePath.join(os.tmpdir(), 'ssd603-'));
    temps.push(root);
    inner = new NodeFsAdapter();
  }

  const storage = new ScriptedStorage(inner);
  let project: Project = unwrap(
    await createProject(storage, { root: `${root}/p`, name: 'Chat' }, { now: at(0) }),
  );
  const alpha = unwrap(await createSchema({ adapter: storage, project }, 'Alpha', { now: at(0) }));

  project = alpha.project;
  const beta = unwrap(await createSchema({ adapter: storage, project }, 'Beta', { now: at(0) }));

  project = beta.project;
  const alphaFile = project.manifest.schemas.find((entry) => entry.id === alpha.schema.id)!.file;
  const betaFile = project.manifest.schemas.find((entry) => entry.id === beta.schema.id)!.file;
  const schemasDir = storage.join(project.dir, 'schemas');
  const contractsPath = storage.join(project.dir, contractsFileOf(alphaFile));
  // `<stem>` of the copies of Alpha's C and of Beta's C, as the criteria define it (the name of C without `.json`)
  const stemOf = (file: string) =>
    contractsFileOf(file).split('/').pop()!.slice(0, -'.json'.length);
  const alphaStem = stemOf(alphaFile);
  const betaStem = stemOf(betaFile);
  // an unseen C (no base): any write of it sets it aside first
  const unseenContracts = serializeContracts(docOf(alpha.schema.id, { e1: [http('z')] }));

  await storage.inner.writeText(contractsPath, unseenContracts);
  const backups = async (dir = schemasDir) =>
    (await storage.inner.list(dir))
      .map((entry) => entry.name)
      .filter((name) => BACKUP.test(name))
      .sort();
  /** A file at `path` that holds the very bytes of C now. */
  const lookalike = async (path: string) => {
    await storage.inner.mkdir(path.slice(0, path.lastIndexOf('/')));
    await storage.inner.writeText(path, unseenContracts);
  };

  const callsOn = (path: string) => storage.log.filter((call) => call.path === path);
  const save = (reuseAside: string | null, min = 5) =>
    saveContracts(
      { adapter: storage, project },
      {
        schemaId: alpha.schema.id,
        doc: docOf(alpha.schema.id, { e1: [http('n1')] }),
        base: { kind: 'absent' },
      },
      { now: at(min), reuseAside },
    );
  const setAside = (reuseAside: string | null, min = 5) =>
    setAsideContracts({ adapter: storage, project }, alpha.schema.id, { now: at(min), reuseAside });

  return {
    storage,
    project,
    schemasDir,
    contractsPath,
    alphaStem,
    betaStem,
    unseenContracts,
    backups,
    lookalike,
    callsOn,
    save,
    setAside,
  };
}

type World = Awaited<ReturnType<typeof createWorld>>;

function asideOf(result: unknown): string | null {
  return (result as { ok: boolean; value?: { aside: string | null } }).value?.aside ?? null;
}

for (const kind of ['memory', 'disk'] as const) {
  describe(`[${kind}] reuseAside is a copy of this schema's C (SSD-602 crit. 1)`, () => {
    // ---- accepted: the path is kept, nothing new is written -------------------------------------------------
    const accepted: Array<[string, (world: World) => string]> = [
      ['AC1 own copy', (world) => `${world.schemasDir}/${world.alphaStem}.${OLD}.bak.json`],
      ['AC2 own copy -2', (world) => `${world.schemasDir}/${world.alphaStem}.${OLD}-2.bak.json`],
      ['AC3 own copy -10', (world) => `${world.schemasDir}/${world.alphaStem}.${OLD}-10.bak.json`],
      [
        'AC4 own copy, the name in upper case',
        (world) => `${world.schemasDir}/${`${world.alphaStem}.${OLD}.bak.json`.toUpperCase()}`,
      ],
      [
        'AC5 own copy, the stem in mixed case',
        (world) =>
          `${world.schemasDir}/${world.alphaStem[0]!.toUpperCase()}${world.alphaStem.slice(1)}.${OLD}.bak.json`,
      ],
    ];

    for (const [title, pathOf] of accepted) {
      it(`${title}: saveContracts and setAsideContracts keep it, one copy`, async () => {
        for (const op of ['save', 'setAside'] as const) {
          const world = await createWorld(kind);
          const reuse = pathOf(world);

          await world.lookalike(reuse);
          const result = await world[op](reuse);

          expect(result.ok).toBe(true);
          expect(asideOf(result)).toBe(reuse);
          expect(await world.backups()).toEqual([reuse.split('/').pop()]);
          expect(await world.storage.inner.readText(reuse)).toBe(world.unseenContracts);
          expect(world.callsOn(reuse).filter((call) => call.op !== 'readBytes')).toEqual([]);
        }
      });
    }

    // ---- refused: a copy of its own, the reuse path neither read nor written -------------------------------
    const refused: Array<[string, (world: World) => string]> = [
      [
        'RF1 the project folder (RU6)',
        (world) => `${world.project.dir}/${world.alphaStem}.${OLD}.bak.json`,
      ],
      [
        'RF2 a neighbour folder',
        (world) => `${world.project.dir}/other/${world.alphaStem}.${OLD}.bak.json`,
      ],
      [
        'RF3 a folder below',
        (world) => `${world.schemasDir}/sub/${world.alphaStem}.${OLD}.bak.json`,
      ],
      [
        'RF4 `..` that leads out',
        (world) => `${world.schemasDir}/../${world.alphaStem}.${OLD}.bak.json`,
      ],
      [
        'RF5 the copy of another schema (Beta)',
        (world) => `${world.schemasDir}/${world.betaStem}.${OLD}.bak.json`,
      ],
      ['RF6 notes.json in the same folder', (world) => `${world.schemasDir}/notes.json`],
      [
        'RF7 a 13-digit stamp',
        (world) => `${world.schemasDir}/${world.alphaStem}.${OLD.replace('T', '')}.bak.json`,
      ],
      [
        'RF8 a 15-digit stamp',
        (world) =>
          `${world.schemasDir}/${world.alphaStem}.${OLD.replace('T000000', 'T0000000')}.bak.json`,
      ],
      [
        'RF9 an empty clash number',
        (world) => `${world.schemasDir}/${world.alphaStem}.${OLD}-.bak.json`,
      ],
      [
        'RF10 a stem that only ends like ours',
        (world) => `${world.schemasDir}/x${world.alphaStem}.${OLD}.bak.json`,
      ],
      ['RF11 the contracts file C itself', (world) => world.contractsPath],
      ['RF12 a relative path', (world) => `schemas/${world.alphaStem}.${OLD}.bak.json`],
    ];

    for (const [title, pathOf] of refused) {
      it(`${title}: refused by saveContracts and setAsideContracts`, async () => {
        for (const op of ['save', 'setAside'] as const) {
          const world = await createWorld(kind);
          const reuse = pathOf(world);
          const isContractsPath = reuse === world.contractsPath;

          if (!isContractsPath && !reuse.startsWith('schemas/')) {
            await world.lookalike(reuse);
          }

          world.storage.log.length = 0;
          const result = await world[op](reuse);

          expect(result.ok).toBe(true);
          const aside = asideOf(result)!;

          expect(aside).not.toBe(reuse);
          expect(aside.startsWith(`${world.schemasDir}/${world.alphaStem}.`)).toBe(true);
          expect(await world.storage.inner.readText(aside)).toBe(world.unseenContracts);
          expect(world.callsOn(reuse).filter(() => !isContractsPath)).toEqual([]);

          if (!isContractsPath && !reuse.startsWith('schemas/')) {
            expect(await world.storage.inner.readText(reuse)).toBe(world.unseenContracts);
          }
        }
      });
    }

    it('RF13 `//` and `/x/..` that point at the own copy: refused, a second copy, the first untouched', async () => {
      for (const form of ['//', '/x/../'] as const) {
        const world = await createWorld(kind);
        const name = `${world.alphaStem}.${OLD}.bak.json`;

        await world.lookalike(`${world.schemasDir}/${name}`);
        await world.storage.inner.mkdir(`${world.schemasDir}/x`);
        const reuse = `${world.schemasDir}${form}${name}`;

        world.storage.log.length = 0;
        const result = await world.save(reuse);

        expect(asideOf(result)).not.toBe(reuse);
        expect(await world.backups()).toHaveLength(2);
        expect(world.callsOn(reuse)).toEqual([]);
        expect(await world.storage.inner.readText(`${world.schemasDir}/${name}`)).toBe(
          world.unseenContracts,
        );
      }
    });

    it('RF14 the folder in another case: refused (a second copy, the first untouched — no loss)', async () => {
      const world = await createWorld(kind);
      const name = `${world.alphaStem}.${OLD}.bak.json`;

      await world.lookalike(`${world.schemasDir}/${name}`);
      const reuse = `${world.project.dir}/SCHEMAS/${name}`;

      world.storage.log.length = 0;
      const result = await world.save(reuse);

      expect(result.ok).toBe(true);
      expect(asideOf(result)).not.toBe(reuse);
      expect(await world.backups()).toHaveLength(2);
      expect(world.callsOn(reuse)).toEqual([]);
      expect(await world.storage.inner.readText(`${world.schemasDir}/${name}`)).toBe(
        world.unseenContracts,
      );
    });

    it('RF15 idempotent refusal: two repeats with the copy of Beta, two own copies, Beta untouched', async () => {
      const world = await createWorld(kind);
      const beta = `${world.schemasDir}/${world.betaStem}.${OLD}.bak.json`;

      await world.lookalike(beta);
      const first = asideOf(await world.setAside(beta, 5));

      await world.storage.inner.writeText(world.contractsPath, world.unseenContracts);
      const second = asideOf(await world.setAside(beta, 5));

      expect(first).not.toBe(second);
      expect([first, second].every((path) => path!.includes(`/${world.alphaStem}.`))).toBe(true);
      expect(world.callsOn(beta)).toEqual([]);
      expect(await world.storage.inner.readText(beta)).toBe(world.unseenContracts);
    });

    it('RF16 own copy, other bytes: refused as before (regression)', async () => {
      const world = await createWorld(kind);
      const own = `${world.schemasDir}/${world.alphaStem}.${OLD}.bak.json`;

      await world.storage.inner.writeText(own, `${world.unseenContracts} `);
      const result = await world.save(own);

      expect(asideOf(result)).not.toBe(own);
      expect(await world.storage.inner.readText(own)).toBe(`${world.unseenContracts} `);
    });
  });
}

// The rule of the copy name lives in three places (freeAsidePath, ASIDE_TAIL, contracts-sweep ASIDE_NAME). For the
// names freeAsidePath can make (stamp as compactStamp writes it, -n with n >= 2) they must agree: reuse keeps the
// name and the sweep keeps it reserved.
describe('C1 the name rule of reuse and of the sweep agree on the names freeAsidePath makes', () => {
  for (const tail of ['', '-2', '-10', '-123']) {
    it(`C1 ${tail || 'no clash number'}`, async () => {
      const world = await createWorld('memory');
      const name = `${world.alphaStem}.${OLD}${tail}.bak.json`;

      await world.lookalike(`${world.schemasDir}/${name}`);
      expect(asideOf(await world.save(`${world.schemasDir}/${name}`))).toBe(
        `${world.schemasDir}/${name}`,
      );
      expect(isReservedContractsName(name)).toBe(true);
    });
  }

  it('C1 a real copy made by a failed write is kept on the repeat and reserved for the sweep', async () => {
    const world = await createWorld('memory');

    world.storage.failOn('writeText', { match: (path) => path === world.contractsPath, times: 1 });
    const failed = await world.save(null, 1);
    const made = (failed as { aside: string | null }).aside!;

    expect(made).toBeTruthy();
    expect(isReservedContractsName(made.split('/').pop()!)).toBe(true);
    expect(asideOf(await world.save(made, 2))).toBe(made);
    expect(await world.backups()).toHaveLength(1);
  });
});
