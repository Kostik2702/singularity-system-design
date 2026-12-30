// APFS reads "ß"/"ss" and "ſ"/"s" as one name, while the key NFC + toLowerCase does not. A file that reads as the
// contracts of a live schema is never removed at open. Where the disk tells them apart the schema has no contracts,
// and the other file still stays: the key folds more than the disk, which errs to the safe side.
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Project } from '@/common/types/storage/projects/project';
import { createProject, createSchema, loadContracts, openProject } from '@/storage/projects';
import { createBackend, type Backend } from '@tests/storage/support';
import { FIRST_DAY, clockAt } from '@/storage/testing/clock';
import { unwrap } from '@/storage/testing/results';
import { foldsNames, mustFold } from './fs-folds';

function contractsText(id: string) {
  return `{\n  "formatVersion": 1,\n  "schemaId": ${JSON.stringify(id)},\n  "edges": {}\n}\n`;
}

const worlds: Backend[] = [];

afterEach(async () => {
  for (const backend of worlds.splice(0)) {
    await backend.cleanup();
  }
});

for (const [entryStem, contractsStem] of [
  ['straße', 'strasse'],
  ['ſx', 'sx'],
] as const) {
  describe(`[disk APFS] witness: entry "${entryStem}.json", contracts on disk "${contractsStem}.contracts.json"`, () => {
    it('the contracts file reads as ours before open (absent where the disk tells the names apart) and must survive the cleanup', async () => {
      const backend = await createBackend('disk');

      worlds.push(backend);
      const adapter = backend.adapter;
      let project: Project = unwrap(
        await createProject(adapter, { root: backend.root, name: 'Proj' }, clockAt(FIRST_DAY)),
      );

      project = unwrap(await createSchema({ adapter, project }, 'S0', clockAt(FIRST_DAY))).project;
      const projectJson = adapter.join(project.dir, 'project.json');
      const manifest = JSON.parse(await adapter.readText(projectJson));
      const text = await adapter.readText(adapter.join(project.dir, manifest.schemas[0].file));

      await adapter.remove(adapter.join(project.dir, manifest.schemas[0].file));
      manifest.schemas[0].file = `schemas/${entryStem}.json`;
      await adapter.writeText(adapter.join(project.dir, 'schemas', `${entryStem}.json`), text);
      await adapter.writeText(projectJson, `${JSON.stringify(manifest, null, 2)}\n`);
      project = unwrap(await openProject(adapter, project.dir));
      const id = project.manifest.schemas[0]!.id;
      const schemas = adapter.join(project.dir, 'schemas');
      const names = [`${entryStem}.contracts.json`, `${contractsStem}.contracts.json`] as const;
      const isFolding = await foldsNames(adapter, schemas, names);

      expect(isFolding).toBe(await mustFold(schemas, ...names));
      const kind = isFolding ? 'ours' : 'absent';
      const contractsPath = path.join(project.dir, 'schemas', `${contractsStem}.contracts.json`);

      await fs.writeFile(contractsPath, contractsText(id));
      expect(unwrap(await loadContracts({ adapter, project }, id)).kind).toBe(kind);
      const reopened = unwrap(await openProject(adapter, project.dir));

      expect(unwrap(await loadContracts({ adapter, project: reopened }, id)).kind).toBe(kind);
      expect(await fs.readFile(contractsPath, 'utf8')).toBe(contractsText(id));
    });
  });
}
