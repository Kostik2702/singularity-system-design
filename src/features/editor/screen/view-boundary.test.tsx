import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ViewBoundary } from './view-boundary';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function Throws({ error }: { error: unknown }): never {
  throw error;
}

describe('ViewBoundary', () => {
  it('draws the view while it works and never calls the handler', () => {
    const onError = vi.fn();

    render(
      <ViewBoundary onError={onError}>
        <p data-testid="view">fine</p>
      </ViewBoundary>,
    );
    expect(screen.getByTestId('view').textContent).toBe('fine');
    expect(onError).not.toHaveBeenCalled();
  });

  it('a view that fails to draw: nothing is drawn, the handler gets the error once', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const onError = vi.fn();
    const boom = new Error('boom');
    const { container } = render(
      <ViewBoundary onError={onError}>
        <Throws error={boom} />
      </ViewBoundary>,
    );

    expect(container.innerHTML).toBe('');
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith(boom);
  });
});
