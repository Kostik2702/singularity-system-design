import { describe, expect, it, vi } from 'vitest';
import type { EditorCommand } from '@/common/types/editor/editor-command';
import { ModelError } from '@/model/ops';
import {
  DuplicateEdgeError,
  canConnect,
  duplicateOfEdge,
  handleConnect,
  handleConnectionEnd,
  isConnectTarget,
} from './connect';
import { sampleSchema } from './testing/fixtures';

describe('canConnect', () => {
  const pair = (source: string, target: string) => canConnect(sampleSchema(), { source, target });

  it('accepts two different nodes, also of the external and the unknown kind', () => {
    expect(pair('n_ui', 'n_ext')).toBe(true);
    expect(pair('n_odd', 'n_ui')).toBe(true);
  });

  it('accepts a node with itself, of every kind but a note', () => {
    expect(pair('n_ui', 'n_ui')).toBe(true);
    expect(pair('n_ext', 'n_ext')).toBe(true);
    expect(pair('n_odd', 'n_odd')).toBe(true);
  });

  it('refuses a note with itself', () => {
    expect(pair('n_note', 'n_note')).toBe(false);
  });

  it('refuses a node the schema does not have, also with itself', () => {
    expect(pair('ghost', 'ghost')).toBe(false);
  });

  it('refuses a note at either end', () => {
    expect(pair('n_note', 'n_ui')).toBe(false);
    expect(pair('n_ui', 'n_note')).toBe(false);
  });

  it('refuses a node the schema does not have', () => {
    expect(pair('ghost', 'n_ui')).toBe(false);
    expect(pair('n_ui', 'ghost')).toBe(false);
    expect(pair('constructor', 'n_ui')).toBe(false);
  });

  it('allows a pair that is already joined', () => {
    expect(sampleSchema().edges[0]).toMatchObject({
      from: { node: 'n_ui' },
      to: { node: 'n_ext' },
    });
    expect(pair('n_ui', 'n_ext')).toBe(true);
    expect(pair('n_ext', 'n_ui')).toBe(true);
  });
});

function connectDeps(overrides: Partial<Parameters<typeof handleConnect>[1]> = {}) {
  const commands: EditorCommand[] = [];
  const onRejected = vi.fn();
  const deps = {
    dispatch: (command: EditorCommand) => {
      commands.push(command);

      return { ok: true } as const;
    },
    onRejected,
    getSchema: sampleSchema,
    newId: () => 'e_new',
    ...overrides,
  };

  return { deps, commands, onRejected };
}

