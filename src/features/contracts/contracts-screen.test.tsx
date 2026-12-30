import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ContractsBlock } from '@/common/types/editor/store';
import type { Contract } from '@/common/types/model/contracts/contract';
import type { ProjectError } from '@/common/types/storage/projects/project';
import { ProjectOpError } from '@/features/app-context';
import { withinStatus } from '@/features/app-context/test-support';
import { http, mount, newStore, rowButton, webApi } from './test-support';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const [nodes, edges] = webApi();
const selection = { kind: 'edge', edgeId: 'e1' } as const;

function two(): Record<string, Contract[]> {
  return {
    e1: [
      http('c1', {
        title: 'Token',
        responses: [
          { id: 'r1', status: 200 },
          { id: 'r2', status: 401 },
        ],
      }),
      http('c2', { title: 'Refresh' }),
    ],
  };
}

describe('contracts view: levels, Esc, focus, announcements', () => {
  it('list: the counter, rows with an accessible name, the first row focused, one announcement', async () => {
    const view = mount(newStore([...nodes], [...edges], two()), selection);

    expect(await screen.findByText('2 contracts')).toBeTruthy();
    const rows = screen.getAllByTestId('contract-row');

    expect(rows.map((row) => row.dataset['contractId'])).toEqual(['c1', 'c2']);
    expect(rowButton(rows[0]!).getAttribute('aria-label')).toBe(
      'Token, POST /oauth/token, 200, 401, responses 200, errors 401',
    );
    await waitFor(() => expect(rowButton(rows[0]!)).toBe(document.activeElement));
    expect(screen.getByTestId('contracts-view').dataset['level']).toBe('list');
    await screen.findByTestId('contracts-announcement');
    expect(screen.getAllByTestId('contracts-announcement')).toHaveLength(1);
    expect(withinStatus().getByText('List opened: 2 contracts')).toBeTruthy();
    view.unmount();
  });

  it('a row opens the detail (title focused), Esc leads to the list on the same row, Esc in the list calls onExit', async () => {
    const user = userEvent.setup();
    const view = mount(newStore([...nodes], [...edges], two()), selection);

    await user.click(await screen.findByRole('button', { name: /^Refresh/ }));
    const detail = screen.getByTestId('contract-detail');

    expect(detail.dataset['editing']).toBe('false');
    await waitFor(() =>
      expect(screen.getByRole('heading', { level: 2, name: 'Refresh' })).toBe(
        document.activeElement,
      ),
    );
    expect(withinStatus().getByText('Contract opened: Refresh')).toBeTruthy();
    await user.keyboard('{Escape}');
    expect(screen.getByTestId('contracts-view').dataset['level']).toBe('list');
    expect(view.onExit).not.toHaveBeenCalled();
    await waitFor(() =>
      expect((document.activeElement as HTMLElement).dataset['rowKey']).toBe('e1/c2'),
    );
    await user.keyboard('{Escape}');
    expect(view.onExit).toHaveBeenCalledTimes(1);
  });

  it('Esc in an input field and with an open dropdown does not leave', async () => {
    const user = userEvent.setup();
    const view = mount(newStore([...nodes], [...edges], two()), selection);

    await user.click(await screen.findByRole('button', { name: /^Token/ }));
    const input = document.createElement('input');

    document.body.append(input);
    input.focus();
    await user.keyboard('{Escape}');
    expect(screen.getByTestId('contracts-view').dataset['level']).toBe('detail');
    input.remove();
    const list = document.createElement('div');

    list.setAttribute('role', 'listbox');
    document.body.append(list);
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(screen.getByTestId('contracts-view').dataset['level']).toBe('detail');
    list.remove();
    expect(view.onExit).not.toHaveBeenCalled();
  });

  it('the focus request target is missing in the first render: its later appearance does not move focus', async () => {
    const user = userEvent.setup();
    const store = newStore([...nodes], [...edges], two());

    mount(store, selection);
    await user.click(await screen.findByRole('button', { name: /^Refresh/ }));

    // Going back to the list and removing this contract are one render, so the row that is asked to take focus is not
    // in it.
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Back to list' }));
      store.getState().dispatch({ type: 'removeContract', edgeId: 'e1', contractId: 'c2' });
    });

    expect(screen.getAllByTestId('contract-row')).toHaveLength(1);
    const add = screen.getByRole('button', { name: 'Add contract' });

    add.focus();
    act(() => store.getState().undo());
    expect(screen.getAllByTestId('contract-row')).toHaveLength(2);
    expect(document.activeElement).toBe(add);
  });

  it('a data update does not take focus out of the filter field', async () => {
    const user = userEvent.setup();
    const store = newStore([...nodes], [...edges], two());

    mount(store, selection);
    await waitFor(() => expect(document.activeElement?.matches('[data-row-key]')).toBe(true));
    const filter = screen.getByLabelText<HTMLInputElement>('Filter');

    await user.type(filter, 're');

    act(() => {
      store.getState().dispatch({ type: 'addContract', edgeId: 'e1', contract: http('c3') });
    });

    act(() => {
      store.getState().dispatch({ type: 'removeContract', edgeId: 'e1', contractId: 'c3' });
    });

    await user.keyboard('f');
    expect(document.activeElement).toBe(filter);
    expect(filter.value).toBe('ref');
  });

  it('the neighbouring contract and the position; at the ends the button is disabled', async () => {
    const user = userEvent.setup();

    mount(newStore([...nodes], [...edges], two()), selection);
    await user.click(await screen.findByRole('button', { name: /^Token/ }));
    expect(screen.getByText('1 of 2')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Previous contract' })).toHaveProperty(
      'disabled',
      true,
    );
    await user.click(screen.getByRole('button', { name: 'Next contract' }));
    expect(screen.getByRole('heading', { level: 2, name: 'Refresh' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Next contract' })).toHaveProperty('disabled', true);
  });

  it('a vanished contract closes the detail: the list and one "Contract deleted" announcement', async () => {
    const user = userEvent.setup();
    const store = newStore([...nodes], [...edges], two());

    mount(store, selection);
    await user.click(await screen.findByRole('button', { name: /^Refresh/ }));

    act(() => {
      store.getState().dispatch({ type: 'removeContract', edgeId: 'e1', contractId: 'c2' });
    });

    await waitFor(() => expect(screen.getByTestId('contracts-view').dataset['level']).toBe('list'));
    expect(screen.getAllByTestId('contracts-announcement')).toHaveLength(1);
    expect(withinStatus().getByText('Contract deleted')).toBeTruthy();
  });

  it('empty selection: an explanation for the edge type and one "Add contract" button with focus', async () => {
    mount(newStore([...nodes], [...edges], { e1: [] }), selection);
    expect(await screen.findByText('No contracts yet')).toBeTruthy();
    expect(screen.getByText(/An HTTP contract is one request/)).toBeTruthy();
    const add = screen.getByRole('button', { name: /^Add/ });

    expect(add.textContent).toBe('Add contract');
    await waitFor(() => expect(document.activeElement).toBe(add));
  });

  it('empty selection: focus is on the empty state, not on body', async () => {
    mount(newStore([...nodes], [...edges], { e1: [] }), selection);
    await screen.findByText('No contracts yet');
    await waitFor(() => expect(document.activeElement?.getAttribute('data-focus')).toBe('empty'));
    expect(document.activeElement).not.toBe(document.body);
  });

  it('50 contracts and a detail with 50 fields: no more than 2500 DOM elements', async () => {
    const many = Array.from({ length: 50 }, (_, i) =>
      http(`c${i}`, {
        title: `T${i}`,
        responses: [
          { id: `r${i}`, status: 200 },
          { id: `q${i}`, status: 404 },
        ],
      }),
    );
    const view = mount(newStore([...nodes], [...edges], { e1: many }), selection);

    await screen.findByText('50 contracts');
    expect(view.container.querySelectorAll('*').length).toBeLessThanOrEqual(2500);
    view.unmount();
    const fields = Array.from({ length: 50 }, (_, i) => ({
      id: `f${i}`,
      name: `field${i}`,
      type: 'string',
    }));
    const detail = mount(
      newStore([...nodes], [...edges], { e1: [http('big', { title: 'Big', body: fields })] }),
      selection,
    );

    await userEvent.setup().click(await screen.findByRole('button', { name: /^Big/ }));
    expect(screen.getAllByRole('row').length).toBeGreaterThan(50);
    expect(detail.container.querySelectorAll('*').length).toBeLessThanOrEqual(2500);
  });
});

describe('contracts view: loading and blocking', () => {
  it('loading: the path, "Back to diagram" and the sides header at once, the placeholder after 150 ms at the earliest, no list', async () => {
    vi.useFakeTimers();
    const view = mount(newStore([...nodes], [...edges], 'loading'), selection);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(screen.getByRole('navigation', { name: 'trail' }).textContent).toBe(
      'Orders / Web App → API · HTTP',
    );
    expect(screen.getByRole('button', { name: 'Back to diagram' })).toBe(document.activeElement);
    expect(screen.getByTestId('contracts-sides').textContent).toContain('Web App');
    expect(screen.getByTestId('contracts-sides').textContent).toContain('API');
    expect(screen.queryByTestId('contracts-placeholder')).toBeNull();

    await act(async () => {
      // `docs/contracts/ux.md` shows the placeholder only if reading takes longer than 150 ms: a literal of the
      // document.
      await vi.advanceTimersByTimeAsync(149);
    });

    expect(screen.queryByTestId('contracts-placeholder')).toBeNull();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });

    expect(screen.getByTestId('contracts-placeholder')).toBeTruthy();
    expect(screen.queryAllByTestId('contract-row')).toHaveLength(0);
    expect(view.container.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(screen.getByTestId('contracts-view').dataset['phase']).toBe('loading');
  });

  it('the translation namespace is not loaded yet: an empty aria-busy container in the frame, no text, no placeholder', async () => {
    const view = mount(newStore([...nodes], [...edges], 'loading'), selection);
    // The first synchronous frame: the `contracts` namespace has not arrived yet
    const pending = screen.getByTestId('contracts-pending');

    expect(pending.getAttribute('aria-busy')).toBe('true');
    expect(pending.textContent).toBe('');
    expect(screen.queryByTestId('contracts-placeholder')).toBeNull();
    expect(screen.queryByTestId('contracts-view')).toBeNull();
    // Once the namespace is loaded the usual view returns: the phase container replaces the empty one
    await screen.findByTestId('contracts-view');
    expect(screen.queryByTestId('contracts-pending')).toBeNull();
    expect(view.container.querySelector('[aria-busy="true"]')).not.toBeNull();
  });

  const blocks: Record<string, ContractsBlock> = {
    missing: { code: 'missing', path: 'schemas/a.contracts.json', expected: 12 },
    corrupt: {
      code: 'corrupt',
      path: 'schemas/a.contracts.json',
      reason: { kind: 'json', line: 12 },
    },
    foreign: { code: 'foreign', path: 'schemas/a.contracts.json', ownerId: 'sch_2' },
    newer_version: { code: 'newer_version', path: 'schemas/a.contracts.json' },
    io: { code: 'io', path: 'schemas/a.contracts.json' },
    conflict: { code: 'conflict', path: 'schemas/a.contracts.json', ownerId: 'sch_2' },
  };
  /** The set of buttons as docs/contracts/ux.md lists it, independent of the table in the code. */
  const SCREEN_ACTIONS: Record<string, { canRetry: boolean; canStartOver: boolean }> = {
    missing: { canRetry: true, canStartOver: true },
    corrupt: { canRetry: true, canStartOver: true },
    foreign: { canRetry: false, canStartOver: true },
    newer_version: { canRetry: false, canStartOver: false },
    io: { canRetry: true, canStartOver: false },
    conflict: { canRetry: false, canStartOver: false },
  };

  it.each(Object.entries(blocks))(
    'blocked/%s: a panel with the path, its own set of buttons, focus on the title',
    async (code, block) => {
      mount(newStore([...nodes], [...edges], block), selection);
      const panel = await screen.findByTestId('contracts-block-text');

      expect(panel.textContent).toContain('schemas/a.contracts.json');
      expect(screen.getByTestId('contracts-view').dataset['phase']).toBe('blocked');
      const actions = SCREEN_ACTIONS[block.code]!;

      expect(screen.queryByRole('button', { name: 'Try again' }) !== null).toBe(actions.canRetry);
      expect(screen.queryByRole('button', { name: 'Start over' }) !== null).toBe(
        actions.canStartOver,
      );
      expect(screen.getAllByRole('button', { name: 'Back to diagram' }).length).toBeGreaterThan(0);

      // An effect sets the focus after the commit, while findBy returns on the DOM mutation before that.
      await waitFor(() => {
        const heading = document.activeElement as HTMLElement;

        expect(heading.tagName).toBe('H2');
        expect(heading.dataset['focus']).toBe('panel');
      });

      expect(code).toBe(block.code);
    },
  );

  const UNCHANGED = 'The diagram works as before; the contracts file has not been changed.';

  it.each(Object.keys(blocks))(
    'blocked/%s: the "diagram works as before" line, except for newer_version',
    async (code) => {
      mount(newStore([...nodes], [...edges], blocks[code]!), selection);
      const text = (await screen.findByTestId('contracts-block-text')).textContent ?? '';

      expect(text.includes(UNCHANGED)).toBe(code !== 'newer_version');
    },
  );

  it.each([
    [1, 'connections have 1 contract, but'],
    [12, 'connections have 12 contracts, but'],
  ])('blocked/missing: the number of contracts in the text is %s', async (expected, fragment) => {
    mount(
      newStore([...nodes], [...edges], {
        code: 'missing',
        path: 'schemas/a.contracts.json',
        expected,
      }),
      selection,
    );
    const text = (await screen.findByTestId('contracts-block-text')).textContent ?? '';

    expect(text).toContain(fragment);
  });

  it('"Start over": a confirmation dialog, success is announced; a failure gives an error line and focuses the button', async () => {
    const user = userEvent.setup();
    const onStartOver = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce({ copy: null });

    mount(newStore([...nodes], [...edges], blocks['corrupt']!), selection, { onStartOver });
    await user.click(await screen.findByRole('button', { name: 'Start over' }));
    const dialog = await screen.findByRole('dialog');

    expect(within(dialog).getByText(/\.bak\.json/)).toBeTruthy();
    // The name is made by the write: the dialog cannot promise it
    expect(dialog.textContent).toContain('its name will appear after the write');
    expect(dialog.textContent).not.toMatch(/\d{8}T\d{6}Z/);
    await user.click(within(dialog).getByRole('button', { name: 'Start over' }));
    await waitFor(() => expect(screen.getByText(/Could not start over/)).toBeTruthy());
    expect(onStartOver).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Start over' })),
    );
  });

  // The expected texts are literals from the design and the locales, not taken from the code
  const MANIFEST = 'project.json';
  const refusal = (reason: 'corrupt' | 'newer_version' | 'io') =>
    new ProjectOpError({ code: 'manifest_unreadable', reason, path: MANIFEST });
  const START: Record<'en' | 'ru' | 'uk', { open: string; confirm: string }> = {
    en: { open: 'Start over', confirm: 'Start over' },
    ru: { open: 'Начать заново', confirm: 'Начать заново' },
    uk: { open: 'Почати заново', confirm: 'Почати заново' },
  };

  interface RefusalText {
    language: 'en' | 'ru' | 'uk';
    reason: 'corrupt' | 'newer_version' | 'io';
    text: string;
  }

  const TEXTS: [string, RefusalText][] = [
    [
      'ru corrupt',
      {
        language: 'ru',
        reason: 'corrupt',
        text: 'Файл project.json не читается (возможно, его изменили вне приложения), поэтому его не перезаписали. Ваши правки остаются открытыми в приложении. Исправьте или восстановите файл, например из git или копии синхронизации, и сохраните ещё раз. Файл: project.json',
      },
    ],
    [
      'ru newer_version',
      {
        language: 'ru',
        reason: 'newer_version',
        text: 'Файл project.json сохранён более новой версией приложения, поэтому его не перезаписали. Ваши правки остаются открытыми в приложении. Обновите приложение и сохраните ещё раз. Файл: project.json',
      },
    ],
    [
      'ru io',
      {
        language: 'ru',
        reason: 'io',
        text: 'Не удалось прочитать project.json, поэтому его не перезаписали. Ваши правки остаются открытыми в приложении. Проверьте, что файл на месте и доступен для чтения, и сохраните ещё раз. Файл: project.json',
      },
    ],
    [
      'en corrupt',
      {
        language: 'en',
        reason: 'corrupt',
        text: 'project.json cannot be read (it may have been changed outside the app), so it was not overwritten. Your changes are still open in the app. Fix or restore the file, for example from git or a sync copy, then save again. File: project.json',
      },
    ],
    [
      'uk newer_version',
      {
        language: 'uk',
        reason: 'newer_version',
        text: 'Файл project.json збережено новішою версією застосунку, тому його не перезаписано. Ваші зміни залишаються відкритими в застосунку. Оновіть застосунок і збережіть ще раз. Файл: project.json',
      },
    ],
  ];

  it.each(TEXTS)(
    '"Start over" refused by an unreadable project.json (%s): its text instead of "check the folder"',
    async (_name, { language, reason, text }) => {
      const user = userEvent.setup();
      const onStartOver = vi.fn().mockRejectedValue(refusal(reason));

      mount(newStore([...nodes], [...edges], blocks['corrupt']!), selection, {
        onStartOver,
        language,
      });
      await user.click(await screen.findByRole('button', { name: START[language].open }));
      const dialog = await screen.findByRole('dialog');

      await user.click(within(dialog).getByRole('button', { name: START[language].confirm }));
      await waitFor(() => expect(onStartOver).toHaveBeenCalledTimes(1));
      const panel = await screen.findByTestId('contracts-block-text');

      await waitFor(() => expect(panel.textContent).toContain(text));
      expect(panel.textContent).not.toMatch(
        /Could not start over|Не удалось начать заново|Не вдалося почати/,
      );
      expect([...panel.querySelectorAll('code')].at(-1)?.textContent).toBe(MANIFEST);
    },
  );

  it.each([
    [
      'a lost schema',
      { code: 'schema_not_found', isSchemaLost: true },
      'It is no longer in the project: the diagram was removed outside this window.',
    ],
    [
      'a taken path',
      { code: 'contracts_path_conflict', ownerName: 'Q' },
      'The path schemas/a.contracts.json is taken by the file of the diagram “Q”.',
    ],
    [
      'another schema in the file',
      { code: 'schema_mismatch' },
      'The file schemas/a.contracts.json was written for another diagram.',
    ],
  ] as const)(
    '"Start over" refused for %s says why, not "check the folder"',
    async (_name, refusal, text) => {
      const user = userEvent.setup();
      const onStartOver = vi.fn(async (told?: (error: ProjectError) => void) => {
        told?.({ path: 'schemas/a.contracts.json', ...refusal });

        return null;
      });

      mount(newStore([...nodes], [...edges], blocks['corrupt']!), selection, { onStartOver });
      await user.click(await screen.findByRole('button', { name: 'Start over' }));
      const dialog = await screen.findByRole('dialog');

      await user.click(within(dialog).getByRole('button', { name: 'Start over' }));
      const panel = await screen.findByTestId('contracts-block-text');

      await waitFor(() => expect(panel.textContent).toContain(text));
      expect(panel.textContent).not.toContain('Could not start over');
    },
  );

  it('any other refusal reason keeps the former text "Could not start over", with the contracts file path', async () => {
    const user = userEvent.setup();
    const onStartOver = vi.fn().mockResolvedValue(null);

    mount(newStore([...nodes], [...edges], blocks['corrupt']!), selection, { onStartOver });
    await user.click(await screen.findByRole('button', { name: 'Start over' }));
    const dialog = await screen.findByRole('dialog');

    await user.click(within(dialog).getByRole('button', { name: 'Start over' }));
    const panel = await screen.findByTestId('contracts-block-text');

    await waitFor(() =>
      expect(panel.textContent).toContain(
        'Could not start over: check that the folder is writable. File: schemas/a.contracts.json. The contracts file has not been changed.',
      ),
    );
    expect(panel.textContent).not.toContain('project.json');
  });

  it.each(['corrupt', 'missing'] as const)(
    'the announcement after "Start over" of %s never names the copy (the bar does)',
    async (code) => {
      const user = userEvent.setup();
      const onStartOver = vi
        .fn()
        .mockResolvedValue({ copy: '/p/schemas/a.contracts.20261218T102030Z.bak.json' });

      mount(newStore([...nodes], [...edges], blocks[code]!), selection, { onStartOver });
      await user.click(await screen.findByRole('button', { name: 'Start over' }));
      const dialog = await screen.findByRole('dialog');

      await user.click(within(dialog).getByRole('button', { name: 'Start over' }));
      const said = (await screen.findByTestId('contracts-announcement')).textContent ?? '';

      expect(said).toContain('Contracts started over');
      expect(said).not.toContain('.bak.json');
    },
  );

  it('"Try again": onRetry, the "Reading…" button and aria-disabled', async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn();

    mount(newStore([...nodes], [...edges], blocks['io']!), selection, { onRetry });
    await user.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    const busy = screen.getByRole('button', { name: 'Reading…' });

    expect(busy.getAttribute('aria-disabled')).toBe('true');
  });
});
