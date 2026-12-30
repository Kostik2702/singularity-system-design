// Leaving a schema and closing the window wait for the save under way, and "Don't save" never leaves half of a reversal
// on disk. Production wiring over real files (../support.ts). Expectations come from the required behaviour, never from
// the code. See also tests/e2e/save/leave-wait.spec.ts and ../journal.test.ts.
import { promises as fs } from 'node:fs';
import { expect, vi } from 'vitest';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import { ProjectOpError } from '@/features/app-context/project-error-text';
import {
  diskOf,
  go,
  leaveQuestionOf,
  reverse,
  type Point,
  type Way,
  type World,
} from '@tests/storage/reverse-edge/support';
import { openState } from '@tests/storage/reverse-edge/open-state';

// Written literally from the requirement, not from the constants of the code.
export const CLOSE_WAIT_LIMIT_MS = 5000;
export const AUTOSAVE_DELAY_MS = 1000;

export const STRAIGHT = { from: 'orders', dir: 'forward', agree: true };
export const REVERSED = { from: 'billing', dir: 'backward', agree: true };
/** The contracts are reversed on disk and the edge is not. */
export const HALF = { from: 'orders', dir: 'backward', agree: false };

export function snapshot(world: World) {
  return world.session.getSnapshot();
}

export function status(world: World) {
  return world.open().persistence.status;
}

/** The button "Save" and Ctrl+S. */
export function save(world: World) {
  void world.open().persistence.save();
}

export function renameNode(world: World, name: string) {
  expect(openState(world).dispatch({ type: 'updateNode', id: 'orders', patch: { name } })).toEqual({
    ok: true,
  });
}

export function nameInEditor(world: World) {
  return openState(world).schema.nodes.find((node) => node.id === 'orders')?.name;
}

export async function nameOnDisk(world: World) {
  return (JSON.parse(await fs.readFile(world.schemaAbsolutePath, 'utf8')) as SchemaFile).nodes.find(
    (node) => node.id === 'orders',
  )?.name;
}

export function reasonPath(error: Error | null | undefined) {
  return error instanceof ProjectOpError ? error.projectError.path : null;
}

export function fileOf(world: World, point: Point) {
  if (point === 'C') {
    return world.contractsAbsolutePath;
  }

  if (point === 'S') {
    return world.schemaAbsolutePath;
  }

  return world.manifestAbsolutePath;
}

/** Only the timers of the app are fake: the files are real and need the real clock. */
export function fakeClock() {
  return vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
}

/** `e1` is reversed, "Save" is pressed and its write is held at `point`. */
export async function heldSave(world: World, point: Point) {
  const disk = diskOf(world);
  const held = disk.hold(point);

  reverse(world);
  save(world);
  await held.reached;

  return { disk, held };
}

/** The question about leaving is open over a reversal nothing of which is written. */
export function askedOver(world: World, way: Way) {
  const disk = diskOf(world);

  reverse(world);
  go(world, way);
  expect(leaveQuestionOf(world)).toEqual({ name: 'Orders', error: null });

  return disk;
}

export function expectHalfQuestion(world: World, point: Point | null) {
  expect(leaveQuestionOf(world)).toMatchObject({ name: 'Orders', hasHalfSavedLink: true });

  if (point === null) {
    expect(leaveQuestionOf(world)!.error).toBeNull();
  } else {
    expect(reasonPath(leaveQuestionOf(world)!.error)).toBe(fileOf(world, point));
  }
}
