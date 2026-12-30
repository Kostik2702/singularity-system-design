// The bytes `writeManifest` leaves in project.json, against text typed by hand: 2-space indent, known keys first,
// trailing LF, no BOM. A file that cannot be read is never written over.
// See docs/code/storage.md, "`project.json`".
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { writeManifest } from '@/storage/projects/manifest/manifest';
import { NodeFsAdapter } from '@tests/storage/node-fs-adapter';
import { FIRST_DAY } from '@/storage/testing/clock';

function expected(id: string, file: string, name = id) {
  return { id, file, name };
}

function base(schemas: ReturnType<typeof expected>[]) {
  return {
    formatVersion: 1,
    id: 'prj_1',
    name: 'P',
    createdAt: FIRST_DAY,
    updatedAt: FIRST_DAY,
    schemas,
  };
}

/** The expected text of project.json, spelt out by hand (not by the serializer under test). */
function text(schemas: ReturnType<typeof expected>[]): string {
  return [
    '{',
    '  "formatVersion": 1,',
    '  "id": "prj_1",',
    '  "name": "P",',
    `  "createdAt": "${FIRST_DAY}",`,
    `  "updatedAt": "${FIRST_DAY}",`,
    '  "schemas": [',
    schemas
      .map((schema) =>
        [
          '    {',
          `      "id": "${schema.id}",`,
          `      "file": "${schema.file}",`,
          `      "name": "${schema.name}"`,
          '    }',
        ].join('\n'),
      )
      .join(',\n'),
    '  ]',
    '}',
    '',
  ].join('\n');
}

const SHEET_PATH_A = expected('sch_a', 'schemas/a.json');
const SHEET_PATH_B = expected('sch_b', 'schemas/b.json');
const SHEET_PATH_C = expected('sch_c', 'schemas/c.json');
const SHEET_A_ON_DISK = expected('sch_a', 'schemas/a-disk.json', 'A on disk');

interface Case {
  label: string;
  disk: string | null; // The project.json on disk before the write; null = no file
  memory: ReturnType<typeof base>;
  removedId?: string;
  written: ReturnType<typeof expected>[]; // The entries project.json holds after the write, in order
}

const CASES: Case[] = [
  // Nothing to add
  {
    label: 'same entries',
    disk: text([SHEET_PATH_A, SHEET_PATH_B]),
    memory: base([SHEET_PATH_A, SHEET_PATH_B]),
    written: [SHEET_PATH_A, SHEET_PATH_B],
  },
  // Two entries added on disk, in disk order after ours (the disk lists `C` before `B`)
  {
    label: 'disk adds two',
    disk: text([SHEET_PATH_A, SHEET_PATH_C, SHEET_PATH_B]),
    memory: base([SHEET_PATH_A]),
    written: [SHEET_PATH_A, SHEET_PATH_C, SHEET_PATH_B],
  },
  // The same id on disk with another file and name: the operation is not about it, the disk wins; `C` is added
  {
    label: 'an entry of memory differs on disk',
    disk: text([SHEET_A_ON_DISK, SHEET_PATH_C]),
    memory: base([SHEET_PATH_A]),
    written: [SHEET_A_ON_DISK, SHEET_PATH_C],
  },
  // B is on disk but deleted by the caller: not brought back
  {
    label: 'removedId on disk',
    disk: text([SHEET_PATH_A, SHEET_PATH_B, SHEET_PATH_C]),
    memory: base([SHEET_PATH_A, SHEET_PATH_C]),
    removedId: 'sch_b',
    written: [SHEET_PATH_A, SHEET_PATH_C],
  },
  {
    label: 'removedId not on disk',
    disk: text([SHEET_PATH_A]),
    memory: base([SHEET_PATH_A]),
    removedId: 'sch_x',
    written: [SHEET_PATH_A],
  },
  {
    label: 'disk missing',
    disk: null,
    memory: base([SHEET_PATH_A, SHEET_PATH_B]),
    written: [SHEET_PATH_A, SHEET_PATH_B],
  },
  // A BOM at the start is accepted by the parser: the entry is merged and the BOM is not written back
  {
    label: 'disk with a BOM',
    disk: `\uFEFF${text([SHEET_PATH_A, SHEET_PATH_C])}`,
    memory: base([SHEET_PATH_A]),
    written: [SHEET_PATH_A, SHEET_PATH_C],
  },
];

it('the helper writes the canonical text (control: one text spelt out literally)', () => {
  expect(text([SHEET_PATH_A])).toBe(`{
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

it.each(CASES.map((testCase) => [testCase.label, testCase] as const))(
  'writeManifest: %s',
  async (_label, { disk, memory, removedId, written }) => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ssd684wm-'));

    try {
      if (disk !== null) {
        await fs.writeFile(path.join(dir, 'project.json'), disk);
      }

      const passed = structuredClone(memory);
      const result = await writeManifest(
        { adapter: new NodeFsAdapter(), dir },
        memory as never,
        removedId,
      );

      expect(result.ok).toBe(true);

      if (!result.ok) {
        return;
      }

      expect(result.value.manifest).toEqual(base(written));
      expect(memory).toEqual(passed); // The manifest of the caller is not changed
      expect(await fs.readFile(path.join(dir, 'project.json'), 'utf8')).toBe(text(written));
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  },
);

interface Refused {
  label: string;
  disk: string; // The project.json on disk before the write
  reason: 'corrupt' | 'newer_version' | 'io';
  isUnreadable?: true; // The file is made unreadable (mode 000) for the write
}

// There but not read as a manifest: the write is refused and project.json stays byte for byte. Overwriting it from
// memory would lose the entries that exist only on disk.
const REFUSED: Refused[] = [
  { label: 'disk unparsable', disk: '{oops', reason: 'corrupt' },
  { label: 'disk empty', disk: '', reason: 'corrupt' },
  // Reserved id added by hand: the file is invalid; the entry on disk is kept
  {
    label: 'disk with a reserved id',
    disk: text([SHEET_PATH_A, expected('constructor', 'schemas/x.json')]),
    reason: 'corrupt',
  },
  // A file of a newer format is never written over by this version
  {
    label: 'disk of a newer format',
    disk: text([SHEET_PATH_A, SHEET_PATH_C]).replace('"formatVersion": 1', '"formatVersion": 99'),
    reason: 'newer_version',
  },
  // The file is there but cannot be read (permissions)
  {
    label: 'disk unreadable (mode 000)',
    disk: text([SHEET_PATH_A, SHEET_PATH_C]),
    reason: 'io',
    isUnreadable: true,
  },
];

it('the newer-format row really carries another formatVersion (control of the fixture)', () => {
  expect(REFUSED[3]?.disk).toContain('"formatVersion": 99,');
});

it.each(REFUSED.map((testCase) => [testCase.label, testCase] as const))(
  'writeManifest refuses: %s',
  async (_label, { disk, reason, isUnreadable }) => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ssd684wm-'));
    const file = path.join(dir, 'project.json');

    try {
      await fs.writeFile(file, disk);

      if (isUnreadable) {
        await fs.chmod(file, 0o000);
      }

      const result = await writeManifest(
        { adapter: new NodeFsAdapter(), dir },
        base([SHEET_PATH_A, SHEET_PATH_B]) as never,
      );

      await fs.chmod(file, 0o644);
      expect(result).toEqual({
        ok: false,
        error: { code: 'manifest_unreadable', reason, path: file },
      });
      expect(await fs.readFile(file, 'utf8')).toBe(disk); // Byte for byte
      expect(await fs.readdir(dir)).toEqual(['project.json']);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  },
);
