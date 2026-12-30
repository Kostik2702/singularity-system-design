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
  const handlers = {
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
    ...handlers,
    ...over,
  };
  const view = render(<StatusBar {...props} />);

  return { ...props, ...handlers, ...view };
}

function readText(id: string) {
  return screen.getByTestId(id).textContent;
}

describe('StatusBar: состояние сохранения', () => {
  it.each([
    ['saved', 'Сохранено'],
    ['dirty', 'Не сохранено'],
    ['saving', 'Сохраняется'],
    ['error', 'Ошибка сохранения'],
  ] as const)('%s (автосохранение выключено) -> data-state и текст «%s»', (state, expected) => {
    setup({ saveState: state, isAutosaveOn: false });
    const element = screen.getByTestId('save-status');

    expect(element.getAttribute('data-state')).toBe(state);
    expect(element.textContent).toBe(expected);
    expect(element.getAttribute('role')).toBe('status');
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
      const element = screen.getByTestId('save-status');

      expect(element.getAttribute('data-state')).toBe(state);
      expect(element.textContent).toBe(expected);
    },
  );

  it('«Не сохранено» заметно: значок и цвет акцента, а не серый текст строки', () => {
    setup({ saveState: 'dirty', isAutosaveOn: false });
    const element = screen.getByTestId('save-status');

    expect(element.querySelector('svg')).not.toBeNull();
    expect(element.classList.contains('text-accent')).toBe(true);
    expect(screen.getByText('Автосохранение').classList.contains('text-accent')).toBe(false);
  });

  it('значок и акцент есть только у «Не сохранено» при выключенном автосохранении', () => {
    const { rerender, ...view } = setup({ saveState: 'dirty', isAutosaveOn: false });
    const marked = () => screen.getByTestId('save-status').classList.contains('text-accent');

    expect(marked()).toBe(true);
    rerender(<StatusBar {...view} saveState="dirty" isAutosaveOn />);
    expect(marked()).toBe(false);
    expect(screen.getByTestId('save-status').querySelector('svg')).toBeNull();

    for (const state of ['saved', 'saving', 'error'] as const) {
      rerender(<StatusBar {...view} saveState={state} isAutosaveOn={false} />);
      expect(marked(), state).toBe(false);
    }
  });

  it('смена автосохранения при ожидающей правке меняет текст в той же области', () => {
    const { rerender, ...view } = setup({ saveState: 'dirty', isAutosaveOn: true });
    const element = screen.getByTestId('save-status');

    rerender(<StatusBar {...view} saveState="dirty" isAutosaveOn={false} />);
    expect(screen.getByTestId('save-status')).toBe(element);
    expect(element.textContent).toBe('Не сохранено');
  });

  it('галочка только у saved', () => {
    const { rerender, ...view } = setup({ saveState: 'saved' });
    const checkIcon = () => screen.getByTestId('save-status').querySelector('[data-icon="check"]');

    expect(checkIcon()).not.toBeNull();

    for (const state of ['dirty', 'saving', 'error'] as const) {
      rerender(<StatusBar {...view} saveState={state} />);
      expect(checkIcon(), state).toBeNull();
    }
  });

  it('галочка цвета успеха, а не цвета типа узла', () => {
    setup({ saveState: 'saved' });
    const icon = screen.getByTestId('save-status').querySelector('[data-icon="check"]');

    expect(icon?.classList.contains('text-success')).toBe(true);
    expect(icon?.classList.contains('text-node-service')).toBe(false);
  });

  it('у error цвет ошибки, у остальных нет', () => {
    const { rerender, ...view } = setup({ saveState: 'error' });

    expect(screen.getByTestId('save-status').className).toContain('text-danger');
    rerender(<StatusBar {...view} saveState="saved" />);
    expect(screen.getByTestId('save-status').className).not.toContain('text-danger');
  });

  it('смена состояния меняет текст в той же области role=status', () => {
    const { rerender, ...view } = setup({ saveState: 'dirty' });
    const element = screen.getByTestId('save-status');

    rerender(<StatusBar {...view} saveState="saving" />);
    expect(screen.getByTestId('save-status')).toBe(element);
    expect(element.textContent).toBe('Сохраняется');
  });
});

describe('StatusBar: счётчики', () => {
  const RUSSIAN = [
    { nodeCount: 1, edgeCount: 2, nodes: '1 узел', edges: '2 связи' },
    { nodeCount: 2, edgeCount: 5, nodes: '2 узла', edges: '5 связей' },
    { nodeCount: 5, edgeCount: 21, nodes: '5 узлов', edges: '21 связь' },
    { nodeCount: 21, edgeCount: 1, nodes: '21 узел', edges: '1 связь' },
  ] as const;

  for (const { nodeCount, edgeCount, nodes, edges } of RUSSIAN) {
    it(`русский: узлов ${nodeCount}, связей ${edgeCount}`, () => {
      setup({ nodeCount, edgeCount });

      expect(readText('node-count')).toBe(nodes);
      expect(readText('edge-count')).toBe(edges);
    });
  }

  const ENGLISH = [
    { nodeCount: 1, edgeCount: 2, nodes: '1 node', edges: '2 edges' },
    { nodeCount: 2, edgeCount: 1, nodes: '2 nodes', edges: '1 edge' },
  ] as const;

  for (const { nodeCount, edgeCount, nodes, edges } of ENGLISH) {
    it(`английский: узлов ${nodeCount}, связей ${edgeCount}`, () => {
      initI18n('en');

      setup({ nodeCount, edgeCount });

      expect(readText('node-count')).toBe(nodes);
      expect(readText('edge-count')).toBe(edges);
    });
  }
});

