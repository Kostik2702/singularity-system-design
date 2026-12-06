import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { UnsavedWork } from '../features/app-context';
import { initI18n } from '../i18n';
import { createCloseGuard } from './close-guard';
import { CloseGuardDialog } from './close-guard-dialog';

beforeAll(() => initI18n('en'));
afterEach(cleanup);

function failingWork(): UnsavedWork {
  return {
    hasUnsavedChanges: () => true,
    lastError: () => new Error('disk full'),
    flush: async () => {},
    save: async () => {},
  };
}

describe('CloseGuardDialog', () => {
  it('shows nothing until a question is open', () => {
    const guard = createCloseGuard({ getWork: () => null, getAutosave: () => false });
    render(<CloseGuardDialog guard={guard} />);
    expect(screen.queryByTestId('close-guard-dialog')).toBeNull();
  });

  it('shows the error of a failed save inside the window and keeps the buttons', async () => {
    const guard = createCloseGuard({ getWork: failingWork, getAutosave: () => false });
    render(<CloseGuardDialog guard={guard} />);
    const request = { preventDefault: vi.fn() };
    void guard.onCloseRequest(request);
    await screen.findByTestId('close-guard-dialog');
    expect(screen.queryByRole('alert')).toBeNull();
    await userEvent.click(screen.getByTestId('close-guard-save'));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('disk full');
    expect(screen.getByRole('dialog').contains(alert)).toBe(true);
    await userEvent.click(screen.getByTestId('close-guard-cancel'));
    await vi.waitFor(() => expect(request.preventDefault).toHaveBeenCalled());
  });

  it('Esc is the same as "Cancel"', async () => {
    const guard = createCloseGuard({ getWork: failingWork, getAutosave: () => false });
    render(<CloseGuardDialog guard={guard} />);
    const request = { preventDefault: vi.fn() };
    void guard.onCloseRequest(request);
    await screen.findByTestId('close-guard-dialog');
    await userEvent.keyboard('{Escape}');
    await vi.waitFor(() => expect(request.preventDefault).toHaveBeenCalled());
  });

  it('the marker holds the description text while the question is open', async () => {
    const guard = createCloseGuard({ getWork: failingWork, getAutosave: () => false });
    render(<CloseGuardDialog guard={guard} />);
    void guard.onCloseRequest({ preventDefault: () => {} });
    const marker = await screen.findByTestId('close-guard-dialog');
    expect(marker.textContent).toBe('You have unsaved changes in the open diagram.');
    expect(screen.getByRole('dialog').getAttribute('aria-describedby')).toBe(
      marker.parentElement?.id,
    );
  });

  it.each([
    ['close-guard-save', { saved: 1, prevented: 0 }],
    ['close-guard-discard', { saved: 0, prevented: 0 }],
    ['close-guard-cancel', { saved: 0, prevented: 1 }],
  ] as const)('the button %s decides the fate of the window: %o', async (testId, expected) => {
    let dirty = true;
    let saves = 0;
    const work: UnsavedWork = {
      hasUnsavedChanges: () => dirty,
      lastError: () => null,
      flush: async () => {},
      save: async () => {
        saves += 1;
        dirty = false;
      },
    };
    const guard = createCloseGuard({ getWork: () => work, getAutosave: () => false });
    render(<CloseGuardDialog guard={guard} />);
    const request = { preventDefault: vi.fn() };
    const settled = guard.onCloseRequest(request);
    await screen.findByTestId('close-guard-dialog');
    await userEvent.click(screen.getByTestId(testId));
    await settled;
    expect({ saved: saves, prevented: request.preventDefault.mock.calls.length }).toEqual(expected);
    expect(screen.queryByTestId('close-guard-dialog')).toBeNull();
  });

  it('while the write runs: the buttons are disabled, the save button says "Saving…", stray answers change nothing', async () => {
    let dirty = true;
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const work: UnsavedWork = {
      hasUnsavedChanges: () => dirty,
      lastError: () => null,
      flush: async () => {},
      save: async () => {
        await gate;
        dirty = false;
      },
    };
    const guard = createCloseGuard({ getWork: () => work, getAutosave: () => false });
    render(<CloseGuardDialog guard={guard} />);
    const request = { preventDefault: vi.fn() };
    const settled = guard.onCloseRequest(request);
    await screen.findByTestId('close-guard-dialog');
    expect(screen.getByTestId('close-guard-save').textContent).toBe('Save');
    await userEvent.click(screen.getByTestId('close-guard-save'));
    await vi.waitFor(() =>
      expect(screen.getByTestId('close-guard-save').textContent).toBe('Saving…'),
    );
    for (const id of ['close-guard-save', 'close-guard-discard', 'close-guard-cancel']) {
      expect((screen.getByTestId(id) as HTMLButtonElement).disabled).toBe(true);
    }
    await userEvent.keyboard('{Escape}');
    expect(guard.getState()).toMatchObject({ open: true, busy: true });
    expect(request.preventDefault).not.toHaveBeenCalled();
    release();
    await settled;
    expect(request.preventDefault).not.toHaveBeenCalled();
    expect(screen.queryByTestId('close-guard-dialog')).toBeNull();
  });
});
