// SSD-799 (tester), S-18: another project comes into the folder while the application creates "Chat". The dialog keeps
// the text it always had: the words about edits and "Save" have no place there.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { initI18n } from '../../../src/i18n';
import { MemoryStorage } from '../../../src/storage/adapters/memory/memory-storage';
import { AppContextProvider } from '../../../src/features/app-context';
import { fakeAppContext } from '../../../src/features/app-context/test-support';
import { CreateProjectDialog } from '../../../src/features/projects/create-project-dialog';
import { Tap } from '../../storage/stale-project/support';
import { lay, theirTree, treeOf } from '../../storage/foreign-project/support';

beforeEach(() => {
  window.history.replaceState({}, '', '/');
  initI18n('ru');
});
afterEach(cleanup);

it('the dialog stays with the name and the usual text; the second try creates the project', async () => {
  const inner = new MemoryStorage();
  const st = new Tap(inner);
  const onCreated = vi.fn();

  render(
    <AppContextProvider value={fakeAppContext({ storage: st, projectsRoot: '/projects' })}>
      <CreateProjectDialog existingNames={[]} onCreated={onCreated} />
    </AppContextProvider>,
  );
  fireEvent.click(screen.getByTestId('create-project'));
  const field = screen.getByLabelText<HTMLInputElement>('Название проекта');

  fireEvent.change(field, { target: { value: 'Chat' } });
  st.before('readText', 'chat/project.json', 1, () => lay(inner, '/projects/chat', theirTree()));
  const create = () => fireEvent.click(screen.getByRole('button', { name: 'Создать' }));

  create();
  const alert = await screen.findByRole('alert');

  expect(alert.textContent).toBe(
    'Не удалось создать проект. Проверьте, что папка проектов доступна для записи, и попробуйте ещё раз.' +
      'Папка проектов: /projects',
  );
  expect(document.body.textContent).not.toMatch(/другой проект|project_mismatch/);
  expect(field.value).toBe('Chat');
  expect(onCreated).not.toHaveBeenCalled();
  expect(await treeOf(inner, '/projects/chat')).toEqual(theirTree());

  create();
  await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1));
  expect(onCreated.mock.calls[0]![0]).toMatchObject({ dir: '/projects/chat-2' });
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(await treeOf(inner, '/projects/chat')).toEqual(theirTree());
});
