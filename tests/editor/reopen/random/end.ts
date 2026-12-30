// @vitest-environment node
// The end of a run: nothing is parked or refused any more, and the project on the disk opens whole.
import { expect } from 'vitest';
import { loadContracts, loadSchema, openProject } from '@/storage/projects';
import { DIR, ok } from '@tests/editor/reopen/support';
import { drain } from './chaos';
import { say } from './run';
import type { Run } from './run';
import { fall } from './screen';

async function expectWholeProject(run: Run) {
  const { disk, files } = run;
  const project = ok(await openProject(disk, DIR));

  run.met.left += 1;
  expect(await files.temps(), say(run, 'leftovers after an open')).toEqual([]);
  expect(project.manifest, say(run, 'the project opened last')).toEqual(await files.manifest());

  for (const entry of project.manifest.schemas) {
    ok(await loadSchema(disk, project, entry.id));
    ok(await loadContracts({ adapter: disk, project }, entry.id));
  }
}

export async function finish(run: Run) {
  const { disk } = run;

  if (run.live !== null) {
    if (run.random() < 0.3) {
      await disk.inner.writeText(`${DIR}/.project.json.left.tmp`, 'left');
    }

    fall(run);
  }

  run.isChaotic = false;
  await drain(run);

  expect([...run.pending.keys()], say(run, 'something never ended')).toEqual([]);
  await Promise.all(run.problems);
  expect(disk.stolen, say(run, 'the temporary file of a running write was deleted')).toEqual([]);

  await expectWholeProject(run);
}
