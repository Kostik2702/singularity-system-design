// @vitest-environment node
// Random schema files and `project.json` files made of the random values, some with a fault that must be refused.
import {
  parseProjectFile,
  parseSchemaFile,
  serializeProject,
  serializeSchema,
} from '@/storage/serialization';
import { BIG, MARK_KEY } from './documents';
import {
  plain,
  isDangerous,
  createRandom,
  randomNumber,
  type Spelled,
  same,
  string,
  type Kit,
  object,
  list,
  foreignKeys,
  coordinate,
} from './random-values';
import { AT } from './world';

type Fault = 'syntax' | 'key' | 'newer' | 'shape' | 'reference' | 'id' | null;
interface Sample extends Spelled {
  /** What the reader must say: `outcome` of the file, the warnings of an opened one sorted. */
  outcome: string[];
}

const VERSIONS = ['1', '1', '1.0', '1e0', '1.0000000000000000001'];

function version(kit: Kit, fault: Fault): Spelled {
  return {
    text: fault === 'newer' ? kit.random.pick(['2', BIG, '1e300']) : kit.random.pick(VERSIONS),
    canonical: '1',
  };
}

const COUNTS: [string, string | null][] = [
  ['3', '3'],
  ['3.0000000000000000001', '3'],
  ['9007199254740991', '9007199254740991'],
  ['1e400', null],
  [BIG, null],
  ['0', null],
  ['-0', null],
  ['2.5', null],
  ['"3"', null],
];
const IDS = ['a', '10', 'x', '9', 'contractCount', 'waypoints', 'Узел', 'nodes', 'y'];

export function schemaSample(kit: Kit, fault: Fault): Sample {
  const { random } = kit;
  const point = (depth: number, item = coordinate(kit)) =>
    object(kit, depth, {
      known: [
        ['x', item],
        ['y', coordinate(kit)],
      ],
      unknown: foreignKeys(kit, depth, { own: ['x', 'y'] }),
    });
  const props = (depth: number): [string, Spelled][] => {
    if (random.nextInteger(3) === 0) {
      return [];
    }

    const unknown = foreignKeys(kit, depth, { own: [] });

    return [['props', object(kit, depth, { known: [], unknown })]];
  };

  const ids = IDS.slice(0, 2 + random.nextInteger(4));
  const edgeIds = IDS.slice(ids.length, ids.length + random.nextInteger(4));

  if (edgeIds.length === 0 && fault === 'reference') {
    edgeIds.push('e');
  }

  const faulty = random.pick(ids);
  const warnings: string[] = [];

  const NODE = ['id', 'type', 'name', 'description', 'props'];
  const ownProps = (isBroken: boolean): [string, Spelled][] =>
    isBroken ? [['props', same('1e400')]] : props(3);
  const countIf = (isListed: boolean, count: [string, Spelled]): [string, Spelled][] =>
    isListed ? [count] : [];
  const nodes = ids.map((id) => {
    const isBroken = fault === 'shape' && id === faulty;

    return object(kit, 2, {
      known: [
        ['id', string(id)],
        ['type', string('service')],
        ['name', string('Имя 1e400')],
        ...ownProps(isBroken),
      ],
      unknown: foreignKeys(kit, 2, { own: NODE }),
    });
  });
  const EDGE = ['id', 'type', 'from', 'to', 'name', 'description', 'props', 'contractCount'];
  const end = (id: string) =>
    object(kit, 3, {
      known: [['node', string(id)]],
      unknown: foreignKeys(kit, 3, { own: ['node', 'port'] }),
    });
  const edges = edgeIds.map((id, i) => {
    const [text, canonical] = random.pick(COUNTS);
    const count: [string, Spelled] = ['contractCount', { text, canonical: canonical ?? '' }];
    const to = fault === 'reference' && i === 0 ? 'nobody' : random.pick(ids);
    const has = random.nextInteger(2) === 0;

    return object(kit, 2, {
      known: [
        ['id', string(id)],
        ['type', string('http')],
        ['from', end(random.pick(ids))],
        ['to', end(to)],
        ...props(3),
        ...countIf(has && canonical !== null, count),
      ],
      unknown: foreignKeys(kit, 2, { own: EDGE }),
      gone: has && canonical === null ? [count] : [],
    });
  });
  const placed = (all: string[], entry: () => Spelled, section: string): Spelled => {
    const kept = all
      .filter(() => random.nextInteger(3) > 0)
      .map((id): [string, Spelled] => [id, entry()]);
    const gone =
      random.nextInteger(4) === 0
        ? [[random.pick(['gone', '77']), entry()] as [string, Spelled]]
        : [];

    for (const [id] of gone) {
      warnings.push(`orphan_layout layout.${section}.${id}`);
    }

    return object(kit, 2, { known: kept, unknown: [], gone });
  };

  const bends = () =>
    object(kit, 3, {
      known: [
        [
          'waypoints',
          list(
            kit,
            4,
            Array.from({ length: random.nextInteger(3) }, () => point(5)),
          ),
        ],
      ],
      unknown: foreignKeys(kit, 3, { own: ['waypoints'] }),
    });
  const layout = object(kit, 1, {
    known: [
      ['nodes', placed(ids, () => point(3), 'nodes')],
      ['edges', placed(edgeIds, bends, 'edges')],
    ],
    unknown: foreignKeys(kit, 1, { own: ['nodes', 'edges'] }),
  });
  const ROOT = ['formatVersion', 'id', 'kind', 'name', 'nodes', 'edges', 'layout'];
  const file = object(kit, 0, {
    known: [
      ['formatVersion', version(kit, fault)],
      ['id', string('s')],
      ['kind', string('architecture')],
      ['name', string('S')],
      ['nodes', list(kit, 1, nodes)],
      ['edges', list(kit, 1, edges)],
      ['layout', layout],
    ],
    unknown: foreignKeys(kit, 0, { own: ROOT }),
  });
  const at = ids.indexOf(faulty);

  return withFault(kit, file, {
    fault,
    warnings,
    said: {
      shape: `invalid_shape nodes[${at}].props`,
      reference: 'dangling_edge edges[0].to.node',
    },
  });
}

