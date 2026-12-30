// SSD-479 CT-T6, группа «совместимость»: круг с 0.1.0 (критерий 6 тикета), S-16.7, S-15.10, строка 3.2.6 С-10 (сироты).
// Фикстуры `tests/fixtures/contracts/v010/*` записаны сериализаторами HEAD и 0.1.0 (13c748f), см. README рядом.
// Ожидания — из сценариев requirements.md (US-15, US-16), таблицы 3.2.6 architecture.md и байтов фикстур, не из кода.
// Файлы, которые должны пережить перезагрузку страницы, кладутся прямо в снимок хранилища (putFile в снимок не попадает).
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { tid } from '@tests/e2e/editor/support';
import { asText, writtenFiles } from '@tests/e2e/export/support';
import {
  exportVia,
  moveAndSaveSchema,
  reopenChat,
  schemaIdOf,
  setAutosave,
  startLog,
  takeLog,
  touches,
  writesTo,
} from '@tests/fixtures/contracts/states';
import {
  blurField,
  copiesOf,
  diskC,
  diskText,
  dragNode,
  editor,
  keptBeside,
  rows,
  saved,
  sPathOf,
  TOKEN,
  tokenWorld,
  UNDO,
} from '@tests/fixtures/contracts/two-files';
import { enterContracts, fileText, http, openWorld, selectEdge, type World } from './support/world';

test.use({ locale: 'en-US' });

function fixture(name: string): string {
  return readFileSync(new URL(`../../fixtures/contracts/v010/${name}`, import.meta.url), 'utf8');
}

/** Фикстура с настоящим id схемы вместо `sch_v010`. */
function withId(text: string, id: string): string {
  return text.replace('"id": "sch_v010"', `"id": "${id}"`);
}

const GHOST = http('c_ghost', { title: 'Ghost call', method: 'DELETE', path: '/ghost' });

/** Кладёт файл в снимок хранилища (переживает перезагрузку страницы). */
async function seed(page: Page, path: string, text: string): Promise<void> {
  await page.evaluate(
    ([filePath, content]) => {
      const KEY = 'ssd.web-storage.v1';
      const snap = JSON.parse(window.sessionStorage.getItem(KEY)!) as {
        nodes: { path: string; kind: string; data?: string }[];
      };
      const data = btoa(String.fromCharCode(...new TextEncoder().encode(content!)));
      const node = snap.nodes.find((schemaNode) => schemaNode.path === filePath);

      if (node) {
        node.data = data;
      } else {
        snap.nodes.push({
          ...snap.nodes.find((schemaNode) => schemaNode.kind === 'file')!,
          path: filePath!,
          data,
        });
      }

      window.sessionStorage.setItem(KEY, JSON.stringify(snap));
    },
    [path, text] as const,
  );
}

function cText(schemaId: string, edges: Record<string, unknown[]>): string {
  return JSON.stringify({ formatVersion: 1, schemaId, edges });
}

/** Мир token без файла C, индекс S обещает 1 контракт у Web App → Auth Service. */
function indexOnly(): World {
  return {
    ...tokenWorld(),
    edges: tokenWorld().edges.map((edge) =>
      edge.id === 'e_web_auth' ? { ...edge, count: 1 } : edge,
    ),
    contracts: null,
  };
}

