import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CodeBlock } from './code-block';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('CodeBlock', () => {
  it('pre с текстом примера, подпись и метка в figcaption', () => {
    render(<CodeBlock caption="Body" label="json" code={'{\n  "a": 1\n}'} />);
    const pre = document.querySelector('pre');
    expect(pre?.textContent).toBe('{\n  "a": 1\n}');
    const caption = document.querySelector('figcaption');
    expect(caption?.textContent).toContain('Body');
    expect(caption?.textContent).toContain('json');
  });

  it('pre в порядке табуляции и с ограничением высоты', () => {
    render(<CodeBlock caption="Body" code="x" codeLabel="Body code" />);
    const pre = screen.getByLabelText('Body code');
    expect(pre.tagName).toBe('PRE');
    expect(pre.tabIndex).toBe(0);
    expect(pre.className).toContain('max-h-65');
    expect(pre.className).toContain('overflow-auto');
  });

  it('кнопка копирования отдаёт текст обработчику', async () => {
    const onCopy = vi.fn();
    render(<CodeBlock caption="Body" code="payload" copyLabel="Copy" onCopy={onCopy} />);
    await userEvent.click(screen.getByRole('button', { name: 'Copy' }));
    expect(onCopy).toHaveBeenCalledWith('payload');
  });

  it('без обработчика копирует в буфер обмена, отказ буфера не падает', async () => {
    const writeText = vi.fn().mockRejectedValue(new Error('denied'));
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    render(<CodeBlock caption="Body" code="payload" copyLabel="Copy" />);
    await userEvent.click(screen.getByRole('button', { name: 'Copy' }));
    expect(writeText).toHaveBeenCalledWith('payload');
    vi.unstubAllGlobals();
  });

  it('без copyLabel кнопки нет, без label метки нет', () => {
    render(<CodeBlock caption="Body" code="x" />);
    expect(screen.queryByRole('button')).toBeNull();
    expect(document.querySelector('figcaption')?.querySelectorAll('span').length).toBe(2);
  });
});
