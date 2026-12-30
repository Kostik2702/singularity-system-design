// SSD-497 re-check 1 (tester): witness — APFS folds "ß"/"ss" and "ſ"/"s" into one name, the key NFC + toLowerCase
// of decision (E) does not (catalog 7.2 no. 6 names `ſ`). Probe on this disk: writeFileSync("straße.t") then
// existsSync("strasse.t") === true; same for "ſx"/"sx". Expectation from the lead's rule: a file that reads as the C
// of a live schema is never removed by the cleanup at open. SSD-761: where the disk takes the two spellings for two
// files (ext4, case-sensitive APFS) the schema has no C ('absent') and the other file still must not be removed: the
// key folds more than the disk, which errs to the safe side (architecture 3.2.2).
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Project } from '@/common/types/storage/project';
import { createProject, createSchema, loadContracts, openProject } from '@/storage/projects';
import { createBackend, type Backend } from '@tests/storage/support';
import { foldsNames, mustFold } from './fs-folds';

const T0 = '2026-01-01T00:00:00.000Z';

function at(iso: string) {
  return { now: () => new Date(iso) };
}

function ok<Value>(result: { ok: true; value: Value } | { ok: false; error: unknown }): Value {
  if (!result.ok) {
    throw new Error(`expected ok, got ${JSON.stringify(result.error)}`);
  }

  return result.value;
}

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
  describe(`[disk APFS] witness: entry "${entryStem}.json", C on disk "${contractsStem}.contracts.json"`, () => {
    it('the C reads as ours before open (absent where the disk tells the names apart) and must survive the cleanup', async () => {
      const backend = await createBackend('disk');

      worlds.push(backend);
      const adapter = backend.adapter;
      let project: Project = ok(
        await createProject(adapter, { root: backend.root, name: 'Proj' }, at(T0)),
      );

      project = ok(await createSchema({ adapter, project }, 'S0', at(T0))).project;
      const projectJson = adapter.join(project.dir, 'project.json');
      const manifest = JSON.parse(await adapter.readText(projectJson));
      const text = await adapter.readText(adapter.join(project.dir, manifest.schemas[0].file));

      await adapter.remove(adapter.join(project.dir, manifest.schemas[0].file));
      manifest.schemas[0].file = `schemas/${entryStem}.json`;
      await adapter.writeText(adapter.join(project.dir, 'schemas', `${entryStem}.json`), text);
      await adapter.writeText(projectJson, JSON.stringify(manifest, null, 2) + '\n');
      project = ok(await openProject(adapter, project.dir));
      const id = project.manifest.schemas[0]!.id;
      const schemas = adapter.join(project.dir, 'schemas');
      const names = [`${entryStem}.contracts.json`, `${contractsStem}.contracts.json`] as const;
      const folds = await foldsNames(adapter, schemas, ...names);

      expect(folds).toBe(await mustFold(schemas, ...names));
      const kind = folds ? 'ours' : 'absent';
      const contractsPath = path.join(project.dir, 'schemas', `${contractsStem}.contracts.json`);

      await fs.writeFile(contractsPath, contractsText(id));
      expect(ok(await loadContracts({ adapter, project }, id)).kind).toBe(kind);
      const reopened = ok(await openProject(adapter, project.dir));

      expect(ok(await loadContracts({ adapter, project: reopened }, id)).kind).toBe(kind);
      expect(await fs.readFile(contractsPath, 'utf8')).toBe(contractsText(id));
    });
  });
}
