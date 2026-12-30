// @vitest-environment node
// One step of the person with the other program around it, and the end of a run.
import { SCHEMA_X, SCHEMA_Z } from '@tests/storage/stale-project/support';
import { CONTRACTS_PATH_X } from '@tests/editor/stale-project/stage';
import { arm, put } from './other-program';
import { judge, lostForeign } from './rules';
import { contractsNow, note } from './run';
import type { Run } from './run';
import type { Step } from './steps';

async function edit(run: Run, { edit: kind }: Step, i: number): Promise<string | null> {
  if (kind === 'contracts' || kind === 'both') {
    run.title = `t${i}`;
    run.stage.retitle(run.title);
  }

  if (kind === 'sheet' || kind === 'both') {
    run.x = i + 10;
    run.stage.move(run.x);
  }

  if (kind !== 'rename Z') {
    return null;
  }

  // The entry of X may come back with it, and nothing else of X is touched
  const before = await contractsNow(run);

  await run.stage.session.rename(SCHEMA_Z.id, `z${i}`);
  const now = await contractsNow(run);

  return now === before ? null : `step ${i}: rename`;
}

export async function play(run: Run, step: Step, i: number): Promise<string | null> {
  const { stage } = run;

  if (run.isDoubted && step.between !== null) {
    await put(run, step.between);
    note(run, 'between');
  }

  run.isHit = false;
  arm(run, step);
  const renamed = await edit(run, step, i);

  if (renamed !== null) {
    return renamed;
  }

  const from = stage.storage.log.length;

  await stage.save();
  stage.storage.forget();
  stage.storage.mend();

  if (stage.calls(from).filter((call) => call === `writeText ${CONTRACTS_PATH_X}`).length > 2) {
    return `step ${i}: writes`;
  }

  const lost = await lostForeign(run);

  if (lost !== null) {
    return `step ${i} (${stage.status()}): ${lost}`;
  }

  return judge(run, i);
}

async function isForeignThere(run: Run) {
  const now = await contractsNow(run);

  return now !== null && run.foreign.includes(now);
}

// Nobody is in the way any more: one save, and everything is there
export async function finish(run: Run): Promise<string | null> {
  const { stage } = run;
  const isForeign = await isForeignThere(run);

  if (isForeign) {
    await put(run, 'nothing');
  }

  stage.retitle('last');
  await stage.save();

  if (stage.status() !== 'saved') {
    return `the end: ${stage.error()?.code}`;
  }

  const isTitled = (await stage.titleOnDisk()) === 'last';

  if (!isTitled) {
    return 'the end';
  }

  const fileOfX = await stage.world.fileOf(SCHEMA_X.id);

  if (fileOfX !== SCHEMA_X.file) {
    return 'the end';
  }

  return lostForeign(run);
}
