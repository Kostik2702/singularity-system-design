import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SaveSettingsResult } from '@/common/types/features/app-context/app-context';
import { initI18n } from '@/i18n';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createProject, createSchema } from '@/storage/projects';
import { AppContextProvider } from '@/features/app-context';
import { fakeAppContext, fakeUpdateSettings } from '@/features/app-context/test-support';
import { ProjectsScreen } from './index';

const ROOT = '/projects';

beforeEach(() => {
  window.history.replaceState({}, '', '/');
  initI18n('en');
});

afterEach(cleanup);

interface Options {
  storage?: MemoryStorage;
  pick?: string | null;
  saveResult?: SaveSettingsResult;
}

function setup({ storage = new MemoryStorage(), pick = null, saveResult }: Options = {}) {
  const onOpen = vi.fn();
  const updateSettingsSpy = vi.fn();
  const openSettings = vi.fn();

  function Host() {
    const [root, setRoot] = useState(ROOT);
    const value = fakeAppContext({
      storage,
      projectsRoot: root,
      platform: { kind: 'web', pickDirectory: async () => pick, defaultProjectsRoot: ROOT },
      updateSettings: fakeUpdateSettings({
        apply: (patch) => {
          updateSettingsSpy(patch);

          if (patch.projectsRoot) {
            setRoot(patch.projectsRoot);
          }
        },
        write: () => saveResult,
      }),
      openSettings,
    });

    return (
      <AppContextProvider value={value}>
        <ProjectsScreen onOpen={onOpen} />
      </AppContextProvider>
    );
  }

  render(<Host />);

  return { storage, onOpen, openSettings, updateSettingsSpy };
}

function rows() {
  return screen.queryAllByTestId('project-row');
}

async function createViaDialog(name: string, submitWith: 'button' | 'enter' = 'button') {
  await userEvent.click(screen.getByTestId('create-project'));
  const dialog = screen.getByRole('dialog');
  const field = within(dialog).getByLabelText('Project name');

  if (name !== '') {
    await userEvent.type(field, name);
  }

  if (submitWith === 'enter') {
    await userEvent.keyboard('{Enter}');
  } else {
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create' }));
  }
}

