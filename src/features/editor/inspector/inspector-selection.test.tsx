import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { EditorSelection } from '@/common/types/editor/editor-selection';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import { initI18n } from '@/i18n';
import { ignoreCall } from '@/features/editor/test-support';
import { Inspector } from './inspector';

// Radix Select uses these, jsdom does not have them.
beforeAll(() => {
  initI18n('en');
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.hasPointerCapture = vi.fn(() => false);

  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});

afterEach(cleanup);

const schema: SchemaFile = {
  formatVersion: 1,
  id: 's1',
  kind: 'system',
  name: 'System',
  nodes: [
    { id: 'n_ui', type: 'client', name: 'UI' },
    { id: 'n_db', type: 'database', name: 'DB' },
  ],
  edges: [
    { id: 'e_read', type: 'http', from: { node: 'n_ui' }, to: { node: 'n_db' }, name: 'Read' },
    { id: 'e_write', type: 'http', from: { node: 'n_ui' }, to: { node: 'n_db' }, name: 'Write' },
  ],
  layout: { nodes: {}, edges: {} },
};

const readEdge: EditorSelection = { nodes: [], edges: ['e_read'] };

function inspector(selection: EditorSelection) {
  return (
    <Inspector
      schema={schema}
      selection={selection}
      onUpdateNode={ignoreCall}
      onUpdateEdge={ignoreCall}
      onDelete={ignoreCall}
      onSelect={ignoreCall}
    />
  );
}

describe('the inspector when the selection changes', () => {
  it('does not carry the text being typed over to another edge', async () => {
    const view = render(inspector(readEdge));
    const name = () => screen.getByTestId('inspector-name') as HTMLInputElement;

    await userEvent.type(name(), ' all');
    expect(name().value).toBe('Read all');
    view.rerender(inspector({ nodes: [], edges: ['e_write'] }));

    expect(name().value).toBe('Write');
  });

  it.each([
    ['a node', { nodes: ['n_ui'], edges: [] }],
    ['several things', { nodes: ['n_ui', 'n_db'], edges: [] }],
    ['nothing', { nodes: [], edges: [] }],
  ])('keeps the focus on its panel when %s takes the place of an edge', (_what, next) => {
    const view = render(inspector(readEdge));
    const panel = screen.getByTestId('inspector');

    // Nothing inside lives through a change of mode, so the panel itself holds the focus here
    panel.tabIndex = -1;
    panel.focus();
    view.rerender(inspector(next));

    expect(document.activeElement).toBe(panel);
  });
});
