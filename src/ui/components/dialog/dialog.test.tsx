import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { Button } from '@/ui/components/button';
import { Select } from '@/ui/components/select';
import { Dialog, DialogClose } from './dialog';

afterEach(cleanup);

// jsdom не знает этих API, а Radix Select их вызывает.
beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.hasPointerCapture = vi.fn(() => false);
  Element.prototype.setPointerCapture = vi.fn();
  Element.prototype.releasePointerCapture = vi.fn();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});

function Example({ onOpenChange }: { onOpenChange?: (open: boolean) => void }) {
  return (
    <>
      <Button>Outside</Button>
      <Dialog
        onOpenChange={onOpenChange}
        trigger={<Button>Open</Button>}
        title="Delete sheet"
        description="This cannot be undone."
        actions={
          <>
            <DialogClose asChild>
              <Button variant="quiet">Cancel</Button>
            </DialogClose>
            <Button variant="primary">Delete</Button>
          </>
        }
      >
        <p>Body text</p>
      </Dialog>
    </>
  );
}

describe('Dialog', () => {
  it('закрыт, пока не нажата кнопка; потом показывает заголовок, тело и кнопки', async () => {
    render(<Example />);
    expect(screen.queryByRole('dialog')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Open' }));
    const dialog = screen.getByRole('dialog', { name: 'Delete sheet' });

    expect(dialog.getAttribute('aria-describedby')).toBeTruthy();
    expect(screen.getByText('Body text')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Delete' })).toBeTruthy();
  });

  it('закрывается по Esc и возвращает фокус на открывшую кнопку', async () => {
    const onOpenChange = vi.fn();

    render(<Example onOpenChange={onOpenChange} />);
    const opener = screen.getByRole('button', { name: 'Open' });

    await userEvent.click(opener);
    expect(screen.getByRole('dialog')).toBeTruthy();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
    await waitFor(() => expect(document.activeElement).toBe(opener));
  });

  it('закрывающая кнопка закрывает окно и возвращает фокус', async () => {
    render(<Example />);
    const opener = screen.getByRole('button', { name: 'Open' });

    await userEvent.click(opener);
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(opener));
  });

  it('Tab и Shift+Tab не выходят из окна, внешние кнопки скрыты', async () => {
    render(
      <>
        <Button>Before</Button>
        <Dialog
          trigger={<Button>Open</Button>}
          title="Form"
          actions={
            <>
              <DialogClose asChild>
                <Button variant="quiet">Cancel</Button>
              </DialogClose>
              <Button variant="primary">Save</Button>
            </>
          }
        >
          <input aria-label="Name" />
        </Dialog>
        <Button>After</Button>
      </>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Open' }));
    const dialog = screen.getByRole('dialog');

    expect(screen.queryByRole('button', { name: 'Before' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'After' })).toBeNull();

    for (let i = 0; i < 7; i++) {
      await userEvent.tab();
      expect(dialog.contains(document.activeElement), `Tab ${i}`).toBe(true);
    }

    for (let i = 0; i < 7; i++) {
      await userEvent.tab({ shift: true });
      expect(dialog.contains(document.activeElement), `Shift+Tab ${i}`).toBe(true);
    }
  });

  it('без описания рендерится без предупреждений', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});

    render(<Dialog defaultOpen title="Only title" />);
    expect(
      screen.getByRole('dialog', { name: 'Only title' }).hasAttribute('aria-describedby'),
    ).toBe(false);
    expect(warn).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
    warn.mockRestore();
    error.mockRestore();
  });

  it('inline-окно не держит фокус: Tab с последней кнопки уходит наружу, Shift+Tab с первой тоже', async () => {
    render(
      <>
        <Button>Before</Button>
        <Dialog
          isInline
          open
          title="Static"
          description="Shown in place."
          actions={
            <>
              <Button variant="quiet">Cancel</Button>
              <Button variant="primary">Delete</Button>
            </>
          }
        />
        <Button>After</Button>
      </>,
    );
    const dialog = screen.getByRole('dialog', { name: 'Static' });

    expect(dialog.hasAttribute('aria-describedby')).toBe(true);
    expect(document.querySelector('[data-radix-focus-guard]')).toBeNull();

    await userEvent.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Before' }));
    await userEvent.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' }));
    await userEvent.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Delete' }));
    await userEvent.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'After' }));
    expect(dialog.contains(document.activeElement)).toBe(false);

    await userEvent.tab({ shift: true });
    await userEvent.tab({ shift: true });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' }));
    await userEvent.tab({ shift: true });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Before' }));
  });

  it('inline-окно скрыто при open=false', () => {
    render(<Dialog isInline open={false} title="Hidden" />);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('inline-окно не закрывается по Esc, если значение управляется снаружи', async () => {
    render(<Dialog isInline open title="Static" />);
    await userEvent.keyboard('{Escape}');
    expect(screen.getByRole('dialog', { name: 'Static' })).toBeTruthy();
  });
});