describe('ProjectsScreen: список', () => {
  it('пустая корневая папка (первый запуск): приглашение, ни одной строки, без ошибки', async () => {
    setup();
    expect(await screen.findByText('Your projects will appear here')).toBeTruthy();
    expect(rows()).toHaveLength(0);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByTestId('create-project')).toBeTruthy();
    const empty = screen.getByTestId('projects-empty');

    expect(
      within(empty).getByText(
        'A project is a set of diagrams. Create your first one and start drawing.',
      ),
    ).toBeTruthy();
    expect(screen.getByText('Each project is a folder of diagrams on your disk.')).toBeTruthy();
  });

  it('пустое состояние: кнопка внутри блока открывает тот же диалог; фокус на ней', async () => {
    setup();
    const inBlock = await within(await screen.findByTestId('projects-empty')).findByRole('button', {
      name: 'New project',
    });

    await waitFor(() => expect(document.activeElement).toBe(inBlock));
    await userEvent.click(inBlock);
    expect(within(screen.getByRole('dialog')).getByLabelText('Project name')).toBeTruthy();
  });

  it('пока список читается: «Loading projects…», блока папки ещё нет; после загрузки он есть, пояснение про смену папки видно', async () => {
    const storage = new MemoryStorage();

    await createProject(storage, { root: ROOT, name: 'Alpha' });
    setup({ storage });
    expect(screen.getByText('Loading projects…')).toBeTruthy();
    expect(screen.queryByTestId('projects-root')).toBeNull();
    await screen.findByText(/Alpha/);
    expect(screen.queryByText('Loading projects…')).toBeNull();
    expect(screen.getByTestId('projects-root')).toBeTruthy();
    expect(screen.getByTestId('projects-folder-note').textContent).toContain(
      'Changing the folder does not move projects',
    );
  });

  it('фокус после загрузки на первой открываемой строке (сломанная выше не берётся), не на body', async () => {
    const storage = new MemoryStorage();

    await createProject(storage, { root: ROOT, name: 'Alpha' });
    await storage.mkdir(storage.join(ROOT, 'broken'));
    await storage.writeText(storage.join(ROOT, 'broken', 'project.json'), '{ not json');
    setup({ storage });
    await waitFor(() => expect(rows()).toHaveLength(2));
    const alpha = rows().find((row) => row.textContent?.includes('Alpha'))!;

    await waitFor(() => expect(document.activeElement).toBe(alpha));
  });

  it('недавние сверху: проект, изменённый позже, стоит выше', async () => {
    const storage = new MemoryStorage();
    const at = (iso: string) => ({ now: () => new Date(iso) });

    await createProject(storage, { root: ROOT, name: 'Old' }, at('2026-01-01T00:00:00Z'));
    await createProject(storage, { root: ROOT, name: 'Fresh' }, at('2026-02-01T00:00:00Z'));
    setup({ storage });
    await waitFor(() => expect(rows()).toHaveLength(2));
    expect(rows().map((row) => row.textContent)).toEqual([
      expect.stringContaining('Fresh'),
      expect.stringContaining('Old'),
    ]);
  });

  async function seedCounts(storage: MemoryStorage) {
    const clock = { now: () => new Date('2026-03-05T12:00:00Z') };
    const none = await createProject(storage, { root: ROOT, name: 'Zero' }, clock);
    const one = await createProject(storage, { root: ROOT, name: 'One' }, clock);
    const two = await createProject(storage, { root: ROOT, name: 'Two' }, clock);

    if (!none.ok || !one.ok || !two.ok) {
      throw new Error('seed failed');
    }

    const one1 = await createSchema({ adapter: storage, project: one.value }, 'S1', clock);

    if (!one1.ok) {
      throw new Error('seed failed');
    }

    const two1 = await createSchema({ adapter: storage, project: two.value }, 'S1', clock);

    if (!two1.ok) {
      throw new Error('seed failed');
    }

    const two2 = await createSchema({ adapter: storage, project: two1.value.project }, 'S2', clock);

    if (!two2.ok) {
      throw new Error('seed failed');
    }
  }

  const rowOf = (name: string) => rows().find((row) => row.textContent?.includes(name))!;

  it('показывает название, число схем (0, 1, 2) и дату в формате текущего языка', async () => {
    const storage = new MemoryStorage();

    await seedCounts(storage);
    setup({ storage });
    await waitFor(() => expect(rows()).toHaveLength(3));
    expect(rowOf('Zero').textContent).toContain('0 diagrams');
    expect(rowOf('One').textContent).toContain('1 diagram');
    expect(rowOf('One').textContent).not.toContain('1 diagrams');
    expect(rowOf('Two').textContent).toContain('2 diagrams');
    expect(rowOf('Two').textContent).toContain('modified Mar 5, 2026');
    expect(screen.getByTestId('projects-list')).toBeTruthy();
  });

  it('размеры текста из токенов: h1 display, подзаголовок и название проекта lead', async () => {
    const storage = new MemoryStorage();

    await seedCounts(storage);
    setup({ storage });
    await waitFor(() => expect(rows()).toHaveLength(3));
    const classes = (element: Element | null | undefined) => (element?.className ?? '').split(' ');
    const heading = screen.getByRole('heading', { level: 1 });

    expect(classes(heading)).toContain('text-display');
    expect(classes(heading)).not.toContain('text-title');
    const subtitle = screen.getByText('Each project is a folder of diagrams on your disk.');

    expect(classes(subtitle)).toContain('text-lead');
    expect(classes(subtitle)).not.toContain('text-body');
    const name = within(rowOf('One')).getByText('One');

    expect(classes(name)).toContain('text-lead');
  });

  it('русский язык: форма числительного и дата на русском', async () => {
    const storage = new MemoryStorage();

    await seedCounts(storage);
    initI18n('ru');
    setup({ storage });
    await waitFor(() => expect(rows()).toHaveLength(3));
    expect(rowOf('One').textContent).toContain('1 схема');
    expect(rowOf('Two').textContent).toContain('2 схемы');
    expect(rowOf('Zero').textContent).toContain('0 схем');
    expect(rowOf('Two').textContent).toContain('изменён 5 мар. 2026 г.');
  });

  it('ошибка чтения списка: текст из переводов в role=alert, экран жив', async () => {
    const storage = new MemoryStorage();

    storage.list = () => Promise.reject(new Error('boom'));
    setup({ storage });
    const alert = await screen.findByRole('alert');

    expect(alert.textContent).toBe(
      `The projects folder is unavailable: ${ROOT}. Choose another folder or check access to it.`,
    );
    expect(alert.textContent).not.toMatch(/file/i);
    // The text sits in the same block as the change-folder button
    expect(alert.parentElement?.textContent).toContain('Change folder');
    expect(screen.getByTestId('create-project')).toBeTruthy();
    expect(screen.queryByTestId('projects-list')).toBeNull();
  });
});

