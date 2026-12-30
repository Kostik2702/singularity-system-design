// @vitest-environment node
// broken JSON, a missing field, a repeated id, a dangling link and a newer version are refused with a clear error
import { describe, expect, it } from 'vitest';
import type { FormatErrorCode } from '@/common/types/storage/serialization/format-error';
import { SCHEMA_FORMAT_VERSION } from '@/model';
import { parseProjectFile, parseSchemaFile } from '@/storage/serialization';
import { appErrors, kindOf, listDir, readFixture } from './support';

interface Expectation {
  file: string;
  /** Several codes where the specification does not tell the cases apart */
  codes: FormatErrorCode[];
  /** The place in the file, in the notation of FormatError.path */
  path?: string;
  /** What the message must name: the field, the id, the version */
  mentions: string[];
}

const MISSING_OR_SHAPE: FormatErrorCode[] = ['invalid_shape', 'missing_version'];

const BAD: Expectation[] = [
  // A missing required field or a wrong shape
  { file: 'not-object.schema.json', codes: ['invalid_shape'], mentions: [] },
  {
    file: 'missing-format-version.schema.json',
    codes: MISSING_OR_SHAPE,
    path: 'formatVersion',
    mentions: ['formatVersion'],
  },
  {
    file: 'format-version-string.schema.json',
    codes: MISSING_OR_SHAPE,
    path: 'formatVersion',
    mentions: ['formatVersion'],
  },
  { file: 'missing-id.schema.json', codes: ['invalid_shape'], path: 'id', mentions: ['id'] },
  {
    file: 'missing-nodes.schema.json',
    codes: ['invalid_shape'],
    path: 'nodes',
    mentions: ['nodes'],
  },
  {
    file: 'missing-layout.schema.json',
    codes: ['invalid_shape'],
    path: 'layout',
    mentions: ['layout'],
  },
  {
    file: 'nodes-not-array.schema.json',
    codes: ['invalid_shape'],
    path: 'nodes',
    mentions: ['nodes'],
  },
  {
    file: 'node-missing-id.schema.json',
    codes: ['invalid_shape'],
    path: 'nodes[1].id',
    mentions: ['nodes[1].id'],
  },
  {
    file: 'node-empty-id.schema.json',
    codes: ['invalid_shape'],
    path: 'nodes[1].id',
    mentions: ['nodes[1].id'],
  },
  {
    file: 'node-missing-type.schema.json',
    codes: ['invalid_shape'],
    path: 'nodes[0].type',
    mentions: ['nodes[0].type'],
  },
  {
    file: 'node-name-number.schema.json',
    codes: ['invalid_shape'],
    path: 'nodes[0].name',
    mentions: ['nodes[0].name'],
  },
  {
    file: 'edge-missing-from.schema.json',
    codes: ['invalid_shape'],
    path: 'edges[0].from',
    mentions: ['edges[0].from'],
  },
  {
    file: 'edge-missing-type.schema.json',
    codes: ['invalid_shape'],
    path: 'edges[0].type',
    mentions: ['edges[0].type'],
  },
  {
    file: 'edge-end-without-node.schema.json',
    codes: ['invalid_shape'],
    path: 'edges[0].to.node',
    mentions: ['edges[0].to.node'],
  },
  {
    file: 'layout-coordinate-string.schema.json',
    codes: ['invalid_shape'],
    path: 'layout.nodes.n_ui.x',
    mentions: ['layout.nodes.n_ui.x'],
  },
  {
    file: 'layout-edge-without-waypoints.schema.json',
    codes: ['invalid_shape'],
    path: 'layout.edges.e_ws.waypoints',
    mentions: ['waypoints'],
  },
  // Repeated id
  { file: 'duplicate-node-id.schema.json', codes: ['duplicate_id'], mentions: ['n_ui'] },
  { file: 'duplicate-edge-id.schema.json', codes: ['duplicate_id'], mentions: ['e_ws'] },
  // Ids are unique across the project: a node and a link cannot share one
  { file: 'node-edge-id-collision.schema.json', codes: ['duplicate_id'], mentions: ['n_ui'] },
  // A link to a missing node
  { file: 'dangling-edge-from.schema.json', codes: ['dangling_edge'], mentions: ['n_ghost'] },
  { file: 'dangling-edge-to.schema.json', codes: ['dangling_edge'], mentions: ['n_ghost'] },
  // The key __proto__ is refused, not kept
  {
    file: 'reserved-key-proto.schema.json',
    codes: ['reserved_key'],
    path: 'nodes[0].props.__proto__',
    mentions: ['__proto__'],
  },
  {
    file: 'reserved-key-proto.project.json',
    codes: ['reserved_key'],
    path: 'schemas[0].__proto__',
    mentions: ['__proto__'],
  },
  // `constructor` and prototype are reserved ids just as `__proto__` is
  {
    file: 'reserved-id-constructor.schema.json',
    codes: ['reserved_id'],
    path: 'nodes[0].id',
    mentions: ['constructor'],
  },
  {
    file: 'reserved-id-prototype.schema.json',
    codes: ['reserved_id'],
    path: 'edges[0].id',
    mentions: ['prototype'],
  },
  // A newer version has its own code and names both versions
  {
    file: 'format-version-newer.schema.json',
    codes: ['newer_version'],
    mentions: [String(SCHEMA_FORMAT_VERSION + 1), String(SCHEMA_FORMAT_VERSION)],
  },
  // Broken JSON
  { file: 'truncated.schema.txt', codes: ['invalid_json'], mentions: [] },
  { file: 'trailing-comma.schema.txt', codes: ['invalid_json'], mentions: [] },
  { file: 'empty.schema.txt', codes: ['invalid_json'], mentions: [] },
  { file: 'truncated.project.txt', codes: ['invalid_json'], mentions: [] },
  {
    file: 'missing-schemas.project.json',
    codes: ['invalid_shape'],
    path: 'schemas',
    mentions: ['schemas'],
  },
  {
    file: 'name-number.project.json',
    codes: ['invalid_shape'],
    path: 'name',
    mentions: ['name'],
  },
  {
    file: 'schema-entry-without-file.project.json',
    codes: ['invalid_shape'],
    path: 'schemas[0].file',
    mentions: ['schemas[0].file'],
  },
  {
    file: 'duplicate-schema-id.project.json',
    codes: ['duplicate_id'],
    mentions: ['sch_8fk2m1'],
  },
  {
    file: 'format-version-newer.project.json',
    codes: ['newer_version'],
    mentions: [String(SCHEMA_FORMAT_VERSION + 1), String(SCHEMA_FORMAT_VERSION)],
  },
];

