// The chain entry button while the contracts file is locked: "!", a mark in the name, a title (docs/contracts/ux.md).
// Key texts are typed by hand.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { byTestId } from '@tests/e2e/editor/support';
import { QUEUE_WORLD, clickEdge, enterContracts, openWorld } from './support/world';

const LANGUAGE = {
  en: [
    'en-US',
    'Contracts Order Service ⇄ Billing via Orders Queue',
    ': contracts file unavailable',
    'Contracts (2)',
  ],
  ru: [
    'ru-RU',
    'Контракты Order Service ⇄ Billing через Orders Queue',
    ': файл контрактов недоступен',
    'Контракты (2)',
  ],
  uk: [
    'uk-UA',
    'Контракти Order Service ⇄ Billing через Orders Queue',
    ': файл контрактів недоступний',
    'Контракти (2)',
  ],
} as const;
const BAD: [string, string, string][] = [
  ['damaged JSON', '{,"formatVersion":1}', 'danger'],
  ['newer version file', '{"formatVersion":2,"schemaId":"x","edges":{}}', 'warning'],
];

function back(page: Page) {
  return page.getByRole('button', { name: /^(Back to diagram|До схеми|К схеме)$/ }).first();
}

/** The lock appears at the first read, so one edge is entered with a replaced file before returning to the sheet. */
async function blockViaSingle(page: Page, raw: string): Promise<void> {
  const { contractsPath } = await openWorld(page, QUEUE_WORLD);

  await page.evaluate(([path, text]) => window.__SSD_TEST__!.putFile(path!, text!), [
    contractsPath,
    raw,
  ] as const);
  await clickEdge(page, 'e_oq');
  await enterContracts(page);
  await expect(byTestId(page, 'contracts-block-text')).toBeVisible();
  await back(page).click();
  await expect(page.locator('.react-flow')).toHaveCount(1);
}

async function chain(page: Page) {
  await clickEdge(page, 'e_oq');
  await clickEdge(page, 'e_qb', 'Shift');

  return byTestId(page, 'contracts-entry');
}

for (const [language, [locale, chainName, mark, single]] of Object.entries(LANGUAGE)) {
  test.describe(`language ${language}`, () => {
    test.use({ locale });

    for (const [label, raw, tone] of BAD) {
      test(`the chain is blocked: ${label}`, async ({ page }) => {
        await blockViaSingle(page, raw);
        const entry = await chain(page);

        await expect(entry).toHaveCount(1);
        await expect(page.getByRole('button', { name: chainName + mark, exact: true })).toHaveCount(
          1,
        );
        await expect(entry).toHaveAttribute('title', chainName + mark);
        const pill = entry.getByTestId('contracts-entry-count');

        await expect(pill).toHaveCount(1);
        await expect(pill).toBeVisible();
        await expect(pill).toHaveText('!');
        await expect(pill).toHaveAttribute('data-tone', tone);
        await expect(pill).toHaveAttribute('aria-hidden', 'true');
        // The button still works and opens the lock panel.
        await entry.click();
        await expect(byTestId(page, 'contracts-view')).toBeVisible();
      });
    }

    test('one edge while blocked: the name and the title carry the mark, the pill shows "!"', async ({
      page,
    }) => {
      await blockViaSingle(page, BAD[0]![1]);
      await clickEdge(page, 'e_oq');
      const entry = byTestId(page, 'contracts-entry');

      await expect(entry).toHaveAccessibleName(single + mark);
      await expect(entry).toHaveAttribute('title', single + mark);
      await expect(entry.getByTestId('contracts-entry-count')).toHaveText('!');
    });

    test('without blocking the chain is as before: name, no pill, no title', async ({ page }) => {
      await openWorld(page, QUEUE_WORLD);
      const entry = await chain(page);

      await expect(entry).toHaveAccessibleName(chainName, { exact: true } as never);
      expect(await entry.getAttribute('aria-label')).toBe(chainName);
      expect(await entry.getAttribute('title')).toBeNull();
      await expect(entry.getByTestId('contracts-entry-count')).toHaveCount(0);
    });
  });
}

test.describe('axe', () => {
  test.use({ locale: 'en-US' });

  test('inspector with a blocked chain: serious/critical 0', async ({ page }) => {
    await blockViaSingle(page, BAD[0]![1]);
    await chain(page);
    await expect(
      byTestId(page, 'contracts-entry').getByTestId('contracts-entry-count'),
    ).toBeVisible();
    const result = await new AxeBuilder({ page }).include('[data-testid=inspector]').analyze();
    const bad = result.violations.filter(
      (violation) => violation.impact === 'serious' || violation.impact === 'critical',
    );

    expect(bad.map((violation) => violation.id)).toEqual([]);
    expect(result.passes.length).toBeGreaterThan(3);
  });

  const axeOf = async (page: Page) => {
    const result = await new AxeBuilder({ page }).include('[data-testid=inspector]').analyze();

    return result.violations.map(
      (violation) =>
        `${violation.id}:${violation.impact}:${violation.nodes.map((node) => node.target.join('|')).join(',')}`,
    );
  };

  test('control: axe of one blocked edge', async ({ page }) => {
    await blockViaSingle(page, BAD[0]![1]);
    await clickEdge(page, 'e_oq');
    await expect(
      byTestId(page, 'contracts-entry').getByTestId('contracts-entry-count'),
    ).toBeVisible();
    console.log('AXE single-blocked', JSON.stringify(await axeOf(page)));
  });

  test('control: axe of a chain without blocking', async ({ page }) => {
    await openWorld(page, QUEUE_WORLD);
    await chain(page);
    await expect(byTestId(page, 'contracts-entry')).toHaveCount(1);
    console.log('AXE chain-clean', JSON.stringify(await axeOf(page)));
  });

  test('axe of a blocked chain (output)', async ({ page }) => {
    await blockViaSingle(page, BAD[0]![1]);
    await chain(page);
    console.log('AXE chain-blocked', JSON.stringify(await axeOf(page)));
  });
});
