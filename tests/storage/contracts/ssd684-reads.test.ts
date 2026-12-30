// SSD-678 (criterion 2: the extra reads of project.json per write of C are counted): one write of C reads project.json
// twice - once for the check against the entries other writers added (the decision of the lead: one read), once in the
// stamp of the manifest that follows (`writeManifest`, which already read it before SSD-678).
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { emptyContractsFile } from '@/model';
import { createProject, createSchema, openProject, saveContracts } from '@/storage/projects';
import { NodeFsAdapter } from '@tests/storage/node-fs-adapter';

class Counting extends NodeFsAdapter {
  reads: string[] = [];
  override readText(filePath: string): Promise<string> {
    this.reads.push(filePath);

    return super.readText(filePath);
  }
}

it('reads of project.json per write of C', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ssd684r-'));

  try {
    const adapter = new Counting();
    const p0 = await createProject(adapter, { root, name: 'P' });

    if (!p0.ok) {
      throw new Error('create');
    }

    const result = await createSchema({ adapter, project: p0.value }, 'Orders');

    if (!result.ok) {
      throw new Error('schema');
    }

    const project = await openProject(adapter, p0.value.dir);

    if (!project.ok) {
      throw new Error('open');
    }

    const out: Record<string, number> = {};

    for (const kind of ['absent', 'ours'] as const) {
      adapter.reads = [];
      const outcome = await saveContracts(
        { adapter, project: project.value },
        {
          schemaId: result.value.schema.id,
          doc: emptyContractsFile(result.value.schema.id),
          base: { kind },
        },
      );

      expect(outcome.ok).toBe(true);
      out[kind] = adapter.reads.filter(
        (filePath) => path.basename(filePath) === 'project.json',
      ).length;
    }

    expect(out).toEqual({ absent: 2, ours: 2 });
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