describe('ProjectsScreen: создание', () => {
  it('создаёт проект и сразу открывает его (onOpen с созданным проектом); в хранилище есть project.json', async () => {
    const { storage, onOpen } = setup();

    await screen.findByText('Your projects will appear here');
    await createViaDialog('  My project  ');
    await waitFor(() => expect(onOpen).toHaveBeenCalledTimes(1));
    const opened = onOpen.mock.calls[0]![0] as { dir: string; manifest: { name: string } };

    expect(opened.manifest.name).toBe('My project');
    expect(opened.dir).toBe(storage.join(ROOT, 'my-project'));
    expect(screen.queryByRole('dialog')).toBeNull();
    const entries = await storage.list(ROOT);

    expect(entries).toHaveLength(1);
    expect(await storage.exists(storage.join(ROOT, entries[0]!.name, 'project.json'))).toBe(true);
  });

  it('Enter в поле тоже создаёт и открывает проект', async () => {
    const { onOpen } = setup();

    await screen.findByText('Your projects will appear here');
    await createViaDialog('Via enter', 'enter');
    await waitFor(() => expect(onOpen).toHaveBeenCalledTimes(1));
    expect((onOpen.mock.calls[0]![0] as { manifest: { name: string } }).manifest.name).toBe(
      'Via enter',
    );
  });

  it('пустое название и название из пробелов: кнопка выключена; Enter показывает «Enter a name» с aria-invalid, ввод символа убирает; ничего не создаётся', async () => {
    const { storage, onOpen } = setup();

    await screen.findByText('Your projects will appear here');
    await userEvent.click(screen.getByTestId('create-project'));
    const dialog = screen.getByRole('dialog');
    const create = within(dialog).getByRole('button', { name: 'Create' });
    const field = within(dialog).getByLabelText('Project name');

    expect((create as HTMLButtonElement).disabled).toBe(true);
    expect(field.getAttribute('aria-invalid')).toBeNull();
    await userEvent.type(field, '   ');
    expect((create as HTMLButtonElement).disabled).toBe(true);
    await userEvent.keyboard('{Enter}');
    const alert = within(dialog).getByRole('alert');

    expect({
      message: alert.textContent,
      ariaInvalid: field.getAttribute('aria-invalid'),
      describedBy: field.getAttribute('aria-describedby'),
    }).toEqual({ message: 'Enter a name', ariaInvalid: 'true', describedBy: alert.id });
    await userEvent.type(field, 'x');
    expect(within(dialog).queryByRole('alert')).toBeNull();
    expect(field.getAttribute('aria-invalid')).toBeNull();
    await userEvent.clear(field);
    await userEvent.click(create);
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(onOpen).not.toHaveBeenCalled();
    expect(await storage.exists(ROOT)).toBe(false);
  });

  it('повтор имени (без учёта регистра и краевых пробелов): предупреждение, «Create» активна, создание удаётся; для уникального имени и имени сломанного проекта предупреждения нет', async () => {
    const storage = new MemoryStorage();

    await createProject(storage, { root: ROOT, name: 'Shop' });
    await storage.mkdir(storage.join(ROOT, 'broken'));
    await storage.writeText(storage.join(ROOT, 'broken', 'project.json'), '{ not json');
    const { onOpen } = setup({ storage });

    await screen.findByText(/Shop/);
    await userEvent.click(screen.getByTestId('create-project'));
    const dialog = screen.getByRole('dialog');
    const field = within(dialog).getByLabelText('Project name');
    const warning = 'A project with this name already exists. Another one will be created.';

    await userEvent.type(field, 'sHOP ');
    expect(within(dialog).getByText(warning)).toBeTruthy();
    expect(field.getAttribute('aria-describedby')).toBe(within(dialog).getByText(warning).id);
    expect(
      (within(dialog).getByRole('button', { name: 'Create' }) as HTMLButtonElement).disabled,
    ).toBe(false);
    await userEvent.clear(field);
    await userEvent.type(field, 'Unique');
    expect(within(dialog).queryByText(warning)).toBeNull();
    await userEvent.clear(field);
    await userEvent.type(field, 'broken');
    expect(within(dialog).queryByText(warning)).toBeNull();
    await userEvent.clear(field);
    await userEvent.type(field, 'shop');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create' }));
    await waitFor(() => expect(onOpen).toHaveBeenCalledTimes(1));
    expect(await storage.exists(storage.join(ROOT, 'shop-2', 'project.json'))).toBe(true);
  });

  it('сбой записи: ошибка в role=alert внутри окна, окно остаётся, проекта нет', async () => {
    const storage = new MemoryStorage();

    setup({ storage });
    await screen.findByText('Your projects will appear here');
    storage.failNextWrite();
    await createViaDialog('Doomed');
    const alert = await within(screen.getByRole('dialog')).findByRole('alert');

    expect(alert.textContent).toContain('Could not create the project.');
    expect(alert.textContent).toContain(
      'Check that the projects folder is writable and try again.',
    );
    expect(alert.textContent).toContain(`Projects folder: ${ROOT}`);
    expect(alert.textContent).not.toMatch(/Could not.*Could not/);
    expect(alert.textContent).not.toMatch(/file/i);
    expect(rows()).toHaveLength(0);
  });
});

