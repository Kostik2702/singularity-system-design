import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { EditorSession } from '@/common/types/features/editor/session/editor-session';
import type { Session } from '@/common/types/features/editor/session/project-session';
import type { EditorNotice } from '@/common/types/features/editor/screen/screen-notices';
import { createEditorStore, EditorProvider } from '@/editor';
import { initI18n } from '@/i18n';
import { blankSchema } from '@/model/fixtures';
import { ProjectOpError } from '@/features/app-context';
import {
  FrameAlerts,
  LostSchemaBar,
  ProjectBars,
  SharedFilesProvider,
  WarningBar,
} from './frame-alerts';

beforeAll(() => initI18n('en'));
afterEach(cleanup);

function setup(
  notice: EditorNotice | null,
  persistence: {
    status?: string;
    lastError?: Error | null;
    failure?: { error: Error; isContractsOnly: boolean };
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

  // The text follows the write that was refused, not the edits in the window
  it('refused contracts, nothing edited: the text of the contracts', () => {
    const error = new Error('x');

    setup(null, { status: 'error', lastError: error, failure: { error, isContractsOnly: true } });
    expect(screen.getByRole('alert').textContent).toContain(
      "Could not save the diagram's contracts.",
    );
  });

  it('a refused sheet, the contracts alone edited: the text of the schema', () => {
    const error = new Error('x');
    const failure = { error, isContractsOnly: false };

    setup(null, { status: 'error', lastError: error, failure }, (store) =>
      store.setState({ hasUnsavedContracts: true, hasUnsavedSchema: false }),
    );
    expect(screen.getByRole('alert').textContent).toContain('Could not save the diagram.');
  });

  // The reason and the path are those of the refusal the bar speaks of, not the last one
  it('both files refused: the path of the diagram file', () => {
    const at = (path: string) => new ProjectOpError({ code: 'io', path });

    setup(null, {
      status: 'error',
      lastError: at('/p/x.contracts.json'),
      failure: { error: at('/p/x.json'), isContractsOnly: false },
    });
    const text = screen.getByRole('alert').textContent;

    expect(text).toContain('/p/x.json');
    expect(text).not.toContain('x.contracts.json');
  });
});

