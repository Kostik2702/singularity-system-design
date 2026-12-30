// @vitest-environment node
// What an open that has just ended gave, against the screen that had closed before it was called.
import { expect } from 'vitest';
import type { Project, ProjectResult } from '@/common/types/storage/projects/project';
import { contractsFileOf } from '@/storage/projects';
import { DIR, idsOf } from '@tests/editor/reopen/support';
import { say } from './run';
import type { Closed, Run } from './run';

// A schema without contracts has no file of them
async function expectContracts(run: Run, ids: unknown, schemaFile: string) {
  const file = contractsFileOf(schemaFile);
  const isThere = await run.disk.inner.exists(`${DIR}/${file}`);
  const written = isThere ? await run.files.contracts(file) : [];

  expect(written, say(run, 'contracts')).toEqual(ids);
}

export async function judge(run: Run, closed: Closed | null, result: ProjectResult<Project>) {
  if (closed === null || closed.closing === null) {
    return;
  }

  expect(closed.isDone, say(run, 'the open ended before the final save')).toBe(true);

  if (!result.ok) {
    return;
  }

  const { schemas } = await run.files.manifest();

  for (const entry of result.value.manifest.schemas) {
    expect(schemas, say(run, 'an entry was replaced after the open')).toContainEqual(entry);
  }

  const { store, persistence, schemaId } = closed.current!;

  if (!closed.result!.ok) {
    run.met.failed += 1;
    expect(persistence.lastError, say(run, 'a failed final save without a reason')).not.toBeNull();
    expect(persistence.hasUnsavedChanges(), say(run, 'a failed final save is called saved')).toBe(
      true,
    );

    return;
  }

  const entry = schemas.find((listedEntry) => listedEntry.id === schemaId);

  if (persistence.hasUnsavedChanges() || entry === undefined) {
    return;
  }

  run.met.landed += 1;
  const state = store.getState();

  expect(await run.files.nodes(entry.file), say(run, 'nodes')).toEqual(
    state.schema.nodes.map((node) => node.name),
  );
  expect(await run.files.from(entry.file), say(run, 'direction')).toBe(
    state.schema.edges[0]?.from.node,
  );

  if (state.contracts.kind !== 'ready') {
    return;
  }

  await expectContracts(run, idsOf(state.contracts.doc), entry.file);
}
