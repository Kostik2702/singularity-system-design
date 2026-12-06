import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initI18n } from '../../../i18n';
import type { ProjectSchemaEntry } from '../../../model';
import { SchemaList } from './schema-list';

beforeEach(() => {
  window.history.replaceState({}, '', '/');
  initI18n('ru');
});
afterEach(cleanup);

const SCHEMAS: ProjectSchemaEntry[] = [
  { id: 'sch_a', file: 'schemas/a.json', name: 'Обзор системы' },
  { id: 'sch_b', file: 'schemas/b.json', name: 'Обмен сообщениями' },
  { id: 'sch_c', file: 'schemas/c.json', name: 'Хранение истории' },
];

function setup(activeId: string | null = 'sch_a') {
  const fns = {
    onSelect: vi.fn(),
    onCreate: vi.fn(),
    onRename: vi.fn(),
    onDelete: vi.fn(),
  };
  render(<SchemaList schemas={SCHEMAS} activeId={activeId} {...fns} />);
  return fns;
}

const row = (i: number) => screen.getAllByTestId('schema-item')[i]!;

describe('SchemaList: выбор', () => {
  it('показывает схемы в порядке массива, активная помечена', () => {
    setup('sch_b');
    expect(screen.getAllByTestId('schema-item').map((r) => r.textContent)).toEqual(
      SCHEMAS.map((s) => s.name),
    );
    expect(row(1).getAttribute('data-active')).toBe('true');
    expect(row(0).getAttribute('data-active')).toBe('false');
    expect(
      within(row(1)).getByText('Обмен сообщениями').closest('button')?.getAttribute('aria-current'),
    ).toBe('true');
  });

  it('щелчок по строке вызывает onSelect с id', async () => {
    const p = setup();
    await userEvent.click(within(row(2)).getByRole('button', { name: 'Хранение истории' }));
    expect(p.onSelect.mock.calls).toEqual([['sch_c']]);
  });

  it('у каждой строки две кнопки: переименовать и удалить', () => {
    setup();
    for (let i = 0; i < 3; i++) {
      expect(within(row(i)).getByRole('button', { name: 'Переименовать' })).toBeTruthy();
      expect(within(row(i)).getByRole('button', { name: 'Удалить схему' })).toBeTruthy();
    }
  });

  it('кнопки строки достижимы с клавиатуры', async () => {
    setup();
    await userEvent.tab();
    await userEvent.tab();
    await userEvent.tab();
    expect(document.activeElement).toBe(
      within(row(0)).getByRole('button', { name: 'Переименовать' }),
    );
  });
});

describe('SchemaList: создание', () => {
  it('плюс открывает ввод, Enter вызывает onCreate с обрезанным названием', async () => {
    const p = setup();
    await userEvent.click(screen.getByTestId('create-schema'));
    const input = screen.getByRole('textbox', { name: 'Название схемы' });
    expect(document.activeElement).toBe(input);
    await userEvent.type(input, '  Новая  {Enter}');
    expect(p.onCreate.mock.calls).toEqual([['Новая']]);
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('пустое и из одних пробелов отклоняется с текстом, onCreate не вызван', async () => {
    const p = setup();
    await userEvent.click(screen.getByTestId('create-schema'));
    const input = screen.getByRole('textbox');
    await userEvent.keyboard('{Enter}');
    expect(screen.getByRole('alert').textContent).toBe('Введите название');
    await userEvent.type(input, '   {Enter}');
    expect(screen.getByRole('alert').textContent).toBe('Введите название');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(p.onCreate).not.toHaveBeenCalled();
    expect(screen.getByRole('textbox')).toBe(input);
  });

  it('ошибка уходит, когда пользователь печатает', async () => {
    setup();
    await userEvent.click(screen.getByTestId('create-schema'));
    await userEvent.keyboard('{Enter}');
    await userEvent.keyboard('a');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('Escape отменяет, onCreate не вызван', async () => {
    const p = setup();
    await userEvent.click(screen.getByTestId('create-schema'));
    await userEvent.type(screen.getByRole('textbox'), 'Черновик{Escape}');
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(p.onCreate).not.toHaveBeenCalled();
  });
});

describe('SchemaList: переименование', () => {
  it('значок открывает ввод с текущим названием; Enter вызывает onRename', async () => {
    const p = setup();
    await userEvent.click(within(row(1)).getByRole('button', { name: 'Переименовать' }));
    const input = screen.getByRole<HTMLInputElement>('textbox');
    expect(input.value).toBe('Обмен сообщениями');
    await userEvent.clear(input);
    await userEvent.type(input, ' Чат {Enter}');
    expect(p.onRename.mock.calls).toEqual([['sch_b', 'Чат']]);
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('Escape отменяет: onRename не вызван, прежнее название на месте', async () => {
    const p = setup();
    await userEvent.click(within(row(0)).getByRole('button', { name: 'Переименовать' }));
    await userEvent.type(screen.getByRole('textbox'), 'ХХХ{Escape}');
    expect(p.onRename).not.toHaveBeenCalled();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(row(0).textContent).toBe('Обзор системы');
  });

  it('пустое название отклоняется, поле остаётся, onRename не вызван', async () => {
    const p = setup();
    await userEvent.click(within(row(0)).getByRole('button', { name: 'Переименовать' }));
    await userEvent.clear(screen.getByRole('textbox'));
    await userEvent.keyboard('{Enter}');
    expect(screen.getByRole('alert').textContent).toBe('Введите название');
    expect(screen.getByRole('textbox')).toBeTruthy();
    await userEvent.type(screen.getByRole('textbox'), '   {Enter}');
    expect(p.onRename).not.toHaveBeenCalled();
  });
});

describe('SchemaList: удаление', () => {
  it('значок открывает окно подтверждения с названием; onDelete ещё не вызван', async () => {
    const p = setup();
    await userEvent.click(within(row(2)).getByRole('button', { name: 'Удалить схему' }));
    const dialog = screen.getByRole('dialog');
    expect(dialog.textContent).toContain('«Хранение истории»');
    expect(p.onDelete).not.toHaveBeenCalled();
  });

  it('подтверждение вызывает onDelete с id и закрывает окно', async () => {
    const p = setup();
    await userEvent.click(within(row(2)).getByRole('button', { name: 'Удалить схему' }));
    await userEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Удалить' }),
    );
    expect(p.onDelete.mock.calls).toEqual([['sch_c']]);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('«Отмена» и Escape закрывают окно без onDelete', async () => {
    const p = setup();
    await userEvent.click(within(row(0)).getByRole('button', { name: 'Удалить схему' }));
    await userEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Отмена' }),
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    await userEvent.click(within(row(0)).getByRole('button', { name: 'Удалить схему' }));
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(p.onDelete).not.toHaveBeenCalled();
  });
});
