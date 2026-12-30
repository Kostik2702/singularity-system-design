import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initI18n, setLanguage } from '@/i18n';
import { ErrorPanel, ScreenBoundary } from './screen-boundary';

let isBroken = true;

function Screen() {
  if (isBroken) {
    throw new Error('boom');
  }

  return <p>screen ok</p>;
}

function stayOnScreen() {}

function ignoreRetry() {}

beforeEach(() => {
  initI18n('en');
  isBroken = true;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('ScreenBoundary', () => {
  it('shows the error message instead of the screen and keeps the rest alive', () => {
    render(
      <>
        <p>outside</p>
        <ScreenBoundary onBack={stayOnScreen}>
          <Screen />
        </ScreenBoundary>
      </>,
    );
    expect(screen.getByRole('alert').textContent).toContain('Something went wrong');
    expect(screen.getByText('Try again')).toBeTruthy();
    expect(screen.getByText('outside')).toBeTruthy();
    expect(screen.queryByText('screen ok')).toBeNull();
  });

  it('says the screen failed to open, and where to go back to', () => {
    render(
      <ScreenBoundary onBack={stayOnScreen}>
        <Screen />
      </ScreenBoundary>,
    );
    expect(screen.getByRole('alert').textContent).toContain(
      'This screen failed to open. Try again or go back to the project list.',
    );
  });

  it('Try again renders the screen again', async () => {
    render(
      <ScreenBoundary onBack={stayOnScreen}>
        <Screen />
      </ScreenBoundary>,
    );
    isBroken = false;
    await userEvent.click(screen.getByText('Try again'));
    expect(screen.getByText('screen ok')).toBeTruthy();
  });

  it('Try again on a still broken screen shows the message again', async () => {
    render(
      <ScreenBoundary onBack={stayOnScreen}>
        <Screen />
      </ScreenBoundary>,
    );
    await userEvent.click(screen.getByText('Try again'));
    expect(screen.getByRole('alert')).toBeTruthy();
  });

  it('the back button calls onBack', async () => {
    const onBack = vi.fn();

    render(
      <ScreenBoundary onBack={onBack}>
        <Screen />
      </ScreenBoundary>,
    );
    await userEvent.click(screen.getByText('Back to projects'));
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});

describe('ErrorPanel for a failed start', () => {
  it('says the app did not start, and not that a screen did not open', () => {
    render(<ErrorPanel onRetry={ignoreRetry} />);
    const text = screen.getByRole('alert').textContent ?? '';

    expect(text).toContain('The app failed to start.');
    expect(text).not.toMatch(/screen|project list/i);
    expect(screen.queryByText('Back to projects')).toBeNull();
  });

  it.each([
    ['ru', 'Не удалось запустить приложение'],
    ['uk', 'Не вдалося запустити застосунок'],
  ] as const)('is told in %s', async (language, text) => {
    await setLanguage(language);

    try {
      render(<ErrorPanel onRetry={ignoreRetry} />);
      expect(screen.getByRole('alert').textContent).toContain(text);
    } finally {
      await setLanguage('en');
    }
  });
});
