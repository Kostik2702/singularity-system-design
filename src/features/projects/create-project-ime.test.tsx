import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initI18n } from '@/i18n';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { AppContextProvider } from '@/features/app-context';
import { fakeAppContext } from '@/features/app-context/test-support';
import { CreateProjectDialog } from './create-project-dialog';

beforeEach(() => {
  window.history.replaceState({}, '', '/');
  initI18n('en');
});

afterEach(cleanup);

async function open(name: string) {
  const onCreated = vi.fn();

  render(
    <AppContextProvider
      value={fakeAppContext({ storage: new MemoryStorage(), projectsRoot: '/projects' })}
    >
      <CreateProjectDialog existingNames={[]} onCreated={onCreated} />
    </AppContextProvider>,
  );
  await userEvent.click(screen.getByTestId('create-project'));
  const field = screen.getByLabelText<HTMLInputElement>('Project name');

  fireEvent.change(field, { target: { value: name } });

  return { field, onCreated };
}

describe.each([
  ['isComposing', { isComposing: true }],
  ['keyCode 229', { keyCode: 229 }],
])('CreateProjectDialog: составной ввод (IME), признак %s', (_sign, ime) => {
  it('Enter ввода и его автоповтор не создают проект, новое нажатие создаёт один', async () => {
    const { field, onCreated } = await open('日本');

    // Not prevented: the key belongs to the input method
    expect(fireEvent.keyDown(field, { key: 'Enter', ...ime })).toBe(true);
    // The button is busy for as long as a creation runs
    const create = screen.getByRole('button', { name: 'Create' });

    expect(create.getAttribute('aria-busy')).toBeNull();
    expect(field.value).toBe('日本');
    expect(document.activeElement).toBe(field);

    for (let i = 0; i < 2; i++) {
      expect(fireEvent.keyDown(field, { key: 'Enter', keyCode: 13, repeat: true })).toBe(false);
    }

    expect(create.getAttribute('aria-busy')).toBeNull();
    expect(screen.getByRole('dialog')).toBeTruthy();

    fireEvent.keyDown(field, { key: 'Enter', keyCode: 13 });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(onCreated).toHaveBeenCalledTimes(1);
    expect(onCreated.mock.calls[0]![0]).toMatchObject({ manifest: { name: '日本' } });
  });

  it('Enter ввода в пустом поле не показывает ошибку', async () => {
    const { field } = await open('');

    fireEvent.keyDown(field, { key: 'Enter', ...ime });
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.keyDown(field, { key: 'Enter', keyCode: 13 });
    expect(screen.getByRole('alert')).toBeTruthy();
  });
});
