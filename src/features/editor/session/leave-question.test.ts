import { describe, expect, it } from 'vitest';
import type { DocPart } from '@/common/types/editor/doc-part';
import type { SessionContext } from '@/common/types/features/editor/session/session-context';
import { askLeave } from './leave-question';

/** A context with only what the question reads; `write` ends a save that ran under the question. */
function questionWorld(part: DocPart | null) {
  const disk = { part };
  let endSave = () => {};
  const persistence = {
    lastError: null,
    failure: null,
    get windowOnlyPart() {
      return disk.part;
    },
    onSaveEnd: (listener: () => void) => {
      endSave = listener;

      return () => {};
    },
  };
  const context = {
    state: {
      project: { manifest: { schemas: [{ id: 's', name: 'Orders' }] } },
      session: {
        key: 1,
        schemaId: 's',
        persistence,
        store: { getState: () => ({ hasHalfSavedLink: false }) },
      },
    },
    sessions: { discarded: new Set() },
    question: { onAnswer: null, unwatchSaves: () => {} },
    listeners: new Set(),
  } as unknown as SessionContext;

  function write(left: DocPart | null) {
    disk.part = left;
    endSave();
  }

  return { context, write, asked: () => context.state.leaveQuestion };
}

describe('the question about leaving', () => {
  it('carries the part that is only in the window', () => {
    const world = questionWorld('schema');

    askLeave(world.context, null, () => {});

    expect(world.asked()).toEqual({ name: 'Orders', error: null, windowOnlyPart: 'schema' });
  });

  it.each(['contracts', null] as const)('follows a save under it that leaves %s', (left) => {
    const world = questionWorld('schema');

    askLeave(world.context, null, () => {});

    world.write(left);

    expect(world.asked()?.windowOnlyPart ?? null).toBe(left);
  });
});
