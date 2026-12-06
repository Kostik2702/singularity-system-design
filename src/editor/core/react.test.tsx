import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SchemaFile } from '../../model';
import { EditorProvider, useEditor } from './react';
import { createEditorStore } from './store';

afterEach(cleanup);

const schema = (): SchemaFile => ({
  formatVersion: 1,
  id: 'sch_1',
  kind: 'architecture',
  name: 'Overview',
  nodes: [],
  edges: [],
  layout: { nodes: {}, edges: {} },
});

function Name() {
  const name = useEditor((s) => s.schema.name);
  const dirty = useEditor((s) => s.isDirty);
  return <p data-testid="out">{`${name}|${dirty ? 'dirty' : 'clean'}`}</p>;
}

describe('useEditor', () => {
  it('re-renders after dispatch, undo and markSaved', () => {
    const store = createEditorStore(schema());
    render(
      <EditorProvider store={store}>
        <Name />
      </EditorProvider>,
    );
    expect(screen.getByTestId('out').textContent).toBe('Overview|clean');

    act(() => {
      store.getState().dispatch({ type: 'renameSchema', name: 'Renamed' });
    });
    expect(screen.getByTestId('out').textContent).toBe('Renamed|dirty');

    act(() => store.getState().markSaved());
    expect(screen.getByTestId('out').textContent).toBe('Renamed|clean');

    act(() => store.getState().undo());
    expect(screen.getByTestId('out').textContent).toBe('Overview|dirty');
  });

  it('does not re-render when an unrelated slice changes', () => {
    const store = createEditorStore(schema());
    let renders = 0;
    function Probe() {
      renders++;
      const name = useEditor((s) => s.schema.name);
      return <p>{name}</p>;
    }
    render(
      <EditorProvider store={store}>
        <Probe />
      </EditorProvider>,
    );
    const before = renders;
    act(() => store.getState().select({ nodes: [], edges: [] }));
    expect(renders).toBe(before);
  });

  it('throws a clear error outside the provider', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      expect(() => render(<Name />)).toThrow(/EditorProvider/);
    } finally {
      spy.mockRestore();
    }
  });
});
