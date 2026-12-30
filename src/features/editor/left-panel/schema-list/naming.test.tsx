import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SchemaList } from '@/features/editor/left-panel/schema-list';
import {
  SCHEMAS,
  setup,
  deferred,
  createEntry,
  row,
  resetRussianPage,
} from './testing/rendered-list';

beforeEach(resetRussianPage);

afterEach(cleanup);

describe('SchemaList: creation', () => {
  it('the plus opens an input, Enter calls onCreate with the trimmed name', async () => {
    const props = setup();

    await userEvent.click(screen.getByTestId('create-schema'));
    const input = screen.getByRole('textbox', { name: 'Название схемы' });

    expect(document.activeElement).toBe(input);
    // The suggested name is selected: typing replaces it
    await userEvent.keyboard('  Новая  {Enter}');
    expect(props.onCreate.mock.calls).toEqual([['Новая']]);
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('an empty or blank name is refused with a message, onCreate is not called', async () => {
    const props = setup();

    await userEvent.click(screen.getByTestId('create-schema'));
    const input = screen.getByRole('textbox');

    await userEvent.clear(input);
    await userEvent.keyboard('{Enter}');
    expect(screen.getByRole('alert').textContent).toBe('Введите название');
    await userEvent.type(input, '   {Enter}');
    expect(screen.getByRole('alert').textContent).toBe('Введите название');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(props.onCreate).not.toHaveBeenCalled();
    expect(screen.getByRole('textbox')).toBe(input);
  });

  it('the error goes away when the user types', async () => {
    setup();
    await userEvent.click(screen.getByTestId('create-schema'));
    await userEvent.clear(screen.getByRole('textbox'));
    await userEvent.keyboard('{Enter}');
    await userEvent.keyboard('a');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('Escape cancels, onCreate is not called', async () => {
    const props = setup();

    await userEvent.click(screen.getByTestId('create-schema'));
    await userEvent.type(screen.getByRole('textbox'), 'Черновик{Escape}');
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(props.onCreate).not.toHaveBeenCalled();
  });
});

describe('SchemaList: the default name and the hint', () => {
  it('the new schema field opens with "Схема N" (schema count + 1), all selected, with a placeholder', async () => {
    const props = setup();

    await userEvent.click(screen.getByTestId('create-schema'));
    const input = screen.getByRole<HTMLInputElement>('textbox');

    expect(input.value).toBe('Схема 4');
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, 'Схема 4'.length]);
    expect(input.placeholder).toBe('Название схемы');
    await userEvent.keyboard('{Enter}');
    expect(props.onCreate.mock.calls).toEqual([['Схема 4']]);
  });

  it('a taken name (other case, with spaces) is skipped: "Схема 5"', async () => {
    setup('sch_a', { schemas: [...SCHEMAS, createEntry('sch_d', ' схема 4 ')] });
    await userEvent.click(screen.getByTestId('create-schema'));
    expect(screen.getByRole<HTMLInputElement>('textbox').value).toBe('Схема 5');
  });

  it('in an empty project "Схема 1" is offered', async () => {
    setup(null, { schemas: [] });
    await userEvent.click(screen.getByTestId('create-schema'));
    expect(screen.getByRole<HTMLInputElement>('textbox').value).toBe('Схема 1');
  });

  it('a rename opens with the current name and no duplicate warning', async () => {
    setup();
    await userEvent.click(within(row(0)).getByRole('button', { name: 'Переименовать' }));
    expect(screen.getByRole<HTMLInputElement>('textbox').value).toBe('Обзор системы');
    expect(screen.queryByRole('status')).toBeNull();
  });
});

describe('SchemaList: a duplicate name', () => {
  it("another schema's name in another case: a warning under the field; Enter still creates", async () => {
    const props = setup();

    await userEvent.click(screen.getByTestId('create-schema'));
    const input = screen.getByRole('textbox');

    await userEvent.keyboard('  ОБЗОР СИСТЕМЫ ');
    expect(screen.getByRole('status').textContent).toBe('Схема с таким названием уже есть.');
    expect(input.getAttribute('aria-describedby')).toBe(screen.getByRole('status').id);
    await userEvent.keyboard('{Enter}');
    expect(props.onCreate.mock.calls).toEqual([['ОБЗОР СИСТЕМЫ']]);
  });

  it('a unique name has no warning; it goes away when the name is changed', async () => {
    setup();
    await userEvent.click(screen.getByTestId('create-schema'));
    await userEvent.keyboard('Обзор системы');
    expect(screen.getByRole('status')).toBeTruthy();
    await userEvent.keyboard('!');
    expect(screen.queryByRole('status')).toBeNull();
  });

  it("rename: the own name does not warn, another schema's name does", async () => {
    setup();
    await userEvent.click(within(row(0)).getByRole('button', { name: 'Переименовать' }));
    await userEvent.clear(screen.getByRole('textbox'));
    await userEvent.type(screen.getByRole('textbox'), 'обзор системы');
    expect(screen.queryByRole('status')).toBeNull();
    await userEvent.clear(screen.getByRole('textbox'));
    await userEvent.type(screen.getByRole('textbox'), 'Обмен сообщениями');
    expect(screen.getByRole('status').textContent).toBe('Схема с таким названием уже есть.');
  });
});

describe('SchemaList: rename', () => {
  it('the icon opens an input with the current name; Enter calls onRename', async () => {
    const props = setup();

    await userEvent.click(within(row(1)).getByRole('button', { name: 'Переименовать' }));
    const input = screen.getByRole<HTMLInputElement>('textbox');

    expect(input.value).toBe('Обмен сообщениями');
    await userEvent.clear(input);
    await userEvent.type(input, ' Чат {Enter}');
    expect(props.onRename.mock.calls).toEqual([['sch_b', 'Чат']]);
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('Escape cancels: onRename is not called, the former name stays', async () => {
    const props = setup();

    await userEvent.click(within(row(0)).getByRole('button', { name: 'Переименовать' }));
    await userEvent.type(screen.getByRole('textbox'), 'ХХХ{Escape}');
    expect(props.onRename).not.toHaveBeenCalled();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(row(0).textContent).toBe('Обзор системы');
  });

  it('an empty name is refused, the field stays, onRename is not called', async () => {
    const props = setup();

    await userEvent.click(within(row(0)).getByRole('button', { name: 'Переименовать' }));
    await userEvent.clear(screen.getByRole('textbox'));
    await userEvent.keyboard('{Enter}');
    expect(screen.getByRole('alert').textContent).toBe('Введите название');
    expect(screen.getByRole('textbox')).toBeTruthy();
    await userEvent.type(screen.getByRole('textbox'), '   {Enter}');
    expect(props.onRename).not.toHaveBeenCalled();
  });
});

const composing = [
  ['isComposing', { isComposing: true }],
  ['keyCode 229', { keyCode: 229 }],
] as const;

describe.each(composing)('SchemaList: composed input (IME), marker %s', (_sign, ime) => {
  const editors = [
    ['a new schema', { button: 'Создать схему', command: 'onCreate', args: ['日本'] }],
    ['rename', { button: 'Переименовать', command: 'onRename', args: ['sch_a', '日本'] }],
  ] as const;

  async function open(button: string, value: string) {
    const handlers = setup();

    await userEvent.click(screen.getAllByRole('button', { name: button })[0]!);
    const input = screen.getByRole<HTMLInputElement>('textbox');

    fireEvent.change(input, { target: { value } });

    return { handlers, input };
  }

  it.each(editors)(
    '%s: the IME Enter and its repeat do not save, a new press saves once',
    async (_name, { button, command, args }) => {
      const { handlers, input } = await open(button, '日本');

      // Not prevented: the key belongs to the input method
      expect(fireEvent.keyDown(input, { key: 'Enter', ...ime })).toBe(true);
      expect(handlers[command]).not.toHaveBeenCalled();
      expect(input.value).toBe('日本');
      expect(document.activeElement).toBe(input);

      for (let i = 0; i < 2; i++) {
        expect(fireEvent.keyDown(input, { key: 'Enter', keyCode: 13, repeat: true })).toBe(false);
      }

      expect(handlers[command]).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(input);

      fireEvent.keyDown(input, { key: 'Enter', keyCode: 13 });
      await waitFor(() => expect(screen.queryByRole('textbox')).toBeNull());
      expect(handlers[command].mock.calls).toEqual([args]);
    },
  );

  it.each(editors)(
    '%s: the IME Enter in an empty field shows no error',
    async (_name, { button }) => {
      const { input } = await open(button, '');

      fireEvent.keyDown(input, { key: 'Enter', ...ime });
      expect(screen.queryByRole('alert')).toBeNull();
      fireEvent.keyDown(input, { key: 'Enter', keyCode: 13 });
      expect(screen.getByRole('alert')).toBeTruthy();
    },
  );

  it.each(editors)(
    '%s: the IME Esc and its repeat do not close the field, a new press does',
    async (_name, { button, command }) => {
      const { handlers, input } = await open(button, '日本');

      expect(fireEvent.keyDown(input, { key: 'Escape', ...ime })).toBe(true);
      expect(screen.queryByRole('textbox')).toBe(input);
      expect(input.value).toBe('日本');
      expect(document.activeElement).toBe(input);

      expect(fireEvent.keyDown(input, { key: 'Escape', keyCode: 27, repeat: true })).toBe(false);
      expect(screen.queryByRole('textbox')).toBe(input);

      fireEvent.keyDown(input, { key: 'Escape', keyCode: 27 });
      expect(screen.queryByRole('textbox')).toBeNull();
      expect(handlers[command]).not.toHaveBeenCalled();
    },
  );
});

describe('SchemaList: a duplicate name while a write is running', () => {
  const WARNING = 'Схема с таким названием уже есть.';

  /** The schema with the same name is in the list before the write answers, as when the project is read first. */
  async function sendWhileNameAppears() {
    const write = deferred();
    const props = {
      activeId: 'sch_a',
      onSelect: vi.fn(),
      onCreate: vi.fn(() => write.promise),
      onRename: vi.fn(() => true),
      onDelete: vi.fn(),
    };
    const { rerender } = render(<SchemaList schemas={SCHEMAS} {...props} />);

    await userEvent.click(screen.getByTestId('create-schema'));
    await userEvent.keyboard('Платежи{Enter}');
    rerender(<SchemaList schemas={[...SCHEMAS, createEntry('sch_new', 'Платежи')]} {...props} />);
    expect(screen.getByRole<HTMLInputElement>('textbox').disabled).toBe(true);
    expect(screen.getAllByTestId('schema-item')).toHaveLength(4);

    return write;
  }

  it('the new schema is already in the list, the write has not answered: no warning', async () => {
    const write = await sendWhileNameAppears();

    expect(screen.queryByText(WARNING)).toBeNull();
    expect(screen.getByRole('textbox').getAttribute('aria-describedby')).toBeNull();
    await act(async () => write.resolve(true));
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('after a refused write the warning again answers to the current list', async () => {
    const write = await sendWhileNameAppears();

    await act(async () => write.resolve(false));
    expect(screen.getByRole<HTMLInputElement>('textbox').disabled).toBe(false);
    expect(screen.getByRole('status').textContent).toBe(WARNING);
  });
});
