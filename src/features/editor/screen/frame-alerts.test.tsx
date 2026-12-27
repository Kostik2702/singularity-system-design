import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createEditorStore, EditorProvider } from '../../../editor';
import { initI18n } from '../../../i18n';
import { blankSchema } from '../../../model/fixtures';
import { ProjectOpError } from '../../app-context';
import { FrameAlerts, LostSchemaBar, ProjectBars, SharedFilesProvider } from './frame-alerts';
import type { Notice } from './errors';
import type { EditorSession, Session } from './use-editor-session';

beforeAll(() => initI18n('en'));
afterEach(cleanup);

function setup(
  notice: Notice | null,
  persistence: {
    status?: string;
    lastError?: Error | null;
    failure?: { error: Error; contracts: boolean };
  } = {},
  edit?: (store: ReturnType<typeof createEditorStore>) => void,
) {
  const report = vi.fn();
  const session = {
    store: createEditorStore(blankSchema({ id: 's', name: 'S' })),
    persistence: {
      status: persistence.status ?? 'saved',
      lastError: persistence.lastError ?? null,
      failure: persistence.failure,
      subscribe: () => () => {},
    },
  } as unknown as Session;
  edit?.(session.store);
  render(
    <EditorProvider store={session.store}>
      <FrameAlerts model={{ notice, report } as unknown as EditorSession} session={session} />
    </EditorProvider>,
  );
  return { report };
}