describe('handleConnect', () => {
  it('sends exactly one addEdge of the generic type from the source to the target', () => {
    const context = connectDeps();

    handleConnect({ source: 'n_ui', target: 'n_ext' }, context.deps);
    expect(context.commands).toEqual([
      { type: 'addEdge', args: { id: 'e_new', type: 'generic', from: 'n_ui', to: 'n_ext' } },
    ]);
  });

  it('does not put the sides it was dragged between into the command', () => {
    const context = connectDeps();

    handleConnect(
      { source: 'n_ui', target: 'n_ext', sourceHandle: 'top', targetHandle: 'left' } as never,
      context.deps,
    );
    expect(JSON.stringify(context.commands)).not.toMatch(/top|left|Handle/);
  });

  it('joins a pair that is already joined by an edge of another type: the new edge is generic, the one there is http', () => {
    const context = connectDeps();

    handleConnect({ source: 'n_ui', target: 'n_ext' }, context.deps);
    expect(context.commands).toHaveLength(1);
    expect(context.onRejected).not.toHaveBeenCalled();
  });

  describe('an exact copy of an edge', () => {
    const withGeneric = (from: string, to: string) => {
      const schema = sampleSchema();

      schema.edges.push({ id: 'e_g', type: 'generic', from: { node: from }, to: { node: to } });

      return schema;
    };

    it('is refused: no addEdge, and the refusal says the nodes and the type', () => {
      const schema = withGeneric('n_ui', 'n_ext');
      const context = connectDeps({ getSchema: () => schema });

      handleConnect({ source: 'n_ui', target: 'n_ext' }, context.deps);
      expect(context.commands).toEqual([]);
      const error: unknown = context.onRejected.mock.calls[0]?.[0];

      expect(context.onRejected).toHaveBeenCalledOnce();
      expect(error).toBeInstanceOf(DuplicateEdgeError);
      expect(error).toBeInstanceOf(ModelError);
      expect((error as DuplicateEdgeError).duplicate).toEqual({
        from: 'Chat UI',
        to: 'Payments',
        type: 'Generic',
      });
    });

    it('is not a copy in the other direction', () => {
      const schema = withGeneric('n_ext', 'n_ui');
      const context = connectDeps({ getSchema: () => schema });

      handleConnect({ source: 'n_ui', target: 'n_ext' }, context.deps);
      expect(context.commands).toHaveLength(1);
      expect(context.onRejected).not.toHaveBeenCalled();
    });

    it('is not a copy of an edge of another type between the same nodes', () => {
      const context = connectDeps();

      handleConnect({ source: 'n_ui', target: 'n_ext' }, context.deps);
      expect(context.commands).toHaveLength(1);
    });

    it('is refused for a loop too, and a first loop is made', () => {
      const schema = withGeneric('n_ui', 'n_ui');
      const refused = connectDeps({ getSchema: () => schema });

      handleConnect({ source: 'n_ui', target: 'n_ui' }, refused.deps);
      expect(refused.commands).toEqual([]);
      expect(refused.onRejected.mock.calls[0]?.[0]).toBeInstanceOf(DuplicateEdgeError);
      const first = connectDeps();

      handleConnect({ source: 'n_ui', target: 'n_ui' }, first.deps);
      expect(first.commands).toHaveLength(1);
    });

    it('is refused on a drop on the body of a node as well', () => {
      const schema = withGeneric('n_ui', 'n_ext');
      const context = connectDeps({ getSchema: () => schema });

      handleConnectionEnd({ from: 'n_ui', isOnHandle: false, over: 'n_ext' }, context.deps);
      expect(context.commands).toEqual([]);
      expect(context.onRejected).toHaveBeenCalledOnce();
    });

    it('uses the key of an unknown type as its label', () => {
      const schema = withGeneric('n_odd', 'n_ui');

      schema.edges.push({ id: 'e_z', type: 'zzz', from: { node: 'n_odd' }, to: { node: 'n_ui' } });
      schema.edges.push({ id: 'e_y', type: 'zzz', from: { node: 'n_odd' }, to: { node: 'n_ui' } });
      expect(duplicateOfEdge(schema, 'e_y')).toEqual({
        from: expect.any(String),
        to: 'Chat UI',
        type: 'zzz',
      });
    });
  });

  it('sends exactly one addEdge from a node to itself', () => {
    const context = connectDeps();

    handleConnect({ source: 'n_ui', target: 'n_ui' }, context.deps);
    expect(context.commands).toEqual([
      { type: 'addEdge', args: { id: 'e_new', type: 'generic', from: 'n_ui', to: 'n_ui' } },
    ]);
    expect(context.onRejected).not.toHaveBeenCalled();
  });

  it.each([
    ['a note with itself', 'n_note', 'n_note'],
    ['a node the schema does not have, with itself', 'ghost', 'ghost'],
    ['a note as the start', 'n_note', 'n_ui'],
    ['a note as the end', 'n_ui', 'n_note'],
    ['a node the schema does not have', 'ghost', 'n_ui'],
  ])('sends nothing for %s', (_what, source, target) => {
    const context = connectDeps();

    handleConnect({ source, target }, context.deps);
    expect(context.commands).toEqual([]);
    expect(context.onRejected).not.toHaveBeenCalled();
  });

  it('asks for a new id only when it sends a command', () => {
    const newId = vi.fn(() => 'e_new');

    handleConnect({ source: 'n_note', target: 'n_note' }, connectDeps({ newId }).deps);
    expect(newId).not.toHaveBeenCalled();
  });

  it('reports a rejected addEdge', () => {
    const error = new ModelError('unknown_node', 'gone');
    const context = connectDeps({ dispatch: () => ({ ok: false, error }) });

    handleConnect({ source: 'n_ui', target: 'n_ext' }, context.deps);
    expect(context.onRejected).toHaveBeenCalledExactlyOnceWith(error);
  });
});

