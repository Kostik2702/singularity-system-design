// What the person does on the stand: edits, the reversal of `e1`, answers and ways out of the schema.
import { act } from '@testing-library/react';
import { expect } from 'vitest';
import type { createCloseGuard } from '@/app/close-guard';
import type { ScriptedStorage } from '@/storage/testing/scripted-storage';
import type { Ids, Paths } from './project';
import type { ProjectSession } from './session';

export const READ_CONTRACTS = 'readText schemas/alpha.contracts.json';

type Snapshot = ReturnType<ProjectSession['getSnapshot']>;

// Named here and not imported from the `.tsx`: the config of the node tests takes in every `.ts` of the tests
interface Commands {
  isReversePending: boolean;
  reverseEdge(id: string): Promise<unknown> | void;
}

export interface Hands {
  storage: ScriptedStorage;
  session: ProjectSession;
  paths: Paths;
  ids: Ids;
  box: { commands: Commands };
  guard: ReturnType<typeof createCloseGuard>;
  onLeave: { mock: { calls: unknown[] } };
  calls: () => string[];
  calm: (turns?: number) => Promise<void>;
}

export type Way = 'to the projects' | 'open Beta' | 'create';
const WAYS: Record<Way, { go(hands: Hands): void; taken(hands: Hands): boolean }> = {
  'to the projects': {
    go: (hands) => hands.session.leave(),
    taken: (hands) => hands.onLeave.mock.calls.length > 0,
  },
  'open Beta': {
    go: (hands) => hands.session.select(hands.ids.beta),
    taken: (hands) => (hands.session.getSnapshot().session?.schemaId ?? null) === hands.ids.beta,
  },
  create: {
    go: (hands) => {
      void hands.session.create('Delta');
    },
    taken: (hands) => hands.session.getSnapshot().session?.store.getState().schema.name === 'Delta',
  },
};

export const ALL_WAYS = Object.keys(WAYS) as Way[];

export function waysOf(hands: Hands) {
  return {
    async go(way: Way): Promise<void> {
      act(() => WAYS[way].go(hands));
      await hands.calm();
    },
    taken: (way: Way): boolean => WAYS[way].taken(hands),
  };
}

export function answersOf({ session, guard, calm }: Hands) {
  return {
    async release(held: { release(): void }) {
      held.release();
      await calm();
    },
    answer: async (answer: 'save' | 'discard' | 'cancel') => {
      act(() => session.answerLeave(answer));
      await calm();
    },
    answerWindow: async (answer: 'save' | 'discard' | 'cancel' | 'wait') => {
      act(() => guard.answer(answer));
      await calm();
    },
  };
}

export function editsOf(hands: Hands, alpha: NonNullable<Snapshot['session']>) {
  const { storage, paths, box, calls, calm } = hands;
  const editor = () => alpha.store.getState();
  const dispatch = (command: unknown) =>
    act(() => {
      expect(editor().dispatch(command as never)).toMatchObject({ ok: true });
    });
  /** "Reverse" pressed on `e1`; an exception of the read is the caller's own event and is not looked at here. */
  const press = () =>
    act(() => {
      void box.commands.reverseEdge('e1')?.catch(() => undefined);
    });

  return {
    editor,
    dispatch,
    rename: (name: string) => dispatch({ type: 'updateNode', id: 'a', patch: { name } }),
    press,
    /** "Reverse" pressed, the read of the contracts of Alpha is parked. */
    async wait() {
      const held = storage.hold('readText', (filePath) => filePath === paths.contracts);

      await press();
      await held.reached;
      await calm();
      expect(box.commands.isReversePending).toBe(true);
      expect(calls().filter((call) => call === READ_CONTRACTS)).toHaveLength(1);

      return held;
    },
  };
}