function Controlled({ onOpened }: { onOpened?: () => void }) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button
        onClick={() => {
          setOpen(true);
          onOpened?.();
        }}
      >
        Settings
      </Button>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title="Settings"
        actions={
          <DialogClose asChild>
            <Button variant="primary">Done</Button>
          </DialogClose>
        }
      />
    </>
  );
}

describe('Dialog без trigger: возврат фокуса', () => {
  it('Esc возвращает фокус на кнопку, открывшую окно', async () => {
    render(<Controlled />);
    const opener = screen.getByRole('button', { name: 'Settings' });

    await userEvent.click(opener);
    expect(screen.getByRole('dialog')).toBeTruthy();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(opener));
  });

  it('кнопка действия возвращает фокус на кнопку, открывшую окно', async () => {
    render(<Controlled />);
    const opener = screen.getByRole('button', { name: 'Settings' });

    await userEvent.click(opener);
    await userEvent.click(screen.getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(opener));
  });

  it('если элемент удалён из документа к закрытию — без ошибок', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const opener = document.createElement('button');

    document.body.append(opener);
    opener.focus();
    const { rerender } = render(<Dialog open title="Settings" />);

    expect(screen.getByRole('dialog')).toBeTruthy();
    opener.remove();
    rerender(<Dialog open={false} title="Settings" />);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.contains(opener)).toBe(false);
    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
  });
});

// Как в панели свойств: выбор пункта списка открывает окно «Изменить/Отмена» (SSD-267).
function FromSelect() {
  const [pending, setPending] = useState<string | null>(null);

  return (
    <>
      <Select
        label="Type"
        value="a"
        options={[
          { value: 'a', label: 'Alpha' },
          { value: 'b', label: 'Beta' },
        ]}
        onValueChange={setPending}
      />
      <Dialog
        open={pending !== null}
        onOpenChange={(next) => {
          if (!next) {
            setPending(null);
          }
        }}
        title="Change type"
        actions={
          <>
            <DialogClose asChild>
              <Button variant="quiet">Cancel</Button>
            </DialogClose>
            <Button variant="danger" onClick={() => setPending(null)}>
              Change
            </Button>
          </>
        }
      />
    </>
  );
}

describe('Dialog, открытый из пункта Select: возврат фокуса', () => {
  const closers: [string, () => Promise<unknown>][] = [
    ['Отмена', () => userEvent.click(screen.getByRole('button', { name: 'Cancel' }))],
    ['Esc', () => userEvent.keyboard('{Escape}')],
    ['подтверждение', () => userEvent.click(screen.getByRole('button', { name: 'Change' }))],
  ];

  it.each(closers)('%s: фокус на триггере списка, не на body', async (_name, close) => {
    render(<FromSelect />);
    const trigger = screen.getByRole('combobox', { name: 'Type' });

    await userEvent.click(trigger);
    const option = screen.getByRole('option', { name: 'Beta' });

    await userEvent.click(option);
    await waitFor(() => expect(screen.getByRole('dialog')).toBeTruthy());
    await close();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(option.isConnected).toBe(false);
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });
});

