// @vitest-environment node
// A schema file and project.json keep every number the app does not understand. Texts are compared, built by an
// indenter of the test and exact decimal arithmetic, because `JSON.parse` loses such numbers.
import { parseSchemaFile, serializeSchema } from '@/storage/serialization';
import type { RawRecord } from '@/common/types/shared/raw-record';

/** A number as it is spelled in the file: stands in a document of the test until `pretty` takes its quotes off. */
export function normalize(text: string): string {
  return `§${text}§`;
}

export const DANGEROUS = [
  '12345678901234567890',
  '9007199254740993',
  '0.1234567890123456789',
  '1e400',
  '-1e400',
  '1e-400',
  '-0',
];
export const BIG = DANGEROUS[0]!;

/** `n0`…`n6`, a number under each key. */
export function numbers(): RawRecord {
  return Object.fromEntries(DANGEROUS.map((literal, i) => [`n${i}`, normalize(literal)]));
}

/** The canonical text: 2 spaces, LF; the keys must be given in the order of the file. */
export function pretty(doc: unknown): string {
  return `${JSON.stringify(doc, null, 2).replace(/"§([^"§]*)§"/g, '$1')}\n`;
}

export const MARK_KEY = String.raw`"\u0000n"`;

type Node = {
  id: string;
  type: string;
  name: string;
  description?: string;
  props?: RawRecord;
} & RawRecord;
export interface Doc {
  formatVersion: number;
  id: string;
  kind: string;
  name: string;
  nodes: Node[];
  edges: RawRecord[];
  layout: { nodes: Record<string, RawRecord>; edges: Record<string, RawRecord> } & RawRecord;
  [key: string]: unknown;
}

export const PLACES = [
  'props of a node',
  'a list in a list in an object of props',
  'props of an edge',
  'an unknown key of a node and of an edge',
  'an unknown key of from and to',
  'an unknown key of layout',
  'an unknown key of the layout entries of a node and of an edge',
  'an unknown key of a bend',
  'an unknown key of the root, straight and deep',
] as const;

type Place = (typeof PLACES)[number];

/** Nodes `a`, `b`, `c` and the edge `e` from `a` to `b`; the numbers stand at the places `has` names. */
export function docOf(id: string, places: readonly Place[] = PLACES, name = 'Alpha'): Doc {
  const at = (place: Place, extra: RawRecord): RawRecord => (places.includes(place) ? extra : {});
  const extraKeys = () => ({ ext: numbers() });
  const props = {
    ...at('a list in a list in an object of props', {
      deep: { list: [[{ inner: DANGEROUS.map(normalize) }]] },
    }),
    ...at('props of a node', numbers()),
    tech: 'Go',
  };

  return {
    formatVersion: 1,
    id,
    kind: 'architecture',
    name,
    nodes: [
      {
        id: 'a',
        type: 'service',
        name: 'A',
        props,
        ...at('an unknown key of a node and of an edge', extraKeys()),
      },
      { id: 'b', type: 'service', name: 'B' },
      { id: 'c', type: 'service', name: 'C' },
    ],
    edges: [
      {
        id: 'e',
        type: 'http',
        from: { node: 'a', ...at('an unknown key of from and to', extraKeys()) },
        to: { node: 'b', ...at('an unknown key of from and to', { ext: { n0: normalize('-0') } }) },
        props: { ...at('props of an edge', numbers()), z: 1 },
        ...at('an unknown key of a node and of an edge', extraKeys()),
      },
    ],
    layout: {
      nodes: {
        a: {
          x: 0,
          y: 0,
          ...at('an unknown key of the layout entries of a node and of an edge', extraKeys()),
        },
        b: { x: 300, y: 0 },
        c: { x: 600, y: 0 },
      },
      edges: {
        e: {
          waypoints: [{ x: 150, y: 80, ...at('an unknown key of a bend', extraKeys()) }],
          ...at('an unknown key of the layout entries of a node and of an edge', extraKeys()),
        },
      },
      ...at('an unknown key of layout', extraKeys()),
    },
    ...at('an unknown key of the root, straight and deep', {
      ext: numbers(),
      zz: [[{ deep: numbers() }]],
    }),
  };
}

/** A one-line schema file of one node `n`, its parts given as raw JSON text. */
const SMALL_PARTS = {
  version: '1',
  id: '"s"',
  name: '"S"',
  node: '',
  nodeId: '"n"',
  description: '"d"',
  props: '{}',
  edges: '',
  layout: '{"nodes":{},"edges":{}}',
  root: '',
};

export function small(parts: Partial<typeof SMALL_PARTS> = {}): string {
  const { version, id, name, node, nodeId, description, props, edges, layout, root } = {
    ...SMALL_PARTS,
    ...parts,
  };

  return (
    `{"formatVersion":${version},"id":${id},"kind":"architecture","name":${name},"nodes":[{"id":${nodeId},` +
    `"type":"service","name":"N","description":${description},"props":${props}${node}},` +
    `{"id":"m","type":"service","name":"M"}],"edges":[${edges}],"layout":${layout}${root}}`
  );
}

export function edgeText(extra = '', from = '{"node":"m"}', id = '"e"') {
  return `{"id":${id},"type":"http","from":${from},"to":{"node":"m"}${extra}}`;
}

export function read(text: string) {
  const result = parseSchemaFile(text);

  if (!result.ok) {
    throw new Error(JSON.stringify(result.errors));
  }

  return result;
}

export function rewritten(text: string) {
  return serializeSchema(read(text).data);
}
