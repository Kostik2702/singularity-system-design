import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initI18n } from '@/i18n';
import { Palette } from './palette';

beforeEach(() => {
  window.history.replaceState({}, '', '/');
  initI18n('ru');
});

afterEach(cleanup);

const ORDER = ['client', 'service', 'database', 'cache', 'queue', 'gateway', 'external', 'note'];
const LABELS = ['Client', 'Service', 'Database', 'Cache', 'Queue', 'Gateway', 'External', 'Note'];

describe('Palette', () => {
  it('восемь пунктов в порядке реестра, подписи английские', () => {
    render(<Palette onAdd={vi.fn()} />);
    const items = screen.getAllByTestId('palette-item');

    expect(items.map((item) => item.getAttribute('data-node-type'))).toEqual(ORDER);
    expect(items.map((item) => item.textContent)).toEqual(LABELS);
  });

  it('заголовок и подсказка из переводов', () => {
    render(<Palette onAdd={vi.fn()} />);
    expect(screen.getByRole('heading', { name: 'Узлы' })).toBeTruthy();
    expect(screen.getByText('Перетащите узел на лист.')).toBeTruthy();
  });

  it('начало перетаскивания кладёт ключ типа под application/x-ssd-node-type', () => {
    render(<Palette onAdd={vi.fn()} />);
    const store = new Map<string, string>();
    const dataTransfer = {
      setData: (type: string, value: string) => store.set(type, value),
      effectAllowed: '',
    };

    fireEvent.dragStart(screen.getAllByTestId('palette-item')[2]!, { dataTransfer });
    expect([...store.entries()]).toEqual([['application/x-ssd-node-type', 'database']]);
  });

  it('пункты перетаскиваемые', () => {
    render(<Palette onAdd={vi.fn()} />);

    for (const item of screen.getAllByTestId('palette-item')) {
      expect(item.getAttribute('draggable')).toBe('true');
    }
  });

  it('Enter на пункте вызывает onAdd с ключом типа, один раз', async () => {
    const onAdd = vi.fn();

    render(<Palette onAdd={onAdd} />);
    screen.getAllByTestId('palette-item')[4]!.focus();
    await userEvent.keyboard('{Enter}');
    expect(onAdd.mock.calls).toEqual([['queue']]);
  });

  it('щелчок мышью вызывает onAdd с ключом типа, один раз', async () => {
    const onAdd = vi.fn();

    render(<Palette onAdd={onAdd} />);
    await userEvent.click(screen.getAllByTestId('palette-item')[3]!);
    expect(onAdd.mock.calls).toEqual([['cache']]);
  });

  it('начало перетаскивания узел не добавляет', () => {
    const onAdd = vi.fn();

    render(<Palette onAdd={onAdd} />);
    const dataTransfer = { setData: vi.fn(), effectAllowed: '' };

    fireEvent.dragStart(screen.getAllByTestId('palette-item')[0]!, { dataTransfer });
    fireEvent.dragEnd(screen.getAllByTestId('palette-item')[0]!, { dataTransfer });
    expect(onAdd).not.toHaveBeenCalled();
  });

  it('другие клавиши onAdd не вызывают', async () => {
    const onAdd = vi.fn();

    render(<Palette onAdd={onAdd} />);
    screen.getAllByTestId('palette-item')[0]!.focus();
    await userEvent.keyboard('a{Escape}');
    expect(onAdd).not.toHaveBeenCalled();
  });
});