describe('Dialog size', () => {
  const inlineProps = { isInline: true, open: true, title: 'T' } as const;

  it('по умолчанию окно прежней ширины 384px (w-96)', () => {
    render(<Dialog {...inlineProps} />);
    const className = screen.getByRole('dialog').className;

    expect(className).toContain('w-96');
    expect(className).not.toContain('w-150');
  });

  it('size="lg" даёт 600px (w-150) и сохраняет max-w-full', () => {
    render(<Dialog {...inlineProps} size="lg" />);
    const className = screen.getByRole('dialog').className;

    expect(className).toContain('w-150');
    expect(className).toContain('max-w-full');
    expect(className).not.toContain('w-96');
  });

  it('size="lg" действует и у окна в портале', async () => {
    render(<Dialog defaultOpen title="T" size="lg" />);
    expect(screen.getByRole('dialog').className).toContain('w-150');
  });
});

describe('Dialog data-testid', () => {
  it('в портале маркер стоит на самой панели (role=dialog)', () => {
    render(<Dialog defaultOpen title="T" data-testid="panel" />);
    expect(screen.getByTestId('panel')).toBe(screen.getByRole('dialog'));
  });

  it('у inline-окна маркер тоже на панели', () => {
    render(<Dialog isInline open title="T" data-testid="panel" />);
    expect(screen.getByTestId('panel')).toBe(screen.getByRole('dialog'));
  });

  it('без пропа на панели нет data-testid', () => {
    render(<Dialog defaultOpen title="T" />);
    expect(screen.getByRole('dialog').hasAttribute('data-testid')).toBe(false);
  });
});

describe('Dialog: длинное слово и высокое окно', () => {
  const panels: [string, boolean][] = [
    ['в портале', false],
    ['inline', true],
  ];

  it.each(panels)('%s: панель переносит слово, которое не помещается', (_name, inline) => {
    render(<Dialog isInline={inline} open title="T" />);
    const className = screen.getByRole('dialog').className.split(' ');

    expect(className).toContain('break-words');
    // Обычные слова не рвутся
    expect(className).not.toContain('break-all');
    expect(className).not.toContain('wrap-anywhere');
  });

  it.each(panels)('%s: панель не выше экрана и прокручивается целиком', (_name, inline) => {
    render(<Dialog isInline={inline} open title="T" />);
    const className = screen.getByRole('dialog').className.split(' ');

    expect(className).toContain('max-h-full');
    expect(className).toContain('overflow-y-auto');
    // Колонка не сжимает содержимое, когда окно упирается в высоту экрана
    expect(className).toContain('*:shrink-0');
  });
});

describe('Dialog: прокручивается только тело', () => {
  const props = {
    open: true,
    title: 'T',
    description: 'D',
    actions: <button type="button">OK</button>,
  } as const;
  const classes = (element: Element) => element.className.split(' ');

  it.each([false, true])('без признака тело лежит прямо в панели (inline=%s)', (inline) => {
    render(
      <Dialog {...props} isInline={inline}>
        <p>body</p>
      </Dialog>,
    );
    const panel = screen.getByRole('dialog');

    expect(screen.getByText('body').parentElement).toBe(panel);
    expect(classes(panel)).toContain('max-h-full');
    expect(classes(panel)).not.toContain('scroll-p-1');
  });

  it.each([false, true])('с признаком прокручивается обёртка тела (inline=%s)', (inline) => {
    render(
      <Dialog {...props} isInline={inline} isBodyScrollable>
        <p>body</p>
      </Dialog>,
    );
    const panel = screen.getByRole('dialog');
    const body = screen.getByText('body').parentElement!;

    expect(body.parentElement).toBe(panel);
    expect(classes(body)).toEqual(
      expect.arrayContaining(['overflow-y-auto', 'shrink!', 'min-h-20', '-m-1', 'p-1']),
    );
    // Заголовок, пояснение и кнопки остаются вне прокрутки, низкое окно прокручивается целиком
    expect(body.contains(screen.getByText('T'))).toBe(false);
    expect(body.contains(screen.getByText('D'))).toBe(false);
    expect(body.contains(screen.getByRole('button', { name: 'OK' }))).toBe(false);
    expect(classes(panel)).toContain('overflow-y-auto');
    expect(classes(panel)).not.toContain('max-h-full');
    // Рамка фокуса не срезается и тогда, когда прокручивается всё окно
    expect(classes(panel)).toContain('scroll-p-1');
  });

  it('с признаком без тела пустой обёртки нет', () => {
    render(<Dialog isInline open title="T" isBodyScrollable />);
    expect(screen.getByRole('dialog').querySelector('div')).toBeNull();
  });
});
