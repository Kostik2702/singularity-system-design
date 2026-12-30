import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TopBarProps } from '@/common/types/features/editor/top-bar';
import { initI18n } from '@/i18n';
import { ignoreCall } from '@/features/editor/test-support';
import { TopBar } from './top-bar';

// `jsdom` has no `ResizeObserver`, and the Radix Popper needs one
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
  const handlers = {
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
    ...handlers,
    ...over,
  };

  render(<TopBar {...props} />);

  return handlers;
}

describe('TopBar', () => {
  it('shows the project / schema path', () => {
    setup();
    expect(screen.getByText('Чат-приложение')).toBeTruthy();
    expect(screen.getByText('Обзор системы')).toBeTruthy();
  });

  it('each button calls its handler exactly once', async () => {
    const view = setup();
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
        expect(view[other], `${name} -> ${other}`).toHaveBeenCalledTimes(other === name ? 1 : 0);
        view[other].mockClear();
      }
    }
  });

  it('the accessible name of the project button includes the project name and "Back to projects"', () => {
    setup();
    expect(screen.getByRole('button', { name: 'Чат-приложение К проектам' })).toBeTruthy();
  });

  it('the undo and redo icon buttons have labels', () => {
    setup();
    expect(screen.getByRole('button', { name: 'Отменить' })).toBe(screen.getByTestId('btn-undo'));
    expect(screen.getByRole('button', { name: 'Повторить' })).toBe(screen.getByTestId('btn-redo'));
  });

  describe('keyboard shortcuts in the tooltips', () => {
    const platform = (name: string) =>
      Object.defineProperty(navigator, 'platform', { value: name, configurable: true });

    afterEach(() => {
      Reflect.deleteProperty(navigator, 'platform');
    });

    it.each([
      ['btn-undo', 'Отменить (Ctrl+Z)'],
      ['btn-redo', 'Повторить (Ctrl+Y)'],
      ['btn-save', 'Сохранить (Ctrl+S)'],
    ])('%s on a non-Apple platform: "%s"', async (id, tip) => {
      platform('Win32');
      setup();
      await userEvent.hover(screen.getByTestId(id));
      expect((await screen.findAllByText(tip)).length).toBeGreaterThan(0);
    });

    it.each([
      ['btn-undo', 'Отменить (⌘Z)'],
      ['btn-redo', 'Повторить (⇧⌘Z)'],
      ['btn-save', 'Сохранить (⌘S)'],
    ])('%s on Apple: "%s"', async (id, tip) => {
      platform('MacIntel');
      setup();
      await userEvent.hover(screen.getByTestId(id));
      expect((await screen.findAllByText(tip)).length).toBeGreaterThan(0);
    });

    it('each of the three buttons has aria-keyshortcuts, the label does not change', () => {
      platform('Win32');
      setup();
      expect(screen.getByTestId('btn-undo').getAttribute('aria-keyshortcuts')).toBe('Control+Z');
      expect(screen.getByTestId('btn-redo').getAttribute('aria-keyshortcuts')).toBe(
        'Control+Y Control+Shift+Z',
      );
      expect(screen.getByTestId('btn-save').getAttribute('aria-keyshortcuts')).toBe('Control+S');
      expect(screen.getByRole('button', { name: 'Отменить' })).toBe(screen.getByTestId('btn-undo'));
      expect(screen.getByTestId('btn-save').textContent).toBe('Сохранить');
    });

    it('on Apple aria-keyshortcuts names Meta', () => {
      platform('MacIntel');
      setup();
      expect(screen.getByTestId('btn-undo').getAttribute('aria-keyshortcuts')).toBe('Meta+Z');
      expect(screen.getByTestId('btn-redo').getAttribute('aria-keyshortcuts')).toBe(
        'Meta+Shift+Z Control+Y',
      );
      expect(screen.getByTestId('btn-save').getAttribute('aria-keyshortcuts')).toBe('Meta+S');
    });
  });

  it('the settings button stands last, after "Export", and has a label from the translations', () => {
    setup();
    const settings = screen.getByRole('button', { name: 'Настройки' });

    expect(settings).toBe(screen.getByTestId('btn-settings'));
    const buttons = screen.getAllByRole('button');

    expect(buttons[buttons.length - 1]).toBe(settings);
    expect(buttons[buttons.length - 2]).toBe(screen.getByTestId('btn-export'));
  });

  it('with canUndo and canRedo false undo and redo are disabled and call no handler', async () => {
    const view = setup({ canUndo: false, canRedo: false });
    const undo = screen.getByTestId<HTMLButtonElement>('btn-undo');
    const redo = screen.getByTestId<HTMLButtonElement>('btn-redo');

    for (const button of [undo, redo]) {
      expect(button.getAttribute('aria-disabled')).toBe('true');
      expect(button.hasAttribute('disabled')).toBe(false);
      await userEvent.click(button);
      button.focus();
      await userEvent.keyboard('{Enter}');
      await userEvent.keyboard(' ');
      expect(document.activeElement).toBe(button);
    }

    expect(view.onUndo).not.toHaveBeenCalled();
    expect(view.onRedo).not.toHaveBeenCalled();
  });

  it('with canUndo and canRedo true the buttons are enabled; "Save" and "Export" do not depend on them', () => {
    setup({ canUndo: false, canRedo: true });
    expect(screen.getByTestId('btn-undo').getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByTestId('btn-redo').getAttribute('aria-disabled')).toBeNull();
    expect(screen.getByTestId<HTMLButtonElement>('btn-save').disabled).toBe(false);
    expect(screen.getByTestId<HTMLButtonElement>('btn-export').disabled).toBe(false);
  });

  it('the button texts come from the English translations', () => {
    initI18n('en');
    setup();
    expect(screen.getByTestId('btn-save').textContent).toBe('Save');
    expect(screen.getByTestId('btn-export').textContent).toBe('Export');
    expect(screen.getByRole('button', { name: 'Undo' })).toBeTruthy();
  });

  it('in the pseudo-language all text and labels except user names go through t', () => {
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

    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = (node.textContent ?? '').trim();

      if (text && !userText.has(text)) {
        raw.push(text);
      }
    }

    expect(raw.length).toBeGreaterThan(0);
    expect(raw.filter((text) => !/^⟦.*⟧$/.test(text))).toEqual([]);
    const labels = [...container.querySelectorAll('[aria-label]')].map((element) =>
      element.getAttribute('aria-label'),
    );

    expect(labels.length).toBe(3);
    expect(labels.filter((label) => !/^⟦.*⟧$/.test(label ?? ''))).toEqual([]);
  });
});

