import { expect, test } from '@playwright/test';
import {
  addSelectedNode,
  expectState,
  recordDialogs,
  reloadToProjects,
  saveButton,
  startPersistent,
} from './support';

test.use({ locale: 'en-US' });

// beforeunload в Chrome показывается только после действия пользователя на странице;
// все сценарии ниже кликали по странице, а S22 служит контролем: тот же путь, но с правкой, диалог даёт.
test.describe('Предупреждение beforeunload (веб-сборка)', () => {
  test('S22, §9: при несохранённых правках перезагрузка вызывает предупреждение', async ({
    page,
  }) => {
    const dialogs = recordDialogs(page);

    await startPersistent(page, false);
    await addSelectedNode(page, 'Unsaved');
    await expectState(page, 'dirty');
    await reloadToProjects(page);
    expect(dialogs).toEqual(['beforeunload']);
  });

  test('S23a, §9: после сохранения предупреждения нет', async ({ page }) => {
    const dialogs = recordDialogs(page);

    await startPersistent(page, false);
    await addSelectedNode(page, 'Saved');
    await saveButton(page).click();
    await expectState(page, 'saved');
    await reloadToProjects(page);
    expect(dialogs).toEqual([]);
  });

  test('S23b, §9: без правок предупреждения нет', async ({ page }) => {
    const dialogs = recordDialogs(page);

    await startPersistent(page, false);
    await reloadToProjects(page);
    expect(dialogs).toEqual([]);
  });

  test('S23c, §9: при включённом автосохранении после записи предупреждения нет', async ({
    page,
  }) => {
    const dialogs = recordDialogs(page);

    await startPersistent(page, true);
    await addSelectedNode(page, 'Auto');
    await expectState(page, 'saved');
    await reloadToProjects(page);
    expect(dialogs).toEqual([]);
  });

  test('S28, §9: предупреждение снова появляется после новой правки (не «залипает» в чистом состоянии)', async ({
    page,
  }) => {
    const dialogs = recordDialogs(page);

    await startPersistent(page, false);
    await addSelectedNode(page, 'One');
    await saveButton(page).click();
    await expectState(page, 'saved');
    await addSelectedNode(page, 'Two', 520, 320);
    await expectState(page, 'dirty');
    await reloadToProjects(page);
    expect(dialogs).toEqual(['beforeunload']);
  });
});