test.describe('круг 0.1.0 (критерий 6)', () => {
  test('круг 0.1.0: S с индексом, записанный HEAD, после разбора и записи сериализатором 13c748f побайтно тот же', () => {
    const head = fixture('token.head.json');
    const v010 = fixture('token.v010.json');

    expect(head).toContain('"contractCount": 1');
    expect(v010).toBe(head);
  });

  test('круг 0.1.0: фикстура живая — приложение HEAD пишет S мира token побайтно как token.head.json', async ({
    page,
  }) => {
    const { cPath } = await openWorld(page, tokenWorld());
    const id = await schemaIdOf(page, cPath);

    await setAutosave(page, true);
    const sPath = sPathOf(cPath);

    // запись приложения: шаг листа туда и обратно (двигаем и отменяем), автосохранение пишет S дважды
    await startLog(page);
    const s0 = await fileText(page, sPath);

    await dragNode(page, tid(page, 'canvas-node').filter({ hasText: 'Billing' }), 60, 40);
    const moved = await diskText(page, sPath, (content) => content !== null && content !== s0);

    await page.keyboard.press(UNDO);
    const content = await diskText(page, sPath, (content) => content !== moved);

    await saved(page);
    expect(writesTo(await takeLog(page), sPath).length).toBeGreaterThanOrEqual(2);
    expect(content).toBe(withId(fixture('token.head.json'), id));
  });

  test('круг 0.1.0: после круга S 0.1.0 + C — контракты на месте (индекс, список), правка листа C не трогает', async ({
    page,
  }) => {
    const { cPath } = await openWorld(page, indexOnly());
    const id = await schemaIdOf(page, cPath);
    const sPath = sPathOf(cPath);
    const contractsFile = cText(id, { e_web_auth: [TOKEN] });

    await seed(page, sPath, withId(fixture('token.v010.json'), id));
    await seed(page, cPath, contractsFile);
    await reopenChat(page);
    await selectEdge(page, 'Web App', 'Auth Service');
    await expect(tid(page, 'contracts-entry')).toHaveAccessibleName('Contracts (1)');
    await enterContracts(page);
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page).first()).toContainText('Issue token');
    await page.getByRole('button', { name: 'Back to schema' }).first().click();
    await startLog(page);
    await moveAndSaveSchema(page, sPath);
    const log = await takeLog(page);

    expect(writesTo(log, cPath)).toEqual([]);
    expect(await fileText(page, cPath)).toBe(contractsFile);
    const schema = JSON.parse((await fileText(page, sPath))!) as {
      edges: { id: string; contractCount?: number }[];
    };

    expect(schema.edges.find((edge) => edge.id === 'e_web_auth')!.contractCount).toBe(1);
  });
});

test('S-16.7 схема без контрактов, записанная 0.1.0: двинуть узел, вернуть, сохранить — байт в байт; C не появился', async ({
  page,
}) => {
  const { cPath } = await openWorld(page, { ...tokenWorld(), contracts: null });
  const id = await schemaIdOf(page, cPath);
  const sPath = sPathOf(cPath);
  const plain = withId(fixture('plain.v010.json'), id);

  expect(plain).not.toContain('contractCount');
  await seed(page, sPath, plain);
  await reopenChat(page);
  await setAutosave(page, true);
  await startLog(page);
  await dragNode(page, tid(page, 'canvas-node').filter({ hasText: 'Billing' }), 60, 40);
  const moved = await diskText(page, sPath, (content) => content !== null && content !== plain);

  await page.keyboard.press(UNDO);
  const content = await diskText(page, sPath, (content) => content !== moved);

  await saved(page);
  const log = await takeLog(page);

  expect(writesTo(log, sPath).length).toBeGreaterThanOrEqual(2);
  expect(content).toBe(plain);
  expect(touches(log, cPath)).toEqual([]);
  expect(await fileText(page, cPath)).toBeNull();
});

test('S-15.10 / С-10 удалённая связь: C не читан и не переписан до следующей сессии; первая запись C убирает её запись', async ({
  page,
}) => {
  const { cPath } = await openWorld(page, indexOnly());
  const id = await schemaIdOf(page, cPath);
  const sPath = sPathOf(cPath);
  const contractsFile = cText(id, { e_web_auth: [TOKEN] });

  await seed(page, cPath, contractsFile);
  await reopenChat(page);
  await setAutosave(page, true);
  await startLog(page);
  await selectEdge(page, 'Web App', 'Auth Service');
  await tid(page, 'inspector-delete').click();
  await diskText(page, sPath, (content) => content !== null && !content.includes('e_web_auth'));
  await saved(page);
  const log = await takeLog(page);

  expect(writesTo(log, sPath).length).toBeGreaterThan(0);
  expect(touches(log, cPath)).toEqual([]);
  expect(await fileText(page, cPath)).toBe(contractsFile);
  // в интерфейсе связи нет (у Web App нет связей; контроль — у Auth Service осталась связь с Billing)
  await tid(page, 'canvas-node').filter({ hasText: 'Web App' }).first().click();
  await expect(tid(page, 'inspector-edge-row')).toHaveCount(0);
  await tid(page, 'canvas-node').filter({ hasText: 'Auth Service' }).first().click();
  await expect(tid(page, 'inspector-edge-row')).toHaveCount(1);
  // и в спеке её контрактов нет (контроль — связь Auth Service → Billing в спеке есть)
  expect((await exportVia(page, 'currentDiagram')).error).toBeNull();
  const md = asText((await writtenFiles(page, '.md'))[0]!);

  expect(md).toContain('Billing');
  expect(md).not.toContain('Issue token');
  expect(md).not.toContain('/oauth/token');
  // следующая сессия: вход в контракты другой связи и добавление контракта
  await reopenChat(page);
  await selectEdge(page, 'Auth Service', 'Billing');
  await enterContracts(page);
  await page.getByRole('button', { name: 'Add contract' }).click();
  await expect(editor(page)).toBeVisible();
  const after = await diskC(
    page,
    cPath,
    (contractsFile) => contractsFile.edges.e_auth_bill?.length === 1,
  );

  expect(Object.keys(after.edges)).toEqual(['e_auth_bill']);
  // прежний файл с контрактами удалённой связи лежит рядом, полоса называет его (SSD-893)
  await keptBeside(page, cPath, contractsFile);
});

