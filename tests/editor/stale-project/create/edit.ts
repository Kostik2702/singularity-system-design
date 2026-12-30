// What the scenarios of a creation with an edit of the open schema share: X is open, Z is being created.
import { expect, vi } from 'vitest';
import { SCHEMA_X } from '@tests/storage/stale-project/support';
import { MANIFEST, park, parkedIn } from '@tests/editor/stale-project/move';
import type { Stage } from '@tests/editor/stale-project/stage';

export { MANIFEST, SCHEMA_X, park, parkedIn };
export type { Stage };

/** Shorter than the limit of a test: what never comes fails by its own assertion. */
export function until(check: () => void | Promise<void>) {
  return vi.waitFor(check, { timeout: 3000, interval: 10 });
}

export const NEW = 'schemas/new.json';
export const START_PLACE = { x: 0, y: 0 };
export const MOVED_PLACE = { x: 96, y: 96 };

export function shift(stage: Stage) {
  stage.dispatch({ type: 'moveNodes', moves: [{ id: 'n_1', ...MOVED_PLACE }] });
}

export function place(stage: Stage) {
  return stage.editor().schema.layout.nodes.n_1;
}

export function renameNode(stage: Stage, name = 'Edited') {
  stage.dispatch({ type: 'updateNode', id: 'n_1', patch: { name } });
}

export function nodeName(stage: Stage) {
  return stage.editor().schema.nodes.find((node) => node.id === 'n_1')!.name;
}

export function unsaved(stage: Stage) {
  return stage.open().persistence.hasUnsavedChanges();
}

export function busy(stage: Stage) {
  return stage.session.getSnapshot().isBusy;
}

export function openName(stage: Stage) {
  return stage.editor().schema.name;
}

/** The names in the list of the window and in project.json; both must say the same. */
export async function listed(stage: Stage): Promise<string[]> {
  const shown = stage.session.getSnapshot().project.manifest.schemas.map((entry) => entry.name);

  expect((await stage.world.entries()).map((entry) => entry.name)).toEqual(shown);

  return shown;
}

export async function onDisk(stage: Stage) {
  const file = JSON.parse(await stage.world.get(SCHEMA_X.file)) as {
    nodes: { id: string; name: string }[];
    layout: { nodes: { n_1: { x: number; y: number } } };
  };

  return { name: file.nodes.find((node) => node.id === 'n_1')!.name, place: file.layout.nodes.n_1 };
}

/** How many times the question of the way out came up from now on. */
export function questions(stage: Stage): () => number {
  let isAsked = stage.question() !== null;
  let count = 0;

  stage.session.subscribe(() => {
    const isAskedNow = stage.question() !== null;

    if (isAskedNow && !isAsked) {
      count += 1;
    }

    isAsked = isAskedNow;
  });

  return () => count;
}

/** A creation that stands at the write of the file of Z. */
export async function creating(stage: Stage) {
  const gate = park(stage, NEW);
  const done = stage.session.create('new');

  await parkedIn(gate, done);

  return { done, go: gate.go };
}

// The mouse as Chromium sends it: the first button is `pointerdown` + `mousedown`, every other one is a `pointermove`
// with the new `buttons` and a mouse event of its own; the last release is `pointerup` + `mouseup`.
function send(type: string, buttons: number) {
  const init = { bubbles: true, buttons, pointerId: 1 };

  document.dispatchEvent(
    type.startsWith('pointer') ? new PointerEvent(type, init) : new MouseEvent(type, init),
  );
}

export const mouse = {
  press: () => {
    send('pointerdown', 1);
    send('mousedown', 1);
  },
  move: (buttons = 1) => send('pointermove', buttons),
  more: (buttons: number) => {
    send('pointermove', buttons);
    send('mousedown', buttons);
  },
  less: (buttons: number) => {
    send('pointermove', buttons);
    send('mouseup', buttons);
  },
  release: () => {
    send('pointerup', 0);
    send('mouseup', 0);
  },
  cancel: () => send('pointercancel', 0),
};
