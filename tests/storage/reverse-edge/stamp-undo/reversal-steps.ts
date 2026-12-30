// The schema is written, the `project.json` stamp is not: it stays unsaved until the screen is on disk, "Don't save"
// shows only while both files agree. Real files (../support.ts); expected values never come from the code.
import { promises as fs } from 'node:fs';
import { expect, vi } from 'vitest';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import {
  diskOf,
  reverse,
  createWorld,
  type World,
  type WorldOptions,
} from '@tests/storage/reverse-edge/support';
import { openState } from '@tests/storage/reverse-edge/open-state';

// Written literally from the requirement, not from the constants of the code.
export const AUTOSAVE_DELAY_MS = 1000;

export const STRAIGHT = { from: 'orders', dir: 'forward', agree: true };
export const REVERSED = { from: 'billing', dir: 'backward', agree: true };
/** The contracts are straight again on disk and the edge is not. */
export const HALF = { from: 'billing', dir: 'forward', agree: false };

export function status(world: World) {
  return world.open().persistence.status;
}

export function unsaved(world: World) {
  return world.session.unsavedWork.hasUnsavedChanges();
}

/** The button "Save" and Ctrl+S, to the end of the write. */
export function save(world: World) {
  return world.open().persistence.save();
}

export async function schemaOnDisk(world: World) {
  return JSON.parse(await fs.readFile(world.schemaAbsolutePath, 'utf8')) as SchemaFile;
}

export async function nameOnDisk(world: World) {
  return (await schemaOnDisk(world)).nodes.find((node) => node.id === 'orders')?.name;
}

export function renameNode(world: World, name = 'Renamed') {
  expect(openState(world).dispatch({ type: 'updateNode', id: 'orders', patch: { name } })).toEqual({
    ok: true,
  });
}

/** Only the timers of the app are fake: the files are real and need the real clock. */
export function fakeClock() {
  return vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
}

/** An edit is saved, and the write fails at the last stamp; then the disk works again. */
export async function failedAtLastStamp(
  edit: (world: World) => void = reverse,
  options: WorldOptions = {},
) {
  const world = await createWorld({ hasOtherSchema: true, ...options });
  const disk = diskOf(world);

  edit(world);
  disk.failing.add('S-stamp');
  await save(world);
  expect(status(world)).toBe('error');
  disk.failing.clear();
  disk.written.length = 0;

  return { world, disk };
}