describe('plainly bad files are rejected with a clear error', () => {
  it('the expectation table is not empty and covers all bad files', () => {
    expect(BAD.length).toBeGreaterThanOrEqual(30);
    expect(BAD.map((badCase) => badCase.file).sort()).toEqual(listDir('bad'));
  });

  it.each(BAD.map((entry) => [entry.file, entry] as const))(
    '%s',
    (_file, { file, codes, path, mentions }) => {
      const text = readFixture('bad', file);
      const kind = kindOf(file);
      const parse = kind === 'schema' ? parseSchemaFile : parseProjectFile;

      expect(() => parse(text)).not.toThrow();

      const errors = appErrors(kind, text);

      expect(errors.length).toBeGreaterThanOrEqual(1);

      for (const error of errors) {
        expect(typeof error.message).toBe('string');
        expect(error.message.trim().length).toBeGreaterThan(0);
      }

      const first = errors[0]!;

      expect(codes).toContain(first.code);

      for (const mention of mentions) {
        expect(errors.map((error) => `${error.path ?? ''} ${error.message}`).join('\n')).toContain(
          mention,
        );
      }

      if (path !== undefined) {
        expect(errors.map((error) => error.path)).toContain(path);
      }
    },
  );
});

describe('the format version boundary', () => {
  const doc = () =>
    JSON.parse(readFixture('good', 'chat-overview.schema.json')) as Record<string, unknown>;
  const withVersion = (value: unknown) => JSON.stringify({ ...doc(), formatVersion: value });

  it('the current version is accepted', () => {
    expect(parseSchemaFile(withVersion(SCHEMA_FORMAT_VERSION)).ok).toBe(true);
  });

  it.each([SCHEMA_FORMAT_VERSION + 1, SCHEMA_FORMAT_VERSION + 2, 99, 1000000])(
    'version %s, newer than the supported one: code newer_version',
    (value) => {
      const errors = appErrors('schema', withVersion(value));

      expect(errors.map((error) => error.code)).toContain('newer_version');
      expect(errors.map((error) => error.message).join('\n')).toContain(String(value));
    },
  );

  it.each([0, -1, 1.5, '1', null, true, [], {}])('invalid version %j is rejected', (value) => {
    const errors = appErrors('schema', withVersion(value));

    expect(errors.length).toBeGreaterThanOrEqual(1);
    expect(errors.map((error) => error.code)).not.toContain('newer_version');
  });

  it('the same for project.json', () => {
    const project = JSON.parse(readFixture('good', 'chat-app.project.json')) as Record<
      string,
      unknown
    >;

    expect(parseProjectFile(JSON.stringify({ ...project, formatVersion: 1 })).ok).toBe(true);
    const newer = appErrors('project', JSON.stringify({ ...project, formatVersion: 2 }));

    expect(newer.map((error) => error.code)).toContain('newer_version');
    expect(
      appErrors('project', JSON.stringify({ ...project, formatVersion: 0 })).length,
    ).toBeGreaterThan(0);
  });
});

