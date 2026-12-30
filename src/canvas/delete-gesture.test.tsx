import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { type ReactNode } from 'react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createEditorStore, EditorProvider } from '@/editor';
import { Canvas } from './canvas';
import { sampleSchema } from './testing/fixtures';
import { mount, edgeElement, prepareSheet } from './testing/mounted-canvas';

beforeAll(prepareSheet);

afterEach(cleanup);

describe('Canvas delete', () => {
  it.each(['{Delete}', '{Backspace}'])(
    '%s removes the selected nodes in one command',
    async (key) => {
      const store = mount();

      act(() => store.getState().select({ nodes: ['n_ui', 'n_note'], edges: [] }));
      await userEvent.keyboard(key);
      await waitFor(() => expect(screen.getAllByTestId('canvas-node')).toHaveLength(2));
      expect(store.getState().schema.nodes.map((node) => node.id)).toEqual(['n_ext', 'n_odd']);

      // One history entry: a single undo brings both back
      act(() => store.getState().undo());
      expect(store.getState().schema.nodes).toHaveLength(4);
      expect(store.getState().canUndo).toBe(false);
    },
  );

  it.each(['{Delete}', '{Backspace}'])(
    '%s removes the selected edge in one command',
    async (key) => {
      const store = mount();

      fireEvent.click(edgeElement('e_1'));
      await userEvent.keyboard(key);
      await waitFor(() => expect(screen.queryAllByTestId('canvas-edge')).toHaveLength(0));
      expect(store.getState().schema.edges).toEqual([]);
      expect(screen.getAllByTestId('canvas-node')).toHaveLength(4);
      act(() => store.getState().undo());
      expect(store.getState().schema.edges).toHaveLength(1);
      expect(store.getState().canUndo).toBe(false);
    },
  );

  it('removes a selected node with its edges in one command', async () => {
    const store = mount();

    act(() => store.getState().select({ nodes: ['n_ui'], edges: ['e_1'] }));
    await userEvent.keyboard('{Delete}');
    await waitFor(() => expect(screen.getAllByTestId('canvas-node')).toHaveLength(3));
    expect(store.getState().schema.edges).toEqual([]);
    act(() => store.getState().undo());
    expect(store.getState().schema.edges).toHaveLength(1);
    expect(store.getState().canUndo).toBe(false);
  });

  it('removes selected nodes and an edge that is not theirs, edges first', async () => {
    const schema = sampleSchema();

    schema.edges.push({ id: 'e_2', type: 'async', from: { node: 'n_ext' }, to: { node: 'n_odd' } });
    const store = mount(createEditorStore(schema));
    const commands: string[] = [];

    store.subscribe((state, previous) => {
      if (state.schema.edges.length < previous.schema.edges.length) {
        commands.push('edges');
      }

      if (state.schema.nodes.length < previous.schema.nodes.length) {
        commands.push('nodes');
      }
    });

    act(() => store.getState().select({ nodes: ['n_note'], edges: ['e_2'] }));
    await userEvent.keyboard('{Delete}');
    await waitFor(() => expect(screen.getAllByTestId('canvas-node')).toHaveLength(3));
    expect(commands).toEqual(['edges', 'nodes']);
    expect(store.getState().schema.edges.map((edge) => edge.id)).toEqual(['e_1']);
    // The editor has no command for both: two undo steps
    act(() => store.getState().undo());
    expect(store.getState().schema.nodes).toHaveLength(4);
    act(() => store.getState().undo());
    expect(store.getState().schema.edges).toHaveLength(2);
    expect(store.getState().canUndo).toBe(false);
  });

  it('does nothing while the focus is in a text field', async () => {
    const store = mount();

    act(() => store.getState().select({ nodes: ['n_ui'], edges: [] }));
    await userEvent.click(screen.getByLabelText('outside'));
    await userEvent.keyboard('{Delete}{Backspace}');
    expect(store.getState().schema.nodes).toHaveLength(4);
    expect(store.getState().canUndo).toBe(false);
  });

  // The screen shows the sheet as unavailable by an attribute on an element around it
  describe.each(['inert', 'hidden'])('on a sheet under %s', (attribute) => {
    function mountAround() {
      const store = createEditorStore(sampleSchema());

      render(
        <EditorProvider store={store}>
          <div data-testid="around">
            <Canvas />
          </div>
        </EditorProvider>,
      );

      return { store, around: screen.getByTestId('around') };
    }

    const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

    it.each(['{Delete}', '{Backspace}'])(
      '%s removes nothing, and a new press removes the same selection in one step',
      async (key) => {
        const { store, around } = mountAround();

        act(() => store.getState().select({ nodes: ['n_ui'], edges: ['e_1'] }));
        around.setAttribute(attribute, '');
        await userEvent.keyboard(key);
        await settle();
        expect(store.getState().schema.nodes).toHaveLength(4);
        expect(store.getState().schema.edges).toHaveLength(1);
        expect(store.getState().canUndo).toBe(false);
        expect(store.getState().selection).toEqual({ nodes: ['n_ui'], edges: ['e_1'] });

        around.removeAttribute(attribute);
        await userEvent.keyboard(key);
        await waitFor(() => expect(store.getState().schema.nodes).toHaveLength(3));
        act(() => store.getState().undo());
        expect(store.getState().schema.nodes).toHaveLength(4);
        expect(store.getState().canUndo).toBe(false);
      },
    );

    it('a key held until the sheet is back removes nothing, its repeats neither', async () => {
      const { store, around } = mountAround();

      act(() => store.getState().select({ nodes: ['n_ui'], edges: [] }));
      around.setAttribute(attribute, '');
      const user = userEvent.setup();

      await user.keyboard('{Delete>}');
      await settle();
      around.removeAttribute(attribute);
      fireEvent.keyDown(document.body, { key: 'Delete', code: 'Delete', repeat: true });
      await settle();
      expect(store.getState().schema.nodes).toHaveLength(4);
      expect(store.getState().canUndo).toBe(false);

      // The release is heard: the next press is a press again
      await user.keyboard('{/Delete}{Delete}');
      await waitFor(() => expect(store.getState().schema.nodes).toHaveLength(3));
    });
  });

  describe('under an overlay', () => {
    const covers: [string, Record<string, string>][] = [
      ['a dialog', { role: 'dialog' }],
      ['aria-modal', { 'aria-modal': 'true' }],
      ['a hidden page root', { 'aria-hidden': 'true' }],
      ['an inert page root', { inert: '' }],
    ];
    const added: Element[] = [];

    afterEach(() => {
      added.splice(0).forEach((element) => element.remove());
    });

    function openOverlay(attributes: Record<string, string>) {
      const element = document.createElement('div');

      for (const [name, value] of Object.entries(attributes)) {
        element.setAttribute(name, value);
      }

      element.innerHTML = '<button>inside</button>';
      document.body.append(element);
      added.push(element);

      return element;
    }

    function mountWithSelection(extra?: ReactNode) {
      const store = createEditorStore(sampleSchema());

      render(
        <EditorProvider store={store}>
          <button>aside</button>
          {extra}
          <Canvas />
        </EditorProvider>,
      );
      act(() => store.getState().select({ nodes: ['n_ui'], edges: [] }));

      return store;
    }

    const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

    describe.each(['{Delete}', '{Backspace}'])('%s', (key) => {
      it.each(covers)(
        'with %s open and the focus inside it, leaves the sheet alone',
        async (_, attributes) => {
          const store = mountWithSelection();

          openOverlay(attributes).querySelector('button')?.focus();
          await userEvent.keyboard(key);
          await settle();
          expect(store.getState().schema.nodes).toHaveLength(4);
          expect(store.getState().canUndo).toBe(false);
        },
      );

      it.each(covers)(
        'with %s open and the focus on the page, leaves the sheet alone',
        async (_, attributes) => {
          const store = mountWithSelection();

          openOverlay(attributes);
          await userEvent.click(screen.getByText('aside'));
          await userEvent.keyboard(key);
          await settle();
          expect(store.getState().schema.nodes).toHaveLength(4);
        },
      );

      it('with the focus on body, leaves the sheet alone', async () => {
        const store = mountWithSelection();

        openOverlay({ role: 'dialog' });
        (document.activeElement as HTMLElement).blur();
        await userEvent.keyboard(key);
        await settle();
        expect(store.getState().schema.nodes).toHaveLength(4);
      });

      it('deletes again once the overlay is closed', async () => {
        const store = mountWithSelection();
        const overlay = openOverlay({ role: 'dialog' });

        await userEvent.keyboard(key);
        await settle();
        expect(store.getState().schema.nodes).toHaveLength(4);
        overlay.remove();
        await userEvent.keyboard(key);
        await waitFor(() => expect(store.getState().schema.nodes).toHaveLength(3));
      });
    });

    it('does not take a decorative aria-hidden inside the page for an overlay', async () => {
      const store = mountWithSelection(<svg aria-hidden="true" />);

      await userEvent.keyboard('{Delete}');
      await waitFor(() => expect(store.getState().schema.nodes).toHaveLength(3));
    });
  });
});
