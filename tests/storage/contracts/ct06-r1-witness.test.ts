// SSD-497 re-check 1 (tester): witness — APFS folds "ß"/"ss" and "ſ"/"s" into one name, the key NFC + toLowerCase
// of decision (E) does not (catalog 7.2 no. 6 names `ſ`). Probe on this disk: writeFileSync("straße.t") then
// existsSync("strasse.t") === true; same for "ſx"/"sx". Expectation from the lead's rule: a file that reads as the C
// of a live schema is never removed by the cleanup at open.
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createProject,
  createSchema,
  loadContracts,
  openProject,
} from '../../../src/storage/projects';
import type { Project } from '../../../src/storage/projects';
import { createBackend, type Backend } from '../support';

const T0 = '2026-01-01T00:00:00.000Z';
const at = (iso: string) => ({ now: () => new Date(iso) });
function ok<T>(r: { ok: true; value: T } | { ok: false; error: unknown }): T {
  if (!r.ok) throw new Error(`expected ok, got ${JSON.stringify(r.error)}`);
  return r.value;
}
const cText = (id: string) =>
  `{\n  "formatVersion": 1,\n  "schemaId": ${JSON.stringify(id)},\n  "edges": {}\n}\n`;
const worlds: Backend[] = [];
afterEach(async () => {
  for (const b of worlds.splice(0)) await b.cleanup();
});

for (const [entryStem, cStem] of [
  ['straße', 'strasse'],
  ['ſx', 'sx'],
] as const) {
  describe(`[disk APFS] witness: entry "${entryStem}.json", C on disk "${cStem}.contracts.json"`, () => {
    it('the C reads as ours before open and must survive the cleanup', async () => {
      const b = await createBackend('disk');
      worlds.push(b);
      const a = b.adapter;
      let p: Project = ok(await createProject(a, b.root, 'Proj', at(T0)));
      p = ok(await createSchema(a, p, 'S0', at(T0))).project;
      const pj = a.join(p.dir, 'project.json');
      const m = JSON.parse(await a.readText(pj));
      const text = await a.readText(a.join(p.dir, m.schemas[0].file));
      await a.remove(a.join(p.dir, m.schemas[0].file));
      m.schemas[0].file = `schemas/${entryStem}.json`;
      await a.writeText(a.join(p.dir, 'schemas', `${entryStem}.json`), text);
      await a.writeText(pj, JSON.stringify(m, null, 2) + '\n');
      p = ok(await openProject(a, p.dir));
      const id = p.manifest.schemas[0]!.id;
      await fs.writeFile(path.join(p.dir, 'schemas', `${cStem}.contracts.json`), cText(id));
      expect(ok(await loadContracts(a, p, id)).kind).toBe('ours');
      const reopened = ok(await openProject(a, p.dir));
      expect(ok(await loadContracts(a, reopened, id)).kind).toBe('ours');
    });
  });
}
