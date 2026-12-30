import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProjectSchemaEntry } from '@/common/types/model/schema/project-file';
import { ignoreCall, confirmAlways } from '@/features/editor/test-support';
import { SchemaList } from '@/features/editor/left-panel/schema-list';
import { SCHEMAS, setup, createEntry, row, resetRussianPage } from './testing/rendered-list';

function refuse() {
  return false;
}

beforeEach(resetRussianPage);

afterEach(cleanup);

describe('SchemaList: selection', () => {
  it('shows the schemas in array order, the active one marked', () => {
    setup('sch_b');
    expect(screen.getAllByTestId('schema-item').map((element) => element.textContent)).toEqual(
      SCHEMAS.map((entry) => entry.name),
    );
    expect(row(1).getAttribute('data-active')).toBe('true');
    expect(row(0).getAttribute('data-active')).toBe('false');
    expect(
      within(row(1)).getByText('Обмен сообщениями').closest('button')?.getAttribute('aria-current'),
    ).toBe('true');
  });

  it('a click on a row calls onSelect with the id', async () => {
    const props = setup();

    await userEvent.click(within(row(2)).getByRole('button', { name: 'Хранение истории' }));
    expect(props.onSelect.mock.calls).toEqual([['sch_c']]);
  });

  it('each row has two buttons: rename and delete', () => {
    setup();

    for (let i = 0; i < 3; i++) {
      expect(within(row(i)).getByRole('button', { name: 'Переименовать' })).toBeTruthy();
      expect(within(row(i)).getByRole('button', { name: 'Удалить схему' })).toBeTruthy();
    }
  });

  it('the row buttons are reachable from the keyboard', async () => {
    setup();
    await userEvent.tab();
    await userEvent.tab();
    await userEvent.tab();
    expect(document.activeElement).toBe(
      within(row(0)).getByRole('button', { name: 'Переименовать' }),
    );
  });
});

describe('SchemaList: deletion', () => {
  it('the icon opens a confirmation dialog with the name; onDelete is not called yet', async () => {
    const props = setup();

    await userEvent.click(within(row(2)).getByRole('button', { name: 'Удалить схему' }));
    const dialog = screen.getByRole('dialog');

    expect(dialog.textContent).toContain('«Хранение истории»');
    expect(props.onDelete).not.toHaveBeenCalled();
  });

  it('confirming calls onDelete with the id and closes the dialog', async () => {
    const props = setup();

    await userEvent.click(within(row(2)).getByRole('button', { name: 'Удалить схему' }));
    await userEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Удалить' }),
    );
    expect(props.onDelete.mock.calls).toEqual([['sch_c']]);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('"Cancel" and Escape close the dialog without onDelete', async () => {
    const props = setup();

    await userEvent.click(within(row(0)).getByRole('button', { name: 'Удалить схему' }));
    await userEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Отмена' }),
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    await userEvent.click(within(row(0)).getByRole('button', { name: 'Удалить схему' }));
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(props.onDelete).not.toHaveBeenCalled();
  });

  it("the dialog names the schema's number in the list: same-named ones can be told apart", async () => {
    setup('sch_a', {
      schemas: [
        createEntry('x1', 'Схема 1'),
        createEntry('x2', 'Схема 1'),
        createEntry('x3', 'Схема 2'),
      ],
    });
    await userEvent.click(within(row(1)).getByRole('button', { name: 'Удалить схему' }));
    expect(screen.getByRole('dialog').textContent).toContain('«Схема 1» (2 из 3)');
    await userEvent.keyboard('{Escape}');
    await userEvent.click(within(row(0)).getByRole('button', { name: 'Удалить схему' }));
    expect(screen.getByRole('dialog').textContent).toContain('«Схема 1» (1 из 3)');
  });
});

/** The list as the screen holds it: a confirmed delete takes the row away. */
function Stateful({
  initial,
  isDeleted = true,
}: {
  initial: ProjectSchemaEntry[];
  isDeleted?: boolean;
}) {
  const [schemas, setSchemas] = useState(initial);

  async function handleDelete(id: string) {
    if (isDeleted) {
      setSchemas((all) => all.filter((entry) => entry.id !== id));
    }

    return isDeleted;
  }

  return (
    <SchemaList
      schemas={schemas}
      activeId={schemas[0]?.id ?? null}
      onSelect={vi.fn()}
      onCreate={vi.fn()}
      onRename={vi.fn()}
      onDelete={handleDelete}
    />
  );
}

async function deleteWithKeyboard(index: number) {
  await userEvent.click(within(row(index)).getByRole('button', { name: 'Удалить схему' }));
  within(screen.getByRole('dialog')).getByRole('button', { name: 'Удалить' }).focus();
  await userEvent.keyboard('{Enter}');
}

/** The row button of a schema by its name: rows move up when one is deleted. */
function rowButton(i: number) {
  return screen.getByRole('button', { name: SCHEMAS[i]!.name });
}

describe('SchemaList: focus after deletion', () => {
  it('of a middle schema: focus goes to the next row', async () => {
    render(<Stateful initial={SCHEMAS} />);
    await deleteWithKeyboard(1);
    await waitFor(() => expect(screen.getAllByTestId('schema-item')).toHaveLength(2));
    await waitFor(() => expect(document.activeElement).toBe(rowButton(2)));
  });

  it('of the last schema: focus goes to the previous row', async () => {
    render(<Stateful initial={SCHEMAS} />);
    await deleteWithKeyboard(2);
    await waitFor(() => expect(document.activeElement).toBe(rowButton(1)));
  });

  it('of the only schema: focus goes to "+"', async () => {
    render(<Stateful initial={[SCHEMAS[0]!]} />);
    await deleteWithKeyboard(0);
    await waitFor(() => expect(screen.queryAllByTestId('schema-item')).toHaveLength(0));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId('create-schema')));
  });

  it('a failed deletion: focus does not move to the neighbouring row', async () => {
    render(<Stateful initial={SCHEMAS} isDeleted={false} />);
    await deleteWithKeyboard(1);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.getAllByTestId('schema-item')).toHaveLength(3);
    expect(document.activeElement).not.toBe(rowButton(2));
  });
});

