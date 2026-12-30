// @vitest-environment node
// The disk, as it lies.
import type { Run } from './run';

export async function sheet(run: Run, file: string) {
  const isThere = await run.world.has(file);

  if (!isThere) {
    return null;
  }

  return JSON.parse(await run.world.get(file)) as {
    id: string;
    layout: { nodes: { n_1?: { x: number } } };
  };
}

export async function recordOf(run: Run, id: string) {
  return (await run.world.entries()).find((listedEntry) => listedEntry.id === id);
}

/** Lost: no entry, and its file is not there or is another's. */
export async function isLost(run: Run, id: string, file: string) {
  const record = await recordOf(run, id);

  if (record !== undefined) {
    return false;
  }

  const found = await sheet(run, file);

  return found?.id !== id;
}

export async function lostNow(run: Run, ids: string[]) {
  const lostIds = new Map<string, boolean>();

  for (const id of ids) {
    lostIds.set(id, await isLost(run, id, run.fileOf.get(id)!));
  }

  return lostIds;
}

export async function isStillAway(run: Run, id: string | null) {
  if (id === null || !run.fileOf.has(id)) {
    return false;
  }

  return isLost(run, id, run.fileOf.get(id)!);
}

/** The sheets that lie there as the schema's own. */
export async function ownSheets(run: Run) {
  const lay = new Map<string, string>();

  for (const [id, file] of run.fileOf) {
    const found = await sheet(run, file);

    if (found?.id === id) {
      lay.set(file, await run.world.get(file));
    }
  }

  return lay;
}

export async function isFileKept(run: Run, file: string, content: string) {
  const isThere = await run.world.has(file);

  if (!isThere) {
    return false;
  }

  return (await run.world.get(file)) === content;
}
