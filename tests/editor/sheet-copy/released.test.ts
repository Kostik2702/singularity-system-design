// @vitest-environment node
// The texts of a sheet are held by its session alone, two at the most, and by nothing once the session is replaced.
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { afterEach, expect, it, vi } from 'vitest';
import type { KnownSheet } from '@/common/types/storage/projects/schema/sheet';
import { SCHEMA_Z, SHEET, cleanUp, goTo, move, openSheetRoom, park, saveMove } from './support';

/** What the session gave to the storage and what it was given back, every object once. */
const watched: WeakRef<KnownSheet>[] = [];
/** How many texts of a sheet went with each write. */
const textCounts: number[] = [];

function watch(known: KnownSheet): void {
  if (watched.every((ref) => ref.deref() !== known)) {
    watched.push(new WeakRef(known));
  }
}

// The one place where what a session knows leaves it: every object is watched from there
vi.mock('@/storage/projects', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/storage/projects')>();

  return {
    ...original,
    saveSchema: (async (place, schema, options) => {
      if (options?.known) {
        textCounts.push(
          Object.values(options.known).filter((value) => typeof value === 'string').length,
        );
        watch(options.known);
      }

      const result = await original.saveSchema(place, schema, options);

      if (result.sheet) {
        watch(result.sheet.known);
      }

      return result;
    }) satisfies typeof original.saveSchema,
  };
});

afterEach(cleanUp);

/** Frees whatever nothing refers to; a reference made in this task is let go by the next one. */
async function collectGarbage(): Promise<void> {
  setFlagsFromString('--expose-gc');
  const collect = runInNewContext('gc') as () => void;

  for (let i = 0; i < 3; i += 1) {
    await new Promise((resolve) => setTimeout(resolve));
    collect();
  }
}

function heldCount(): number {
  return watched.filter((ref) => ref.deref() !== undefined).length;
}

it('five writes, a refusal and a repeat leave one set of texts, the next diagram leaves none', async () => {
  const room = await openSheetRoom();

  for (const place of [51, 52, 53, 54, 55]) {
    await saveMove(room, place);
  }

  room.calls.failNext('writeText', SHEET);
  await saveMove(room, 56);
  await saveMove(room, 57);
  const held = park(room, 'writeText', SHEET);

  move(room, 58);
  const saving = room.save();

  await held.reached;
  await collectGarbage();
  const heldWhileWriting = heldCount();

  held.go();
  await saving;
  await goTo(room, SCHEMA_Z.id);
  await collectGarbage();

  expect({ textCounts, heldWhileWriting, heldAfterLeaving: heldCount() }).toEqual({
    textCounts: [1, 1, 1, 1, 1, 1, 2, 1],
    heldWhileWriting: 1,
    heldAfterLeaving: 0,
  });
});
