// @vitest-environment node
// every good reference file passes both Zod and Ajv with schema/*.schema.json, every bad one fails both
import { describe, expect, it } from 'vitest';
import { serializeProject, serializeSchema } from '@/storage/serialization';
import {
  BAD_APP_ONLY,
  BAD_BOTH,
  BAD_NOT_JSON,
  GOOD_PROJECTS,
  GOOD_SCHEMAS,
  ajvText,
  ajvValue,
  appParse,
  kindOf,
  listDir,
  mustParseProject,
  mustParseSchema,
  readFixture,
  selfLoopEdgeIds,
} from './support';

const RESERVED_KEY_FILES = ['reserved-key-proto.schema.json', 'reserved-key-proto.project.json'];

const GOOD = [...GOOD_SCHEMAS, ...GOOD_PROJECTS];

describe('good reference files pass both ways', () => {
  it('the list of reference files is not empty', () => {
    expect(GOOD.length).toBeGreaterThanOrEqual(10);
    expect(listDir('good')).toEqual([...GOOD].sort());
  });

  it.each(GOOD)("%s: the app's parser", (name) => {
    const result = appParse(kindOf(name), readFixture('good', name));

    expect(result.ok).toBe(true);
  });

  it.each(GOOD)('%s: Ajv by JSON Schema', (name) => {
    const verdict = ajvText(kindOf(name), readFixture('good', name));

    expect(verdict.messages).toEqual([]);
    expect(verdict.isValid).toBe(true);
  });

  it.each(GOOD)('%s: a good reference file has no warnings', (name) => {
    const result = appParse(kindOf(name), readFixture('good', name));

    expect(result.ok && result.warnings).toEqual([]);
  });

  it.each(GOOD)('%s: what the app writes also passes Ajv', (name) => {
    const text = readFixture('good', name);
    const kind = kindOf(name);
    const written =
      kind === 'schema'
        ? serializeSchema(mustParseSchema(text))
        : serializeProject(mustParseProject(text));

    expect(ajvText(kind, written).isValid).toBe(true);
  });
});

describe('plainly bad files that JSON Schema can express are rejected both ways', () => {
  it('there are at least eight of them, and each one really is on disk', () => {
    expect(BAD_BOTH.length).toBeGreaterThanOrEqual(8);
    const onDisk = listDir('bad');

    for (const name of BAD_BOTH) {
      expect(onDisk).toContain(name);
    }
  });

  it.each(BAD_BOTH)('%s: the app rejects it', (name) => {
    expect(appParse(kindOf(name), readFixture('bad', name)).ok).toBe(false);
  });

  it.each(BAD_BOTH)('%s: Ajv rejects it as JSON Schema, not as broken JSON', (name) => {
    const verdict = ajvText(kindOf(name), readFixture('bad', name));

    expect(verdict.stage).toBe('schema');
    expect(verdict.isValid).toBe(false);
    expect(verdict.messages.length).toBeGreaterThan(0);
  });
});

describe('defects that JSON Schema cannot express', () => {
  // JSON Schema cannot say that ids are unique or refer to another list, nor forbid the key __proto__.
  // Ajv accepts such files and only the app refuses them, so they are not counted as refused by both.
  it('the set is not empty', () => {
    expect(BAD_APP_ONLY.length).toBeGreaterThanOrEqual(5);
  });

  it('the __proto__ key: Ajv lets an own property through, the app rejects it with reserved_key', () => {
    // JSON.parse makes "__proto__" an own property, so for Ajv it is an ordinary extra field
    for (const name of RESERVED_KEY_FILES) {
      const text = readFixture('bad', name);

      expect(text).toContain('"__proto__"');
      expect(ajvText(kindOf(name), text).isValid).toBe(true);
      const result = appParse(kindOf(name), text);

      expect(result.ok).toBe(false);
      expect(!result.ok && result.errors.map((error) => error.code)).toContain('reserved_key');
    }
  });

  it.each(BAD_APP_ONLY)('%s: the app rejects it, Ajv lets it through (expected)', (name) => {
    expect(appParse(kindOf(name), readFixture('bad', name)).ok).toBe(false);
    const verdict = ajvText(kindOf(name), readFixture('bad', name));

    expect(verdict.stage).toBe('schema');
    expect(verdict.isValid).toBe(true);
  });
});

