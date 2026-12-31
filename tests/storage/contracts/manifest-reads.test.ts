// One write of contracts reads project.json twice: for the check against entries other writers added,
// and in the stamp of the manifest that follows.
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { emptyContractsFile } from '@/model';
import { createProject, createSchema, openProject, saveContracts } from '@/storage/projects';
import { unmarkedBase } from '@/storage/testing/contracts-base';
import { NodeFsAdapter } from '@tests/storage/node-fs-adapter';

class Counting extends NodeFsAdapter {
  reads: string[] = [];
  override readText(filePath: string): Promise<string> {
    this.reads.push(filePath);

    return super.readText(filePath);
  }
}

it('reads of project.json per write of the contracts', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ssd684r-'));

  try {
    const adapter = new Counting();
    const created = await createProject(adapter, { root, name: 'P' });

    if (!created.ok) {
      throw new Error('create');
    }

    const result = await createSchema({ adapter, project: created.value }, 'Orders');

    if (!result.ok) {
      throw new Error('schema');
    }

    const project = await openProject(adapter, created.value.dir);

    if (!project.ok) {
      throw new Error('open');
    }

    const out: Record<string, number> = {};

    const doc = emptyContractsFile(result.value.schema.id);

    for (const base of [{ kind: 'absent' }, unmarkedBase(doc)] as const) {
      adapter.reads = [];
      const outcome = await saveContracts(
        { adapter, project: project.value },
        { schemaId: result.value.schema.id, doc, base },
      );

      expect(outcome.ok).toBe(true);
      out[base.kind] = adapter.reads.filter(
        (filePath) => path.basename(filePath) === 'project.json',
      ).length;
    }

    expect(out).toEqual({ absent: 2, ours: 2 });
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
