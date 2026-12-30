import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StatusBarProps } from '@/common/types/features/editor/status-bar';
import { initI18n } from '@/i18n';
import { StatusBar } from './status-bar';

beforeEach(() => {
  window.history.replaceState({}, '', '/');
  initI18n('ru');
});
afterEach(cleanup);

function setup(
  over: Partial<
    Pick<
      StatusBarProps,
      | 'saveState'
      | 'isAutosaveOn'
      | 'nodeCount'
      | 'edgeCount'
      | 'zoomPercent'
      | 'canZoomIn'
      | 'canZoomOut'
    >
  > = {},
) {
  const fns = {
    onToggleAutosave: vi.fn(),
    onZoomIn: vi.fn(),
    onZoomOut: vi.fn(),
    onFit: vi.fn(),
  };
  const props: StatusBarProps = {
    saveState: 'saved',
    isAutosaveOn: true,
    nodeCount: 8,
    edgeCount: 6,
    zoomPercent: 100,
    canZoomIn: true,
    canZoomOut: true,
    ...fns,
    ...over,
  };
  const view = render(<StatusBar {...props} />);

  return { ...props, ...fns, ...view };
}

const text = (id: string) => screen.getByTestId(id).textContent;

describe('StatusBar: состояние сохранения', () => {
  it.each([
    ['saved', 'Сохранено'],
    ['dirty', 'Не сохранено'],
    ['saving', 'Сохраняется'],
    ['error', 'Ошибка сохранения'],
  ] as const)('%s (автосохранение выключено) -> data-state и текст «%s»', (state, expected) => {
    setup({ saveState: state, isAutosaveOn: false });
    const el = screen.getByTestId('save-status');

    expect(el.getAttribute('data-state')).toBe(state);
    expect(el.textContent).toBe(expected);
    expect(el.getAttribute('role')).toBe('status');
  });

  it.each([
    ['saved', 'Сохранено'],
    ['dirty', 'Сохраняется'],
    ['saving', 'Сохраняется'],
    ['error', 'Ошибка сохранения'],
  ] as const)(
    '%s (автосохранение включено): правка в ожидании записи — «Сохраняется», не «Не сохранено»',
    (state, expected) => {
      setup({ saveState: state, isAutosaveOn: true });
      const el = screen.getByTestId('save-status');

      expect(el.getAttribute('data-state')).toBe(state);
      expect(el.textContent).toBe(expected);
    },
  );

  it('«Не сохранено» заметно: значок и цвет акцента, а не серый текст строки', () => {
    setup({ saveState: 'dirty', isAutosaveOn: false });
    const el = screen.getByTestId('save-status');

    expect(el.querySelector('svg')).not.toBeNull();
    expect(el.classList.contains('text-accent')).toBe(true);
    expect(screen.getByText('Автосохранение').classList.contains('text-accent')).toBe(false);
  });

  it('значок и акцент есть только у «Не сохранено» при выключенном автосохранении', () => {
    const { rerender, ...p } = setup({ saveState: 'dirty', isAutosaveOn: false });
    const marked = () => screen.getByTestId('save-status').classList.contains('text-accent');

    expect(marked()).toBe(true);
    rerender(<StatusBar {...p} saveState="dirty" isAutosaveOn />);
    expect(marked()).toBe(false);
    expect(screen.getByTestId('save-status').querySelector('svg')).toBeNull();

    for (const s of ['saved', 'saving', 'error'] as const) {
      rerender(<StatusBar {...p} saveState={s} isAutosaveOn={false} />);
      expect(marked(), s).toBe(false);
    }
  });

  it('смена автосохранения при ожидающей правке меняет текст в той же области', () => {
    const { rerender, ...p } = setup({ saveState: 'dirty', isAutosaveOn: true });
    const el = screen.getByTestId('save-status');

    rerender(<StatusBar {...p} saveState="dirty" isAutosaveOn={false} />);
    expect(screen.getByTestId('save-status')).toBe(el);
    expect(el.textContent).toBe('Не сохранено');
  });

  it('галочка только у saved', () => {
    const { rerender, ...p } = setup({ saveState: 'saved' });
    const hasCheck = () => screen.getByTestId('save-status').querySelector('[data-icon="check"]');

    expect(hasCheck()).not.toBeNull();

    for (const s of ['dirty', 'saving', 'error'] as const) {
      rerender(<StatusBar {...p} saveState={s} />);
      expect(hasCheck(), s).toBeNull();
    }
  });

  it('галочка цвета успеха, а не цвета типа узла', () => {
    setup({ saveState: 'saved' });
    const icon = screen.getByTestId('save-status').querySelector('[data-icon="check"]');

    expect(icon?.classList.contains('text-success')).toBe(true);
    expect(icon?.classList.contains('text-node-service')).toBe(false);
  });

  it('у error цвет ошибки, у остальных нет', () => {
    const { rerender, ...p } = setup({ saveState: 'error' });

    expect(screen.getByTestId('save-status').className).toContain('text-danger');
    rerender(<StatusBar {...p} saveState="saved" />);
    expect(screen.getByTestId('save-status').className).not.toContain('text-danger');
  });

  it('смена состояния меняет текст в той же области role=status', () => {
    const { rerender, ...p } = setup({ saveState: 'dirty' });
    const el = screen.getByTestId('save-status');

    rerender(<StatusBar {...p} saveState="saving" />);
    expect(screen.getByTestId('save-status')).toBe(el);
    expect(el.textContent).toBe('Сохраняется');
  });
});

