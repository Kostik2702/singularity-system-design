// The files of the schema X, read and changed past the application, and the calls of the window.
import { contractsFileOf } from '@/storage/projects';
import { SCHEMA_X } from '@tests/storage/stale-project/support';
import type { Window, World } from '@tests/storage/stale-project/support';

export const CONTRACTS_PATH_X = contractsFileOf(SCHEMA_X.file);

async function json(world: World, file: string) {
  return JSON.parse(await world.get(file)) as never;
}

/** Which way the edge of X goes, and which end its contract names. */
async function pairOf(world: World): Promise<{ from: string; responsibility: string } | null> {
  const isSheetThere = await world.has(SCHEMA_X.file);

  if (!isSheetThere) {
    return null;
  }

  const isContractsThere = await world.has(CONTRACTS_PATH_X);

  if (!isContractsThere) {
    return null;
  }

  const schema: { edges: { from: { node: string } }[] } = await json(world, SCHEMA_X.file);
  const doc: { edges: { e_1: { responsibility: { from: string } }[] } } = await json(
    world,
    CONTRACTS_PATH_X,
  );

  return {
    from: schema.edges[0]!.from.node,
    responsibility: doc.edges.e_1[0]!.responsibility.from,
  };
}

export function readersOf(world: World) {
  return {
    /** The title of the contract as it lies on the disk; null when it is not there. */
    async titleOnDisk(file = CONTRACTS_PATH_X): Promise<string | null> {
      const isThere = await world.has(file);

      if (!isThere) {
        return null;
      }

      const doc: { edges: { e_1?: { title?: string }[] } } = await json(world, file);

      return doc.edges.e_1?.[0]?.title ?? null;
    },
    async nodeOnDisk(file = SCHEMA_X.file): Promise<{ x: number; y: number }> {
      const sheet = await json(world, file);

      return (sheet as { layout: { nodes: { n_1: { x: number; y: number } } } }).layout.nodes.n_1;
    },
    /** Both files of X: which way the edge goes, and which end the contract names. */
    pair: () => pairOf(world),
    copies: async () => (await world.names()).filter((name) => name.endsWith('.bak.json')),
    dropEntry: () => world.edit((all) => all.filter((entry) => entry.id !== SCHEMA_X.id)),
  };
}

export function callsOf(storage: Window['storage'], dir: string) {
  return {
    calls: (from = 0) =>
      storage.log.slice(from).map((call) => `${call.op} ${call.path.slice(dir.length + 1) || '.'}`),
    /** Right after the contracts of X were written in the pass number `pass` of the next write of them. */
    afterWrite: (act: () => Promise<unknown>, pass = 1) =>
      storage.before({ op: 'readText', ends: 'project.json', nth: pass * 2 }, async () => {
        await act();
      }),
  };
}
