// Random schema files made of the random values, some with a fault that must be refused.
import { BIG } from './documents';
import { IDS, version, withFault, type Fault, type Sample } from './faulty-file';
import {
  same,
  string,
  object,
  list,
  foreignKeys,
  coordinate,
  type Spelled,
  type Kit,
} from './random-values';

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
const NODE = ['id', 'type', 'name', 'description', 'props'];
const EDGE = ['id', 'type', 'from', 'to', 'name', 'description', 'props', 'contractCount'];
const ROOT = ['formatVersion', 'id', 'kind', 'name', 'nodes', 'edges', 'layout'];

/** What one schema file is drawn from, and the warnings its layout earns. */
interface SchemaDraft {
  kit: Kit;
  fault: Fault;
  ids: string[];
  edgeIds: string[];
  /** The node that a `shape` fault breaks */
  faulty: string;
  warnings: string[];
}

/** One of the two parts of the layout: whose places it keeps and how a place is drawn. */
interface LayoutSection {
  ids: string[];
  section: 'nodes' | 'edges';
  entry: () => Spelled;
}

function draftSchema(kit: Kit, fault: Fault): SchemaDraft {
  const { random } = kit;
  const ids = IDS.slice(0, 2 + random.nextInteger(4));
  const edgeIds = IDS.slice(ids.length, ids.length + random.nextInteger(4));

  if (edgeIds.length === 0 && fault === 'reference') {
    edgeIds.push('e');
  }

  return { kit, fault, ids, edgeIds, faulty: random.pick(ids), warnings: [] };
}

function samplePoint(kit: Kit, depth: number): Spelled {
  return object(kit, depth, {
    known: [
      ['x', coordinate(kit)],
      ['y', coordinate(kit)],
    ],
    unknown: foreignKeys(kit, depth, { own: ['x', 'y'] }),
  });
}

function sampleProps(kit: Kit, depth: number): [string, Spelled][] {
  if (kit.random.nextInteger(3) === 0) {
    return [];
  }

  const unknown = foreignKeys(kit, depth, { own: [] });

  return [['props', object(kit, depth, { known: [], unknown })]];
}

function sampleNode({ kit, fault, faulty }: SchemaDraft, id: string): Spelled {
  const isBroken = fault === 'shape' && id === faulty;
  const ownProps: [string, Spelled][] = isBroken ? [['props', same('1e400')]] : sampleProps(kit, 3);

  return object(kit, 2, {
    known: [
      ['id', string(id)],
      ['type', string('service')],
      ['name', string('Имя 1e400')],
      ...ownProps,
    ],
    unknown: foreignKeys(kit, 2, { own: NODE }),
  });
}

function sampleEnd(kit: Kit, id: string): Spelled {
  return object(kit, 3, {
    known: [['node', string(id)]],
    unknown: foreignKeys(kit, 3, { own: ['node', 'port'] }),
  });
}

function sampleEdge({ kit, fault, ids }: SchemaDraft, id: string, index: number): Spelled {
  const { random } = kit;
  const [text, canonical] = random.pick(COUNTS);
  const count: [string, Spelled] = ['contractCount', { text, canonical: canonical ?? '' }];
  const to = fault === 'reference' && index === 0 ? 'nobody' : random.pick(ids);
  const isCounted = random.nextInteger(2) === 0;
  const written = isCounted && canonical !== null ? [count] : [];

  return object(kit, 2, {
    known: [
      ['id', string(id)],
      ['type', string('http')],
      ['from', sampleEnd(kit, random.pick(ids))],
      ['to', sampleEnd(kit, to)],
      ...sampleProps(kit, 3),
      ...written,
    ],
    unknown: foreignKeys(kit, 2, { own: EDGE }),
    gone: isCounted && canonical === null ? [count] : [],
  });
}

function sampleSection({ kit, warnings }: SchemaDraft, { ids, section, entry }: LayoutSection) {
  const { random } = kit;
  const kept = ids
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
}

function sampleBends(kit: Kit): Spelled {
  return object(kit, 3, {
    known: [
      [
        'waypoints',
        list(
          kit,
          4,
          Array.from({ length: kit.random.nextInteger(3) }, () => samplePoint(kit, 5)),
        ),
      ],
    ],
    unknown: foreignKeys(kit, 3, { own: ['waypoints'] }),
  });
}

function sampleLayout(draft: SchemaDraft): Spelled {
  const { kit, ids, edgeIds } = draft;
  const nodePlace = () => samplePoint(kit, 3);
  const edgePlace = () => sampleBends(kit);

  return object(kit, 1, {
    known: [
      ['nodes', sampleSection(draft, { ids, section: 'nodes', entry: nodePlace })],
      ['edges', sampleSection(draft, { ids: edgeIds, section: 'edges', entry: edgePlace })],
    ],
    unknown: foreignKeys(kit, 1, { own: ['nodes', 'edges'] }),
  });
}

export function schemaSample(kit: Kit, fault: Fault): Sample {
  const draft = draftSchema(kit, fault);
  const nodes = draft.ids.map((id) => sampleNode(draft, id));
  const edges = draft.edgeIds.map((id, index) => sampleEdge(draft, id, index));
  const layout = sampleLayout(draft);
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
  const at = draft.ids.indexOf(draft.faulty);

  return withFault(kit, file, {
    fault,
    warnings: draft.warnings,
    said: {
      shape: `invalid_shape nodes[${at}].props`,
      reference: 'dangling_edge edges[0].to.node',
    },
  });
}
