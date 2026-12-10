import { describe, expect, it, vi } from 'vitest';
import type { EditorCommand } from '../editor';
import { ModelError } from '../model/ops';
import { canConnect, handleConnect, handleConnectionEnd } from './connect';
import { sampleSchema } from './fixtures';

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
    const ctx = connectDeps();
    handleConnect({ source: 'n_ui', target: 'n_ext' }, ctx.deps);
    expect(ctx.commands).toEqual([
      { type: 'addEdge', args: { id: 'e_new', type: 'generic', from: 'n_ui', to: 'n_ext' } },
    ]);
  });

  it('does not put the sides it was dragged between into the command', () => {
    const ctx = connectDeps();
    handleConnect(
      { source: 'n_ui', target: 'n_ext', sourceHandle: 'top', targetHandle: 'left' } as never,
      ctx.deps,
    );
    expect(JSON.stringify(ctx.commands)).not.toMatch(/top|left|Handle/);
  });

  it('joins a pair that is already joined once more, with a new id', () => {
    const ctx = connectDeps();
    handleConnect({ source: 'n_ui', target: 'n_ext' }, ctx.deps);
    expect(ctx.commands).toHaveLength(1);
  });

  it('sends exactly one addEdge from a node to itself', () => {
    const ctx = connectDeps();
    handleConnect({ source: 'n_ui', target: 'n_ui' }, ctx.deps);
    expect(ctx.commands).toEqual([
      { type: 'addEdge', args: { id: 'e_new', type: 'generic', from: 'n_ui', to: 'n_ui' } },
    ]);
    expect(ctx.onRejected).not.toHaveBeenCalled();
  });

  it.each([
    ['a note with itself', 'n_note', 'n_note'],
    ['a node the schema does not have, with itself', 'ghost', 'ghost'],
    ['a note as the start', 'n_note', 'n_ui'],
    ['a note as the end', 'n_ui', 'n_note'],
    ['a node the schema does not have', 'ghost', 'n_ui'],
  ])('sends nothing for %s', (_what, source, target) => {
    const ctx = connectDeps();
    handleConnect({ source, target }, ctx.deps);
    expect(ctx.commands).toEqual([]);
    expect(ctx.onRejected).not.toHaveBeenCalled();
  });

  it('asks for a new id only when it sends a command', () => {
    const newId = vi.fn(() => 'e_new');
    handleConnect({ source: 'n_note', target: 'n_note' }, connectDeps({ newId }).deps);
    expect(newId).not.toHaveBeenCalled();
  });

  it('reports a rejected addEdge', () => {
    const error = new ModelError('unknown_node', 'gone');
    const ctx = connectDeps({ dispatch: () => ({ ok: false, error }) });
    handleConnect({ source: 'n_ui', target: 'n_ext' }, ctx.deps);
    expect(ctx.onRejected).toHaveBeenCalledExactlyOnceWith(error);
  });
});

describe('handleConnectionEnd', () => {
  const end = (
    over: string | null,
    extra: Partial<Parameters<typeof handleConnectionEnd>[0]> = {},
  ) => ({
    from: 'n_ui',
    onHandle: false,
    over,
    ...extra,
  });

  it('sends exactly one generic addEdge for a drop on the body of another node', () => {
    const ctx = connectDeps();
    handleConnectionEnd(end('n_ext'), ctx.deps);
    expect(ctx.commands).toEqual([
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
    const ctx = connectDeps();
    handleConnectionEnd(drop, ctx.deps);
    expect(ctx.commands).toEqual([]);
    expect(ctx.onRejected).not.toHaveBeenCalled();
  });

  it('leaves a drop on a point to onConnect, so one drag is not two edges', () => {
    const ctx = connectDeps();
    handleConnectionEnd(end('n_ext', { onHandle: true }), ctx.deps);
    expect(ctx.commands).toEqual([]);
  });
});
