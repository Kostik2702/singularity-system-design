// @vitest-environment node
// The disk calls that are parked or refused, and the count of what was started and has not ended.
import { StorageError } from '@/storage/errors';
import { DIR, calm } from '@tests/editor/reopen/support';
import type { TempDisk } from '@tests/editor/reopen/support';
import { pick } from './run';
import type { Run } from './run';

export function disturbanceOf(run: Run): NonNullable<TempDisk['before']> {
  return async (op, path, stage) => {
    if (!run.isChaotic) {
      return;
    }

    const dice = run.random();
    const isWrite = op === 'writeText' || op === 'writeBytes';

    if (dice < (isWrite ? 0.35 : 0.12)) {
      run.trace.push(`park ${op} ${path.slice(DIR.length)} ${stage}`);
      await new Promise<void>((resolve) => run.parked.push(resolve));
    }

    if (run.random() < (isWrite ? 0.07 : 0.015)) {
      run.trace.push(`refuse ${op} ${path.slice(DIR.length)} ${stage}`);

      throw new StorageError('io', `refused: ${path}`, { path });
    }
  };
}

export function letGo(run: Run) {
  if (run.parked.length > 0) {
    run.parked.splice(pick(run, run.parked.length), 1)[0]!();
  }
}

export function track<Value>(run: Run, what: string, promise: Promise<Value>): Promise<Value> {
  const { pending } = run;

  pending.set(what, (pending.get(what) ?? 0) + 1);
  const done = () => {
    const left = pending.get(what)! - 1;

    if (left === 0) {
      pending.delete(what);
    } else {
      pending.set(what, left);
    }
  };

  promise.then(done, done);

  return promise;
}

/** Lets every parked operation go until nothing that was started is left. */
export async function drain(run: Run) {
  for (let i = 0; i < 40 && (run.pending.size > 0 || run.parked.length > 0); i += 1) {
    while (run.parked.length > 0) {
      letGo(run);
    }

    await calm(20);
  }
}