describe('StatusBar: счётчики', () => {
  it.each([
    [1, 2, '1 узел', '2 связи'],
    [2, 5, '2 узла', '5 связей'],
    [5, 21, '5 узлов', '21 связь'],
    [21, 1, '21 узел', '1 связь'],
  ] as const)('русский: узлов %i, связей %i', (nodeCount, edgeCount, nodes, edges) => {
    setup({ nodeCount, edgeCount });
    expect(text('node-count')).toBe(nodes);
    expect(text('edge-count')).toBe(edges);
  });

  it.each([
    [1, 2, '1 node', '2 edges'],
    [2, 1, '2 nodes', '1 edge'],
  ] as const)('английский: узлов %i, связей %i', (nodeCount, edgeCount, nodes, edges) => {
    initI18n('en');
    setup({ nodeCount, edgeCount });
    expect(text('node-count')).toBe(nodes);
    expect(text('edge-count')).toBe(edges);
  });
});

describe('StatusBar: автосохранение и масштаб', () => {
  it('переключатель отражает autosave и вызывает onToggleAutosave', async () => {
    const p = setup({ isAutosaveOn: true });
    const sw = screen.getByTestId('autosave-switch');

    expect(sw.getAttribute('role')).toBe('switch');
    expect(sw.getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('switch', { name: 'Автосохранение' })).toBe(sw);
    await userEvent.click(sw);
    expect(p.onToggleAutosave).toHaveBeenCalledTimes(1);
  });

  it('переключатель автосохранения малый: дорожка h-4 w-7.5, не 36x20', () => {
    setup();
    const sw = screen.getByTestId('autosave-switch');

    for (const c of ['h-4', 'w-7.5']) {
      expect(sw.classList.contains(c), c).toBe(true);
    }

    for (const c of ['h-5', 'w-9']) {
      expect(sw.classList.contains(c), c).toBe(false);
    }
  });

  it('выключенное автосохранение: aria-checked=false, щелчок тоже вызывает обработчик', async () => {
    const p = setup({ isAutosaveOn: false });
    const sw = screen.getByTestId('autosave-switch');

    expect(sw.getAttribute('aria-checked')).toBe('false');
    await userEvent.click(sw);
    expect(p.onToggleAutosave).toHaveBeenCalledTimes(1);
  });

  it('каждая кнопка масштаба вызывает свой обработчик', async () => {
    const p = setup();
    const buttons = {
      onZoomOut: 'Уменьшить',
      onZoomIn: 'Увеличить',
      onFit: 'Показать всё',
    } as const;

    for (const [handler, name] of Object.entries(buttons) as [keyof typeof buttons, string][]) {
      await userEvent.click(screen.getByRole('button', { name }));

      for (const other of Object.keys(buttons) as (keyof typeof buttons)[]) {
        expect(p[other], `${handler} -> ${other}`).toHaveBeenCalledTimes(other === handler ? 1 : 0);
        p[other].mockClear();
      }
    }
  });

  it('масштаб показывается целым процентом', () => {
    const { rerender, ...p } = setup({ zoomPercent: 100 });

    expect(text('zoom-level')).toBe('100%');
    rerender(<StatusBar {...p} zoomPercent={133.4} />);
    expect(text('zoom-level')).toBe('133%');
    rerender(<StatusBar {...p} zoomPercent={49.5} />);
    expect(text('zoom-level')).toBe('50%');
  });

  it('подсказка про рамку с Shift всегда видна в строке состояния', () => {
    setup();
    expect(text('box-select-hint')).toBe('Рамка выделения: Shift + перетаскивание.');
  });

  it('кнопки масштаба включены внутри диапазона', () => {
    setup({ zoomPercent: 100 });
    expect((screen.getByTestId('zoom-out') as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByTestId('zoom-in') as HTMLButtonElement).disabled).toBe(false);
  });

  it('«−» выключена на минимуме, «+» остаётся включённой, и нажатие на неё не вызывает обработчик', async () => {
    const p = setup({ zoomPercent: 25, canZoomOut: false });
    const out = screen.getByTestId('zoom-out') as HTMLButtonElement;

    expect(out.disabled).toBe(true);
    expect((screen.getByTestId('zoom-in') as HTMLButtonElement).disabled).toBe(false);
    await userEvent.click(out);
    expect(p.onZoomOut).not.toHaveBeenCalled();
    await userEvent.click(screen.getByTestId('zoom-in'));
    expect(p.onZoomIn).toHaveBeenCalledTimes(1);
  });

  it('«+» выключена на максимуме, «−» остаётся включённой', () => {
    setup({ zoomPercent: 200, canZoomIn: false });
    expect((screen.getByTestId('zoom-in') as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId('zoom-out') as HTMLButtonElement).disabled).toBe(false);
  });

  it('в псевдоязыке весь текст и все подписи идут через t (кроме процента)', () => {
    cleanup();
    window.history.replaceState({}, '', '/?lang=qps');
    initI18n('en');
    const { container } = setup();
    const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
    const raw: string[] = [];

    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const s = (n.textContent ?? '').trim();

      if (s && s !== '100' && s !== '%') {
        raw.push(s);
      }
    }

    expect(raw.length).toBe(6);
    expect(raw.filter((s) => !/^⟦.*⟧$/.test(s))).toEqual([]);
    const labels = [...container.querySelectorAll('[aria-label]')].map((e) =>
      e.getAttribute('aria-label'),
    );

    expect(labels.length).toBe(2);
    expect(labels.filter((s) => !/^⟦.*⟧$/.test(s ?? ''))).toEqual([]);
  });
});

