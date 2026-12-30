// @vitest-environment node
// What every kind of step does.
import {
  eraseEntry,
  eraseFile,
  free,
  hinder,
  keep,
  putBack,
  refuse,
  refuseSheet,
  takeSchema,
} from './other-program';
import {
  askSave,
  createSchema,
  deleteSchema,
  editSheet,
  openSchema,
  pressButton,
  renameSchema,
} from './person';
import { note, now } from './run';
import type { Run } from './run';
import type { Step, Turn } from './steps';

const ACTIONS: Record<Step['kind'], (run: Run, turn: Turn) => unknown> = {
  take: takeSchema,
  put: putBack,
  'put other': putBack,
  'put files': putBack,
  'put entry': putBack,
  'erase file': eraseFile,
  'erase entry': eraseEntry,
  edit: editSheet,
  save: askSave,
  button: pressButton,
  open: openSchema,
  create: createSchema,
  rename: renameSchema,
  delete: deleteSchema,
  'refuse the record': (run) => refuse(run, 'project.json'),
  'refuse the sheet': refuseSheet,
  hinder,
  free,
  keep,
};

export async function step(run: Run, { kind, at }: Step) {
  const entries = await run.world.entries();
  const listed = now(run).project.manifest.schemas;

  if (run.window !== null && kind !== 'keep' && !/^(take|put|erase)/.test(kind)) {
    return;
  }

  note(run, kind);
  await ACTIONS[kind](run, { kind, at, entries, listed });
}
