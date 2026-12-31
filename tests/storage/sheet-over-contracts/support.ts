// A contracts file in place of the sheet of A, put there past the application, and the answers typed from the
// requirement.
import { saveSchema } from '@/storage/projects';
import { SCHEMA_A, SCHEMA_B, contracts, shop, whole } from '@tests/storage/foreign-file/support';
import { at, contractsOf, schemaOf, toJsonText } from '@tests/storage/stale-project/support';
import type { Window, World } from '@tests/storage/stale-project/support';

export { SCHEMA_A, SCHEMA_B, contracts, shop, whole };

export const SHEET = SCHEMA_A.file;
export const MANIFEST = 'project.json';
export const ORDER_CONTRACTS = contracts(SCHEMA_A.id);
export const PAYMENT_CONTRACTS = contracts(SCHEMA_B.id);
/** Of a diagram the project does not have. */
export const CONTRACTS_NOBODY = contracts('sch_nobody');

/** Contracts of B with other keys. */
export function paymentContracts(more: object): string {
  return toJsonText({ ...contractsOf(SCHEMA_B.id), ...more });
}

/** Files that do not say whose they are. */
export const OWNERLESS: [string, string][] = [
  [
    'marks of a git conflict',
    `<<<<<<< HEAD\n${PAYMENT_CONTRACTS}=======\n${ORDER_CONTRACTS}>>>>>>> theirs\n`,
  ],
  ['an empty file', ''],
  ['JSON with neither key', '{"edges":{}}'],
];

export interface OpenShop {
  world: World;
  one: Window;
}

/** The window read the project, then `content` got in place of the sheet of A. */
export async function openOver(content: string, sheet = SHEET): Promise<OpenShop> {
  const world = await shop();
  const one = await world.open();

  await world.put(sheet, content);

  return { world, one };
}

export function dropEntry(world: World, id = SCHEMA_A.id): Promise<void> {
  return world.edit((all) => all.filter((entry) => entry.id !== id));
}

/** The save of a sheet nobody edited: it adds only what the folder lacks. */
export function saveUnedited({ storage, project }: Window, id = SCHEMA_A.id) {
  return saveSchema({ adapter: storage, project }, schemaOf(id, SCHEMA_A.name), {
    ...at,
    shouldWriteOnlyMissing: true,
  });
}

/** The whole answer about a contracts file of `schemaId` in place of a sheet. */
export function refusalOf(world: World, schemaId: string, file = SHEET) {
  return {
    code: 'schema_mismatch',
    path: world.path(file),
    schemaId,
    holds: { name: '', isListed: false },
  };
}

/** The calls of the window, in order: the operation and the path inside the project. */
export function callsOf({ world, one }: OpenShop): string[] {
  return one.storage.log.map(({ op, path }) => `${op} ${path.slice(world.dir.length + 1)}`);
}
