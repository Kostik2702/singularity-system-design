import type { SchemaFile } from '../model';

/** A schema with one node of each kind the canvas draws differently, plus an edge. */
export function sampleSchema(): SchemaFile {
  return {
    formatVersion: 1,
    id: 'sch_1',
    kind: 'architecture',
    name: 'Overview',
    nodes: [
      { id: 'n_ui', type: 'client', name: 'Chat UI' },
      { id: 'n_ext', type: 'external', name: 'Payments' },
      { id: 'n_note', type: 'note', name: 'Remember the retries' },
      { id: 'n_odd', type: 'teleporter', name: 'Mystery' },
    ],
    edges: [{ id: 'e_1', type: 'http', from: { node: 'n_ui' }, to: { node: 'n_ext' } }],
    layout: {
      nodes: {
        n_ui: { x: 0, y: 0 },
        n_ext: { x: 240, y: 0 },
        n_note: { x: 0, y: 120 },
        n_odd: { x: 240, y: 120 },
      },
      edges: { e_1: { waypoints: [] } },
    },
  };
}
