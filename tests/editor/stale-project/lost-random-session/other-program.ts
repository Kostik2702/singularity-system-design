// @vitest-environment node
// Another program drops the entry of X and erases or replaces its contracts.
import { SCHEMA_Z, contractsOf, toJsonText } from '@tests/storage/stale-project/support';
import { CONTRACTS_PATH_X } from '@tests/editor/stale-project/stage';
import { contractsNow } from './run';
import type { Run } from './run';
import type { Left, Step } from './steps';

const TEXTS: Record<Exclude<Left, 'nothing'>, (count: number) => string> = {
  Z: (count) => toJsonText(contractsOf(SCHEMA_Z.id, `/z${count}`)),
  gone: (count) => toJsonText(contractsOf('sch_gone', `/gone${count}`)),
  junk: (count) => `<<<<<<< HEAD ${count}`,
  newer: (count) => toJsonText({ ...contractsOf('sch_gone', `/newer${count}`), formatVersion: 99 }),
};

/** The other program takes away its own file with its own hand: that one is not looked for any more. */
export async function put(run: Run, what: Left) {
  const was = await contractsNow(run);

  if (was !== null && run.foreign.includes(was)) {
    run.foreign.splice(run.foreign.indexOf(was), 1);
  }

  if (what === 'nothing') {
    if (was !== null) {
      await run.stage.world.remove(CONTRACTS_PATH_X);
    }

    return;
  }

  run.count += 1;
  const content = TEXTS[what](run.count);

  run.foreign.push(content);
  await run.stage.world.put(CONTRACTS_PATH_X, content);
}

async function interfere(run: Run, what: Left, fails: Step['fails']) {
  run.isHit = true;
  await run.stage.dropEntry();
  await put(run, what);

  if (fails !== null) {
    run.stage.storage.break('writeText', fails);
  }
}

/** The other program acts after the writes of the contracts that the step names. */
export function arm(run: Run, { after, fails }: Step) {
  const { storage } = run.stage;

  after.forEach((what, index) => {
    if (what === null || (index === 1 && after[0] === null)) {
      return;
    }

    storage.before({ op: 'writeText', ends: CONTRACTS_PATH_X, nth: index + 1 }, () => {
      storage.before({ op: 'readText', ends: 'project.json', nth: 1 }, () =>
        interfere(run, what, fails),
      );
    });
  });
}