describe('SchemaList: a lost row with an id that is not selector-safe', () => {
  it('hands the focus on', async () => {
    const odd = createEntry('a"b\\', 'Odd');
    const next = createEntry('n', 'Next');
    const props = {
      activeId: null,
      onSelect: () => {},
      onCreate: () => true,
      onRename: () => true,
      onDelete: () => true,
    };
    const view = render(<SchemaList {...props} schemas={[odd, next]} />);

    screen.getByRole('button', { name: 'Odd' }).focus();
    view.rerender(<SchemaList {...props} schemas={[next]} />);
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Next' })),
    );
  });
});

describe('SchemaList: a long name', () => {
  it('gives the cut name of a row a title with the whole name', () => {
    const name = 'Схема репликации хранилища истории сообщений между регионами';

    setup('sch_a', { schemas: [{ id: 'sch_a', file: 'schemas/a.json', name }] });
    expect(within(row(0)).getByText(name).getAttribute('title')).toBe(name);
  });
});

describe('SchemaList: the first schema on hold', () => {
  function mount({ strict = false } = {}) {
    let holders = 0;
    const holdFirst = vi.fn(() => {
      holders += 1;

      return () => {
        holders -= 1;
      };
    });
    const list = (
      <SchemaList
        schemas={SCHEMAS}
        activeId={null}
        onSelect={vi.fn()}
        onCreate={vi.fn(() => true)}
        onRename={vi.fn(() => true)}
        onDelete={vi.fn()}
        holdFirst={holdFirst}
      />
    );
    const view = render(strict ? <StrictMode>{list}</StrictMode> : list);

    return { holdFirst, holders: () => holders, unmount: view.unmount };
  }

  const openers = [
    ['the create field', () => screen.getByTestId('create-schema')],
    ['the rename field', () => within(row(1)).getByRole('button', { name: 'Переименовать' })],
    ['the delete question', () => within(row(1)).getByRole('button', { name: 'Удалить схему' })],
  ] as const;

  it.each(openers)('%s: holds while open and releases after Esc', async (_what, opener) => {
    const { holdFirst, holders } = mount();

    expect(holdFirst).not.toHaveBeenCalled();

    await userEvent.click(opener());
    expect(holders()).toBe(1);

    await userEvent.keyboard('{Escape}');
    expect(holders()).toBe(0);
  });

  it.each(openers)('%s in StrictMode: the count returns to zero', async (_what, opener) => {
    const { holders } = mount({ strict: true });

    await userEvent.click(opener());
    expect(holders()).toBe(1);
    await userEvent.keyboard('{Escape}');
    expect(holders()).toBe(0);
  });

  it('unmounting the list releases', async () => {
    const { holders, unmount } = mount();

    await userEvent.click(screen.getByTestId('create-schema'));
    expect(holders()).toBe(1);
    unmount();
    expect(holders()).toBe(0);
  });
});