describe('ProjectsScreen: открытие', () => {
  it('щелчок и Enter по строке вызывают onOpen с этим проектом', async () => {
    const storage = new MemoryStorage();

    await createProject(storage, { root: ROOT, name: 'Alpha' });
    const { onOpen } = setup({ storage });
    const row = (await screen.findAllByTestId('project-row'))[0]!;

    await userEvent.click(row);
    expect(onOpen).toHaveBeenCalledTimes(1);
    const opened = onOpen.mock.calls[0]![0] as { dir: string; manifest: { name: string } };

    expect(opened.manifest.name).toBe('Alpha');
    expect(opened.dir).toBe(storage.join(ROOT, 'alpha'));
    row.focus();
    await userEvent.keyboard('{Enter}');
    expect(onOpen).toHaveBeenCalledTimes(2);
  });
});

describe('ProjectsScreen: повреждённый проект', () => {
  async function withBroken() {
    const storage = new MemoryStorage();

    await createProject(storage, { root: ROOT, name: 'Good' });
    await storage.mkdir(storage.join(ROOT, 'broken'));
    await storage.writeText(storage.join(ROOT, 'broken', 'project.json'), '{ not json');

    return storage;
  }

  it('показан с пометкой и не открывается; целый сосед виден и открывается', async () => {
    const storage = await withBroken();
    const { onOpen } = setup({ storage });

    await waitFor(() => expect(rows()).toHaveLength(2));
    const broken = rows().find((row) => row.textContent?.includes('broken'))!;
    const good = rows().find((row) => row.textContent?.includes('Good'))!;

    expect(broken.textContent).toContain(
      'The project file is damaged. Restore project.json from a copy or delete the project folder.',
    );
    expect((broken as HTMLButtonElement).disabled).toBe(true);
    expect(broken.className).not.toContain('opacity');
    await userEvent.click(broken);
    broken.focus();
    await userEvent.keyboard('{Enter}');
    expect(onOpen).not.toHaveBeenCalled();
    expect(good.textContent).not.toContain('damaged');
    await userEvent.click(good);
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect((onOpen.mock.calls[0]![0] as { manifest: { name: string } }).manifest.name).toBe('Good');
  });

  it('имя папки крупно; путь к файлу — в title строки и мелким текстом под причиной', async () => {
    const storage = await withBroken();

    setup({ storage });
    await waitFor(() => expect(rows()).toHaveLength(2));
    const broken = rows().find((row) => row.textContent?.includes('broken'))!;
    const filePath = storage.join(ROOT, 'broken', 'project.json');

    expect(broken.getAttribute('title')).toBe(filePath);
    expect(within(broken).getByTestId('project-error-path').textContent).toBe(filePath);
    expect(broken.textContent).toContain('broken');
  });

  it('проект, который не удалось прочитать (io): «не удалось прочитать», не «повреждён»', async () => {
    const storage = await withBroken();
    const read = storage.readText.bind(storage);

    storage.readText = (path: string) =>
      path.includes('broken') ? Promise.reject(new Error('EIO')) : read(path);
    setup({ storage });
    await waitFor(() => expect(rows()).toHaveLength(2));
    const broken = rows().find((row) => row.textContent?.includes('broken'))!;

    expect(within(broken).getByTestId('project-error').textContent).toBe(
      'Could not read the project. Check access to the folder.',
    );
    expect(broken.textContent).not.toContain('damaged');
  });

  it('проект новее версии формата: своя пометка, не «повреждён», не открывается; целый сосед открывается', async () => {
    const storage = new MemoryStorage();

    await createProject(storage, { root: ROOT, name: 'Good' });
    await storage.mkdir(storage.join(ROOT, 'future'));
    await storage.writeText(storage.join(ROOT, 'future', 'project.json'), '{ "formatVersion": 2 }');
    const { onOpen } = setup({ storage });

    await waitFor(() => expect(rows()).toHaveLength(2));
    const future = rows().find((row) => row.textContent?.includes('future'))!;
    const good = rows().find((row) => row.textContent?.includes('Good'))!;

    expect(future.textContent).toContain(
      'The project was created by a newer version of the app. Update the app.',
    );
    expect(future.textContent).not.toContain('damaged');
    expect((future as HTMLButtonElement).disabled).toBe(true);
    await userEvent.click(future);
    future.focus();
    await userEvent.keyboard('{Enter}');
    expect(onOpen).not.toHaveBeenCalled();
    expect(good.textContent).not.toContain('newer version');
    await userEvent.click(good);
    expect(onOpen).toHaveBeenCalledTimes(1);
  });
});