describe('FrameAlerts', () => {
  it('no notice and a saved state: nothing', () => {
    setup(null);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('the message about the copy of the contracts file is a warning with the path, and closes', () => {
    const { report } = setup({ kind: 'contractsAside', path: '/p/a.contracts.bak.json' });
    const bar = screen.getByRole('status');
    expect(bar.textContent).toContain('/p/a.contracts.bak.json');
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(report).toHaveBeenCalledWith(null);
  });

  it('the message about "Start over" is the same warning bar with the path, and closes', () => {
    const { report } = setup({ kind: 'contractsStartedOver', path: '/p/a.contracts.bak.json' });
    expect(screen.getByRole('status').textContent).toContain('/p/a.contracts.bak.json');
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(report).toHaveBeenCalledWith(null);
  });

  it('any other notice is an alert bar', () => {
    setup({ kind: 'viewFailed' });
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('a failed write shows the text of the schema when the schema is unsaved', () => {
    const { report } = setup(null, { status: 'error', lastError: new Error('x') });
    expect(screen.getByRole('alert').textContent).toContain('Could not save the diagram.');
    expect(report).not.toHaveBeenCalled();
  });

  // SSD-938: the text follows the write that was refused, not the edits in the window
  it('refused contracts, nothing edited: the text of the contracts', () => {
    const error = new Error('x');
    setup(null, { status: 'error', lastError: error, failure: { error, contracts: true } });
    expect(screen.getByRole('alert').textContent).toContain(
      "Could not save the schema's contracts.",
    );
  });

  it('a refused sheet, the contracts alone edited: the text of the schema', () => {
    const error = new Error('x');
    const failure = { error, contracts: false };
    setup(null, { status: 'error', lastError: error, failure }, (store) =>
      store.setState({ contractsDirty: true, schemaDirty: false }),
    );
    expect(screen.getByRole('alert').textContent).toContain('Could not save the diagram.');
  });

  // SSD-943: the reason and the path are those of the refusal the bar speaks of, not the last one
  it('both files refused: the path of the diagram file', () => {
    const at = (path: string) => new ProjectOpError({ code: 'io', path });
    setup(null, {
      status: 'error',
      lastError: at('/p/x.contracts.json'),
      failure: { error: at('/p/x.json'), contracts: false },
    });
    const text = screen.getByRole('alert').textContent;
    expect(text).toContain('/p/x.json');
    expect(text).not.toContain('x.contracts.json');
  });
});

describe('the bars of shared schema files (SSD-796)', () => {
  const text = (file: string, kept: string, names: string) =>
    `In project.json, several diagrams pointed to the file ${file}. “${kept}” was kept: it is the one in the file. Removed from the list: ${names}. The diagram file was not changed; project.json will be corrected on the next save.`;

  const two = [
    {
      file: 'schemas/x.json',
      kept: '<b>Pay</b> {{file}}',
      removed: ['Orders', '$t(common.delete)'],
    },
    { file: 'schemas/a.json', kept: 'A', removed: ['B', 'B'] },
  ];

  const renderBars = () =>
    render(
      <SharedFilesProvider initial={two}>
        <ProjectBars />
        <div data-testid="schema-item" data-active="false">
          <button type="button">first</button>
        </div>
        <div data-testid="schema-item" data-active="true">
          <button type="button">open</button>
        </div>
      </SharedFilesProvider>,
    );

  const closers = () => screen.getAllByRole('button', { name: 'Dismiss' });

  it('one warning per file, the names as they are written', () => {
    renderBars();
    expect(screen.getAllByRole('status').map((bar) => bar.textContent)).toEqual([
      text('schemas/x.json', '<b>Pay</b> {{file}}', 'Orders, $t(common.delete)'),
      text('schemas/a.json', 'A', 'B, B'),
    ]);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('a bar closed with the focus inside hands it to the row of the open schema', () => {
    renderBars();
    closers()[0]!.focus();
    fireEvent.click(closers()[0]!);
    expect(screen.getAllByRole('status')).toHaveLength(1);
    expect(screen.getByRole('status').textContent).toContain('schemas/a.json');
    expect(document.activeElement?.textContent).toBe('open');
  });

  it('a bar closed with the focus elsewhere leaves it there', () => {
    renderBars();
    screen.getByText('first').focus();
    fireEvent.click(closers()[0]!);
    expect(document.activeElement?.textContent).toBe('first');
  });

  it('without the provider there is no bar', () => {
    render(<ProjectBars />);
    expect(screen.queryByRole('status')).toBeNull();
  });
});

describe('WarningBar: the screen is gone (SSD-835)', () => {
  it('the focus was in the bar: the timer does not touch the document', () => {
    vi.useFakeTimers();
    const view = render(
      <SharedFilesProvider initial={[{ file: 'schemas/x.json', kept: 'X', removed: ['Y'] }]}>
        <ProjectBars />
      </SharedFilesProvider>,
    );
    screen.getByRole('button', { name: 'Dismiss' }).focus();
    view.unmount();
    const query = vi.spyOn(document, 'querySelector');
    const active = vi.spyOn(document, 'activeElement', 'get');
    vi.runAllTimers();
    expect(query).not.toHaveBeenCalled();
    expect(active).not.toHaveBeenCalled();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });
});

describe('the bar of the sheet limit (SSD-910)', () => {
  const far = (id: string, x: number) => ({
    node: { id, type: 'service', name: id },
    place: { x, y: 0 },
  });
  const storeWith = (...items: ReturnType<typeof far>[]) =>
    createEditorStore(
      blankSchema({
        nodes: items.map((item) => item.node),
        layout: {
          nodes: Object.fromEntries(items.map((item) => [item.node.id, item.place])),
          edges: {},
        },
      }),
    );
  const move = (store: ReturnType<typeof createEditorStore>, id: string, x: number) =>
    act(() => {
      store.getState().dispatch({ type: 'moveNodes', moves: [{ id, x, y: 0 }] });
    });
  const text = (count: number) => `Nodes and bends beyond the sheet limit: ${count}.`;
  const bar = () => screen.queryByRole('status');
  const close = () => fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));

  it('follows the edits of the store, goes at zero and comes back with undo', () => {
    const store = storeWith(far('a', 8001), far('b', 9000));
    render(<ProjectBars store={store} />);
    expect(bar()!.textContent).toContain(text(2));
    move(store, 'a', 8000);
    expect(bar()!.textContent).toContain(text(1));
    move(store, 'b', 0);
    expect(bar()).toBeNull();
    act(() => store.getState().undo());
    expect(bar()!.textContent).toContain(text(1));
  });

  it('closed, it stays closed for this store when drawn anew, and is back for a new one', () => {
    const store = storeWith(far('a', 9000), far('b', 9000));
    const view = render(<ProjectBars store={store} />);
    close();
    expect(bar()).toBeNull();
    move(store, 'a', 0);
    expect(bar()).toBeNull();
    view.unmount();
    const again = render(<ProjectBars store={store} />);
    expect(bar()).toBeNull();
    again.rerender(<ProjectBars store={storeWith(far('a', 9000))} />);
    expect(bar()!.textContent).toContain(text(1));
    close();
    expect(bar()).toBeNull();
  });

  it('without a schema there is no bar', () => {
    render(<ProjectBars />);
    expect(bar()).toBeNull();
  });

  it('stands after the shared files, above the lost schema, the notice and the failed write', () => {
    const store = storeWith(far('a', 9000));
    const session = {
      store,
      persistence: { status: 'error', lastError: new Error('x'), subscribe: () => () => {} },
    } as unknown as Session;
    const model = { notice: { kind: 'viewFailed' }, report: vi.fn() } as unknown as EditorSession;
    const view = render(
      <SharedFilesProvider initial={[{ file: 'schemas/x.json', kept: 'X', removed: ['Y'] }]}>
        <LostSchemaBar value={<p>lost</p>}>
          <FrameAlerts model={model} session={session} />
        </LostSchemaBar>
      </SharedFilesProvider>,
    );
    const texts = [...view.container.querySelectorAll('[role="status"], [role="alert"], p')]
      .filter((el) => !el.parentElement!.closest('[role="status"], [role="alert"]'))
      .map((el) => el.textContent);
    expect(texts).toHaveLength(5);
    expect(texts[0]).toContain('schemas/x.json');
    expect(texts[1]).toContain(text(1));
    expect(texts[2]).toBe('lost');
    expect(texts[4]).toContain('Could not save the diagram.');
  });
});
