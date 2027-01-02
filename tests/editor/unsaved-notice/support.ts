// What is said after a refused "Save": the bar over the sheet and the window after the screen fell. Every text is typed
// by hand from the table the owner approved, not taken from the application.
import { expect } from 'vitest';
import { noticeText } from '@/features/editor/screen/errors';
import { i18n } from '@/i18n';
import {
  CONTRACTS_PATH_X,
  MANIFEST,
  SCHEMA_X,
  SHEET,
  lay,
  question,
  reverse,
  waitUntil,
} from '@tests/editor/undo-after-refusal/support';
import type { Room } from '@tests/editor/undo-after-refusal/support';
import { goAway } from '@tests/editor/only-copy-question/support';

export const BAR = {
  schema: 'Схема остаётся открытой: она есть только в этом окне, на диск не записана.',
  contracts: 'Схема остаётся открытой: её контракты есть только в этом окне, на диск не записаны.',
  changes: 'Несохранённые правки не удалось сохранить. Текущая схема остаётся открытой.',
};

const LEFT_CHANGES = 'Последние правки не удалось сохранить при выходе из редактора.';
const LEFT_CONTRACTS =
  'Контракты схемы не удалось сохранить при выходе из редактора. На диске их нет.';

export const LEFT = {
  schema: {
    title: 'Схема не сохранена',
    text: 'Схему не удалось сохранить при выходе из редактора. На диске её нет.',
  },
  contracts: { title: 'Контракты не сохранены', text: LEFT_CONTRACTS },
  both: { title: 'Правки не сохранены', text: `${LEFT_CHANGES} ${LEFT_CONTRACTS}` },
  changes: { title: 'Правки не сохранены', text: LEFT_CHANGES },
};

/** The text of the upper bar; `null` when there is no bar. */
export function barOf(room: Room): string | null {
  const { notice } = room.session.getSnapshot();

  return notice === null ? null : noticeText(i18n.t, notice);
}

/** Every text of the upper bar from now on, `null` for none, each change once. */
export function watchBar(room: Room): (string | null)[] {
  const seen = [barOf(room)];

  room.session.subscribe(() => {
    const now = barOf(room);

    if (now !== seen.at(-1)) {
      seen.push(now);
    }
  });

  return seen;
}

/** The person goes away, answers "Save", the save is refused, and the diagram stays open. */
export async function stay(room: Room): Promise<void> {
  await goAway(room);
  room.session.answerLeave('save');

  await waitUntil(() => {
    expect(question(room)).toBeNull();
    expect(room.session.getSnapshot().isBusy).toBe(false);
  });

  expect(room.open().schemaId, 'the diagram stays open').toBe(SCHEMA_X.id);
  expect(room.status()).toBe('error');
}

/** The disk does not let this file be written from now on. */
export function refuseWrites(room: Room, file: string): void {
  room.calls.fails = (entry) => entry === `writeText ${file}`;
}

export function mendDisk(room: Room): void {
  room.calls.fails = null;
}

/** The contracts are written turned round, the sheet is refused by the disk from now on. */
export async function writeHalf(room: Room): Promise<void> {
  await reverse(room);
  refuseWrites(room, SHEET);
  await room.save();
  expect(room.status()).toBe('error');
  expect(room.editor().hasHalfSavedLink).toBe(true);
}

/** Another project takes the folder: only `project.json` tells of it. */
export async function swapProject(room: Room): Promise<void> {
  const manifest = JSON.parse(await room.world.get(MANIFEST)) as { id: string };

  await lay(room, { [MANIFEST]: JSON.stringify({ ...manifest, id: 'prj_other' }) });
}

/** What the lower red bar says: the file that was refused. */
export function refusedFile(room: Room): string | undefined {
  const { failure } = room.open().persistence;

  if (failure === null || failure === undefined) {
    return undefined;
  }

  return failure.isContractsOnly ? CONTRACTS_PATH_X : SHEET;
}