describe('StatusBar: вид контрактов (ux.md 1.1)', () => {
  const contractsView = (summary: string | null, announcement?: string) =>
    render(
      <StatusBar
        saveState="saved"
        isAutosaveOn
        onToggleAutosave={vi.fn()}
        summary={summary}
        escHint="Esc — назад к схеме"
        announcement={announcement}
      />,
    );

  it('вместо счётчиков и масштаба — число контрактов и подсказка Esc', () => {
    contractsView('3 контракта');
    expect(text('contracts-count')).toBe('3 контракта');
    expect(text('esc-hint')).toBe('Esc — назад к схеме');

    for (const id of [
      'node-count',
      'edge-count',
      'box-select-hint',
      'zoom-level',
      'zoom-in',
      'zoom-out',
    ]) {
      expect(screen.queryByTestId(id)).toBeNull();
    }
  });

  it('пока считать нечего, число пусто, а подсказка на месте', () => {
    contractsView(null);
    expect(text('contracts-count')).toBe('');
    expect(text('esc-hint')).toBe('Esc — назад к схеме');
  });

  it('объявление — в своей области, отдельной от состояния сохранения', () => {
    contractsView('1 контракт', 'Контракт удалён');
    const announcement = screen.getByTestId('frame-status');

    expect(announcement.getAttribute('role')).toBe('status');
    expect(announcement.textContent).toBe('Контракт удалён');
    expect(screen.getByTestId('save-status').textContent).not.toContain('Контракт удалён');
  });

  it('вид схемы: область объявлений есть, числа контрактов и подсказки Esc нет', () => {
    setup();
    expect(screen.getByTestId('frame-status').textContent).toBe('');
    expect(screen.queryByTestId('contracts-count')).toBeNull();
    expect(screen.queryByTestId('esc-hint')).toBeNull();
    expect(screen.getByTestId('zoom-level')).toBeTruthy();
  });
});