describe('StatusBar: автосохранение и масштаб', () => {
  it('переключатель отражает autosave и вызывает onToggleAutosave', async () => {
    const view = setup({ isAutosaveOn: true });
    const autosaveSwitch = screen.getByTestId('autosave-switch');

    expect(autosaveSwitch.getAttribute('role')).toBe('switch');
    expect(autosaveSwitch.getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('switch', { name: 'Автосохранение' })).toBe(autosaveSwitch);
    await userEvent.click(autosaveSwitch);
    expect(view.onToggleAutosave).toHaveBeenCalledTimes(1);
  });

  it('переключатель автосохранения малый: дорожка h-4 w-7.5, не 36x20', () => {
    setup();
    const autosaveSwitch = screen.getByTestId('autosave-switch');

    for (const className of ['h-4', 'w-7.5']) {
      expect(autosaveSwitch.classList.contains(className), className).toBe(true);
    }

    for (const className of ['h-5', 'w-9']) {
      expect(autosaveSwitch.classList.contains(className), className).toBe(false);
    }
  });

  it('выключенное автосохранение: aria-checked=false, щелчок тоже вызывает обработчик', async () => {
    const view = setup({ isAutosaveOn: false });
    const autosaveSwitch = screen.getByTestId('autosave-switch');

    expect(autosaveSwitch.getAttribute('aria-checked')).toBe('false');
    await userEvent.click(autosaveSwitch);
    expect(view.onToggleAutosave).toHaveBeenCalledTimes(1);
  });

  it('каждая кнопка масштаба вызывает свой обработчик', async () => {
    const view = setup();
    const buttons = {
      onZoomOut: 'Уменьшить',
      onZoomIn: 'Увеличить',
      onFit: 'Показать всё',
    } as const;

    for (const [handler, name] of Object.entries(buttons) as [keyof typeof buttons, string][]) {
      await userEvent.click(screen.getByRole('button', { name }));

      for (const other of Object.keys(buttons) as (keyof typeof buttons)[]) {
        expect(view[other], `${handler} -> ${other}`).toHaveBeenCalledTimes(
          other === handler ? 1 : 0,
        );
        view[other].mockClear();
      }
    }
  });

  it('масштаб показывается целым процентом', () => {
    const { rerender, ...view } = setup({ zoomPercent: 100 });

    expect(readText('zoom-level')).toBe('100%');
    rerender(<StatusBar {...view} zoomPercent={133.4} />);
    expect(readText('zoom-level')).toBe('133%');
    rerender(<StatusBar {...view} zoomPercent={49.5} />);
    expect(readText('zoom-level')).toBe('50%');
  });

  it('подсказка про рамку с Shift всегда видна в строке состояния', () => {
    setup();
    expect(readText('box-select-hint')).toBe('Рамка выделения: Shift + перетаскивание.');
  });

  it('кнопки масштаба включены внутри диапазона', () => {
    setup({ zoomPercent: 100 });
    expect((screen.getByTestId('zoom-out') as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByTestId('zoom-in') as HTMLButtonElement).disabled).toBe(false);
  });

  it('«−» выключена на минимуме, «+» остаётся включённой, и нажатие на неё не вызывает обработчик', async () => {
    const view = setup({ zoomPercent: 25, canZoomOut: false });
    const out = screen.getByTestId('zoom-out') as HTMLButtonElement;

    expect(out.disabled).toBe(true);
    expect((screen.getByTestId('zoom-in') as HTMLButtonElement).disabled).toBe(false);
    await userEvent.click(out);
    expect(view.onZoomOut).not.toHaveBeenCalled();
    await userEvent.click(screen.getByTestId('zoom-in'));
    expect(view.onZoomIn).toHaveBeenCalledTimes(1);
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

    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = (node.textContent ?? '').trim();

      if (text && text !== '100' && text !== '%') {
        raw.push(text);
      }
    }

    expect(raw.length).toBe(6);
    expect(raw.filter((text) => !/^⟦.*⟧$/.test(text))).toEqual([]);
    const labels = [...container.querySelectorAll('[aria-label]')].map((element) =>
      element.getAttribute('aria-label'),
    );

    expect(labels.length).toBe(2);
    expect(labels.filter((label) => !/^⟦.*⟧$/.test(label ?? ''))).toEqual([]);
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
        escapeHint="Esc — назад к схеме"
        announcement={announcement}
      />,
    );

  it('вместо счётчиков и масштаба — число контрактов и подсказка Esc', () => {
    contractsView('3 контракта');
    expect(readText('contracts-count')).toBe('3 контракта');
    expect(readText('esc-hint')).toBe('Esc — назад к схеме');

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
    expect(readText('contracts-count')).toBe('');
    expect(readText('esc-hint')).toBe('Esc — назад к схеме');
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
