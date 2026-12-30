import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CodeBlock } from './code-block';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('CodeBlock', () => {
  it('pre with the sample text, caption and label in figcaption', () => {
    render(<CodeBlock caption="Body" label="json" code={'{\n  "a": 1\n}'} />);
    const pre = document.querySelector('pre');

    expect(pre?.textContent).toBe('{\n  "a": 1\n}');
    const caption = document.querySelector('figcaption');

    expect(caption?.textContent).toContain('Body');
    expect(caption?.textContent).toContain('json');
  });

  it('pre is in the tab order and has a height limit', () => {
    render(<CodeBlock caption="Body" code="x" codeLabel="Body code" />);
    const pre = screen.getByRole('region', { name: 'Body code' });

    expect(pre.tagName).toBe('PRE');
    expect(pre.tabIndex).toBe(0);
    expect(pre.className).toContain('max-h-65');
    expect(pre.className).toContain('overflow-auto');
  });

  it('without codeLabel the pre gets no role=region or aria-label', () => {
    render(<CodeBlock caption="Body" code="x" />);
    expect(screen.queryByRole('region')).toBeNull();
    const pre = document.querySelector('pre');

    expect(pre?.hasAttribute('role')).toBe(false);
    expect(pre?.hasAttribute('aria-label')).toBe(false);
  });

  it('the copy button passes the text to the handler', async () => {
    const onCopy = vi.fn();

    render(<CodeBlock caption="Body" code="payload" copyLabel="Copy" onCopy={onCopy} />);
    await userEvent.click(screen.getByRole('button', { name: 'Copy' }));
    expect(onCopy).toHaveBeenCalledWith('payload');
  });

  it('without a handler copies to the clipboard, a clipboard refusal does not crash', async () => {
    const writeText = vi.fn().mockRejectedValue(new Error('denied'));

    vi.stubGlobal('navigator', { clipboard: { writeText } });
    render(<CodeBlock caption="Body" code="payload" copyLabel="Copy" />);
    await userEvent.click(screen.getByRole('button', { name: 'Copy' }));
    expect(writeText).toHaveBeenCalledWith('payload');
    vi.unstubAllGlobals();
  });

  it('no button without copyLabel, no label without label', () => {
    render(<CodeBlock caption="Body" code="x" />);
    expect(screen.queryByRole('button')).toBeNull();
    expect(document.querySelector('figcaption')?.querySelectorAll('span').length).toBe(2);
  });

  describe('copy feedback', () => {
    const labels = { copyLabel: 'Copy', copiedLabel: 'Copied', copyFailedLabel: "Couldn't copy" };
    const press = async () => {
      await act(async () => {
        screen.getByRole('button').click();
      });
    };

    it('success: "Copied" in the aria-live region, "Copy" again after 2 s', async () => {
      vi.useFakeTimers();
      vi.stubGlobal('navigator', {
        clipboard: { writeText: vi.fn().mockResolvedValue(undefined) },
      });
      render(<CodeBlock caption="Body" code="payload" {...labels} />);
      expect(screen.getByRole('button').textContent).toBe('Copy');
      await press();
      const button = screen.getByRole('button');

      expect(button.textContent).toBe('Copied');
      expect(button.closest('[aria-live="polite"]')).not.toBeNull();
      act(() => vi.advanceTimersByTime(1999));
      expect(screen.getByRole('button').textContent).toBe('Copied');
      act(() => vi.advanceTimersByTime(1));
      expect(screen.getByRole('button').textContent).toBe('Copy');
    });

    it('a clipboard refusal: "Couldn\'t copy", then "Copy" again', async () => {
      vi.useFakeTimers();
      vi.stubGlobal('navigator', {
        clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) },
      });
      render(<CodeBlock caption="Body" code="payload" {...labels} />);
      await press();
      expect(screen.getByRole('button').textContent).toBe("Couldn't copy");
      act(() => vi.advanceTimersByTime(2000));
      expect(screen.getByRole('button').textContent).toBe('Copy');
    });

    it('a second press restarts the countdown', async () => {
      vi.useFakeTimers();
      vi.stubGlobal('navigator', {
        clipboard: { writeText: vi.fn().mockResolvedValue(undefined) },
      });
      render(<CodeBlock caption="Body" code="payload" {...labels} />);
      await press();
      act(() => vi.advanceTimersByTime(1500));
      await press();
      act(() => vi.advanceTimersByTime(1500));
      expect(screen.getByRole('button').textContent).toBe('Copied');
      act(() => vi.advanceTimersByTime(500));
      expect(screen.getByRole('button').textContent).toBe('Copy');
    });

    it('unmounting before the timer ends and the clipboard answers: no timers left, no warnings', async () => {
      vi.useFakeTimers();
      const error = vi.spyOn(console, 'error').mockImplementation(() => {});
      let resolve: () => void = () => {};

      vi.stubGlobal('navigator', {
        clipboard: {
          writeText: () =>
            new Promise<void>((settle) => {
              resolve = settle;
            }),
        },
      });

      const view = render(<CodeBlock caption="Body" code="payload" {...labels} />);

      await press();
      view.unmount();
      await act(async () => resolve());
      expect(vi.getTimerCount()).toBe(0);

      vi.stubGlobal('navigator', {
        clipboard: { writeText: vi.fn().mockResolvedValue(undefined) },
      });
      const second = render(<CodeBlock caption="Body" code="payload" {...labels} />);

      await press();
      expect(vi.getTimerCount()).toBe(1);
      second.unmount();
      expect(vi.getTimerCount()).toBe(0);
      act(() => vi.advanceTimersByTime(5000));
      expect(error).not.toHaveBeenCalled();
    });

    it('copyName: the button name is set, equals the feedback text meanwhile and returns after the timer', async () => {
      vi.useFakeTimers();
      vi.stubGlobal('navigator', {
        clipboard: { writeText: vi.fn().mockResolvedValue(undefined) },
      });
      render(<CodeBlock caption="Body" code="payload" copyName="Copy: Body" {...labels} />);
      expect(screen.getByRole('button', { name: 'Copy: Body' }).textContent).toBe('Copy');
      await press();
      const button = screen.getByRole('button');

      expect(button.hasAttribute('aria-label')).toBe(false);
      expect(button.textContent).toBe('Copied');
      expect(screen.getByRole('button', { name: 'Copied' })).toBe(button);
      act(() => vi.advanceTimersByTime(2000));
      expect(screen.getByRole('button', { name: 'Copy: Body' }).textContent).toBe('Copy');
    });

    it('copyName: the name is removed on a clipboard refusal too', async () => {
      vi.useFakeTimers();
      vi.stubGlobal('navigator', {
        clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) },
      });
      render(<CodeBlock caption="Body" code="payload" copyName="Copy: Body" {...labels} />);
      await press();
      expect(screen.getByRole('button', { name: "Couldn't copy" })).toBeTruthy();
    });

    it('without copyName the button name stays its text', () => {
      render(<CodeBlock caption="Body" code="payload" {...labels} />);
      expect(screen.getByRole('button').hasAttribute('aria-label')).toBe(false);
      expect(screen.getByRole('button', { name: 'Copy' })).toBeTruthy();
    });

    it('without feedback labels the button stays "Copy", a refusal does not crash', async () => {
      vi.useFakeTimers();
      vi.stubGlobal('navigator', {
        clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) },
      });
      render(<CodeBlock caption="Body" code="payload" copyLabel="Copy" />);
      await press();
      expect(screen.getByRole('button').textContent).toBe('Copy');
      expect(vi.getTimerCount()).toBe(0);
    });

    it('own onCopy: no feedback', async () => {
      vi.useFakeTimers();
      const onCopy = vi.fn();

      render(<CodeBlock caption="Body" code="payload" onCopy={onCopy} {...labels} />);
      await press();
      expect(onCopy).toHaveBeenCalledWith('payload');
      expect(screen.getByRole('button').textContent).toBe('Copy');
    });
  });
});
