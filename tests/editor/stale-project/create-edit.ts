// SSD-876 (tester): what the scenarios of a creation with an edit of the open schema share. X is open, Z is being
// created. The expectations come from the scenarios S-3…S-17 and the rules FR-1…FR-7 of the ticket.
import { expect, vi } from 'vitest';
import { X } from '@tests/storage/stale-project/support';
import { MANIFEST, park, parkedIn } from './move';
import type { Stage } from './stage';

export { MANIFEST, X, park, parkedIn };
export type { Stage };

/** Shorter than the limit of a test: what never comes fails by its own assertion. */
export const until = (check: () => void | Promise<void>) =>
  vi.waitFor(check, { timeout: 3000, interval: 10 });

export const NEW = 'schemas/new.json';
export const P0 = { x: 0, y: 0 };
export const P1 = { x: 96, y: 96 };

export const shift = (s: Stage) => s.dispatch({ type: 'moveNodes', moves: [{ id: 'n_1', ...P1 }] });
export const place = (s: Stage) => s.editor().schema.layout.nodes.n_1;
export const renameNode = (s: Stage, name = 'Edited') =>
  s.dispatch({ type: 'updateNode', id: 'n_1', patch: { name } });
export const nodeName = (s: Stage) => s.editor().schema.nodes.find((n) => n.id === 'n_1')!.name;
export const unsaved = (s: Stage) => s.open().persistence.hasUnsavedChanges();
export const busy = (s: Stage) => s.session.getSnapshot().isBusy;
export const openName = (s: Stage) => s.editor().schema.name;

/** The names in the list of the window and in project.json; both must say the same. */
export async function listed(s: Stage): Promise<string[]> {
  const shown = s.session.getSnapshot().project.manifest.schemas.map((e) => e.name);

  expect((await s.w.entries()).map((e) => e.name)).toEqual(shown);

  return shown;
}

export async function onDisk(s: Stage) {
  const file = JSON.parse(await s.w.get(X.file)) as {
    nodes: { id: string; name: string }[];
    layout: { nodes: { n_1: { x: number; y: number } } };
  };

  return { name: file.nodes.find((n) => n.id === 'n_1')!.name, place: file.layout.nodes.n_1 };
}

/** How many times the question of the way out came up from now on. */
export function questions(s: Stage): () => number {
  let shown = s.question() !== null;
  let count = 0;

  s.session.subscribe(() => {
    const now = s.question() !== null;

    if (now && !shown) {
      count += 1;
    }

    shown = now;
  });

  return () => count;
}

/** A creation that stands at the write of the file of Z. */
export async function creating(s: Stage) {
  const gate = park(s, NEW);
  const done = s.session.create('new');

  await parkedIn(gate, done);

  return { done, go: gate.go };
}

// The mouse as Chromium sends it: the first button is `pointerdown` + `mousedown`, every other one is a `pointermove`
// with the new `buttons` and a mouse event of its own; the last release is `pointerup` + `mouseup`.
const send = (type: string, buttons: number) => {
  const init = { bubbles: true, buttons, pointerId: 1 };

  document.dispatchEvent(
    type.startsWith('pointer') ? new PointerEvent(type, init) : new MouseEvent(type, init),
  );
};

export const mouse = {
  press: () => (send('pointerdown', 1), send('mousedown', 1)),
  move: (buttons = 1) => send('pointermove', buttons),
  more: (buttons: number) => (send('pointermove', buttons), send('mousedown', buttons)),
  less: (buttons: number) => (send('pointermove', buttons), send('mouseup', buttons)),
  release: () => (send('pointerup', 0), send('mouseup', 0)),
  cancel: () => send('pointercancel', 0),
};