describe('the bars of shared schema files', () => {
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

describe('WarningBar: the screen is gone', () => {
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

describe('the bar of the sheet limit', () => {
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
      .filter((element) => !element.parentElement!.closest('[role="status"], [role="alert"]'))
      .map((element) => element.textContent);

    expect(texts).toHaveLength(5);
    expect(texts[0]).toContain('schemas/x.json');
    expect(texts[1]).toContain(text(1));
    expect(texts[2]).toBe('lost');
    expect(texts[4]).toContain('Could not save the diagram.');
  });
});

describe('the area of the yellow bars', () => {
  const shared = [{ file: 'schemas/x.json', kept: 'X', removed: ['Y'] }];
  const area = () => screen.getByTestId('warning-bars');
  // `jsdom` has no layout: the area starts at 100 px, every bar in it at 400 px
  const layout = () => {
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Element,
    ) {
      return { top: this.getAttribute('data-testid') === 'warning-bars' ? 100 : 400 } as DOMRect;
    });

    Object.defineProperty(area(), 'scrollTop', { configurable: true, writable: true, value: 0 });
  };

  const aside = (path: string): EditorNotice => ({ kind: 'contractsAside', path });
  const session = {
    store: createEditorStore(blankSchema({ id: 's', name: 'S' })),
    persistence: { status: 'saved', lastError: null, subscribe: () => () => {} },
  } as unknown as Session;
  const tree = (notice: EditorNotice | null, lost: string | null = null) => (
    <SharedFilesProvider initial={shared}>
      <LostSchemaBar
        value={lost === null ? null : <WarningBar onDismiss={vi.fn()}>{lost}</WarningBar>}
      >
        <FrameAlerts
          model={{ notice, report: vi.fn() } as unknown as EditorSession}
          session={session}
        />
      </LostSchemaBar>
    </SharedFilesProvider>
  );

  afterEach(() => vi.restoreAllMocks());

  it('holds every yellow bar, at most 31.7vh with its own scroll, and says nothing itself', () => {
    render(tree(aside('/p/a.bak.json'), 'lost'));
    expect(screen.getAllByRole('status')).toHaveLength(3);

    for (const bar of screen.getAllByRole('status')) {
      expect(area().contains(bar)).toBe(true);
    }

    expect(area().className).toBe(
      'max-h-[31.7vh] scroll-py-1.5 overflow-y-auto overscroll-contain',
    );
    expect(area().getAttributeNames().sort()).toEqual(['class', 'data-testid']);
  });

  it('leaves the red bars outside and below, a long word of theirs wrapped', () => {
    const failing = {
      store: session.store,
      persistence: { status: 'error', lastError: new Error('x'), subscribe: () => () => {} },
    } as unknown as Session;
    const model = { notice: { kind: 'viewFailed' }, report: vi.fn() } as unknown as EditorSession;

    render(<FrameAlerts model={model} session={failing} />);
    const red = screen.getAllByRole('alert');

    expect(red).toHaveLength(2);

    for (const bar of red) {
      expect(area().contains(bar)).toBe(false);
      expect(area().compareDocumentPosition(bar)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      expect(bar.className).toContain('[overflow-wrap:anywhere]');
    }
  });

  it('empty without yellow bars', () => {
    render(<ProjectBars />);
    expect(area().childElementCount).toBe(0);
  });

  it('a bar that appears later brings the area to its start, the focus stays', () => {
    const view = render(
      <>
        {tree(null)}
        <button type="button">sheet</button>
      </>,
    );

    layout();
    screen.getByText('sheet').focus();
    view.rerender(
      <>
        {tree(null, 'lost')}
        <button type="button">sheet</button>
      </>,
    );
    expect(area().scrollTop).toBe(300);
    expect(document.activeElement?.textContent).toBe('sheet');
  });

  it('the bars of the first show do not scroll it', () => {
    const scrolled = vi.spyOn(Element.prototype, 'scrollTop', 'set');

    render(tree(aside('/p/a.bak.json'), 'lost'));
    expect(scrolled).not.toHaveBeenCalled();
  });

  it('with the focus inside the area it does not scroll', () => {
    const view = render(tree(null));

    layout();
    screen.getByRole('button', { name: 'Dismiss' }).focus();
    view.rerender(tree(null, 'lost'));
    expect(area().scrollTop).toBe(0);
  });

  it('a new message in the place of the old one scrolls to it, the same one does not', () => {
    const first = aside('/p/a.bak.json');
    const view = render(tree(first));

    layout();
    view.rerender(tree(first));
    expect(area().scrollTop).toBe(0);
    const bar = screen.getAllByRole('status')[1];

    view.rerender(tree({ kind: 'contractsStartedOver', path: '/p/b.bak.json' }));
    expect(screen.getAllByRole('status')[1]).toBe(bar);
    expect(area().scrollTop).toBe(300);
  });
});

describe('the bars of what opening a schema took out of it', () => {
  const newStore = () => createEditorStore(blankSchema({ id: 's', name: 'S' }));
  const both = { noteEdgesDropped: 2, orphanLayout: 3 };
  // Yellow as the other bars of the project; the notice of the screen is an `alert`
  const texts = () => screen.queryAllByRole('status').map((bar) => bar.textContent);
  const notes = expect.stringContaining('removed 2 edges') as unknown;
  const records = expect.stringContaining('removed 3 saved positions') as unknown;
  const close = (at: number) =>
    fireEvent.click(screen.getAllByRole('button', { name: 'Dismiss' })[at]!);

  it('two yellow bars, the edges above the positions, in the area and with long words wrapped', () => {
    render(<ProjectBars store={newStore()} opened={both} />);
    expect(texts()).toEqual([notes, records]);

    for (const bar of screen.getAllByRole('status')) {
      expect(screen.getByTestId('warning-bars').contains(bar)).toBe(true);
      expect(bar.className).toContain('border-warning');
      expect(bar.className).toContain('[overflow-wrap:anywhere]');
      expect(bar.querySelectorAll('svg')).toHaveLength(2); // The icon of the tone and the cross
    }
  });

  it('each cross closes its own bar, for this store only', () => {
    const store = newStore();
    const view = render(<ProjectBars store={store} opened={both} />);

    close(0);
    expect(texts()).toEqual([records]);
    view.unmount();
    const again = render(<ProjectBars store={store} opened={both} />);

    expect(texts()).toEqual([records]);
    close(0);
    expect(texts()).toEqual([]);
    again.rerender(<ProjectBars store={newStore()} opened={both} />);
    expect(texts()).toEqual([notes, records]);
  });

  it('no bar for a zero, nor for a schema that was not read from a file', () => {
    const view = render(
      <ProjectBars store={newStore()} opened={{ noteEdgesDropped: 0, orphanLayout: 3 }} />,
    );

    expect(texts()).toEqual([records]);
    view.rerender(<ProjectBars store={newStore()} />);
    expect(texts()).toEqual([]);
  });

  it('a notice of the screen stands beside them, and `FrameAlerts` takes them from the session', () => {
    const session = {
      store: newStore(),
      opened: both,
      persistence: { status: 'saved', lastError: null, subscribe: () => () => {} },
    } as unknown as Session;
    const model = { notice: { kind: 'settings' }, report: vi.fn() } as unknown as EditorSession;

    render(<FrameAlerts model={model} session={session} />);
    expect(texts()).toEqual([notes, records]);
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    close(2);
    expect(model.report).toHaveBeenCalledWith(null);
    expect(texts()).toEqual([notes, records]);
  });
});

describe('the bar of the copy of a sheet', () => {
  it('stands above the bar of the contracts, and each closes by itself', () => {
    const session = {
      store: createEditorStore(blankSchema({ id: 's', name: 'S' })),
      persistence: { status: 'saved', lastError: null, subscribe: () => () => {} },
    } as unknown as Session;
    const report = vi.fn();
    const closeSheetAside = vi.fn();
    const model = {
      notice: { kind: 'contractsAside', path: '/p/a.contracts.bak.json' },
      sheetAside: { kind: 'sheetAside', name: 'S', path: '/p/a.bak.json' },
      report,
      closeSheetAside,
    } as unknown as EditorSession;

    render(<FrameAlerts model={model} session={session} />);
    const [sheet, contracts] = screen.getAllByRole('status');

    fireEvent.click(within(screen.getAllByRole('status')[0] as HTMLElement).getByRole('button'));

    expect(sheet?.textContent).toContain('/p/a.bak.json');
    expect(contracts?.textContent).toContain('/p/a.contracts.bak.json');
    expect(closeSheetAside).toHaveBeenCalledOnce();
    expect(report).not.toHaveBeenCalled();
  });
});
