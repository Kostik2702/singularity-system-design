// A window over a real folder where a contracts file gets in place of the sheet of the open diagram X. The words are
// typed from the requirement, not taken from the application.
import { expect } from 'vitest';
import { guardedWindow } from '@tests/editor/reverse-edge/leave-wait/window-close';
import { waitUntil } from '@tests/editor/stale-project/orphan/room';
import {
  CONTRACTS_PATH_X,
  OWN,
  SCHEMA_X,
  SCHEMA_Z,
  createCall,
  createRoom,
  enterRoom,
  fileOf,
} from '@tests/editor/contracts-outside/support';
import type { Room, RoomOptions } from '@tests/editor/contracts-outside/support';

export {
  CONTRACTS_PATH_X,
  OWN,
  SCHEMA_X,
  SCHEMA_Z,
  createRoom,
  enterRoom,
  guardedWindow,
  waitUntil,
};
export type { Room, RoomOptions };

export const SHEET = SCHEMA_X.file;
export const MANIFEST = 'project.json';
export const OWN_CONTRACTS = fileOf(OWN);
export const OTHER_CONTRACTS = fileOf({ z1: [createCall('z')] }, SCHEMA_Z.id);

interface StoredSheet {
  nodes: { name: string }[];
  edges: { from: { node: string } }[];
}

/** An edit of the sheet: a new name of a node. */
export function nameNode(room: Room, name: string, id = 'n_1'): void {
  room.dispatch({ type: 'updateNode', id, patch: { name } });
}

export function shownNames(room: Room): string[] {
  return room.editor().schema.nodes.map((node) => node.name);
}

export async function writtenNames(room: Room, file = SHEET): Promise<string[]> {
  return (JSON.parse(await room.world.get(file)) as StoredSheet).nodes.map((node) => node.name);
}

export interface LyingPair {
  sheet: string;
  /** In place of the contracts; absent: they stay. */
  pair?: string;
  hasManifest?: boolean;
}

/** Past the application; returns every file as it lies then. */
export async function lay(room: Room, { sheet, pair, hasManifest = true }: LyingPair) {
  await room.world.put(SHEET, sheet);

  if (pair !== undefined) {
    await room.world.put(CONTRACTS_PATH_X, pair);
  }

  if (!hasManifest) {
    await room.world.remove(MANIFEST);
  }

  return room.world.snap();
}

export function dropEntry(room: Room): Promise<void> {
  return room.world.edit((all) => all.filter(({ id }) => id !== SCHEMA_X.id));
}

interface ToldError {
  projectError?: Record<string, unknown>;
}

export function errorOf(error: Error | null | undefined) {
  return (error as ToldError | null | undefined)?.projectError;
}

export function lastError(room: Room) {
  return errorOf(room.open().persistence.lastError);
}

export function refusalOf(room: Room, schemaId: string, file = SHEET) {
  return {
    code: 'schema_mismatch',
    path: room.world.path(file),
    schemaId,
    holds: { name: '', isListed: false },
  };
}

/** The save is refused by the contracts file of `schemaId`, and the folder is `files` to the byte. */
export async function expectRefused(
  room: Room,
  { schemaId, files }: { schemaId: string; files: object },
): Promise<void> {
  expect({
    status: room.status(),
    error: lastError(room),
    isUnsaved: room.open().persistence.hasUnsavedChanges(),
  }).toEqual({
    status: 'error',
    error: expect.objectContaining(refusalOf(room, schemaId)) as unknown,
    isUnsaved: true,
  });
  expect(await room.world.snap()).toEqual(files);
}

/** The autosave has run to its end after an edit. */
export async function untilTried(room: Room, status: 'saved' | 'error', from = 0): Promise<void> {
  await waitUntil(() => {
    expect(room.calls.log.slice(from)).toContain(`readBytes ${SHEET}`);
    expect(room.status()).toBe(status);
  });
}

export function question(room: Room) {
  return room.session.getSnapshot().leaveQuestion;
}
