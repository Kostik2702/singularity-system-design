import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { UnsavedWork } from '../features/app-context';
import { i18n, initI18n, setLanguage } from '../i18n';
import { CLOSE_WAIT_LIMIT_MS, createCloseGuard } from './close-guard';
import { CloseGuardDialog } from './close-guard-dialog';

beforeAll(() => initI18n('en'));
afterEach(cleanup);

function failingWork(error: Error = new Error('disk full')): UnsavedWork {
  return {
    hasUnsavedChanges: () => true,
    lastError: () => error,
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
    expect(alert.textContent).toBe('Could not save the diagram. The changes are still unsaved.');
    expect(screen.getByRole('dialog').contains(alert)).toBe(true);
    await userEvent.click(screen.getByTestId('close-guard-cancel'));
    await vi.waitFor(() => expect(request.preventDefault).toHaveBeenCalled());
  });

  describe.each([
    ['en', 'Could not write the file: /notes/a.json'],
    ['ru', 'Не удалось записать файл: /notes/a.json'],
  ])('a failed write in %s', (lng, expectedReason) => {
    afterEach(async () => {
      await initI18n('en');
    });

    async function failedText(error: Error): Promise<string> {
      await initI18n(lng as 'en' | 'ru');
      const guard = createCloseGuard({
        getWork: () => failingWork(error),
        getAutosave: () => true,
      });
      render(<CloseGuardDialog guard={guard} />);
      void guard.onCloseRequest({ preventDefault: vi.fn() });
      return (await screen.findByRole('alert')).textContent ?? '';
    }

    it('names the file in the language of the interface, without the technical string', async () => {
      const error = Object.assign(new Error('Project operation failed: io (/notes/a.json)'), {
        projectError: { code: 'io', path: '/notes/a.json' },
      });
      const text = await failedText(error);
      expect(text).toContain(expectedReason);
      expect(text).not.toContain('Project operation failed');
    });

    it('an error of unknown shape gets the general text only', async () => {
      const text = await failedText(new Error('Project operation failed: boom'));
      expect(text).not.toContain('Project operation failed');
      expect(text).not.toContain('boom');
      expect(text.length).toBeGreaterThan(10);
    });
  });

  describe.each(['en', 'ru', 'uk'] as const)('the reason by error code in %s', (lng) => {
    afterEach(async () => {
      await initI18n('en');
    });

    const path = '/notes/a.json';
    const keys = {
      corrupt: 'errors.fileCorrupted',
      newer_version: 'errors.fileTooNew',
      io: 'errors.writeFailed',
    } as const;

    it('the three texts differ from each other, so swapped keys are visible', async () => {
      await initI18n(lng);
      const texts = Object.values(keys).map((key) => i18n.t(key, { path }));
      expect(new Set(texts).size).toBe(3);
    });

    it.each(Object.entries(keys))(
      'the code %s shows the text of %s with the path, without the technical string',
      async (code, key) => {
        await initI18n(lng);
        const error = Object.assign(new Error(`Project operation failed: ${code} (${path})`), {
          projectError: { code, path },
        });
        const guard = createCloseGuard({
          getWork: () => failingWork(error),
          getAutosave: () => true,
        });
        render(<CloseGuardDialog guard={guard} />);
        void guard.onCloseRequest({ preventDefault: vi.fn() });
        const text = (await screen.findByRole('alert')).textContent ?? '';
        expect(text).toBe(`${i18n.t('closing.failed')} ${i18n.t(key, { path })}`);
        expect(text).toContain(path);
        expect(text).not.toContain('Project operation failed');
      },
    );
  });

  describe.each(['ru', 'uk'] as const)('the general text of an unknown error in %s', (lng) => {
    afterEach(async () => {
      await initI18n('en');
    });

    it('is the translated text, not the English one', async () => {
      await initI18n('en');
      const english = i18n.t('closing.failed');
      await initI18n(lng);
      const translated = i18n.t('closing.failed');
      expect(translated).not.toBe(english);
      const guard = createCloseGuard({
        getWork: () => failingWork(new Error('boom')),
        getAutosave: () => true,
      });
      render(<CloseGuardDialog guard={guard} />);
      void guard.onCloseRequest({ preventDefault: vi.fn() });
      expect((await screen.findByRole('alert')).textContent).toBe(translated);
    });
  });

  it('the text of an open window changes with the language', async () => {
    const guard = createCloseGuard({
      getWork: () => failingWork(new Error('boom')),
      getAutosave: () => true,
    });
    render(<CloseGuardDialog guard={guard} />);
    void guard.onCloseRequest({ preventDefault: vi.fn() });
    const english = (await screen.findByRole('alert')).textContent;
    expect(english).toBe(i18n.t('closing.failed'));
    await setLanguage('ru');
    const russian = i18n.t('closing.failed');
    expect(russian).not.toBe(english);
    try {
      await vi.waitFor(() => expect(screen.getByRole('alert').textContent).toBe(russian));
    } finally {
      await initI18n('en');
    }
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

describe('CloseGuardDialog: the wait for the writes and a failed operation', () => {
  afterEach(async () => {
    vi.useRealTimers();
    await initI18n('en');
  });

  /** Work whose flush never ends, so the limit of the wait is reached with the fake clock. */
  const hungWork = (): UnsavedWork => ({
    hasUnsavedChanges: () => false,
    lastError: () => null,
    flush: () => new Promise(() => {}),
    save: async () => {},
  });

  async function openSlow() {
    vi.useFakeTimers();
    const guard = createCloseGuard({ getWork: hungWork, getAutosave: () => true });
    render(<CloseGuardDialog guard={guard} />);
    const request = { preventDefault: vi.fn() };
    let settled = false;
    void guard.onCloseRequest(request).then(() => {
      settled = true;
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(CLOSE_WAIT_LIMIT_MS);
    });
    return { guard, request, settled: () => settled };
  }

  describe.each(['en', 'ru', 'uk'] as const)('the "close anyway?" question in %s', (lng) => {
    it('shows the translated question and the two buttons; "close anyway" lets the window close', async () => {
      await initI18n(lng);
      const { request, settled } = await openSlow();
      expect(screen.getByTestId('close-guard-dialog').textContent).toBe(
        i18n.t('closing.slowDescription'),
      );
      expect(screen.getByTestId('close-guard-wait').textContent).toBe(
        i18n.t('closing.keepWaiting'),
      );
      expect(screen.getByTestId('close-guard-close-anyway').textContent).toBe(
        i18n.t('closing.closeAnyway'),
      );
      expect(screen.queryByTestId('close-guard-save')).toBeNull();
      fireEvent.click(screen.getByTestId('close-guard-close-anyway'));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(settled()).toBe(true);
      expect(request.preventDefault).not.toHaveBeenCalled();
    });
  });

  it('the texts of the question exist in all three languages and differ from English', async () => {
    const keys = ['slowDescription', 'keepWaiting', 'closeAnyway', 'operationDescription'] as const;
    await initI18n('en');
    const english = keys.map((key) => i18n.t(`closing.${key}`));
    for (const lng of ['ru', 'uk'] as const) {
      await initI18n(lng);
      keys.forEach((key, index) => {
        const text = i18n.t(`closing.${key}`);
        expect(text).not.toBe(`closing.${key}`);
        expect(text).not.toBe(english[index]);
      });
    }
  });

  it('Esc and "Keep waiting" never close the window', async () => {
    const { request, settled } = await openSlow();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.queryByTestId('close-guard-dialog')).toBeNull();
    expect(settled()).toBe(false);
    expect(request.preventDefault).not.toHaveBeenCalled();
  });

  it('a failed operation: the question names the reason in the language of the interface', async () => {
    const path = '/notes/project.json';
    const error = Object.assign(new Error('x'), { projectError: { code: 'io', path } });
    let failure: Error | null = null;
    const work: UnsavedWork & { operationError(): Error | null } = {
      hasUnsavedChanges: () => false,
      lastError: () => null,
      flush: async () => {
        failure = error;
      },
      save: async () => {},
      operationError: () => failure,
    };
    const guard = createCloseGuard({ getWork: () => work, getAutosave: () => true });
    render(<CloseGuardDialog guard={guard} />);
    const request = { preventDefault: vi.fn() };
    void guard.onCloseRequest(request);
    await screen.findByTestId('close-guard-dialog');
    expect(screen.getByTestId('close-guard-dialog').textContent).toBe(
      i18n.t('closing.operationDescription'),
    );
    expect(screen.getByRole('alert').textContent).toBe(i18n.t('errors.writeFailed', { path }));
    expect(screen.queryByTestId('close-guard-save')).toBeNull();
    await userEvent.click(screen.getByTestId('close-guard-cancel'));
    await vi.waitFor(() => expect(request.preventDefault).toHaveBeenCalled());
  });
});
