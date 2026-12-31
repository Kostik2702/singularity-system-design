// @vitest-environment node
// With nobody else at the disk: every call, its order and its path, and what stands below the sheet after each step.
// The lists are those of the application before refusals were remembered (a6ab5e6e).
import { afterEach, expect, it } from 'vitest';
import {
  SCHEMA_Z,
  cleanUp,
  enterRoom,
  guardedWindow,
  nameNode,
  question,
  redo,
  undo,
  waitUntil,
} from './support';
import type { Room } from './support';

afterEach(cleanUp);

const STEPS: [string, (room: Room) => void][] = [
  ['name', (room) => nameNode(room, 'mine')],
  ['undo name', undo],
  ['redo name', redo],
  ['title', (room) => room.title('mine')],
  ['undo title', undo],
  ['redo title', redo],
];

async function playSteps(autosave: boolean) {
  const room = await enterRoom({ autosave });
  const seen: Record<string, string[]> = {};
  const note = (step: string) => {
    seen[step] = [room.status(), ...room.calls.log];
    room.calls.log = [];
  };

  for (const [step, act] of STEPS) {
    act(room);
    note(step);
  }

  await room.save();
  note('save');
  undo(room);
  note('undo saved');

  if (!autosave) {
    await room.save();
  }

  room.session.select(SCHEMA_Z.id);
  await waitUntil(() => expect(room.open().schemaId).toBe(SCHEMA_Z.id));
  expect(question(room)).toBeNull();
  note('leave');
  const request = guardedWindow(room.session, { autosave }).closeWindow();

  await waitUntil(() => expect(request.state).toBe('closed'));
  note('close');

  return seen;
}

const STAMP = ['readText project.json', 'writeText project.json'];
const WRITE_OF_CONTRACTS = [
  'readText project.json',
  'readBytes schemas/x.json',
  'fileMark schemas/x.contracts.json',
  'writeText schemas/x.contracts.json',
  'fileMark schemas/x.contracts.json',
  ...STAMP,
];

it.each([true, false])(
  'autosave %s: the calls and the states are those of before',
  async (autosave) => {
    expect(await playSteps(autosave)).toEqual({
      name: ['dirty'],
      'undo name': ['saved'],
      'redo name': ['dirty'],
      title: ['dirty'],
      'undo title': ['dirty'],
      'redo title': ['dirty'],
      save: [
        'saved',
        'readText project.json',
        'readBytes schemas/x.json',
        'writeText schemas/x.json',
        ...STAMP,
        ...WRITE_OF_CONTRACTS,
      ],
      'undo saved': ['dirty'],
      leave: ['saved', ...WRITE_OF_CONTRACTS, 'readText schemas/z.json'],
      close: ['saved'],
    });
  },
);