test('SSD-893, S-8 связь с контрактами удалена в приложении: без вопроса, один шаг, C не читан и не писан; «Отменить» возвращает её с контрактами', async ({
  page,
}) => {
  const { cPath } = await openWorld(page, indexOnly());
  const sPath = sPathOf(cPath);
  const contractsFile = cText(await schemaIdOf(page, cPath), { e_web_auth: [TOKEN] });

  await seed(page, cPath, contractsFile);
  await reopenChat(page);
  await setAutosave(page, true);
  await startLog(page);
  await selectEdge(page, 'Web App', 'Auth Service');
  await tid(page, 'inspector-delete').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await diskText(page, sPath, (content) => content !== null && !content.includes('e_web_auth'));
  await saved(page);
  await page.keyboard.press(UNDO);
  await diskText(page, sPath, (content) => content !== null && content.includes('e_web_auth'));
  await saved(page);
  expect(touches(await takeLog(page), cPath)).toEqual([]);
  // шаг был один: отменять больше нечего
  await expect(tid(page, 'btn-undo').first()).toBeDisabled();
  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first()).toContainText('Issue token');
  expect(await fileText(page, cPath)).toBe(contractsFile);
  expect(await copiesOf(page, cPath)).toEqual([]);
});

test('С-10 сироты от удаления в 0.1.0: ничего не видно (вид, счётчик, экспорт), уходят с первой записью C', async ({
  page,
}) => {
  const { cPath } = await openWorld(page, {
    ...tokenWorld(),
    edges: tokenWorld().edges.map((edge) =>
      edge.id === 'e_web_auth' ? { ...edge, count: 1 } : edge,
    ),
    contracts: { e_web_auth: [TOKEN], e_gone: [GHOST] },
  });
  const sPath = sPathOf(cPath);
  const id = await schemaIdOf(page, cPath);
  // C положен putFile и в снимок попадёт с первой записью приложения: ожидаемые байты — те, что положил openWorld
  const c0 = cText(id, { e_web_auth: [TOKEN], e_gone: [GHOST] });

  // правка листа C не читает и не пишет: сирота лежит в файле
  await startLog(page);
  await moveAndSaveSchema(page, sPath);
  expect(touches(await takeLog(page), cPath)).toEqual([]);
  expect(await fileText(page, cPath)).toBe(c0);
  // экспорт: контракт живой связи есть, сироты нет
  expect((await exportVia(page, 'currentDiagram')).error).toBeNull();
  const md = asText((await writtenFiles(page, '.md'))[0]!);

  expect(md).toContain('Issue token');
  expect(md).not.toContain('Ghost call');
  // вид и счётчик — от связи схемы
  await selectEdge(page, 'Web App', 'Auth Service');
  await expect(tid(page, 'contracts-entry')).toHaveAccessibleName('Contracts (1)');
  await enterContracts(page);
  await expect(rows(page)).toHaveCount(1);
  await expect(page.getByText('Ghost call')).toHaveCount(0);
  await page.getByRole('button', { name: 'Add contract' }).click();
  await expect(editor(page)).toBeVisible();
  await blurField(page);
  const after = await diskC(
    page,
    cPath,
    (contractsFile) => contractsFile.edges.e_web_auth?.length === 2,
  );

  expect(Object.keys(after.edges)).toEqual(['e_web_auth']);
  expect(after.edges.e_web_auth![0]!.id).toBe('c_token');
  // а прежний файл с ними лежит рядом (SSD-893)
  await keptBeside(page, cPath, c0);
});