describe('TopBar without a schema', () => {
  it('has the project button and Settings, and no schema name or edit buttons', async () => {
    const onBack = vi.fn();
    const onOpenSettings = vi.fn();

    render(<TopBar projectName="Чат" onBack={onBack} onOpenSettings={onOpenSettings} />);

    for (const id of ['btn-undo', 'btn-redo', 'btn-save', 'btn-export']) {
      expect(screen.queryByTestId(id)).toBeNull();
    }

    expect(screen.getByRole('banner')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Чат');
    await userEvent.click(screen.getByRole('button', { name: /К проектам/ }));
    await userEvent.click(screen.getByTestId('btn-settings'));
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
  });

  it('with an unknown project name has no heading and no name, but both buttons', () => {
    render(<TopBar projectName="" onBack={ignoreCall} onOpenSettings={ignoreCall} />);
    expect(screen.queryByRole('heading')).toBeNull();
    expect(screen.getByRole('button', { name: 'К проектам' })).toBeTruthy();
    expect(screen.getByTestId('btn-settings')).toBeTruthy();
  });

  it('shows the back arrow, not the chevron, also with a schema', () => {
    setup();
    const back = screen.getByTestId('btn-back');

    expect(back.querySelector('[data-icon="arrow-left"]')).not.toBeNull();
    expect(back.querySelector('[data-icon="chevron-down"]')).toBeNull();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(
      'Схема «Обзор системы», проект «Чат-приложение»',
    );
  });
});

describe('TopBar: the project button takes the focus on mount', () => {
  it('an Enter right after the autofocus does not go back', async () => {
    const onBack = vi.fn();

    render(<TopBar projectName="Чат" onBack={onBack} onOpenSettings={ignoreCall} />);
    expect(document.activeElement).toBe(screen.getByTestId('btn-back'));
    await userEvent.keyboard('{Enter}');
    expect(onBack).not.toHaveBeenCalled();
  });

  it('a new Enter after the grace period goes back, and a click always does', async () => {
    const onBack = vi.fn();

    render(<TopBar projectName="Чат" onBack={onBack} onOpenSettings={ignoreCall} />);
    await new Promise((resolve) => setTimeout(resolve, 450));
    await userEvent.keyboard('{Enter}');
    expect(onBack).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByTestId('btn-back'));
    expect(onBack).toHaveBeenCalledTimes(2);
  });

  it('an auto-repeat of a held Enter after the grace period does not go back', async () => {
    const onBack = vi.fn();

    render(<TopBar projectName="Чат" onBack={onBack} onOpenSettings={ignoreCall} />);
    await new Promise((resolve) => setTimeout(resolve, 450));
    // One real press (repeat=false) and two auto-repeats: only the press goes back.
    await userEvent.keyboard('{Enter>3}{/Enter}');
    expect(onBack).toHaveBeenCalledTimes(1);
    // A repeating Space is swallowed too (fireEvent returns false when preventDefault was called).
    expect(fireEvent.keyDown(screen.getByTestId('btn-back'), { key: ' ', repeat: true })).toBe(
      false,
    );
  });

  it('a click right after the mount works', async () => {
    const onBack = vi.fn();

    render(<TopBar projectName="Чат" onBack={onBack} onOpenSettings={ignoreCall} />);
    await userEvent.click(screen.getByTestId('btn-back'));
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});

describe('TopBar: long names', () => {
  const LONG_PROJECT = 'Платформа обмена сообщениями '.repeat(3).trim();
  const LONG_SCHEMA = 'Схема репликации хранилища истории '.repeat(3).trim();

  function longSetup() {
    setup();
    cleanup();
    render(
      <TopBar
        projectName={LONG_PROJECT}
        schemaName={LONG_SCHEMA}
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
  }

  it('gives the project and the schema a title with the whole name', () => {
    longSetup();
    expect(screen.getByTestId('btn-back').querySelector('span')?.getAttribute('title')).toBe(
      LONG_PROJECT,
    );
    expect(screen.getByText(LONG_SCHEMA).getAttribute('title')).toBe(LONG_SCHEMA);
  });

  it('shrinks both names with an ellipsis and keeps the bar on one line', () => {
    longSetup();
    const header = screen.getByRole('banner');

    expect(header.className).not.toContain('flex-wrap');
    expect(screen.getByText(LONG_SCHEMA).className).toMatch(
      /\bmin-w-0\b.*\btruncate\b|\btruncate\b.*\bmin-w-0\b/,
    );
    expect(screen.getByTestId('btn-back').querySelector('span')?.className).toContain('truncate');
  });
});

describe('TopBar: the contracts view path', () => {
  const view = (extra: Partial<TopBarProps> = {}) => {
    const onSchema = vi.fn();
    const onUndo = vi.fn();
    const onRedo = vi.fn();

    render(
      <TopBar
        projectName="Чат-приложение"
        schemaName="Обзор системы"
        canUndo={false}
        canRedo={false}
        trail={[{ label: 'Обзор системы', onActivate: onSchema }, { label: 'Клиент → Сервер' }]}
        onUndo={onUndo}
        onRedo={onRedo}
        onSave={vi.fn()}
        onExport={vi.fn()}
        onOpenSettings={vi.fn()}
        onBack={vi.fn()}
        {...extra}
      />,
    );

    return { onSchema, onUndo, onRedo };
  };

  it('the schema is a back link, the last crumb is the current page, the h1 title names the selection', () => {
    const { onSchema } = view();

    fireEvent.click(screen.getByRole('button', { name: 'Обзор системы' }));
    expect(onSchema).toHaveBeenCalledTimes(1);
    const current = screen.getByText('Клиент → Сервер');

    expect(current.getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(
      'Контракты: Клиент → Сервер',
    );
  });

  it('without a path (schema view) the title and schema name stay, and there are no links', () => {
    view({ trail: undefined });
    expect(screen.queryByRole('navigation')).toBeNull();
    expect(screen.getByRole('heading', { level: 1 }).textContent).not.toContain('Контракты');
    expect(screen.getByText('Обзор системы')).toBeTruthy();
  });

  it('hint: the button stays focusable, says why, and calls no step', () => {
    const { onUndo, onRedo } = view({ undoHint: 'Шаг на схеме', redoHint: 'Шаг на схеме' });

    for (const [id, mocks] of [
      ['btn-undo', onUndo],
      ['btn-redo', onRedo],
    ] as const) {
      const button = screen.getByTestId(id) as HTMLButtonElement;

      expect(button.disabled).toBe(false);
      expect(button.getAttribute('aria-disabled')).toBe('true');
      expect(button.getAttribute('aria-description')).toBe('Шаг на схеме');
      fireEvent.click(button);
      expect(mocks).not.toHaveBeenCalled();
    }
  });

  it('without a hint and a step the button is just disabled, with a step it calls it', () => {
    const { onUndo } = view();
    const off = screen.getByTestId('btn-undo') as HTMLButtonElement;

    expect(off.disabled).toBe(false);
    expect(off.getAttribute('aria-disabled')).toBe('true');
    expect(off.getAttribute('aria-description')).toBeNull();
    fireEvent.click(off);
    expect(onUndo).not.toHaveBeenCalled();
    cleanup();
    const on = view({ canUndo: true });

    fireEvent.click(screen.getByTestId('btn-undo'));
    expect(on.onUndo).toHaveBeenCalledTimes(1);
    expect(onUndo).not.toHaveBeenCalled();
  });
});

describe('TopBar: while a reversal waits for the contracts to be read', () => {
  const handlers = () => ({ onUndo: vi.fn(), onRedo: vi.fn() });
  const bar = (extra: Record<string, unknown> = {}) => (
    <TopBar
      projectName="Чат"
      schemaName="Обзор"
      canUndo
      canRedo
      onUndo={vi.fn()}
      onRedo={vi.fn()}
      onSave={vi.fn()}
      onExport={vi.fn()}
      onOpenSettings={vi.fn()}
      onBack={vi.fn()}
      {...extra}
    />
  );
  const heldLook = (button: HTMLButtonElement) => ({
    ariaDisabled: button.getAttribute('aria-disabled'),
    isDisabled: button.disabled,
    description: button.getAttribute('aria-description'),
    hasForbiddenCursor: button.classList.contains('aria-disabled:cursor-not-allowed'),
    isDimmed: button.classList.contains('aria-disabled:opacity-50'),
  });
  const markup = () =>
    ['btn-undo', 'btn-redo'].map((id) => screen.getByTestId(id).outerHTML).join('');

  it('a button with a step is dimmed, stays focused and calls no step; the labels stay', () => {
    const { onUndo, onRedo } = handlers();
    const view = render(bar({ onUndo, onRedo }));
    const undo = screen.getByTestId('btn-undo') as HTMLButtonElement;
    const names = ['aria-label', 'aria-keyshortcuts'].map((attribute) =>
      undo.getAttribute(attribute),
    );

    undo.focus();
    view.rerender(bar({ onUndo, onRedo, isHistoryHeld: true }));

    for (const id of ['btn-undo', 'btn-redo']) {
      const button = screen.getByTestId(id) as HTMLButtonElement;

      // The look comes from the attribute (button.tsx).
      expect(heldLook(button)).toEqual({
        ariaDisabled: 'true',
        isDisabled: false,
        description: null,
        hasForbiddenCursor: true,
        isDimmed: true,
      });
      fireEvent.click(button);
    }

    expect(onUndo).not.toHaveBeenCalled();
    expect(onRedo).not.toHaveBeenCalled();
    expect(
      ['aria-label', 'aria-keyshortcuts'].map((attribute) => undo.getAttribute(attribute)),
    ).toEqual(names);
    expect(document.activeElement).toBe(undo);
    view.rerender(bar({ onUndo, onRedo, isHistoryHeld: false }));
    expect(undo.getAttribute('aria-disabled')).toBeNull();
    expect(document.activeElement).toBe(undo);
    fireEvent.click(undo);
    expect(onUndo).toHaveBeenCalledTimes(1);
  });

  it('a button without a step while waiting is aria-disabled, not disabled, and calls no step', () => {
    const { onUndo, onRedo } = handlers();

    render(bar({ canUndo: false, canRedo: false, isHistoryHeld: true, onUndo, onRedo }));

    for (const id of ['btn-undo', 'btn-redo']) {
      const button = screen.getByTestId(id) as HTMLButtonElement;

      expect(button.disabled).toBe(false);
      expect(button.getAttribute('aria-disabled')).toBe('true');
      fireEvent.click(button);
    }

    expect(onUndo).not.toHaveBeenCalled();
    expect(onRedo).not.toHaveBeenCalled();
  });

  it.each([
    ['with a step', {}],
    ['without a step', { canUndo: false, canRedo: false }],
    ['a hint', { canUndo: false, canRedo: false, undoHint: 'На схеме', redoHint: 'На схеме' }],
  ])('without waiting the markup is the same as without the prop: %s', (_, extra) => {
    render(bar(extra));
    const base = markup();

    cleanup();
    render(bar({ ...extra, isHistoryHeld: false }));
    expect(markup()).toBe(base);
  });

  it('the reversal hint outweighs the waiting: the markup is the same', () => {
    const extra = { canUndo: false, canRedo: false, undoHint: 'На схеме', redoHint: 'На схеме' };

    render(bar(extra));
    const base = markup();

    cleanup();
    render(bar({ ...extra, isHistoryHeld: true }));
    expect(markup()).toBe(base);
  });
});
