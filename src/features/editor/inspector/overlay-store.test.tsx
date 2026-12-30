import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import { initI18n } from '@/i18n';
import { Inspector } from './inspector';

const schema: SchemaFile = {
  formatVersion: 1,
  id: 's1',
  kind: 'system',
  name: 'S',
  nodes: [{ id: 'n1', type: 'service', name: 'Chat Server', description: 'Описание' }],
  edges: [],
  layout: { nodes: {}, edges: {} },
};

const RealObserver = globalThis.MutationObserver;
let created = 0;
let disconnected = 0;

class CountingObserver extends RealObserver {
  constructor(callback: MutationCallback) {
    super(callback);
    created += 1;
  }
  disconnect() {
    disconnected += 1;
    super.disconnect();
  }
}

beforeEach(() => {
  initI18n('ru');
  created = 0;
  disconnected = 0;
  globalThis.MutationObserver = CountingObserver;
});

afterEach(() => {
  cleanup();
  globalThis.MutationObserver = RealObserver;
  document.body.querySelectorAll('[data-test-overlay]').forEach((element) => element.remove());
  vi.restoreAllMocks();
});

function renderInspector() {
  return render(
    <Inspector
      schema={schema}
      selection={{ nodes: ['n1'], edges: [] }}
      onUpdateNode={vi.fn()}
      onUpdateEdge={vi.fn()}
      onDelete={vi.fn()}
      onSelect={vi.fn()}
    />,
  );
}

describe('Inspector: a shared dialog observer', () => {
  it('several fields share one observer; after unmounting it is disconnected', () => {
    const view = renderInspector();

    expect(
      screen.getByTestId('inspector').querySelectorAll('input, textarea').length,
    ).toBeGreaterThan(1);
    expect(created - disconnected).toBe(1);
    view.unmount();
    expect(created - disconnected).toBe(0);
    expect(created).toBe(disconnected);
  });

  it('typing in a field does not walk the document looking for dialogs', async () => {
    renderInspector();
    const name = screen.getByTestId('inspector-name');

    // Mutations of the mount reach the observer as microtasks: let them run before the spy is set.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    const spy = vi.spyOn(document, 'querySelector');

    await userEvent.click(name);
    await userEvent.type(name, 'abc');
    const overlayLookups = spy.mock.calls.filter(([selection]) =>
      String(selection).includes('aria-modal'),
    );

    expect(overlayLookups.length).toBe(0);
  });

  it('inert on the page root makes the fields readOnly, removing it restores them', async () => {
    renderInspector();
    const root = document.createElement('div');

    root.setAttribute('data-test-overlay', '');

    act(() => {
      document.body.appendChild(root);
    });

    act(() => root.setAttribute('inert', ''));
    const name = screen.getByTestId('inspector-name') as HTMLInputElement;

    await waitFor(() => expect(name.readOnly).toBe(true));
    act(() => root.removeAttribute('inert'));
    await waitFor(() => expect(name.readOnly).toBe(false));
  });
});
