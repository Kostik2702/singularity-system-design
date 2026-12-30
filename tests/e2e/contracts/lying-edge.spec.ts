// SSD-893 (tester), S-2: the contracts file has contracts of an edge that the open diagram lacks. The first edit of the
// contracts keeps the file beside and says so in a yellow bar, on three languages. The texts are typed from the table of
// the ticket (`LYING_BAR`), those of the buttons by hand.
import { expect, test } from '@playwright/test';
import { schemaIdOf, setAutosave } from '@tests/fixtures/contracts/states';
import {
  TOKEN,
  copiesOf,
  contractsOnDisk,
  keptBeside,
  saveStatus,
  tokenWorld,
} from '@tests/fixtures/contracts/two-files';
import { enterContracts, fileText, http, openWorld, selectEdge } from './support/world';

const LANGUAGES = {
  ru: { locale: 'ru-RU', dismiss: 'Закрыть', add: 'Добавить контракт' },
  en: { locale: 'en-US', dismiss: 'Dismiss', add: 'Add contract' },
  uk: { locale: 'uk-UA', dismiss: 'Закрити', add: 'Додати контракт' },
} as const;

for (const language of ['ru', 'en', 'uk'] as const) {
  test.describe(language, () => {
    const strings = LANGUAGES[language];

    test.use({ locale: strings.locale });
    test(`S-2 ${language}: a yellow bar with the path of the copy, and it is closed`, async ({
      page,
    }) => {
      const edges = { e_web_auth: [TOKEN], e_gone: [http('c_gone', { title: 'Gone' })] };
      const { contractsPath } = await openWorld(page, {
        ...tokenWorld(),
        edges: tokenWorld().edges.map((edge) =>
          edge.id === 'e_web_auth' ? { ...edge, count: 1 } : edge,
        ),
        contracts: edges,
      });
      const schemaId = await schemaIdOf(page, contractsPath);
      const was = JSON.stringify({ formatVersion: 1, schemaId, edges });

      await setAutosave(page, { isOn: true });
      await selectEdge(page, 'Web App', 'Auth Service');
      await enterContracts(page);
      expect(await copiesOf(page, contractsPath)).toEqual([]);
      await page.getByRole('button', { name: strings.add, exact: true }).click();
      const after = await contractsOnDisk(
        page,
        contractsPath,
        (contracts) => contracts.edges.e_web_auth?.length === 2,
      );

      expect(Object.keys(after.edges)).toEqual(['e_web_auth']);
      await expect(saveStatus(page)).toHaveAttribute('data-state', 'saved');
      const bar = await keptBeside(page, contractsPath, { was, language });
      const [copy] = await copiesOf(page, contractsPath);

      await page.getByRole('button', { name: strings.dismiss, exact: true }).click();
      await expect(bar).toHaveCount(0);
      await expect(page.getByText(copy!.path)).toHaveCount(0);
      expect(await fileText(page, copy!.path)).toBe(was);
    });
  });
}