describe('ProjectsScreen: папка проектов', () => {
  it('показывает путь; выбор новой папки перечитывает список из неё', async () => {
    const storage = new MemoryStorage();

    await createProject(storage, { root: ROOT, name: 'Old one' });
    await createProject(storage, { root: '/other', name: 'New one' });
    setup({ storage, pick: '/other' });
    await screen.findByText(/Old one/);
    expect(screen.getByTestId('projects-root').textContent).toBe(ROOT);
    await userEvent.click(screen.getByRole('button', { name: 'Change folder' }));
    await waitFor(() => expect(screen.getByTestId('projects-root').textContent).toBe('/other'));
    await screen.findByText(/New one/);
    expect(screen.queryByText(/Old one/)).toBeNull();
  });

  it('отмена выбора (null) ничего не меняет', async () => {
    const storage = new MemoryStorage();

    await createProject(storage, { root: ROOT, name: 'Old one' });
    const { updateSettingsSpy } = setup({ storage, pick: null });

    await screen.findByText(/Old one/);
    await userEvent.click(screen.getByRole('button', { name: 'Change folder' }));
    expect(updateSettingsSpy).not.toHaveBeenCalled();
    expect(screen.getByTestId('projects-root').textContent).toBe(ROOT);
    expect(screen.getByText(/Old one/)).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('выбор той же папки не сохраняет настройку', async () => {
    const storage = new MemoryStorage();

    await createProject(storage, { root: ROOT, name: 'Old one' });
    const { updateSettingsSpy } = setup({ storage, pick: ROOT });

    await screen.findByText(/Old one/);
    await userEvent.click(screen.getByRole('button', { name: 'Change folder' }));
    expect(updateSettingsSpy).not.toHaveBeenCalled();
    expect(screen.getByTestId('projects-root').textContent).toBe(ROOT);
  });

  it('неудачное сохранение настройки: сообщение в role=alert, новый путь остаётся применённым (как в реальном контексте)', async () => {
    setup({ pick: '/other', saveResult: { ok: false, error: new Error('disk') } });
    await screen.findByText('Your projects will appear here');
    await userEvent.click(screen.getByRole('button', { name: 'Change folder' }));
    const alert = await screen.findByRole('alert');

    expect(alert.textContent).toBe('Could not save the new projects folder.');
    expect(screen.getByTestId('projects-root').textContent).toBe('/other');
  });

  it('кнопка настроек вызывает openSettings', async () => {
    const { openSettings } = setup();

    await userEvent.click(screen.getByRole('button', { name: 'Settings' }));
    expect(openSettings).toHaveBeenCalledTimes(1);
  });
});

describe('ProjectsScreen: одноимённые проекты', () => {
  const folders = (row: HTMLElement) =>
    within(row)
      .queryAllByTestId('project-folder')
      .map((element) => element.textContent);

  it('два проекта с одним названием показывают разные имена папок, уникальный — нет', async () => {
    const storage = new MemoryStorage();

    for (const name of ['Shop', 'Shop', 'Blog']) {
      await createProject(storage, { root: ROOT, name });
    }

    setup({ storage });
    await waitFor(() => expect(rows()).toHaveLength(3));
    const shopRows = rows().filter((row) => row.textContent?.includes('Shop'));

    expect(shopRows).toHaveLength(2);
    const [first, second] = shopRows.map((shopRow) => folders(shopRow));

    expect(first).toHaveLength(1);
    expect(second).toHaveLength(1);
    expect(first![0]).not.toBe(second![0]);
    expect(first![0]).not.toContain('/');
    expect(folders(rows().find((row) => row.textContent?.includes('Blog'))!)).toEqual([]);
    expect(shopRows[0]!.textContent).not.toBe(shopRows[1]!.textContent);
  });

  it('три одноимённых, различие по регистру и крайним пробелам: у всех своя папка', async () => {
    const storage = new MemoryStorage();

    for (const name of ['Shop', 'shop', ' SHOP ']) {
      await createProject(storage, { root: ROOT, name });
    }

    setup({ storage });
    await waitFor(() => expect(rows()).toHaveLength(3));
    const names = rows().flatMap((row) => folders(row));

    expect(names).toHaveLength(3);
    expect(new Set(names).size).toBe(3);
  });

  it('у одноимённых проектов папка у обоих; название по-прежнему обрезается', async () => {
    const storage = new MemoryStorage();

    for (const name of ['Solo', 'Solo']) {
      await createProject(storage, { root: ROOT, name });
    }

    setup({ storage });
    await waitFor(() => expect(rows()).toHaveLength(2));

    for (const row of rows()) {
      expect(folders(row)).toHaveLength(1);
    }

    const name = within(rows()[0]!).getByText('Solo');

    expect(name.className.split(' ')).toEqual(expect.arrayContaining(['truncate', 'text-lead']));
    const folder = within(rows()[0]!).getByTestId('project-folder');

    expect(folder.getAttribute('aria-hidden')).toBeNull();
    expect(folder.className.split(' ')).toEqual(
      expect.arrayContaining(['font-mono', 'text-muted']),
    );
  });

  it('длинное имя папки: textContent и title — полное имя, хвост из 8 знаков не сжимается', async () => {
    const storage = new MemoryStorage();
    const long = 'x'.repeat(70);

    for (const name of [long, long]) {
      await createProject(storage, { root: ROOT, name });
    }

    setup({ storage });
    await waitFor(() => expect(rows()).toHaveLength(2));
    const folderElements = rows().map((row) => within(row).getByTestId('project-folder'));
    const texts = folderElements.map((element) => element.textContent ?? '');

    expect(new Set(texts).size).toBe(2);

    for (const element of folderElements) {
      expect(element.getAttribute('title')).toBe(element.textContent);
      const [head, tail] = Array.from(element.children);

      expect(head!.className.split(' ')).toEqual(
        expect.arrayContaining(['min-w-0', 'overflow-hidden', 'text-ellipsis']),
      );
      expect(tail!.className.split(' ')).toContain('shrink-0');
      expect(tail!.textContent).toBe(element.textContent!.slice(-8));
      expect(head!.textContent! + tail!.textContent!).toBe(element.textContent);
    }
  });

  it('короткое имя папки: одна часть, без головы, title — имя', async () => {
    const storage = new MemoryStorage();

    for (const name of ['Shop', 'Shop']) {
      await createProject(storage, { root: ROOT, name });
    }

    setup({ storage });
    await waitFor(() => expect(rows()).toHaveLength(2));

    for (const row of rows()) {
      const element = within(row).getByTestId('project-folder');

      expect(element.children).toHaveLength(1);
      expect(element.getAttribute('title')).toBe(element.textContent);
    }
  });

  it('пробел на стыке частей имени папки сохраняется (white-space: pre у обеих частей)', async () => {
    const storage = new MemoryStorage();

    await createProject(storage, { root: ROOT, name: 'Shop' });
    const manifest = await storage.readText(storage.join(ROOT, 'shop', 'project.json'));
    const seam = storage.join(ROOT, 'project backup01');

    await storage.mkdir(seam);
    await storage.writeText(storage.join(seam, 'project.json'), manifest);
    setup({ storage });
    await waitFor(() => expect(rows()).toHaveLength(2));
    const folderElement = rows()
      .map((row) => within(row).getByTestId('project-folder'))
      .find((element) => element.textContent === 'project backup01')!;

    expect(folderElement.children).toHaveLength(2);

    for (const part of Array.from(folderElement.children)) {
      expect(part.className.split(' ')).toContain('whitespace-pre');
    }
  });
});
