// The session of a project over a storage in memory. "Past the window" is a write straight to the folder,
// which the session learns of only from its own next write.
import { expect, vi } from 'vitest';
import type { EditorNotice } from '@/common/types/features/editor/screen/screen-notices';
import type { ProjectSession } from '@/common/types/features/editor/session/project-session';
import { createProjectSession } from '@/features/editor/screen/project-session';
import { StorageError } from '@/storage/errors';
import {
  SCHEMA_A as ORDERS,
  SCHEMA_B as PAYMENTS,
  SCHEMA_D as STOCK,
  shop,
} from '@tests/storage/foreign-file/support';
import type { Seed, Tap, World } from '@tests/storage/stale-project/support';

export { ORDERS, PAYMENTS, STOCK };

export const ORDERS_CONTRACTS = 'schemas/a.contracts.json';
export const STOCK_CONTRACTS = 'schemas/d.contracts.json';
export const MANIFEST = 'project.json';
const WAIT = { timeout: 6000, interval: 5 };

export interface Room {
  folder: World;
  storage: Tap;
  session: ProjectSession;
  onLeave: () => void;
}

export function until(check: () => void | Promise<void>): Promise<void> {
  return vi.waitFor(check, WAIT);
}

/** `prepare` acts on the storage of the window before the session starts to read. */
export async function begin(
  folder: World,
  prepare: (storage: Tap) => void = () => undefined,
): Promise<Room> {
  const { storage, project } = await folder.open();
  const onLeave = vi.fn();
  const session = createProjectSession({
    storage,
    initial: project,
    isAutosaveOn: () => false,
    onLeave,
  });

  prepare(storage);
  session.start();

  return { folder, storage, session, onLeave };
}

export function openId({ session }: Room): string | null {
  return session.getSnapshot().session?.schemaId ?? null;
}

export function listedIds({ session }: Room): string[] {
  return session.getSnapshot().project.manifest.schemas.map((entry) => entry.id);
}

export function noticeOf({ session }: Room): EditorNotice | null {
  return session.getSnapshot().notice;
}

export async function choose(room: Room, id: string): Promise<void> {
  room.session.select(id);
  await until(() => expect(openId(room)).toBe(id));
}

/** The shop with the schema `open` on the sheet and its contracts loaded. */
export async function enterShop(
  open: string = STOCK.id,
  seeds: readonly Seed[] = [ORDERS, PAYMENTS, STOCK],
): Promise<Room> {
  const room = await begin(await shop(seeds));

  await until(() => expect(openId(room)).toBe(ORDERS.id));

  if (open !== ORDERS.id) {
    await choose(room, open);
  }

  await room.session.getSnapshot().session?.contracts.enter();

  return room;
}

/** The window writes an edit of the contracts of the open schema: so it reads what lies in the folder. */
export async function saveContractsEdit({ session }: Room, title = 'edited'): Promise<void> {
  const open = session.getSnapshot().session;

  open?.store.getState().dispatch({
    type: 'setContractValue',
    edgeId: 'e_1',
    contractId: 'c_1',
    path: ['title'],
    value: title,
  });
  await open?.persistence.save();
  expect(open?.persistence.status).toBe('saved');
}

export function dropEntry(folder: World, id: string): Promise<void> {
  return folder.edit((entries) => entries.filter((entry) => entry.id !== id));
}

export async function putPaymentsOverOrders(folder: World): Promise<void> {
  await folder.put(ORDERS.file, await folder.get(PAYMENTS.file));
}

/** The orders leave the list of the window; there is no file in its place yet. */
export async function unlistOrders(room: Room): Promise<void> {
  await dropEntry(room.folder, ORDERS.id);
  await room.folder.remove(ORDERS.file);
  await saveContractsEdit(room);
  expect(listedIds(room)).toEqual([PAYMENTS.id, STOCK.id]);
}

/** The orders are out of the list, and a copy of the payments lies in the place of its file. */
export async function enterUnlisted(): Promise<Room> {
  const room = await enterShop();

  await unlistOrders(room);
  await putPaymentsOverOrders(room.folder);
  room.storage.log = [];

  return room;
}

/** The next write of project.json is refused, after `held` when it is given. */
export function refuseManifestOnce(storage: Tap, held: Promise<void> = Promise.resolve()): void {
  storage.before({ op: 'writeText', ends: MANIFEST, nth: 1 }, async () => {
    await held;

    throw new StorageError('io', 'refused once', { path: MANIFEST });
  });
}

export function manifestWrites({ storage }: Room): number {
  return storage.log.filter((call) => call.op === 'writeText' && call.path.endsWith(MANIFEST))
    .length;
}

/** Every message the session has shown since, in order. */
export function watchNotices({ session }: Room): string[] {
  const kinds: string[] = [];

  session.subscribe(() => {
    const kind = session.getSnapshot().notice?.kind;

    if (kind !== undefined && kind !== kinds.at(-1)) {
      kinds.push(kind);
    }
  });

  return kinds;
}

export function keptNotice(name = 'Заказы'): EditorNotice {
  return {
    kind: 'deletedFileKept',
    name,
    ownerId: 'sch_b',
    owner: 'Оплата',
    path: '/work/proj/schemas/a.json',
    file: 'b.json',
  };
}
