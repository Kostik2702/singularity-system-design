// SSD-678 (criterion 2: the extra reads of project.json per write of C are counted): one write of C reads project.json
// twice - once for the check against the entries other writers added (the decision of the lead: one read), once in the
// stamp of the manifest that follows (`writeManifest`, which already read it before SSD-678).
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { emptyContractsFile } from '../../../src/model';
import {
  createProject,
  createSchema,
  openProject,
  saveContracts,
} from '../../../src/storage/projects';
import { NodeFsAdapter } from '../node-fs-adapter';

class Counting extends NodeFsAdapter {
  reads: string[] = [];
  override readText(p: string): Promise<string> {
    this.reads.push(p);

    return super.readText(p);
  }
}

it('reads of project.json per write of C', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ssd684r-'));

  try {
    const a = new Counting();
    const p0 = await createProject(a, root, 'P');

    if (!p0.ok) {
      throw new Error('create');
    }

    const s = await createSchema(a, p0.value, 'Orders');

    if (!s.ok) {
      throw new Error('schema');
    }

    const p = await openProject(a, p0.value.dir);

    if (!p.ok) {
      throw new Error('open');
    }

    const out: Record<string, number> = {};

    for (const kind of ['absent', 'ours'] as const) {
      a.reads = [];
      const r = await saveContracts(
        a,
        p.value,
        s.value.schema.id,
        emptyContractsFile(s.value.schema.id),
        { kind },
      );

      expect(r.ok).toBe(true);
      out[kind] = a.reads.filter((x) => path.basename(x) === 'project.json').length;
    }

    expect(out).toEqual({ absent: 2, ours: 2 });
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
