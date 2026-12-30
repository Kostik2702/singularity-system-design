// What the storage holds and what was asked of it.
import type { SchemaEdge } from '@/common/types/model/schema/schema';
import type { ScriptedStorage } from '@/storage/testing/scripted-storage';
import type { Paths } from './project';

interface SchemaDoc {
  name: string;
  edges: SchemaEdge[];
  nodes: { id: string; name: string }[];
}

interface Folder {
  storage: ScriptedStorage;
  dir: string;
  paths: Paths;
}

async function textOf(storage: ScriptedStorage, path: string) {
  const isThere = await storage.inner.exists(path);

  return isThere ? await storage.inner.readText(path) : null;
}

async function docOf<Value>(storage: ScriptedStorage, path: string) {
  return JSON.parse((await textOf(storage, path))!) as Value;
}

export function readersOf({ storage, paths }: Folder) {
  const files = async () => ({
    schema: await textOf(storage, paths.schema),
    contracts: await textOf(storage, paths.contracts),
  });

  return {
    files,
    text: (path: string) => textOf(storage, path),
    doc: <Value>(path: string) => docOf<Value>(storage, path),
    schemas: async () =>
      (
        await docOf<{ schemas: { id: string; name: string }[] }>(storage, paths.manifest)
      ).schemas.map((schema) => schema.name),
    /** Both files of Alpha: which way `e1` goes and who answers for what. */
    async pair() {
      const schema = await docOf<SchemaDoc>(storage, paths.schema);
      const contracts = await docOf<{ edges: { e1: { responsibility: object }[] } }>(
        storage,
        paths.contracts,
      );

      return {
        from: schema.edges.find((edge) => edge.id === 'e1')?.from.node,
        side: contracts.edges.e1[0]!.responsibility,
      };
    },
    schemaOnDisk: () => docOf<SchemaDoc>(storage, paths.schema),
  };
}

export function callsSince({ storage, dir }: Folder, before: number) {
  return (from = before) =>
    storage.log.slice(from).map((call) => `${call.op} ${call.path.slice(dir.length + 1) || '.'}`);
}
