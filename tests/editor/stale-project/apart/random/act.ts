// @vitest-environment node
// One action of the person, then what it did to the disk, told to the model.
import { isStillAway, isFileKept, lostNow, ownSheets } from './disk';
import { followAway, followEntry, followRefusedSave, look } from './model';
import type { Action, Seen } from './model';
import { dirtyNow, note, now, openId, quiet } from './run';
import type { Run } from './run';

type Calls = readonly { path: string }[];

/** A refused rename, and an opening that has looked for the sheet in vain, name every schema that is away. */
async function isRefusedTarget(run: Run, { target, isOpening }: Action, calls: Calls) {
  const hasRead = calls.some(
    (call) => target !== null && call.path.endsWith(run.fileOf.get(target!) ?? ' '),
  );
  const isAway = await isStillAway(run, target);

  const isNotOpened = isOpening && hasRead;

  return isAway || (isNotOpened && openId(run) !== target);
}

type Before = Pick<Seen, 'action' | 'before' | 'recorded'>;

async function watch(run: Run, task: () => unknown, known: Before): Promise<Seen> {
  const { action } = known;
  const from = run.storage.log.length;

  run.refusals = 0;
  await task();
  await quiet(run);
  const calls = run.storage.log.slice(from);
  const writes = calls.filter(
    (call) => call.op === 'writeText' && call.path.endsWith('project.json'),
  );
  // A refused write of `project.json` names those that are away as well; only one that passed brings back or forgets
  const hasLooked = writes.length > 0;
  const hasLearned = writes.length > run.refusals;
  const isRefused = await isRefusedTarget(run, action, calls);
  // A refused save of a sheet names that schema alone
  const isDirtyAway = await isStillAway(run, action.dirty);
  const alone = isDirtyAway ? action.dirty : null;

  return { ...known, hasLearned, hasNamedAll: hasLooked || isRefused, alone };
}

async function tellModel(run: Run, ids: string[], seen: Seen) {
  const after = await run.world.entries();

  for (const id of ids) {
    const entry = after.find((listedEntry) => listedEntry.id === id);

    if (entry === undefined) {
      await followRefusedSave(run, id, seen);
    } else {
      followEntry(run, entry, seen);
    }

    await followAway(run, id, seen);
  }

  if (run.window !== null && !now(run).returned.includes(run.window)) {
    run.window = null;
  }

  look(run);
}

export async function act(
  run: Run,
  task: () => unknown,
  request: Partial<Action> & Pick<Action, 'dirty'>,
) {
  const action: Action = { pressed: null, target: null, isOpening: false, ...request };
  const ids = [...run.fileOf.keys()];
  const before = await lostNow(run, ids);
  const recorded = new Set((await run.world.entries()).map((listedEntry) => listedEntry.id));

  if (action.pressed !== null) {
    run.asked.add(action.pressed);
  }

  const seen = await watch(run, task, { action, before, recorded });

  await tellModel(run, ids, seen);
}

/** A save asked for with nothing edited: no sheet that lay there as the schema's own is another after it. */
export async function saveAsked(run: Run, task: () => unknown, pressed: string | null) {
  const dirty = dirtyNow(run);
  const lay = dirty === null ? await ownSheets(run) : new Map<string, string>();
  const id = openId(run);

  if (dirty === null && pressed !== null && lay.has(run.fileOf.get(id!)!)) {
    note(run, 'pressed over a sheet that lies there');
  }

  await act(run, task, { dirty, pressed });

  for (const [file, content] of lay) {
    const isKept = await isFileKept(run, file, content);

    if (!isKept) {
      run.changed = `${file} was changed by a save with nothing edited`;
    }
  }
}
