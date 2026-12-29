import { describe, expect, it } from 'vitest';
import type { EditorStore } from '../../common/types/editor/store';
import type { SchemaFile } from '../../common/types/model/schema/schema';
import type { EditorCommand } from '../../common/types/editor/editor-command';
import { blankSchema } from '../../model/fixtures';
import { serializeSchema } from '../../storage/serialization';
import { createEditorStore } from './store';

const schema = (): SchemaFile =>
  blankSchema({
    nodes: [
      { id: 'n1', type: 'client', name: 'N1' },
      { id: 'n2', type: 'service', name: 'N2', props: { z: 1, a: 2 } },
      { id: 'n3', type: 'service', name: 'N3' },
      { id: 'n4', type: 'db', name: 'N4' },
      { id: 'n5', type: 'db', name: 'N5' },
    ],
    edges: [
      { id: 'e1', type: 'http', from: { node: 'n1' }, to: { node: 'n2' } },
      { id: 'e2', type: 'http', from: { node: 'n2' }, to: { node: 'n3' } },
      { id: 'e3', type: 'http', from: { node: 'n3' }, to: { node: 'n4' } },
      { id: 'e4', type: 'http', from: { node: 'n4' }, to: { node: 'n5' } },
      { id: 'e5', type: 'http', from: { node: 'n1' }, to: { node: 'n5' } },
    ],
    layout: {
      nodes: {
        n1: { x: 1, y: 1 },
        n2: { x: 2, y: 2 },
        n3: { x: 3, y: 3 },
        n4: { x: 4, y: 4 },
        n5: { x: 5, y: 5 },
      },
      edges: {
        e1: { waypoints: [] },
        e2: { waypoints: [{ x: 7, y: 7 }] },
        e3: { waypoints: [] },
        e4: { waypoints: [] },
        e5: { waypoints: [] },
      },
    },
  });

// Middle elements, so a restored key cannot land in its old place by accident.
const COMMANDS: [string, EditorCommand][] = [
  ['removeNodes', { type: 'removeNodes', ids: ['n2', 'n3'] }],
  ['removeEdges', { type: 'removeEdges', ids: ['e2', 'e3'] }],
  ['removeSelection', { type: 'removeSelection', nodes: ['n3'], edges: ['e1', 'e4'] }],
];

const fresh = (): EditorStore => createEditorStore(schema());

describe('delete then undo: the saved file', () => {
  it.each(COMMANDS)('%s: the text of the file is byte for byte the same', (_name, command) => {
    const store = fresh();
    const before = serializeSchema(store.getState().schema);

    expect(store.getState().dispatch(command)).toEqual({ ok: true });
    expect(serializeSchema(store.getState().schema)).not.toBe(before);
    store.getState().undo();
    expect(serializeSchema(store.getState().schema)).toBe(before);
    expect(store.getState().isDirty).toBe(false);
  });

  it.each(COMMANDS)('%s: redo and a second undo keep the bytes too', (_name, command) => {
    const store = fresh();
    const before = serializeSchema(store.getState().schema);

    store.getState().dispatch(command);
    const removed = serializeSchema(store.getState().schema);

    store.getState().undo();
    store.getState().redo();
    expect(serializeSchema(store.getState().schema)).toBe(removed);
    store.getState().undo();
    expect(serializeSchema(store.getState().schema)).toBe(before);
  });

  it('control: the key order of the layout objects in memory does differ after undo', () => {
    // The file does not depend on it: serializeSchema writes layout entries in the order of the
    // nodes / edges arrays (storage/serialization/serialize/emit.ts, `keyedBy`). If this ever goes
    // red because undo restores the order, the byte tests above are still the ones that matter.
    const store = fresh();

    store.getState().dispatch({ type: 'removeNodes', ids: ['n2'] });
    store.getState().undo();
    expect(Object.keys(store.getState().schema.layout.nodes)).not.toEqual([
      'n1',
      'n2',
      'n3',
      'n4',
      'n5',
    ]);
  });
});
