// @vitest-environment node
// A foreign file is never lost, and "saved" means the disk has what is on screen.
import { SCHEMA_X } from '@tests/storage/stale-project/support';
import { CONTRACTS_PATH_X } from '@tests/editor/stale-project/stage';
import { note } from './run';
import type { Run } from './run';

export async function lostForeign(run: Run): Promise<string | null> {
  const files = await run.stage.world.snap();
  const bytes = (text: string) => Buffer.from(text).toString('latin1');

  for (const text of run.foreign) {
    const places = Object.keys(files).filter((name) => files[name] === bytes(text));
    const isLive = text.includes('"sch_z"') || text.includes('"formatVersion": 99');

    if (places.length === 0) {
      return `lost: ${text}`;
    }

    if (isLive && !places.includes(CONTRACTS_PATH_X)) {
      return `moved away: ${text}`;
    }
  }

  return null;
}

async function wrongSaved(run: Run, i: number): Promise<string | null> {
  const { stage } = run;
  const fileOfX = await stage.world.fileOf(SCHEMA_X.id);

  if (fileOfX !== SCHEMA_X.file) {
    return `step ${i}: saved, no entry`;
  }

  const titled = await stage.titleOnDisk();

  if (titled !== run.title) {
    return `step ${i}: saved, the contracts are not there`;
  }

  if (run.x === 0) {
    return null;
  }

  const node = await stage.nodeOnDisk();

  return node.x === run.x ? null : `step ${i}: saved, the sheet is not there`;
}

function afterRefusal(run: Run) {
  note(run, `refused: ${run.stage.error()?.code}`);
  const { lastError } = run.stage.open().persistence;

  // The contracts landed and project.json did not: the file is its own again
  if ((lastError as { hasWrittenContracts?: boolean }).hasWrittenContracts) {
    run.isDoubted = false;
  } else if (run.isHit) {
    run.isDoubted = true;
  }
}

export async function judge(run: Run, i: number): Promise<string | null> {
  if (run.stage.status() !== 'saved') {
    afterRefusal(run);

    return null;
  }

  run.isDoubted = false;

  if (!run.isHit) {
    return null;
  }

  note(run, 'saved after the interference');

  return wrongSaved(run, i);
}