describe('handleConnectionEnd', () => {
  const end = (
    over: string | null,
    extra: Partial<Parameters<typeof handleConnectionEnd>[0]> = {},
  ) => ({
    from: 'n_ui',
    isOnHandle: false,
    over,
    ...extra,
  });

  it('sends exactly one generic addEdge for a drop on the body of another node', () => {
    const context = connectDeps();

    handleConnectionEnd(end('n_ext'), context.deps);
    expect(context.commands).toEqual([
      { type: 'addEdge', args: { id: 'e_new', type: 'generic', from: 'n_ui', to: 'n_ext' } },
    ]);
  });

  it.each([
    ['a note', end('n_note')],
    ['the body of the source node itself', end('n_ui')],
    ['the empty sheet', end(null)],
    ['a node the schema does not have', end('ghost')],
    ['a note as the start', end('n_ext', { from: 'n_note' })],
    ['no connection at all', end('n_ext', { from: null })],
  ])('sends nothing for a drop on %s', (_what, drop) => {
    const context = connectDeps();

    handleConnectionEnd(drop, context.deps);
    expect(context.commands).toEqual([]);
    expect(context.onRejected).not.toHaveBeenCalled();
  });

  it('leaves a drop on a point to onConnect, so one drag is not two edges', () => {
    const context = connectDeps();

    handleConnectionEnd(end('n_ext', { isOnHandle: true }), context.deps);
    expect(context.commands).toEqual([]);
  });
});

describe('duplicateOfEdge', () => {
  const twins = () => {
    const schema = sampleSchema();

    schema.edges.push({ id: 'e_2', type: 'http', from: { node: 'n_ui' }, to: { node: 'n_ext' } });

    return schema;
  };

  it('says the nodes and the type label when another edge is its exact copy', () => {
    expect(duplicateOfEdge(twins(), 'e_2')).toEqual({
      from: 'Chat UI',
      to: 'Payments',
      type: 'HTTP',
    });
    expect(duplicateOfEdge(twins(), 'e_1')).not.toBeNull();
  });

  it('is null for an edge with no twin, and for an id the schema does not have', () => {
    expect(duplicateOfEdge(sampleSchema(), 'e_1')).toBeNull();
    expect(duplicateOfEdge(twins(), 'ghost')).toBeNull();
  });

  it('is null when only the direction or the type differs', () => {
    const schema = twins();
    const e2 = schema.edges.find((edge) => edge.id === 'e_2');

    if (e2) {
      e2.type = 'async';
    }

    expect(duplicateOfEdge(schema, 'e_2')).toBeNull();

    if (e2) {
      Object.assign(e2, { type: 'http', from: { node: 'n_ext' }, to: { node: 'n_ui' } });
    }

    expect(duplicateOfEdge(schema, 'e_2')).toBeNull();
  });
});

describe('isConnectTarget', () => {
  const node = { id: 'n', typeKey: 'service', position: { x: 100, y: 100 } };
  const drag = (to: { x: number; y: number }, toId: string | null = null) => ({
    fromId: 'src',
    toId,
    to,
  });

  it('is true while the pointer is over the body of the node', () => {
    expect(isConnectTarget(node, drag({ x: 150, y: 120 }))).toBe(true);
  });

  it('is false for a pointer outside the node', () => {
    expect(isConnectTarget(node, drag({ x: 99, y: 120 }))).toBe(false);
    expect(isConnectTarget(node, drag({ x: 150, y: 100 + 65 }))).toBe(false);
  });

  it('is false for a note, over its body or at its point', () => {
    const note = { id: 'n', typeKey: 'note', position: { x: 100, y: 100 } };

    expect(isConnectTarget(note, drag({ x: 150, y: 120 }))).toBe(false);
    expect(isConnectTarget(note, drag({ x: 150, y: 120 }, 'n'))).toBe(false);
  });

  it('is true for the node of the connection point the drag is at, wherever the point lies', () => {
    expect(isConnectTarget(node, drag({ x: 90, y: 95 }, 'n'))).toBe(true);
  });

  it('is false over the body of the node the drag began at, true at one of its own points (a loop)', () => {
    const source = { ...node, id: 'src' };

    expect(isConnectTarget(source, drag({ x: 150, y: 120 }))).toBe(false);
    expect(isConnectTarget(source, drag({ x: 150, y: 120 }, 'src'))).toBe(true);
  });
});
