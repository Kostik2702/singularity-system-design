// The state of a run at its start: the window over the disk and nothing seen yet.
import { vi } from 'vitest';
import { SCHEMA_D, SCHEMA_X, SCHEMA_Z } from '@tests/storage/stale-project/support';
import type { World } from '@tests/storage/stale-project/support';
import { Meddler } from '@tests/storage/stale-project/meddler';
import { CONTRACTS_PATH_X, edited } from '@tests/editor/stale-project/stage';
import { OF_SCHEMA_Z } from '@tests/editor/stale-project/move';
import { json, mark, sheetOf, withLying } from './documents';
import type { Sheet, Run, RunInput, FirstTexts } from './shapes';
import { sheetInWindow } from './watch';
import { nothingKnown } from './copy-rules';
import { withLandings } from './landing';
import type { Landings } from './landing';

/** The window over the disk, with the other program inside every operation of it. */
async function openWindow({ autosave, isLying }: RunInput) {
  let meddler: Meddler | undefined;
  const landings: Landings = { next: null, writes: [], events: new Set() };
  const stage = await edited({
    autosave,
    seeds: [SCHEMA_X, SCHEMA_Z, SCHEMA_D],
    wrap: (tap, world) => {
      if (isLying) {
        void world
          .get(CONTRACTS_PATH_X)
          .then((contracts) => world.put(CONTRACTS_PATH_X, withLying(contracts, 'load')));
      }

      meddler = new Meddler(withLandings(tap, landings), world.dir);

      return meddler;
    },
  });

  if (meddler === undefined) {
    throw new Error('the stage was made without its storage wrapped');
  }

  return { stage, meddler, landings };
}

async function firstTexts(input: RunInput, room: World): Promise<FirstTexts> {
  return {
    schemaText: await room.get(SCHEMA_X.file),
    contracts: mark(input, await room.get(CONTRACTS_PATH_X), 'first'),
  };
}

export async function createScene(input: RunInput): Promise<Run> {
  const { autosave, counts, isLying } = input;

  vi.useFakeTimers();
  const { stage, meddler, landings } = await openWindow(input);
  const { world: room } = stage;
  const manifest = room.path('project.json');
  const ofSchemaZ = await room.get(OF_SCHEMA_Z[1]);
  const first = await firstTexts(input, room);
  const run: Run = {
    autosave,
    isLying,
    counts,
    meddler,
    stage,
    room,
    manifest,
    ofSchemaZ,
    first,
    outsideCount: 0,
    foreign: new Set(),
    isSheetTheirs: false,
    renames: new Set(),
    title: 0,
    isGivenUp: false,
    asked: new Set(),
    bare: null,
    left: null,
    leftLagging: new Set(),
    starts: [],
    passes: [],
    followed: null,
    openedAt: 0,
    isSaving: false,
    givenUpAt: 0,
    isLacking: false,
    judgedEvents: 0,
    isHalfLoaded: false,
    landings,
    sheetKnowledge: nothingKnown(),
  };

  run.asked.add(sheetInWindow(run)).add(sheetOf(json<Sheet>(first.schemaText)!));

  return run;
}
