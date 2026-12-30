// @vitest-environment node
// Schema and contracts files as texts, and the schemas a deletion starts with.
import type { ManifestPair } from '@tests/storage/contracts/support';

export type Content = string | Uint8Array;

export function bytesOf(content: Content): Uint8Array {
  return typeof content === 'string' ? new TextEncoder().encode(content) : content;
}

export function hex(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('hex');
}

/** A whole schema of two nodes and an edge, as a file; `more` replaces or adds keys of the top level. */
export function schemaDoc(id: unknown, more: object = {}) {
  return {
    formatVersion: 1,
    id,
    kind: 'architecture',
    name: `Schema ${String(id)}`,
    nodes: [
      { id: 'n_1', type: 'service', name: `Orders of ${String(id)}` },
      { id: 'n_2', type: 'service', name: 'Billing' },
    ],
    edges: [{ id: 'e_1', type: 'sync', from: { node: 'n_1' }, to: { node: 'n_2' } }],
    layout: {
      nodes: { n_1: { x: 40, y: 80 }, n_2: { x: 400, y: 120 } },
      edges: { e_1: { waypoints: [{ x: 220, y: 80 }] } },
    },
    ...more,
  };
}

export function sheetOf(id: unknown, more: object = {}): string {
  return `${JSON.stringify(schemaDoc(id, more), null, 2)}\n`;
}

export function sheetWithoutId(more: object): string {
  return `${JSON.stringify({ ...schemaDoc('', more), id: undefined }, null, 2)}\n`;
}

export function contractsDoc(schemaId: unknown) {
  return {
    formatVersion: 1,
    schemaId,
    edges: {
      e_1: [{ id: 'c_1', form: 'http', method: 'GET', path: `/of/${String(schemaId)}` }],
    },
  };
}

export function contractsOf(schemaId: unknown): string {
  return `${JSON.stringify(contractsDoc(schemaId), null, 2)}\n`;
}

export const NOT_JSON =
  '<<<<<<< HEAD\n{ "id": "sch_b", "schemaId": "sch_b" }\n=======\n{ "id": "sch_b" }\n>>>>>>> main\n';

export const SCHEMA_A: ManifestPair = ['sch_a', 'schemas/a.json'];
export const SCHEMA_B: ManifestPair = ['sch_b', 'schemas/b.json'];
export const SCHEMA_D: ManifestPair = ['sch_d', 'schemas/d.json'];
export const SHEET_FILE_A = 'a.json';
export const CONTRACTS_PATH_A = 'a.contracts.json';

export type Files = Record<string, Content>;
/** B on its own places. */
export const OWN_FILE_B: Files = {
  'b.json': sheetOf('sch_b'),
  'b.contracts.json': contractsOf('sch_b'),
};
/** The schema files of A and B are swapped, the contracts files are where they belong. */
export const SWAPPED: Files = {
  [SHEET_FILE_A]: sheetOf('sch_b'),
  [CONTRACTS_PATH_A]: contractsOf('sch_a'),
  'b.json': sheetOf('sch_a'),
  'b.contracts.json': contractsOf('sch_b'),
};

export function pick(files: Files, names: readonly string[]): Files {
  return Object.fromEntries(names.map((name) => [name, files[name]!]));
}

export function concat(...parts: (string | number[])[]): Uint8Array {
  return Buffer.concat(
    parts.map((part) => (typeof part === 'string' ? bytesOf(part) : Buffer.from(part))),
  );
}
