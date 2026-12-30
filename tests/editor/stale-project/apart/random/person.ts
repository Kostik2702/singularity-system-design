// @vitest-environment node
// The steps of the person at the window.
import { isLostBarShown } from '@/features/editor/screen/project-session';
import { act, saveAsked } from './act';
import { dirtyNow, note, now, openId, settleQuestion } from './run';
import type { Run } from './run';
import { pickAt } from './steps';
import type { Turn } from './steps';

export function editSheet(run: Run) {
  const current = now(run).session;

  if (current === null || current.store.getState().schema.nodes.length === 0) {
    return;
  }

  run.place += 8;
  current.store
    .getState()
    .dispatch({ type: 'moveNodes', moves: [{ id: 'n_1', x: run.place, y: 0 }] });
  run.wanted.set(current.schemaId, run.place);
}

export async function askSave(run: Run) {
  const current = now(run).session;

  if (current === null) {
    return;
  }

  const pressed =
    dirtyNow(run) === null && isLostBarShown(now(run), { isAutosaveOn: run.autosave })
      ? current.schemaId
      : null;

  await saveAsked(run, () => current.persistence.save(), pressed);
}

export async function pressButton(run: Run) {
  const isShown =
    now(run).session !== null && isLostBarShown(now(run), { isAutosaveOn: run.autosave });

  if (!isShown) {
    return;
  }

  note(run, 'the button pressed');
  await saveAsked(run, () => run.session.saveLost(), openId(run));
}

export async function openSchema(run: Run, { at, listed }: Turn) {
  const entry = pickAt(listed, at);

  if (!entry || entry.id === openId(run)) {
    return;
  }

  await act(
    run,
    async () => {
      run.session.select(entry.id);
      await settleQuestion(run);
    },
    {
      dirty: dirtyNow(run),
      target: entry.id,
      isOpening: true,
    },
  );
}

export async function createSchema(run: Run, { at, listed }: Turn) {
  if (listed.length > 6) {
    return;
  }

  const known = new Set(run.fileOf.keys());

  await act(
    run,
    async () => {
      void run.session.create(`new ${at}`);
      await settleQuestion(run);
    },
    { dirty: dirtyNow(run) },
  );

  for (const listedEntry of await run.world.entries()) {
    if (!known.has(listedEntry.id)) {
      run.fileOf.set(listedEntry.id, listedEntry.file);
    }
  }
}

export async function renameSchema(run: Run, { at, listed }: Turn) {
  const entry = pickAt(listed, at);

  if (entry) {
    await act(run, () => run.session.rename(entry.id, `${entry.name.slice(0, 6)}${at}`), {
      dirty: null,
      target: entry.id,
    });
  }
}

async function removeByAct(run: Run, id: string) {
  let isRemoved = false;

  await act(
    run,
    async () => {
      isRemoved = (await run.session.remove(id)).ok;

      return isRemoved;
    },
    { dirty: null, toDelete: id },
  );

  return isRemoved;
}

export async function deleteSchema(run: Run, { at, listed }: Turn) {
  if (listed.length < 3) {
    return;
  }

  const entry = pickAt(listed, at)!;
  const isRemoved = await removeByAct(run, entry.id);

  if (!isRemoved) {
    return;
  }

  for (const all of [run.fileOf, run.away, run.wanted]) {
    all.delete(entry.id);
  }

  for (const all of [run.half, run.asked]) {
    all.delete(entry.id);
  }

  run.waiting = run.waiting.filter((id) => id !== entry.id);
}
