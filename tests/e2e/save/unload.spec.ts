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

// Chrome shows beforeunload only after a user action on the page: every case below has clicked, and the case with
// an edit is the control that the dialog does appear.
test.describe('Предупреждение beforeunload (веб-сборка)', () => {
  test('S22, §9: при несохранённых правках перезагрузка вызывает предупреждение', async ({
    page,
  }) => {
    const dialogs = recordDialogs(page);

    await startPersistent(page, { isAutosaveOn: false });
    await addSelectedNode(page, 'Unsaved');
    await expectState(page, 'dirty');
    await reloadToProjects(page);
    expect(dialogs).toEqual(['beforeunload']);
  });

  test('S23a, §9: после сохранения предупреждения нет', async ({ page }) => {
    const dialogs = recordDialogs(page);

    await startPersistent(page, { isAutosaveOn: false });
    await addSelectedNode(page, 'Saved');
    await saveButton(page).click();
    await expectState(page, 'saved');
    await reloadToProjects(page);
    expect(dialogs).toEqual([]);
  });

  test('S23b, §9: без правок предупреждения нет', async ({ page }) => {
    const dialogs = recordDialogs(page);

    await startPersistent(page, { isAutosaveOn: false });
    await reloadToProjects(page);
    expect(dialogs).toEqual([]);
  });

  test('S23c, §9: при включённом автосохранении после записи предупреждения нет', async ({
    page,
  }) => {
    const dialogs = recordDialogs(page);

    await startPersistent(page, { isAutosaveOn: true });
    await addSelectedNode(page, 'Auto');
    await expectState(page, 'saved');
    await reloadToProjects(page);
    expect(dialogs).toEqual([]);
  });

  test('S28, §9: предупреждение снова появляется после новой правки (не «залипает» в чистом состоянии)', async ({
    page,
  }) => {
    const dialogs = recordDialogs(page);

    await startPersistent(page, { isAutosaveOn: false });
    await addSelectedNode(page, 'One');
    await saveButton(page).click();
    await expectState(page, 'saved');
    await addSelectedNode(page, 'Two', { x: 520, y: 320 });
    await expectState(page, 'dirty');
    await reloadToProjects(page);
    expect(dialogs).toEqual(['beforeunload']);
  });
});
