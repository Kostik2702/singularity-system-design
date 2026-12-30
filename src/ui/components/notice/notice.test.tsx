import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NoticeTone, NoticeView } from '@/common/types/ui/components/notice';
import { Notice } from './notice';

afterEach(cleanup);

const tones: NoticeTone[] = ['danger', 'warning', 'info', 'neutral'];

describe('Notice bar', () => {
  it('danger: role=alert, the other tones role=status', () => {
    for (const tone of tones) {
      const { unmount } = render(
        <Notice view="bar" tone={tone}>
          msg
        </Notice>,
      );

      expect(screen.getByRole(tone === 'danger' ? 'alert' : 'status').textContent).toContain('msg');
      expect(screen.queryByRole(tone === 'danger' ? 'status' : 'alert')).toBeNull();
      unmount();
    }
  });

  it('danger with showIcon=false: outside the mode only the text span, the error icon is hidden', () => {
    render(
      <Notice view="bar" tone="danger" hasIcon={false}>
        msg
      </Notice>,
    );
    const bar = screen.getByRole('alert');

    expect(bar.className).toBe(
      'flex items-center gap-2 border-b border-danger bg-panel px-3 py-1.5 text-body [overflow-wrap:anywhere] text-danger forced-colors:border-l-6',
    );
    const [mark, text, ...rest] = [...bar.children];

    expect(mark?.getAttribute('data-icon')).toBe('info');
    expect(mark?.getAttribute('class')?.split(' ')).toEqual(
      expect.arrayContaining(['hidden', 'rotate-180', 'forced-colors:block']),
    );
    expect(mark?.getAttribute('aria-hidden')).toBe('true');
    expect(text?.tagName).toBe('SPAN');
    expect(rest).toHaveLength(0);
  });

  it.each([
    ['without actions', undefined],
    ['with actions', <button type="button">Retry</button>],
  ])('a long word wraps without className, %s', (_, actions) => {
    render(
      <Notice view="bar" tone="warning" actions={actions}>
        /home/user/payments.contracts.bak.json
      </Notice>,
    );
    expect(screen.getByRole('status').classList).toContain('[overflow-wrap:anywhere]');
  });

  it.each<NoticeView>(['bar', 'inline', 'panel'])(
    '%s: the icon by tone, and turning it off',
    (view) => {
      const expected: Record<NoticeTone, string | null> = {
        danger: 'warning',
        warning: 'warning',
        info: 'info',
        neutral: null,
      };

      for (const tone of tones) {
        const { container, unmount } = render(
          <Notice view={view} tone={tone}>
            m
          </Notice>,
        );
        const icon = container.querySelector('[data-icon]');

        expect(icon?.getAttribute('data-icon') ?? null, `${view}/${tone}`).toBe(expected[tone]);
        unmount();
        const off = render(
          <Notice view={view} tone={tone} hasIcon={false}>
            m
          </Notice>,
        );
        // The red bar keeps a mark that shows only in forced colours
        const left = view === 'bar' && tone === 'danger' ? 'svg:not(.hidden)' : 'svg';

        expect(off.container.querySelector(left), `${view}/${tone} off`).toBeNull();
        off.unmount();
      }
    },
  );

  it('danger in high contrast mode: the triangle gives way to a circle with "!"', () => {
    render(
      <Notice view="bar" tone="danger">
        m
      </Notice>,
    );
    const [triangle, mark] = screen.getByRole('alert').querySelectorAll('svg');

    expect(triangle?.getAttribute('data-icon')).toBe('warning');
    expect(triangle?.classList).toContain('forced-colors:hidden');
    expect(mark?.getAttribute('data-icon')).toBe('info');
    expect(mark?.classList).toContain('forced-colors:block');
  });

  it.each(['warning', 'info', 'neutral'] as const)(
    '%s: neither a second icon nor a stripe',
    (tone) => {
      render(
        <Notice view="bar" tone={tone}>
          m
        </Notice>,
      );
      const bar = screen.getByRole('status');

      expect(bar.outerHTML).not.toContain('forced-colors');
    },
  );

  it('warning and info in a bar get an icon, neutral does not', () => {
    const { rerender } = render(
      <Notice view="bar" tone="warning">
        m
      </Notice>,
    );

    expect(screen.getByRole('status').querySelector('[data-icon="warning"]')).not.toBeNull();
    rerender(
      <Notice view="bar" tone="info">
        m
      </Notice>,
    );
    expect(screen.getByRole('status').querySelector('[data-icon="info"]')).not.toBeNull();
    rerender(
      <Notice view="bar" tone="neutral">
        m
      </Notice>,
    );
    expect(screen.getByRole('status').querySelector('svg')).toBeNull();
  });

  it('there is a close button only with onDismiss, and it calls it', async () => {
    const onDismiss = vi.fn();
    const { rerender } = render(
      <Notice view="bar" tone="danger">
        m
      </Notice>,
    );

    expect(screen.queryByRole('button')).toBeNull();
    rerender(
      <Notice view="bar" tone="danger" onDismiss={onDismiss} dismissLabel="Close">
        m
      </Notice>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});

describe('Notice inline and panel', () => {
  it.each<NoticeView>(['inline', 'panel'])('%s: no tone sets a role', (view) => {
    for (const tone of tones) {
      const { container, unmount } = render(
        <Notice view={view} tone={tone}>
          m
        </Notice>,
      );

      expect(container.querySelector('[role]')).toBeNull();
      unmount();
    }
  });

  it('inline info: accent 8 % background, info icon; neutral has no icon', () => {
    const { container, rerender } = render(
      <Notice view="inline" tone="info">
        m
      </Notice>,
    );

    expect((container.firstElementChild as HTMLElement).className).toContain('bg-accent/8');
    expect(container.querySelector('[data-icon="info"]')).not.toBeNull();
    rerender(
      <Notice view="inline" tone="neutral">
        m
      </Notice>,
    );
    expect(container.querySelector('svg')).toBeNull();
  });

  it("panel: the caller's heading keeps its level and tabIndex, the actions slot is visible", () => {
    render(
      <Notice
        view="panel"
        tone="warning"
        title={<h3 tabIndex={-1}>Title</h3>}
        actions={<button type="button">Retry</button>}
      >
        Body
      </Notice>,
    );
    const heading = screen.getByRole('heading', { level: 3, name: 'Title' });

    expect(heading.getAttribute('tabindex')).toBe('-1');
    expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
    expect(screen.getByText('Body')).toBeTruthy();
  });

  it('a panel without title and actions draws no empty wrappers', () => {
    const { container } = render(<Notice view="panel">Body</Notice>);

    expect(container.querySelectorAll('div')).toHaveLength(3);
  });
});
