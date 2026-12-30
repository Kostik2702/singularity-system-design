import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { focusRing } from '@/ui/components/styles';
import { Textarea } from './textarea';

afterEach(cleanup);

describe('Textarea', () => {
  it('the label is tied to the field: searching by label finds a real textarea', () => {
    render(<Textarea label="Name" />);
    const field = screen.getByLabelText('Name');

    expect(field.tagName).toBe('TEXTAREA');
    const label = screen.getByText('Name');

    expect(label.tagName).toBe('LABEL');
    expect(label.getAttribute('for')).toBe(field.id);
  });

  it('two fields get different ids, an explicit id is respected', () => {
    render(
      <>
        <Textarea label="A" />
        <Textarea label="B" />
        <Textarea label="C" id="custom" />
      </>,
    );
    expect(screen.getByLabelText('A').id).not.toBe(screen.getByLabelText('B').id);
    expect(screen.getByLabelText('C').id).toBe('custom');
  });

  it('Tab moves focus; a disabled field is skipped', async () => {
    render(
      <>
        <Textarea label="Off" disabled />
        <Textarea label="On" />
      </>,
    );
    await userEvent.tab();
    expect(document.activeElement).toBe(screen.getByLabelText('On'));
  });

  it('clicking the label moves focus to the field', async () => {
    render(<Textarea label="Name" />);
    await userEvent.click(screen.getByText('Name'));
    expect(document.activeElement).toBe(screen.getByLabelText('Name'));
  });

  it('forwards the ref, onChange and attributes; accepts typing', async () => {
    const ref = createRef<HTMLTextAreaElement>();
    const onChange = vi.fn();

    render(
      <Textarea ref={ref} label="Name" data-testid="f" aria-describedby="h" onChange={onChange} />,
    );
    const field = screen.getByTestId('f');

    expect(ref.current).toBe(field);
    expect(field.getAttribute('aria-describedby')).toBe('h');
    await userEvent.type(field, 'ab');
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it('a disabled field does not accept typing', async () => {
    const onChange = vi.fn();

    render(<Textarea label="Name" disabled onChange={onChange} />);
    await userEvent.type(screen.getByLabelText('Name'), 'ab');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('field height 32 (control-md): jsdom does no layout, so the size is pinned by the token name', () => {
    render(<Textarea label="Name" />);
    expect(screen.getByLabelText('Name').className).toContain('control-md');
  });

  it('a field focused by keyboard is :focus-visible and has the shared focusRing', async () => {
    render(<Textarea label="Name" />);
    await userEvent.tab();
    const element = screen.getByLabelText('Name');

    expect(document.activeElement).toBe(element);
    expect(element.matches(':focus-visible')).toBe(true);

    for (const token of focusRing.split(' ')) {
      expect(element.classList.contains(token), token).toBe(true);
    }
  });

  it('hideLabel keeps the label as the accessible name but removes it from the screen', () => {
    render(<Textarea label="Name" isLabelHidden />);
    expect(screen.getByLabelText('Name').tagName).toBe('TEXTAREA');
    expect(screen.getByText('Name').className).toBe('sr-only');
  });

  it('autoGrow: a copy of the text for height is in an attribute, line breaks are normalized', () => {
    const value = 'a\r\nb\rc\n';

    render(<Textarea label="Name" shouldAutoGrow value={value} readOnly />);
    const field = screen.getByLabelText('Name');

    expect(field.parentElement!.dataset['copy']).toBe('a\nb\nc\n');
    expect(field.parentElement!.textContent).toBe(field.textContent);
    expect(field.className).toContain('resize-none');
    expect(field.className).not.toContain('resize-y');
    expect(field.getAttribute('rows')).toBe('1');
    // `jsdom` does no layout: the out-of-flow field and `contain` (typing latency) are held by classes
    expect(field.classList.contains('absolute')).toBe(true);
    expect(field.parentElement!.classList.contains('[contain:layout]')).toBe(true);
  });

  it('without autoGrow the resize handle and three rows are there, there is no copy', () => {
    render(<Textarea label="Name" />);
    const field = screen.getByLabelText('Name');

    expect(field.className).toContain('resize-y');
    expect(field.getAttribute('rows')).toBe('3');
    expect(field.parentElement!.hasAttribute('data-copy')).toBe(false);
  });
});
