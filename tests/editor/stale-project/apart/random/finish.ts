// @vitest-environment node
// The end of a run: nothing is in the way any more, so what is unsaved is saved and every window is answered.
import { act } from './act';
import { isLost, sheet } from './disk';
import { close, look } from './model';
import { wrong } from './rules';
import { dirtyNow, note, now, openId } from './run';
import type { Run } from './run';

async function saveWhatIsLeft(run: Run) {
  for (let i = 0; i < 2; i += 1) {
    const current = now(run).session;

    if (current !== null && current.persistence.status !== 'saved') {
      await act(run, () => current.persistence.save(), { dirty: dirtyNow(run) });
    }
  }
}

function isListed(run: Run, id: string) {
  return now(run).project.manifest.schemas.some((listedEntry) => listedEntry.id === id);
}

async function otherOnDisk(run: Run) {
  let last: { id: string } | undefined;

  for (const listedEntry of await run.world.entries()) {
    if (listedEntry.id === openId(run) || now(run).removed.has(listedEntry.id)) {
      continue;
    }

    const found = await sheet(run, listedEntry.file);

    if (found?.id === listedEntry.id) {
      last ??= listedEntry;
    }
  }

  return last !== undefined && isListed(run, last.id) ? last : undefined;
}

// A schema whose file is there: its rename is a write that passes
async function renameAnother(run: Run) {
  const last = await otherOnDisk(run);

  if (last === undefined) {
    note(run, 'nothing to rename');
  } else {
    await act(run, () => run.session.rename(last.id, 'the end'), { dirty: null });
  }

  return last;
}

function areWindowsEnded(run: Run) {
  for (let i = 0; run.window !== null || run.open !== null; i += 1) {
    if (i > 8) {
      return false;
    }

    close(run);
    look(run);
  }

  return true;
}

async function wrongList(run: Run) {
  const onDisk = (await run.world.entries()).map((listedEntry) => listedEntry.id);
  const list = now(run).project.manifest.schemas.map((listedEntry) => listedEntry.id);
  const current = openId(run);
  const own = current !== null && !onDisk.includes(current) ? [current] : [];

  if ([...list].sort().join() !== [...onDisk, ...own].sort().join()) {
    return `the end: the list ${list.join()}, the disk ${onDisk.join()}`;
  }

  if (own.length === 0) {
    return null;
  }

  const isAway = await isLost(run, own[0]!, run.fileOf.get(own[0]!)!);

  return isAway ? null : 'the end: open, not lost, no entry';
}

async function wrongEdits(run: Run, hasRenamed: boolean) {
  const onDisk = (await run.world.entries()).map((listedEntry) => listedEntry.id);

  for (const [id, x] of run.wanted) {
    if (hasRenamed && !onDisk.includes(id)) {
      return `the end: the edited ${id} has no entry`;
    }

    const savedX = (await sheet(run, run.fileOf.get(id)!))?.layout.nodes.n_1?.x;

    if (savedX !== x) {
      return `the end: the edit of ${id} is not on the disk: ${savedX}, wanted ${x}`;
    }
  }

  return null;
}

export async function finish(run: Run): Promise<string | null> {
  run.storage.forget();
  run.isHindered = false;
  await saveWhatIsLeft(run);
  const last = await renameAnother(run);

  look(run);

  if (!areWindowsEnded(run)) {
    return 'the windows do not end';
  }

  const why = await wrong(run);

  if (why !== null) {
    return `the end: ${why}`;
  }

  if (now(run).returned.length > 0) {
    return `the end: a window is stuck: ${now(run).returned.join()}`;
  }

  const whyList = last === undefined ? null : await wrongList(run);

  return whyList ?? wrongEdits(run, last !== undefined);
}