describe('broken JSON', () => {
  it.each(BAD_NOT_JSON)('%s: not JSON for the Ajv stage, a parse error in the app', (name) => {
    const text = readFixture('bad', name);

    expect(appParse(kindOf(name), text).ok).toBe(false);
    expect(ajvText(kindOf(name), text).stage).toBe('json');
    expect(ajvText(kindOf(name), text).isValid).toBe(false);
  });
});

describe('the bad folder is fully covered by one of three lists', () => {
  it('no files outside the lists and no files in two lists', () => {
    const all = [...BAD_BOTH, ...BAD_APP_ONLY, ...BAD_NOT_JSON];

    expect(new Set(all).size).toBe(all.length);
    expect([...all].sort()).toEqual(listDir('bad'));
  });
});

describe('checking the check itself (control samples)', () => {
  const good = () =>
    JSON.parse(readFixture('good', 'chat-overview.schema.json')) as Record<string, unknown>;

  it('Ajv tells good from bad on one and the same schema', () => {
    expect(ajvValue('schema', good()).isValid).toBe(true);
    const broken = good();

    delete broken.nodes;
    expect(ajvValue('schema', broken).isValid).toBe(false);
  });

  it('Ajv notices a wrong version but not a repeated id (inexpressibility control)', () => {
    expect(ajvValue('schema', { ...good(), formatVersion: 2 }).isValid).toBe(false);
    const dup = good();

    (dup.nodes as { id: string }[])[1]!.id = 'n_ui';
    expect(ajvValue('schema', dup).isValid).toBe(true);
  });

  it('Ajv and the app also agree on a schema file passed as project.json', () => {
    const text = readFixture('good', 'chat-overview.schema.json');

    expect(ajvText('project', text).isValid).toBe(false);
    expect(appParse('project', text).ok).toBe(false);
  });
});

describe('a self-loop is allowed', () => {
  const NAME = 'self-loop.schema.json';

  it('the reference file sits among the valid ones and holds a self-loop (scanner control: it finds it)', () => {
    expect(listDir('good')).toContain(NAME);
    expect(selfLoopEdgeIds(readFixture('good', NAME))).toEqual(['e_retry']);
  });

  it('Zod parsing and Ajv accept it; the self-loop is read with one node at both ends', () => {
    const text = readFixture('good', NAME);
    const verdict = ajvText('schema', text);

    expect(verdict.messages).toEqual([]);
    expect(verdict.isValid).toBe(true);
    const schema = mustParseSchema(text);
    const loop = schema.edges.find((edge) => edge.id === 'e_retry')!;

    expect(loop.from.node).toBe('n_worker');
    expect(loop.to.node).toBe('n_worker');
    expect(loop.type).toBe('async');
    expect(loop.name).toBe('Повтор');
  });

  it('read → write without loss: the same bytes, the self-loop is there, and the output passes Ajv again', () => {
    const text = readFixture('good', NAME);
    const written = serializeSchema(mustParseSchema(text));

    expect(written).toBe(text);
    expect(selfLoopEdgeIds(written)).toEqual(['e_retry']);
    expect(ajvText('schema', written).isValid).toBe(true);
  });

  it('both ends must still point to nodes of the schema: a self-loop on a missing node is rejected', () => {
    const doc = JSON.parse(readFixture('good', NAME)) as {
      edges: { from: { node: string }; to: { node: string } }[];
    };

    doc.edges[0]!.from.node = 'n_ghost';
    doc.edges[0]!.to.node = 'n_ghost';
    const text = JSON.stringify(doc);

    expect(appParse('schema', text).ok).toBe(false);
    expect(ajvText('schema', text).isValid).toBe(true); // JSON Schema cannot express references between fields
  });

  it('no plainly bad file has a self-loop', () => {
    const offenders = listDir('bad')
      .filter((name) => name.endsWith('.json'))
      .filter((name) => {
        try {
          return selfLoopEdgeIds(readFixture('bad', name)).length > 0;
        } catch {
          return false; // These files are not schemas or go to another parser: the loop does not cover them
        }
      });

    expect(offenders).toEqual([]);
    expect(listDir('bad').filter((name) => /self|loop|петл/i.test(name))).toEqual([]);
  });
});
