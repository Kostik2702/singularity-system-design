import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { initI18n } from '../../../../i18n';
import { LostSchemaBar, ProjectBars, WarningBar } from './index';

beforeAll(() => initI18n('en'));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function dismissNothing() {}

function Screen({ isBarShown }: { isBarShown: boolean }) {
  return (
    <>
      {isBarShown ? (
        <WarningBar actions={<button type="button">act</button>} onDismiss={dismissNothing}>
          text
        </WarningBar>
      ) : null}
      <div data-testid="schema-item" data-active="true">
        <button type="button">open row</button>
      </div>
    </>
  );
}

function button(name: string) {
  return screen.getByRole('button', { name });
}

describe('a bar that goes away without its cross', () => {
  it('hands the focus inside it to the row of the open schema', () => {
    vi.useFakeTimers();
    const view = render(<Screen isBarShown />);

    button('act').focus();

    view.rerender(<Screen isBarShown={false} />);
    vi.runAllTimers();

    expect(document.activeElement).toBe(button('open row'));
  });
});

describe('the order of the yellow bars', () => {
  it('puts the bar of the lost schema above what the screen adds', () => {
    render(
      <LostSchemaBar value={<p>lost schema</p>}>
        <ProjectBars>
          <p>notice of the screen</p>
        </ProjectBars>
      </LostSchemaBar>,
    );

    const bars = [...screen.getByTestId('warning-bars').children].map((bar) => bar.textContent);

    expect(bars).toEqual(['lost schema', 'notice of the screen']);
  });
});
