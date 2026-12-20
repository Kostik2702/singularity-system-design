// SSD-678/SSD-684: the bytes `writeManifest` leaves in project.json on 10 manifests, against an expected text written by
// hand. The rule is docs/concept-and-poc-plan.md "Запись манифеста при внешних правках" and manifest.ts:13-18: the file on
// disk is read; its entries whose id is not in memory (and is not `removedId`) are appended after ours, in disk order;
// ours win for the same id; a file that is missing, empty, unparsable or invalid (reserved id) is not merged: the
// manifest from memory is written, entries that exist only on disk are lost. The text format is the canonical one of
// serialize.test.ts (CANONICAL_PROJECT): 2-space indent, known keys first, trailing LF, no BOM.
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { writeManifest } from '../../../src/storage/projects/manifest';
import { NodeFsAdapter } from '../node-fs-adapter';

const e = (id: string, file: string, name = id) => ({ id, file, name });
const T = '2026-01-01T00:00:00.000Z';
const base = (schemas: ReturnType<typeof e>[]) => ({
  formatVersion: 1,
  id: 'prj_1',
  name: 'P',
  createdAt: T,
  updatedAt: T,
  schemas,
});
/** The expected text of project.json, spelt out by hand (not by the serializer under test). */
const text = (schemas: ReturnType<typeof e>[]): string =>
  [
    '{',
    '  "formatVersion": 1,',
    '  "id": "prj_1",',
    '  "name": "P",',
    `  "createdAt": "${T}",`,
    `  "updatedAt": "${T}",`,
    '  "schemas": [',
    schemas
      .map((s) =>
        [
          '    {',
          `      "id": "${s.id}",`,
          `      "file": "${s.file}",`,
          `      "name": "${s.name}"`,
          '    }',
        ].join('\n'),
      )
      .join(',\n'),
    '  ]',
    '}',
    '',
  ].join('\n');

const A = e('sch_a', 'schemas/a.json');
const B = e('sch_b', 'schemas/b.json');
const C = e('sch_c', 'schemas/c.json');
const A2 = e('sch_a', 'schemas/a-disk.json', 'A on disk');

interface Case {
  label: string;
  disk: string | null; // the project.json on disk before the write; null = no file
  memory: ReturnType<typeof base>;
  removedId?: string;
  written: ReturnType<typeof e>[]; // the entries project.json holds after the write, in order
  sameRef: boolean; // nothing merged: the project returned holds the very manifest passed in
}

const CASES: Case[] = [
  // nothing to add
  {
    label: 'same entries',
    disk: text([A, B]),
    memory: base([A, B]),
    written: [A, B],
    sameRef: true,
  },
  // two entries added on disk, in disk order after ours (the disk lists C before B)
  {
    label: 'disk adds two',
    disk: text([A, C, B]),
    memory: base([A]),
    written: [A, C, B],
    sameRef: false,
  },
  // the same id on disk with another file and name: ours wins; C is added
  {
    label: 'own entry differs on disk',
    disk: text([A2, C]),
    memory: base([A]),
    written: [A, C],
    sameRef: false,
  },
  // B is on disk but deleted by the caller: not brought back
  {
    label: 'removedId on disk',
    disk: text([A, B, C]),
    memory: base([A, C]),
    removedId: 'sch_b',
    written: [A, C],
    sameRef: true,
  },
  {
    label: 'removedId not on disk',
    disk: text([A]),
    memory: base([A]),
    removedId: 'sch_x',
    written: [A],
    sameRef: true,
  },
  // not read as a manifest: the memory is written, what was on disk is overwritten
  { label: 'disk unparsable', disk: '{oops', memory: base([A]), written: [A], sameRef: true },
  { label: 'disk empty', disk: '', memory: base([A]), written: [A], sameRef: true },
  { label: 'disk missing', disk: null, memory: base([A, B]), written: [A, B], sameRef: true },
  // reserved id added by hand: the file is invalid, no merge, the entry exists only on disk and is lost
  {
    label: 'disk with a reserved id',
    disk: text([A, e('constructor', 'schemas/x.json')]),
    memory: base([A]),
    written: [A],
    sameRef: true,
  },
  // a BOM at the start is accepted by the parser: the entry is merged and the BOM is not written back
  {
    label: 'disk with a BOM',
    disk: '﻿' + text([A, C]),
    memory: base([A]),
    written: [A, C],
    sameRef: false,
  },
];

it('the helper writes the canonical text (control: one text spelt out literally)', () => {
  expect(text([A])).toBe(`{
  "formatVersion": 1,
  "id": "prj_1",
  "name": "P",
  "createdAt": "2026-01-01T00:00:00.000Z",
  "updatedAt": "2026-01-01T00:00:00.000Z",
  "schemas": [
    {
      "id": "sch_a",
      "file": "schemas/a.json",
      "name": "sch_a"
    }
  ]
}
`);
});

it.each(CASES.map((c) => [c.label, c] as const))(
  'writeManifest: %s',
  async (_label, { disk, memory, removedId, written, sameRef }) => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ssd684wm-'));
    try {
      if (disk !== null) await fs.writeFile(path.join(dir, 'project.json'), disk);
      const result = await writeManifest(new NodeFsAdapter(), dir, memory as never, removedId);
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.value.manifest.schemas.map((s) => s.id)).toEqual(written.map((s) => s.id));
      expect(result.value.manifest === memory).toBe(sameRef);
      expect(await fs.readFile(path.join(dir, 'project.json'), 'utf8')).toBe(text(written));
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  },
);