export function projectSample(kit: Kit, fault: Fault): Sample {
  const { random } = kit;
  const ids = IDS.slice(0, 2 + random.nextInteger(4));
  const ENTRY = ['id', 'file', 'name', 'updatedAt'];
  const schemas = ids.map((id, i) => {
    // `updatedAt` of an entry is written among the unknown keys
    const date = fault === 'shape' && i === 0 ? same('1e400') : string(AT);
    const unknown = foreignKeys(kit, 2, { own: ENTRY });

    if (i === 0 || random.nextInteger(2) === 0) {
      unknown.push(['updatedAt', date]);
    }

    const own = fault === 'reference' && i === 1 ? ids[0]! : id;

    return object(kit, 2, {
      known: [
        ['id', string(own)],
        ['file', string(`schemas/${i}.json`)],
        ['name', string('1e400')],
      ],
      unknown,
    });
  });
  const ROOT = ['formatVersion', 'id', 'name', 'createdAt', 'updatedAt', 'schemas'];
  const file = object(kit, 0, {
    known: [
      ['formatVersion', version(kit, fault)],
      ['id', string('p')],
      ['name', string('P')],
      ['createdAt', string(AT)],
      ['updatedAt', string(AT)],
      ['schemas', list(kit, 1, schemas)],
    ],
    unknown: foreignKeys(kit, 0, { own: ROOT }),
  });

  return withFault(kit, file, {
    fault,
    warnings: [],
    said: {
      shape: 'invalid_shape schemas[0].updatedAt',
      reference: 'duplicate_id schemas[1].id',
    },
  });
}

/** The BOM and the faults that are put into the finished text. */
interface Faulting {
  fault: Fault;
  warnings: string[];
  said: { shape: string; reference: string };
}

function withFault({ random }: Kit, file: Spelled, { fault, warnings, said }: Faulting): Sample {
  const bom = random.pick(['', '', '\uFEFF']);
  const text = bom + random.pick(['', '\n', '\r\n']) + file.text;
  const open = `${text.slice(0, -1)},`;
  const canonical = `${file.canonical}\n`;

  if (fault === 'syntax') {
    const line = open.split('\n').length + 1;

    return { text: `${open}\n"last":-1e400x\n}`, canonical, outcome: [`invalid_json ${line}`] };
  }

  if (fault === 'key') {
    const own = `"last":{"k":[1e400,{"a":-0,${MARK_KEY}:"5"}]}}`;

    return { text: `${open}${own}`, canonical, outcome: ['reserved_key last.k[1]'] };
  }

  if (fault === 'newer') {
    return { text, canonical, outcome: ['newer_version formatVersion'] };
  }

  if (fault === 'shape' || fault === 'reference') {
    return { text, canonical, outcome: [said[fault]] };
  }

  return { text: text + random.pick(['', '\n']), canonical, outcome: warnings.sort() };
}

export const FILES = Number(process.env['SSD844_FILES'] ?? 5000);
const SEED = Number(process.env['SSD844_SEED'] ?? 844);
const FAULTS: Fault[] = ['syntax', 'key', 'newer', 'shape', 'reference'];

/** `count` files of one kind; every third one is broken. */
export function* samples(
  build: (kit: Kit, fault: Fault) => Sample,
  canBeDangerous: boolean,
  count = FILES,
): Generator<Sample & { fault: Fault; dangerous: number }> {
  const random = createRandom(SEED + (canBeDangerous ? 0 : 1));

  for (let i = 0; i < count; i++) {
    const kit: Kit = {
      random,
      dangerous: 0,
      foreign: () => {
        let text = randomNumber(random);

        while (!canBeDangerous && isDangerous(text)) {
          text = randomNumber(random);
        }

        if (isDangerous(text)) {
          kit.dangerous++;
        }

        return { text, canonical: isDangerous(text) ? text : plain(text) };
      },
    };
    const fault = i % 3 === 2 ? random.pick(FAULTS) : null;
    const sample = build(kit, fault);

    yield { ...sample, fault, dangerous: kit.dangerous };
  }
}

export const schemaKind = {
  parse: (text: string) => parseSchemaFile(text),
  write: (data: never) => serializeSchema(data),
};
export const projectKind = {
  parse: (text: string) => parseProjectFile(text),
  write: (data: never) => serializeProject(data),
};