describe('strange input text is rejected without throwing', () => {
  const inputs: [string, string][] = [
    ['an empty string', ''],
    ['only spaces', '  \n\t '],
    ['null', 'null'],
    ['a number', '123'],
    ['string', '"text"'],
    ['an empty array', '[]'],
    ['an empty object', '{}'],
    ['a lone BOM', '﻿'],
    ['a BOM and garbage', '﻿{'],
    ['two documents in a row', '{} {}'],
    ['NaN instead of a number', '{"formatVersion": NaN}'],
  ];

  it.each(inputs)('%s: schema', (_label, text) => {
    expect(() => parseSchemaFile(text)).not.toThrow();
    const errors = appErrors('schema', text);

    expect(errors.length).toBeGreaterThanOrEqual(1);

    for (const error of errors) {
      expect(error.message.trim()).not.toBe('');
    }
  });

  it.each(inputs)('%s: project', (_label, text) => {
    expect(() => parseProjectFile(text)).not.toThrow();
    expect(appErrors('project', text).length).toBeGreaterThanOrEqual(1);
  });

  it('a schema file passed as project.json, and the reverse, is rejected', () => {
    expect(
      appErrors('project', readFixture('good', 'chat-overview.schema.json')).length,
    ).toBeGreaterThan(0);
    expect(
      appErrors('schema', readFixture('good', 'chat-app.project.json')).length,
    ).toBeGreaterThan(0);
  });
});

describe('rejection does not depend on where the defect is in a big file', () => {
  const big = () =>
    JSON.parse(readFixture('good', 'chat-full.schema.json')) as {
      nodes: { id: string }[];
      edges: { from: { node: string }; to: { node: string }; id: string }[];
    };

  it('a repeated id on the last of eight nodes', () => {
    const doc = big();

    doc.nodes[7]!.id = doc.nodes[0]!.id;
    const errors = appErrors('schema', JSON.stringify(doc));

    expect(errors.map((error) => error.code)).toContain('duplicate_id');
  });

  it('an edge to a missing node among six edges', () => {
    const doc = big();

    doc.edges[4]!.to.node = 'n_nowhere';
    const errors = appErrors('schema', JSON.stringify(doc));

    expect(errors.map((error) => error.code)).toContain('dangling_edge');
    expect(errors.map((error) => error.message).join('\n')).toContain('n_nowhere');
  });

  it("an edge whose end points to another edge's id rather than a node", () => {
    const doc = big();

    doc.edges[0]!.to.node = 'e_ws';
    expect(appErrors('schema', JSON.stringify(doc)).map((error) => error.code)).toContain(
      'dangling_edge',
    );
  });
});
