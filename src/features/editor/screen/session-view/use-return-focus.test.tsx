import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { useReturnFocus } from './use-return-focus';

afterEach(cleanup);

/** The way into the contracts view as the hook finds it in the document. */
function Entry({ returns }: { returns: number }) {
  useReturnFocus(returns);

  return (
    <button type="button" data-testid="contracts-entry">
      contracts
    </button>
  );
}

function entry(): HTMLElement {
  return screen.getByTestId('contracts-entry');
}

describe('useReturnFocus: the focus of the way into the contracts view', () => {
  it('leaves the focus alone on a sheet nobody has come back to', () => {
    render(<Entry returns={0} />);
    expect(document.activeElement).not.toBe(entry());
  });

  it('gives it the focus back from the contracts view', () => {
    const { rerender } = render(<Entry returns={0} />);

    rerender(<Entry returns={1} />);
    expect(document.activeElement).toBe(entry());
  });
});
