import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { useKeptFocus } from './use-kept-focus';

afterEach(cleanup);

function Column({ sessionKey, isTargetBusy }: { sessionKey: number; isTargetBusy?: boolean }) {
  const { keepTarget, dropTarget } = useKeptFocus(sessionKey);

  return (
    <div onBlurCapture={keepTarget} onFocusCapture={dropTarget}>
      <input aria-label="field" />
      <button type="button" disabled={isTargetBusy}>
        next
      </button>
    </div>
  );
}

function field() {
  return screen.getByRole('textbox', { name: 'field' });
}

function next() {
  return screen.getByRole('button', { name: 'next' });
}

/** The field loses the focus on the way to the button, which has not got it yet. */
function headForNext() {
  fireEvent.focusOut(field(), { relatedTarget: next() });
}

describe('the focus kept by the column over a change of the schema', () => {
  it('goes where it was heading when the schema changed', () => {
    const view = render(<Column sessionKey={1} />);

    headForNext();
    view.rerender(<Column sessionKey={2} />);

    expect(document.activeElement).toBe(next());
  });

  it('is not tried again at the next change when its target could not take it', () => {
    const view = render(<Column sessionKey={1} />);

    headForNext();
    view.rerender(<Column sessionKey={2} isTargetBusy />);
    view.rerender(<Column sessionKey={3} />);

    expect(document.activeElement).toBe(document.body);
  });

  it('is forgotten once it has arrived, even when it is lost without a blur', () => {
    const view = render(<Column sessionKey={1} />);
    const target = next();
    const column = target.parentElement;

    headForNext();
    target.focus();
    // Taken out and put back, as a moved node is: the focus goes without an event
    target.remove();
    column?.append(target);
    view.rerender(<Column sessionKey={2} />);

    expect(document.activeElement).toBe(document.body);
  });
});
