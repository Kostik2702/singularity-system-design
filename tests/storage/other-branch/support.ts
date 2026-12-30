// SSD-804 (tester): a project folder with two branches. Another program (git) changes project.json and the schema files;
// the contracts files are not committed, so a checkout leaves them. Everything is put and read past the application,
// the bytes compared as latin-1. The expectations of the suites come from the ticket, never from the code under test.
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect } from 'vitest';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { NodeFsAdapter } from '@tests/storage/node-fs-adapter';
import { contractsOf, makeWorld, schemaOf, toJsonText } from '@tests/storage/stale-project/support';
import type { Seed, Window, World } from '@tests/storage/stale-project/support';

export const KINDS = ['memory', 'disk'] as const;
export type Kind = (typeof KINDS)[number];

export const SHEET = 'schemas/billing.json';
export const PLACE = 'schemas/billing.contracts.json';
/** Billing of the branch feature; it is not in the project of the branch main. */
export const SCHEMA_F: Seed = { id: 'sch_f', name: 'Billing', file: SHEET, contracts: false };
/** Billing of the branch main: the same file name, another id. */
export const SCHEMA_M: Seed = { id: 'sch_m', name: 'Billing', file: SHEET, contracts: false };
/** A schema both branches have. */
export const SCHEMA_O: Seed = { id: 'sch_o', name: 'Orders', file: 'schemas/orders.json' };

export function latin(content: string | Uint8Array): string {
  return Buffer.from(content as string).toString('latin1');
}

/** Contracts of three edges, with a key the application does not know, a BOM and CRLF line ends. */
export function theirs(schemaId: string, tag = 'feature'): Uint8Array {
  return Buffer.from(
    `\uFEFF${JSON.stringify(
      {
        formatVersion: 1,
        'x-team': 'платежи',
        schemaId,
        edges: Object.fromEntries(
          ['e_1', 'e_2', 'e_3'].map((edgeId, i) => [
            edgeId,
            [{ id: `c_${i}`, form: 'http', method: 'GET', path: `/${tag}/${i}` }],
          ]),
        ),
      },
      null,
      2,
    ).replaceAll('\n', '\r\n')}\r\n`,
  );
}

export const FILE_F = theirs(SCHEMA_F.id);
export function pathsOf(doc: { edges: Record<string, unknown> }): string[] {
  return Object.values(doc.edges).flatMap((list) =>
    (list as { path: string }[]).map((contract) => contract.path),
  );
}

const roots: string[] = [];

export async function cleanup(): Promise<void> {
  for (const root of roots.splice(0)) {
    await fs.rm(root, { recursive: true, force: true });
  }
}

export async function shop(kind: Kind, seeds: readonly Seed[]): Promise<World> {
  let inner: StorageAdapter = new MemoryStorage();
  let root = '/work';

  if (kind === 'disk') {
    inner = new NodeFsAdapter();
    root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ssd-804-')));
    roots.push(root);
  } else {
    await inner.mkdir(root);
  }

  return makeWorld(inner, root, seeds);
}

export function putBytes(
  world: World,
  relativePath: string,
  content: string | Uint8Array,
): Promise<void> {
  return world.inner.writeBytes(world.path(relativePath), Buffer.from(content as string));
}

/** What `git checkout` does to the files it tracks: project.json and the schema files. The contracts files stay. */
export async function checkout(world: World, seeds: readonly Seed[]): Promise<void> {
  for (const name of await world.names()) {
    if (!name.includes('.contracts.')) {
      await world.remove(`schemas/${name}`);
    }
  }

  for (const seed of seeds) {
    await world.put(seed.file, toJsonText(schemaOf(seed.id, seed.name)));
  }

  await world.edit(() => seeds.map(({ id, file, name }) => ({ id, file, name })));
}

export async function copyNames(world: World): Promise<string[]> {
  return (await world.names()).filter((name) => name.endsWith('.bak.json'));
}

/** The bytes of every copy, in the order of the names. */
export async function copies(world: World): Promise<string[]> {
  const snap = await world.snap();

  return (await copyNames(world)).map((name) => snap[`schemas/${name}`]!);
}

export async function bytesAt(world: World, relativePath: string): Promise<string | undefined> {
  return (await world.snap())[relativePath];
}

/** The contracts at the place are those of the schema, with the one path the test wrote. */
export async function expectMine(
  world: World,
  id: string,
  mark: string,
  relativePath = PLACE,
): Promise<void> {
  expect(JSON.parse(await world.get(relativePath))).toEqual(contractsOf(id, mark));
}

/** The window reads the contracts of the schema; gives the base of its first write. */
export async function read(one: Window, id: string) {
  const answer = await one.loadContracts(id);

  if (!answer.ok) {
    return expect.fail(JSON.stringify(answer.error));
  }

  one.storage.log = [];

  return answer.value;
}

export function callsOf(world: World, one: Window): string[] {
  return one.storage.log.map(
    (call) => `${call.op} ${call.path.slice(world.dir.length + 1) || '.'}`,
  );
}
