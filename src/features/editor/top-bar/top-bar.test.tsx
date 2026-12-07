import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initI18n } from '../../../i18n';
import { TopBar, type TopBarProps } from './top-bar';

// Radix Popper требует ResizeObserver в jsdom.
beforeAll(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});

beforeEach(() => {
  window.history.replaceState({}, '', '/');
  initI18n('ru');
});
afterEach(cleanup);

function setup(over: Partial<Pick<TopBarProps, 'canUndo' | 'canRedo'>> = {}) {
  const fns = {
    onUndo: vi.fn(),
    onRedo: vi.fn(),
    onSave: vi.fn(),
    onExport: vi.fn(),
    onOpenSettings: vi.fn(),
    onBack: vi.fn(),
  };
  const props: TopBarProps = {
    projectName: 'Чат-приложение',
    schemaName: 'Обзор системы',
    canUndo: true,
    canRedo: true,
    ...fns,
    ...over,
  };
  render(<TopBar {...props} />);
  return fns;
}

describe('TopBar', () => {
  it('показывает путь проект / схема', () => {
    setup();
    expect(screen.getByText('Чат-приложение')).toBeTruthy();
    expect(screen.getByText('Обзор системы')).toBeTruthy();
  });

  it('каждая кнопка вызывает свой обработчик ровно один раз', async () => {
    const p = setup();
    const handlers = [
      'onUndo',
      'onRedo',
      'onSave',
      'onExport',
      'onOpenSettings',
      'onBack',
    ] as const;
    const click = {
      onUndo: () => screen.getByTestId('btn-undo'),
      onRedo: () => screen.getByTestId('btn-redo'),
      onSave: () => screen.getByTestId('btn-save'),
      onExport: () => screen.getByTestId('btn-export'),
      onOpenSettings: () => screen.getByTestId('btn-settings'),
      onBack: () => screen.getByRole('button', { name: /Чат-приложение/ }),
    };
    for (const name of handlers) {
      await userEvent.click(click[name]());
      for (const other of handlers) {
        expect(p[other], `${name} -> ${other}`).toHaveBeenCalledTimes(other === name ? 1 : 0);
        p[other].mockClear();
      }
    }
  });

  it('доступное имя кнопки проекта включает название проекта и «К проектам»', () => {
    setup();
    expect(screen.getByRole('button', { name: 'Чат-приложение К проектам' })).toBeTruthy();
  });

  it('кнопки-значки отмены и повтора имеют подписи', () => {
    setup();
    expect(screen.getByRole('button', { name: 'Отменить' })).toBe(screen.getByTestId('btn-undo'));
    expect(screen.getByRole('button', { name: 'Повторить' })).toBe(screen.getByTestId('btn-redo'));
  });

  it('кнопка настроек стоит последней, после «Экспорт», и имеет подпись из переводов', () => {
    setup();
    const settings = screen.getByRole('button', { name: 'Настройки' });
    expect(settings).toBe(screen.getByTestId('btn-settings'));
    const buttons = screen.getAllByRole('button');
    expect(buttons[buttons.length - 1]).toBe(settings);
    expect(buttons[buttons.length - 2]).toBe(screen.getByTestId('btn-export'));
  });

  it('при canUndo и canRedo false отмена и повтор выключены и не вызывают обработчик', async () => {
    const p = setup({ canUndo: false, canRedo: false });
    const undo = screen.getByTestId<HTMLButtonElement>('btn-undo');
    const redo = screen.getByTestId<HTMLButtonElement>('btn-redo');
    expect(undo.disabled).toBe(true);
    expect(redo.disabled).toBe(true);
    await userEvent.click(undo);
    await userEvent.click(redo);
    expect(p.onUndo).not.toHaveBeenCalled();
    expect(p.onRedo).not.toHaveBeenCalled();
  });

  it('при canUndo и canRedo true кнопки включены; «Сохранить» и «Экспорт» не зависят от них', () => {
    setup({ canUndo: false, canRedo: true });
    expect(screen.getByTestId<HTMLButtonElement>('btn-undo').disabled).toBe(true);
    expect(screen.getByTestId<HTMLButtonElement>('btn-redo').disabled).toBe(false);
    expect(screen.getByTestId<HTMLButtonElement>('btn-save').disabled).toBe(false);
    expect(screen.getByTestId<HTMLButtonElement>('btn-export').disabled).toBe(false);
  });

  it('тексты кнопок идут из переводов на английском', () => {
    initI18n('en');
    setup();
    expect(screen.getByTestId('btn-save').textContent).toBe('Save');
    expect(screen.getByTestId('btn-export').textContent).toBe('Export');
    expect(screen.getByRole('button', { name: 'Undo' })).toBeTruthy();
  });

  it('в псевдоязыке весь текст и все подписи, кроме названий пользователя, идут через t', () => {
    window.history.replaceState({}, '', '/?lang=qps');
    initI18n('en');
    const { container } = render(
      <TopBar
        projectName="P1"
        schemaName="S1"
        canUndo
        canRedo
        onUndo={vi.fn()}
        onRedo={vi.fn()}
        onSave={vi.fn()}
        onExport={vi.fn()}
        onOpenSettings={vi.fn()}
        onBack={vi.fn()}
      />,
    );
    const userText = new Set(['P1', 'S1', '/']);
    const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
    const raw: string[] = [];
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const s = (n.textContent ?? '').trim();
      if (s && !userText.has(s)) raw.push(s);
    }
    expect(raw.length).toBeGreaterThan(0);
    expect(raw.filter((s) => !/^⟦.*⟧$/.test(s))).toEqual([]);
    const labels = [...container.querySelectorAll('[aria-label]')].map((e) =>
      e.getAttribute('aria-label'),
    );
    expect(labels.length).toBe(3);
    expect(labels.filter((s) => !/^⟦.*⟧$/.test(s ?? ''))).toEqual([]);
  });
});
