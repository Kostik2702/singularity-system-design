// @vitest-environment node
// The steps of another program over the disk, its hindrances to the window and the closing of a window.
import { StorageError } from '@/storage/errors';
import { recordOf } from './disk';
import { close, look } from './model';
import { note, openId } from './run';
import type { Run, Taken } from './run';
import { pickAt } from './steps';
import type { Step, Turn } from './steps';

async function awayNow(run: Run) {
  const all: [string, Taken][] = [];

  for (const one of run.away) {
    if (!run.fileOf.has(one[0])) {
      continue;
    }

    const record = await recordOf(run, one[0]);

    if (record === undefined) {
      all.push(one);
    }
  }

  return all;
}

async function writeBack(run: Run, kind: Step['kind'], { entry, content }: Taken) {
  run.place += 1;
  const other = content.replaceAll('Billing', `of the disk ${run.place}`);

  if (kind !== 'put entry') {
    await run.world.put(entry.file, kind === 'put' ? content : other);
  }

  if (kind !== 'put files') {
    await run.world.edit((rest) => [...rest, entry]);
  }
}

export async function takeSchema(run: Run, { at, entries }: Turn) {
  // The open one more often than the others
  const entry =
    entries.find((listedEntry) => at % 5 < 3 && listedEntry.id === openId(run)) ??
    pickAt(entries, at);

  if (!entry) {
    return;
  }

  const isThere = await run.world.has(entry.file);

  if (!isThere) {
    return;
  }

  run.away.set(entry.id, { entry, content: await run.world.get(entry.file) });
  await run.world.edit((all) => all.filter((listedEntry) => listedEntry.id !== entry.id));
  await run.world.remove(entry.file);
  run.half.delete(entry.id);
  run.wanted.delete(entry.id);
}

export async function putBack(run: Run, { kind, at }: Turn) {
  const all = await awayNow(run);

  // The open one more often than the others
  const one = (at % 5 < 3 ? all.find(([id]) => id === openId(run)) : undefined) ?? pickAt(all, at);

  if (!one) {
    return;
  }

  const isTaken = await run.world.has(one[1].entry.file);

  if (isTaken) {
    return;
  }

  const [id, { entry, content }] = one;

  await writeBack(run, kind, { entry, content });

  note(run, `${kind}: done`);
  run.fileOf.set(id, entry.file);
  // The button pressed before stays in the memory of the window: it has not seen X there
  run.half.delete(id);
  run.wanted.delete(id);
}

export async function eraseFile(run: Run, { at, entries }: Turn) {
  const entry = pickAt(entries, at);

  if (!entry) {
    return;
  }

  const isThere = await run.world.has(entry.file);

  if (!isThere) {
    return;
  }

  await run.world.remove(entry.file);
  run.wanted.delete(entry.id);
}

export async function eraseEntry(run: Run, { at, entries }: Turn) {
  const entry = pickAt(entries, at);

  if (entry) {
    await run.world.edit((all) => all.filter((listedEntry) => listedEntry.id !== entry.id));
  }
}

/** The next write of a file whose path ends like that is refused. */
export function refuse(run: Run, ends: string) {
  run.storage.forget();

  run.storage.before({ op: 'writeText', ends, nth: 1 }, () => {
    if (ends === 'project.json') {
      run.refusals += 1;
    }

    throw new StorageError('io', 'refused', { path: ends });
  });
}

export function refuseSheet(run: Run) {
  const id = openId(run);

  return id === null ? undefined : refuse(run, run.fileOf.get(id)!.split('/').pop()!);
}

export function hinder(run: Run) {
  // More often than it ends: a schema has the time to come back twice
  run.isHindered = true;
}

export function free(run: Run) {
  run.isHindered = false;
  look(run);
}

export function keep(run: Run) {
  close(run);
  look(run);
}