describe('SchemaList: a schema that left the project', () => {
  const list = (schemas: readonly ProjectSchemaEntry[]) => (
    <SchemaList
      schemas={schemas}
      activeId="sch_a"
      onSelect={ignoreCall}
      onCreate={confirmAlways}
      onRename={refuse}
      onDelete={confirmAlways}
    />
  );
  const [firstEntry, secondEntry, thirdEntry] = SCHEMAS as [
    ProjectSchemaEntry,
    ProjectSchemaEntry,
    ProjectSchemaEntry,
  ];
  const names = () => screen.getAllByTestId('schema-item').map((element) => element.textContent);
  const focusedRow = () => document.activeElement?.closest('[data-schema-id]')?.textContent;

  it.each([
    [
      'the next one',
      { schemas: [firstEntry, secondEntry, thirdEntry], at: 1, expected: thirdEntry.name },
    ],
    [
      'else the previous one',
      { schemas: [firstEntry, secondEntry], at: 1, expected: firstEntry.name },
    ],
  ])('the focus of its row goes to %s', async (_name, { schemas, at, expected }) => {
    const view = render(list(schemas));

    row(at).querySelector('button')!.focus();
    view.rerender(list(schemas.filter((_, i) => i !== at)));
    await waitFor(() => expect(focusedRow()).toBe(expected));
  });

  it('with no row left the focus goes to "+"', async () => {
    const view = render(list([secondEntry]));

    row(0).querySelector('button')!.focus();
    view.rerender(list([]));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId('create-schema')));
  });

  it('a focus that left the row is not moved', async () => {
    const view = render(list([firstEntry, secondEntry]));

    row(1).querySelector('button')!.focus();
    screen.getByTestId('create-schema').focus();
    await act(async () => {});
    view.rerender(list([firstEntry]));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(document.activeElement).toBe(screen.getByTestId('create-schema'));
  });

  it('a row with an open name field stays until the field closes', async () => {
    const user = userEvent.setup();
    const view = render(list([firstEntry, secondEntry, thirdEntry]));

    await user.click(within(row(1)).getByRole('button', { name: 'Переименовать' }));
    await user.clear(screen.getByRole('textbox'));
    await user.type(screen.getByRole('textbox'), 'Счета');
    view.rerender(list([firstEntry, thirdEntry]));
    expect(screen.getByRole<HTMLInputElement>('textbox').value).toBe('Счета');
    expect(document.activeElement).toBe(screen.getByRole('textbox'));
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(names()).toEqual([firstEntry.name, thirdEntry.name]);
    await waitFor(() => expect(focusedRow()).toBe(thirdEntry.name));
  });

  it('a row with an open delete question stays, counted, until the answer', async () => {
    const user = userEvent.setup();
    const view = render(list([firstEntry, secondEntry, thirdEntry]));

    await user.click(within(row(1)).getByRole('button', { name: 'Удалить схему' }));
    view.rerender(list([firstEntry, thirdEntry]));
    expect(screen.getByRole('dialog').textContent).toContain('2 из 3');
    await user.click(screen.getByRole('button', { name: 'Отмена' }));
    expect(names()).toEqual([firstEntry.name, thirdEntry.name]);
    await waitFor(() => expect(focusedRow()).toBe(thirdEntry.name));
  });
});

describe('SchemaList: the screen is removed', () => {
  it('focus was in a row: the timers run and leave document alone', () => {
    vi.useFakeTimers();
    const view = render(
      <SchemaList
        schemas={SCHEMAS}
        activeId="sch_a"
        onSelect={vi.fn()}
        onCreate={vi.fn()}
        onRename={vi.fn()}
        onDelete={vi.fn()}
      />,
    );

    within(row(1)).getAllByRole('button')[0]!.focus();
    view.unmount();
    const query = vi.spyOn(document, 'querySelectorAll');
    const active = vi.spyOn(document, 'activeElement', 'get');

    vi.runAllTimers();
    expect(query).not.toHaveBeenCalled();
    expect(active).not.toHaveBeenCalled();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });
});

describe('SchemaList: high contrast', () => {
  const forced = (element: Element) =>
    [...element.classList].filter((className) => className.startsWith('forced-colors:'));

  it('the icon and buttons of the open row are HighlightText, other rows have no mode rules', () => {
    setup('sch_a');
    const [open, other] = [row(0), row(1)];

    expect(forced(open.querySelector('button svg')!)).toEqual([
      'forced-colors:text-[HighlightText]',
    ]);

    for (const name of ['Переименовать', 'Удалить схему']) {
      expect(forced(within(open).getByRole('button', { name }))).toEqual(
        expect.arrayContaining([
          'forced-colors:forced-color-adjust-none',
          'forced-colors:bg-transparent!',
          'forced-colors:text-[HighlightText]!',
          'forced-colors:border-[HighlightText]!',
          'forced-colors:outline-[HighlightText]',
        ]),
      );
    }

    for (const element of other.querySelectorAll('button, svg')) {
      expect(forced(element)).toEqual([]);
    }
  });
});
