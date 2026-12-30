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

describe('П5: хорошие эталоны проходят оба способа', () => {
  it('список эталонов не пуст', () => {
    expect(GOOD.length).toBeGreaterThanOrEqual(10);
    expect(listDir('good')).toEqual([...GOOD].sort());
  });

  it.each(GOOD)('%s: разбор приложения', (name) => {
    const result = appParse(kindOf(name), readFixture('good', name));

    expect(result.ok).toBe(true);
  });

  it.each(GOOD)('%s: Ajv по JSON Schema', (name) => {
    const verdict = ajvText(kindOf(name), readFixture('good', name));

    expect(verdict.messages).toEqual([]);
    expect(verdict.isValid).toBe(true);
  });

  it.each(GOOD)('%s: у хорошего эталона нет предупреждений', (name) => {
    const result = appParse(kindOf(name), readFixture('good', name));

    expect(result.ok && result.warnings).toEqual([]);
  });

  it.each(GOOD)('%s: то, что приложение записывает, тоже проходит Ajv', (name) => {
    const text = readFixture('good', name);
    const kind = kindOf(name);
    const written =
      kind === 'schema'
        ? serializeSchema(mustParseSchema(text))
        : serializeProject(mustParseProject(text));

    expect(ajvText(kind, written).isValid).toBe(true);
  });
});

describe('П5: заведомо плохие файлы, выразимые в JSON Schema, отклоняются обоими способами', () => {
  it('их не меньше восьми, и каждый реально есть на диске', () => {
    expect(BAD_BOTH.length).toBeGreaterThanOrEqual(8);
    const onDisk = listDir('bad');

    for (const name of BAD_BOTH) {
      expect(onDisk).toContain(name);
    }
  });

  it.each(BAD_BOTH)('%s: приложение отвергает', (name) => {
    expect(appParse(kindOf(name), readFixture('bad', name)).ok).toBe(false);
  });

  it.each(BAD_BOTH)('%s: Ajv отвергает как JSON Schema, а не как битый JSON', (name) => {
    const verdict = ajvText(kindOf(name), readFixture('bad', name));

    expect(verdict.stage).toBe('schema');
    expect(verdict.isValid).toBe(false);
    expect(verdict.messages.length).toBeGreaterThan(0);
  });
});

describe('П5: дефекты, которые JSON Schema выразить не может', () => {
  // JSON Schema cannot say that ids are unique or refer to another list, nor forbid the key __proto__.
  // Ajv accepts such files and only the app refuses them, so they are not counted as refused by both.
  it('набор не пуст', () => {
    expect(BAD_APP_ONLY.length).toBeGreaterThanOrEqual(5);
  });

  it('ключ __proto__: Ajv пропускает собственное свойство, приложение отвергает с reserved_key', () => {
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

  it.each(BAD_APP_ONLY)('%s: приложение отвергает, Ajv пропускает (ожидаемо)', (name) => {
    expect(appParse(kindOf(name), readFixture('bad', name)).ok).toBe(false);
    const verdict = ajvText(kindOf(name), readFixture('bad', name));

    expect(verdict.stage).toBe('schema');
    expect(verdict.isValid).toBe(true);
  });
});

describe('П5: битый JSON', () => {
  it.each(BAD_NOT_JSON)('%s: не JSON для Ajv-стадии, ошибка разбора у приложения', (name) => {
    const text = readFixture('bad', name);

    expect(appParse(kindOf(name), text).ok).toBe(false);
    expect(ajvText(kindOf(name), text).stage).toBe('json');
    expect(ajvText(kindOf(name), text).isValid).toBe(false);
  });
});

describe('П5: каталог bad целиком учтён в одном из трёх списков', () => {
  it('нет файлов вне списков и нет файлов в двух списках', () => {
    const all = [...BAD_BOTH, ...BAD_APP_ONLY, ...BAD_NOT_JSON];

    expect(new Set(all).size).toBe(all.length);
    expect([...all].sort()).toEqual(listDir('bad'));
  });
});

describe('П5: проверка самой проверки (контрольные образцы)', () => {
  const good = () =>
    JSON.parse(readFixture('good', 'chat-overview.schema.json')) as Record<string, unknown>;

  it('Ajv различает хорошее и плохое на одной и той же схеме', () => {
    expect(ajvValue('schema', good()).isValid).toBe(true);
    const broken = good();

    delete broken.nodes;
    expect(ajvValue('schema', broken).isValid).toBe(false);
  });

  it('Ajv замечает неверную версию, но не замечает повтор id (контроль невыразимости)', () => {
    expect(ajvValue('schema', { ...good(), formatVersion: 2 }).isValid).toBe(false);
    const dup = good();

    (dup.nodes as { id: string }[])[1]!.id = 'n_ui';
    expect(ajvValue('schema', dup).isValid).toBe(true);
  });

  it('Ajv и приложение согласны и на файле схемы, поданном как project.json', () => {
    const text = readFixture('good', 'chat-overview.schema.json');

    expect(ajvText('project', text).isValid).toBe(false);
    expect(appParse('project', text).ok).toBe(false);
  });
});

describe('SSD-89, §6 п.9: связь узла с самим собой допустима', () => {
  const NAME = 'self-loop.schema.json';

  it('эталон лежит среди допустимых и содержит петлю (контроль сканера: он её находит)', () => {
    expect(listDir('good')).toContain(NAME);
    expect(selfLoopEdgeIds(readFixture('good', NAME))).toEqual(['e_retry']);
  });

  it('Zod-разбор и Ajv принимают; петля читается с одним узлом на обоих концах', () => {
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

  it('чтение → запись без потерь: байты те же, петля на месте, и запись снова проходит Ajv', () => {
    const text = readFixture('good', NAME);
    const written = serializeSchema(mustParseSchema(text));

    expect(written).toBe(text);
    expect(selfLoopEdgeIds(written)).toEqual(['e_retry']);
    expect(ajvText('schema', written).isValid).toBe(true);
  });

  it('оба конца по-прежнему должны указывать на узлы схемы: петля на несуществующий узел отвергается', () => {
    const doc = JSON.parse(readFixture('good', NAME)) as {
      edges: { from: { node: string }; to: { node: string } }[];
    };

    doc.edges[0]!.from.node = 'n_ghost';
    doc.edges[0]!.to.node = 'n_ghost';
    const text = JSON.stringify(doc);

    expect(appParse('schema', text).ok).toBe(false);
    expect(ajvText('schema', text).isValid).toBe(true); // JSON Schema cannot express references between fields
  });

  it('среди заведомо плохих файлов нет файла со связью узла с самим собой', () => {
    const offenders = listDir('bad')
      .filter((name) => name.endsWith('.json'))
      .filter((name) => {
        try {
          return selfLoopEdgeIds(readFixture('bad', name)).length > 0;
        } catch {
          return false; // these files are not schemas or go to another parser: the loop does not cover them
        }
      });

    expect(offenders).toEqual([]);
    expect(listDir('bad').filter((name) => /self|loop|петл/i.test(name))).toEqual([]);
  });
});
