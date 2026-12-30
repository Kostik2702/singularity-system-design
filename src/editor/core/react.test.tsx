import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { blankSchema } from '@/model/fixtures';
import { EditorProvider, useEditor } from './react';
import { createEditorStore } from './store';

afterEach(cleanup);

const schema = blankSchema;

function Name() {
  const name = useEditor((state) => state.schema.name);
  const isDirty = useEditor((state) => state.isDirty);

  return <p data-testid="out">{`${name}|${isDirty ? 'dirty' : 'clean'}`}</p>;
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
      const name = useEditor((state) => state.schema.name);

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
