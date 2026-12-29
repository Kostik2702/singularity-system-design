// SSD-893 (tester), S-2: the contracts file has contracts of an edge that the open diagram lacks. The first edit of the
// contracts keeps the file beside and says so in a yellow bar, on three languages. The texts are typed from the table of
// the ticket (`LYING_BAR`), those of the buttons by hand.
import { expect, test } from '@playwright/test';
import { schemaIdOf, setAutosave } from '@tests/fixtures/contracts/states';
import {
  TOKEN,
  copiesOf,
  diskC,
  keptBeside,
  saveStatus,
  tokenWorld,
} from '@tests/fixtures/contracts/two-files';
import { enterContracts, fileText, http, openWorld, selectEdge } from './support/world';

const LANGS = {
  ru: { locale: 'ru-RU', dismiss: 'Закрыть', add: 'Добавить контракт' },
  en: { locale: 'en-US', dismiss: 'Dismiss', add: 'Add contract' },
  uk: { locale: 'uk-UA', dismiss: 'Закрити', add: 'Додати контракт' },
} as const;

for (const lng of ['ru', 'en', 'uk'] as const) {
  test.describe(lng, () => {
    const t = LANGS[lng];

    test.use({ locale: t.locale });
    test(`S-2 ${lng}: a yellow bar with the path of the copy, and it is closed`, async ({
      page,
    }) => {
      const edges = { e_web_auth: [TOKEN], e_gone: [http('c_gone', { title: 'Gone' })] };
      const { cPath } = await openWorld(page, {
        ...tokenWorld(),
        edges: tokenWorld().edges.map((e) => (e.id === 'e_web_auth' ? { ...e, count: 1 } : e)),
        contracts: edges,
      });
      const schemaId = await schemaIdOf(page, cPath);
      const was = JSON.stringify({ formatVersion: 1, schemaId, edges });

      await setAutosave(page, true);
      await selectEdge(page, 'Web App', 'Auth Service');
      await enterContracts(page);
      expect(await copiesOf(page, cPath)).toEqual([]);
      await page.getByRole('button', { name: t.add, exact: true }).click();
      const after = await diskC(page, cPath, (f) => f.edges.e_web_auth?.length === 2);

      expect(Object.keys(after.edges)).toEqual(['e_web_auth']);
      await expect(saveStatus(page)).toHaveAttribute('data-state', 'saved');
      const bar = await keptBeside(page, cPath, was, lng);
      const [copy] = await copiesOf(page, cPath);

      await page.getByRole('button', { name: t.dismiss, exact: true }).click();
      await expect(bar).toHaveCount(0);
      await expect(page.getByText(copy!.path)).toHaveCount(0);
      expect(await fileText(page, copy!.path)).toBe(was);
    });
  });
}
