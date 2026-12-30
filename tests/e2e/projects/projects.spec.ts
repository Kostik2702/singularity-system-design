import { expect, test, type Page } from '@playwright/test';
import {
  backToProjects,
  createProject,
  drawPair,
  edges,
  gotoProjects,
  nodeByName,
  nodes,
  openProject,
  place,
  rows,
  row,
  byTestId,
} from './support';

async function expectSheet(
  page: Page,
  { nodeCount, edgeCount }: { nodeCount: number; edgeCount: number },
): Promise<void> {
  await expect(nodes(page)).toHaveCount(nodeCount);
  await expect(edges(page)).toHaveCount(edgeCount);
}

test.describe('проекты: сквозной сценарий', () => {
  test('P1: свежий запуск — строк нет, созданный проект открывается и после возврата есть в списке', async ({
    page,
  }) => {
    await gotoProjects(page);
    await expect(rows(page)).toHaveCount(0);
    await expect(byTestId(page, 'projects-empty')).toContainText('Your projects will appear here');
    await createProject(page, 'Alpha project');
    await backToProjects(page);
    await expect(row(page, 'Alpha project')).toHaveCount(1);
    await expect(rows(page)).toHaveCount(1);
  });

  test('P2: проект → схема → узлы и связь → к списку → открыть снова: данные на месте', async ({
    page,
  }) => {
    await gotoProjects(page);
    await createProject(page, 'Chat');
    await backToProjects(page);
    await openProject(page, row(page, 'Chat'));
    await drawPair(page, 'Gateway-A', 'Billing-B');
    await expect(nodes(page)).toHaveCount(2);

    await backToProjects(page);
    await expect(row(page, 'Chat')).toContainText('1 diagram');

    await openProject(page, row(page, 'Chat'));
    await expect(nodes(page)).toHaveCount(2);
    await expect(nodeByName(page, 'Gateway-A')).toHaveCount(1);
    await expect(nodeByName(page, 'Billing-B')).toHaveCount(1);
    await expect(edges(page)).toHaveCount(1);
    await expect(byTestId(page, 'node-count')).toContainText('2');
    await expect(byTestId(page, 'edge-count')).toContainText('1');
    await expect(byTestId(page, 'title-block')).toContainText('Chat');
  });

  test('P3: то же после перезагрузки страницы между возвратом и повторным открытием', async ({
    page,
  }) => {
    await gotoProjects(page);
    await createProject(page, 'Chat');
    await backToProjects(page);
    await openProject(page, row(page, 'Chat'));
    await drawPair(page, 'Gateway-A', 'Billing-B');
    await backToProjects(page);

    await page.reload();
    await expect(row(page, 'Chat')).toHaveCount(1);
    await openProject(page, row(page, 'Chat'));
    await expect(nodeByName(page, 'Gateway-A')).toHaveCount(1);
    await expect(nodeByName(page, 'Billing-B')).toHaveCount(1);
    await expectSheet(page, { nodeCount: 2, edgeCount: 1 });
  });

  test('P4: данные двух проектов не смешиваются', async ({ page }) => {
    await gotoProjects(page);
    await createProject(page, 'One');
    await backToProjects(page);
    await createProject(page, 'Two');
    await backToProjects(page);

    await openProject(page, row(page, 'One'));
    await drawPair(page, 'One-A', 'One-B');
    await backToProjects(page);

    await openProject(page, row(page, 'Two'));
    await expectSheet(page, { nodeCount: 0, edgeCount: 0 });
    await expect(nodeByName(page, 'One-A')).toHaveCount(0);
    await place(page, { type: 'database', name: 'Two-X', x: 200, y: 200 });
    await expect(nodeByName(page, 'Two-X')).toHaveCount(1);
    await backToProjects(page);

    await openProject(page, row(page, 'One'));
    await expectSheet(page, { nodeCount: 2, edgeCount: 1 });
    await expect(nodeByName(page, 'Two-X')).toHaveCount(0);
    await backToProjects(page);

    await openProject(page, row(page, 'Two'));
    await expectSheet(page, { nodeCount: 1, edgeCount: 0 });
    await expect(nodeByName(page, 'Two-X')).toHaveCount(1);
    await expect(nodeByName(page, 'One-A')).toHaveCount(0);
  });

  test('P5: два проекта с одинаковым именем — две строки, данные не смешаны', async ({ page }) => {
    await gotoProjects(page);
    await createProject(page, 'Same');
    await backToProjects(page);
    await createProject(page, 'Same');
    await backToProjects(page);
    await expect(row(page, 'Same')).toHaveCount(2);

    await openProject(page, row(page, 'Same').first());
    await drawPair(page, 'S-A', 'S-B');
    await backToProjects(page);

    // the rows differ by the count of diagrams, their order does not matter
    await expect(row(page, 'Same').filter({ hasText: '1 diagram' })).toHaveCount(1);
    await expect(row(page, 'Same').filter({ hasText: '0 diagrams' })).toHaveCount(1);

    await row(page, 'Same').filter({ hasText: '0 diagrams' }).click();
    await expect(byTestId(page, 'create-first-schema')).toBeVisible();
    await expect(nodes(page)).toHaveCount(0);
    await backToProjects(page);

    await openProject(page, row(page, 'Same').filter({ hasText: '1 diagram' }));
    await expectSheet(page, { nodeCount: 2, edgeCount: 1 });
  });

  test('P6: пустое и пробельное имя проект не создаёт', async ({ page }) => {
    await gotoProjects(page);
    await byTestId(page, 'create-project').click();
    const dialog = page.getByRole('dialog');
    const create = dialog.getByRole('button', { name: 'Create' });

    await expect(create).toBeDisabled();
    await page.keyboard.press('Enter');
    await expect(rows(page)).toHaveCount(0);
    await dialog.locator('input').fill('   ');
    await expect(create).toBeDisabled();
    await page.keyboard.press('Enter');
    await expect(dialog).toBeVisible();
    await expect(rows(page)).toHaveCount(0);
    // control: a non-empty name creates the project, which opens by itself
    await dialog.locator('input').fill('Real');
    await expect(create).toBeEnabled();
    await page.keyboard.press('Enter');
    await expect(byTestId(page, 'editor-no-sheet')).toHaveAttribute('data-kind', 'empty');
    await backToProjects(page);
    await expect(rows(page)).toHaveCount(1);
  });

  test('P6b: отмена создания проекта ничего не создаёт', async ({ page }) => {
    await gotoProjects(page);
    await byTestId(page, 'create-project').click();
    await page.getByRole('dialog').locator('input').fill('Never');
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
    await expect(page.getByRole('dialog')).toBeHidden();
    await expect(rows(page)).toHaveCount(0);
  });
});
