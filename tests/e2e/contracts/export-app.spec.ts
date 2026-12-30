// Export of contracts from the app, both views of the export window (docs/contracts/requirements.md). The Markdown
// details are unit-tested in tests/export/contracts/spec.test.ts; the reference is
// tests/fixtures/export/chat.expected.md.txt.
import { expect, test, type Browser, type Page } from '@playwright/test';
import { setType, byTestId } from '@tests/e2e/editor/support';
import {
  asText,
  fixture,
  seedProjects,
  writtenFiles,
  type Written,
} from '@tests/e2e/export/support';
import {
  addPayments,
  CORRUPT,
  enterAuth,
  exportVia,
  moveAndSaveSchema,
  promised,
  put,
  reopenChat,
  schemaIdOf,
  setAutosave,
  startLog,
  takeLog,
  writesTo,
} from '@tests/fixtures/contracts/states';
import {
  blurField,
  box,
  editor,
  rows,
  schemaPathOf,
  TOKEN,
  tokenWorld,
} from '@tests/fixtures/contracts/two-files';
import { createHttpEntry } from '@/model/fixtures-contracts';
import { fileText, openWorld, selectEdge } from './support/world';

function base(path: string) {
  return path.split('/').pop()!;
}

async function markdownOf(page: Page): Promise<Written[]> {
  return writtenFiles(page, '.md');
}

const CHARGE = createHttpEntry('c_charge', {
  title: 'Charge card',
  method: 'POST',
  path: '/charge',
});

test.describe('ru', () => {
  test.use({ locale: 'ru-RU' });

  test('ru: from the schema view, contracts never opened: "Contracts" after "Connections", fields, codes', async ({
    page,
  }) => {
    await openWorld(page, tokenWorld());

    const out = await exportVia(page, 'currentDiagram', { format: 'markdown', language: 'ru' });

    expect(out.error).toBeNull();
    const markdownFile = await markdownOf(page);

    expect(markdownFile).toHaveLength(1);
    const text = asText(markdownFile[0]!);
    const links = text.search(/^#+ Связи$/m);
    const contracts = text.search(/^#+ Контракты$/m);

    expect(links).toBeGreaterThan(-1);
    expect(contracts).toBeGreaterThan(links);
    const tail = text.slice(contracts);

    expect(tail).toContain('Web App → Auth Service');
    expect(tail).toContain('Issue token');
    expect(tail).toContain('POST /oauth/token');
    expect(tail).toContain('| Поле | Тип | Обязательное | Описание |');
    expect(tail).toContain('username');
    expect(tail).toMatch(/\b401\b/);
  });

  test('ru: from the schema view, contracts never opened: export does not write them, the phase is unchanged', async ({
    page,
  }) => {
    const { contractsPath } = await openWorld(page, tokenWorld());

    await startLog(page);
    const out = await exportVia(page, 'currentDiagram', { format: 'markdown', language: 'ru' });

    expect(out.error).toBeNull();
    expect(writesTo(await takeLog(page), contractsPath)).toEqual([]);
  });

  test('without contracts: the "чат" spec is byte for byte the 0.1.0 sample', async ({ page }) => {
    await seedProjects(page, [
      {
        folder: 'chat-app',
        id: 'prj_chatex',
        name: 'Chat App',
        schemas: [
          {
            id: 'sch_chatex',
            file: 'schemas/system-overview.json',
            name: 'Обзор системы',
            text: fixture('chat.schema.json'),
          },
        ],
      },
    ]);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/?storage=session');
    await byTestId(page, 'project-row').filter({ hasText: 'Chat App' }).click();
    await byTestId(page, 'schema-item').filter({ hasText: 'Обзор системы' }).click();
    await expect(byTestId(page, 'title-block')).toContainText('Обзор системы');
    const out = await exportVia(page, 'currentDiagram', { format: 'markdown', language: 'ru' });

    expect(out.error).toBeNull();
    const markdownFile = await markdownOf(page);

    expect(markdownFile).toHaveLength(1);
    expect(asText(markdownFile[0]!)).toBe(fixture('chat.expected.md.txt'));
    expect(asText(markdownFile[0]!)).not.toContain('Контракты');
  });

  test('edge type changed to gRPC: "POST /oauth/token" in the spec is marked "(HTTP form)"', async ({
    page,
  }) => {
    await openWorld(page, tokenWorld());
    await selectEdge(page, 'Web App', 'Auth Service');
    await setType(page, 'gRPC');
    const out = await exportVia(page, 'currentDiagram', { format: 'markdown', language: 'ru' });

    expect(out.error).toBeNull();
    const text = asText((await markdownOf(page))[0]!);
    const at = text.indexOf('POST /oauth/token');

    expect(at).toBeGreaterThan(-1);
    expect(text).toContain('(форма HTTP)');
  });
});

for (const key of [
  { language: 'uk', locale: 'uk-UA', section: 'Контракти' },
  { language: 'en', locale: 'en-US', section: 'Contracts' },
] as const) {
  test.describe(key.language, () => {
    test.use({ locale: key.locale });

    test(`${key.language}: the "${key.section}" section, "POST" and "401" are not translated (not en by default)`, async ({
      page,
    }) => {
      await openWorld(page, tokenWorld());
      const out = await exportVia(page, 'currentDiagram', {
        format: 'markdown',
        language: key.language,
      });

      expect(out.error).toBeNull();
      const text = asText((await markdownOf(page))[0]!);

      expect(text).toMatch(new RegExp(`^#+ ${key.section}$`, 'm'));
      expect(text).toContain('POST /oauth/token');
      expect(text).toMatch(/\b401\b/);
      expect(text).not.toMatch(/^#+ Контракты$/m);
    });
  });
}

test.describe('en', () => {
  test.use({ locale: 'en-US' });

  test('export from the schema view reads the contracts, a later sheet write does not write them; the entry is the same list', async ({
    page,
  }) => {
    const { contractsPath } = await openWorld(page, tokenWorld());
    const out = await exportVia(page, 'currentDiagram');

    expect(out.error).toBeNull();
    expect(asText((await markdownOf(page))[0]!)).toContain('Issue token');
    await startLog(page);
    await moveAndSaveSchema(page, schemaPathOf(contractsPath));
    const log = await takeLog(page);

    expect(writesTo(log, schemaPathOf(contractsPath)).length).toBeGreaterThan(0);
    expect(writesTo(log, contractsPath)).toEqual([]);
    await enterAuth(page);
    await expect(rows(page)).toHaveCount(1);
  });

  test('an unsaved description gets into the spec from the contracts and schema views; the contracts file on disk is unchanged', async ({
    page,
  }) => {
    const { contractsPath } = await openWorld(page, tokenWorld(), { schemaName: 'Overview' });

    await setAutosave(page, { isOn: false });
    await enterAuth(page);
    await rows(page).first().click();
    await page.getByRole('button', { name: 'Edit' }).click();
    await box(editor(page), 'Behavior').fill('Fresh unsaved text');
    await blurField(page);
    const before = await fileText(page, contractsPath);
    const fromContracts = await exportVia(page, 'currentDiagram');

    expect(fromContracts.error).toBeNull();
    expect(asText((await markdownOf(page))[0]!)).toContain('Fresh unsaved text');
    // In the contract editor the way back to the sheet is the schema crumb.
    await page.getByRole('button', { name: 'Overview', exact: true }).click();
    await expect(byTestId(page, 'canvas-node')).toHaveCount(3);
    const fromSchema = await exportVia(page, 'currentDiagram');

    expect(fromSchema.error).toBeNull();
    const text = asText((await markdownOf(page))[0]!);

    expect(text).toContain('Fresh unsaved text');
    expect(text).not.toContain('| abc');
    expect(await fileText(page, contractsPath)).toBe(before);
  });

  const blocked: {
    state: string;
    setup: (page: Page) => Promise<string>;
  }[] = [
    {
      state: 'not found, but the index gives the edge contracts',
      setup: async (page) => (await openWorld(page, promised())).contractsPath,
    },
    {
      state: 'damaged',
      setup: async (page) => {
        const { contractsPath } = await openWorld(page, promised());

        await put(page, contractsPath, CORRUPT);

        return contractsPath;
      },
    },
    {
      state: 'belongs to another schema of the project',
      setup: async (page) => {
        const { contractsPath } = await openWorld(page, { ...tokenWorld(), contracts: null });

        await moveAndSaveSchema(page, schemaPathOf(contractsPath));
        await addPayments(page, 'schemas/payments.json');
        await reopenChat(page);
        await put(
          page,
          contractsPath,
          JSON.stringify({ formatVersion: 1, schemaId: 'sch_payments', edges: {} }),
        );

        return contractsPath;
      },
    },
    {
      state: 'written by a newer version',
      setup: async (page) => {
        const { contractsPath } = await openWorld(page, { ...tokenWorld(), contracts: null });

        await moveAndSaveSchema(page, schemaPathOf(contractsPath));
        const sid = await schemaIdOf(page, contractsPath);

        await put(
          page,
          contractsPath,
          JSON.stringify({ formatVersion: 2, schemaId: sid, edges: {} }),
        );

        return contractsPath;
      },
    },
    {
      state: 'read error',
      setup: async (page) => {
        const { contractsPath } = await openWorld(page, tokenWorld());

        await page.route('**/src/storage/projects/contracts/contracts.ts*', (route) =>
          route.abort(),
        );

        return contractsPath;
      },
    },
    {
      state: 'the path of the contracts file is taken by another schema',
      setup: async (page) => {
        const { contractsPath } = await openWorld(page, tokenWorld());

        await moveAndSaveSchema(page, schemaPathOf(contractsPath));
        await addPayments(page, `schemas/${base(contractsPath)}`);
        await reopenChat(page);

        return contractsPath;
      },
    },
  ];

  for (const key of blocked) {
    test(`${key.state}: an export error with the path of the contracts file, no spec, file untouched`, async ({
      page,
    }) => {
      const contractsPath = await key.setup(page);
      const held = await fileText(page, contractsPath);

      await startLog(page);
      const out = await exportVia(page, 'currentDiagram');

      expect(out.error).not.toBeNull();
      expect(out.error).toContain(contractsPath);
      expect(out.error).toContain('Diagram 1');
      expect(out.success).toBe(0);
      expect(await markdownOf(page)).toEqual([]);
      expect(writesTo(await takeLog(page), contractsPath)).toEqual([]);
      expect(await fileText(page, contractsPath)).toBe(held);

      if (key.state.startsWith('the path')) {
        // The schema is still saved.
        await startLog(page);
        await moveAndSaveSchema(page, schemaPathOf(contractsPath));
        expect(writesTo(await takeLog(page), contractsPath)).toEqual([]);
        expect(await fileText(page, contractsPath)).toBe(held);
      }
    });
  }

  /** The project "Chat": Overview with contracts and a copy, Payments, with its own contracts file or none. */
  interface TwoSchemas {
    hasContracts: boolean;
    paymentsContracts?: string;
  }

  async function twoSchemas(
    page: Page,
    { hasContracts, paymentsContracts }: TwoSchemas,
  ): Promise<string> {
    const world = hasContracts ? tokenWorld() : { ...tokenWorld(), contracts: null };
    const { contractsPath } = await openWorld(page, world);

    await moveAndSaveSchema(page, schemaPathOf(contractsPath));
    await addPayments(page, 'schemas/payments.json', { isClone: true });
    await reopenChat(page);

    if (hasContracts) {
      // A reload loses files put by the handle before the app's first write, so they are put after the open.
      await put(
        page,
        contractsPath,
        JSON.stringify({
          formatVersion: 1,
          schemaId: await schemaIdOf(page, contractsPath),
          edges: { e_web_auth: [TOKEN] },
        }),
      );
      const paymentsContractsPath = contractsPath.replace(/[^/]+$/, 'payments.contracts.json');

      await put(
        page,
        paymentsContractsPath,
        paymentsContracts ??
          JSON.stringify({
            formatVersion: 1,
            schemaId: 'sch_payments',
            edges: { e_web_auth: [CHARGE] },
          }),
      );
    }

    return contractsPath;
  }

  async function freshPage(browser: Browser): Promise<Page> {
    const context = await browser.newContext({ locale: 'en-US' });

    return context.newPage();
  }

  function isIndex(written: Written): boolean {
    return base(written.path) === 'index.md';
  }

  test('whole project: each schema has its own contracts (no piling up of others)', async ({
    page,
  }) => {
    await twoSchemas(page, { hasContracts: true });
    const out = await exportVia(page, 'wholeProject');

    expect(out.error).toBeNull();
    const markdownFile = await markdownOf(page);

    expect(markdownFile.find(isIndex)).toBeDefined();
    const others = markdownFile.filter((written) => !isIndex(written)).map(asText);

    expect(others).toHaveLength(2);
    const overview = others.find((text) => text.includes('Issue token'))!;
    const payments = others.find((text) => text.includes('Charge card'))!;

    expect(overview).toBeDefined();
    expect(payments).toBeDefined();
    expect(overview).not.toContain('Charge card');
    expect(payments).not.toContain('Issue token');

    for (const text of [overview, payments]) {
      expect(text).toMatch(/^#+ Contracts$/m);
    }
  });

  test('whole project: the table of contents is byte for byte as without contracts', async ({
    page,
    browser,
  }) => {
    await twoSchemas(page, { hasContracts: true });
    const out = await exportVia(page, 'wholeProject');

    expect(out.error).toBeNull();
    const index = (await markdownOf(page)).find(isIndex);

    expect(index).toBeDefined();
    const plain = await freshPage(browser);

    await twoSchemas(plain, { hasContracts: false });
    const plainOut = await exportVia(plain, 'wholeProject');

    expect(plainOut.error).toBeNull();
    const plainMarkdown = await markdownOf(plain);
    const plainIndex = plainMarkdown.find(isIndex);

    expect(plainIndex).toBeDefined();
    expect(
      plainMarkdown
        .filter((written) => !isIndex(written))
        .map(asText)
        .join('\n'),
    ).not.toContain('Contracts');
    expect(index!.bytes).toEqual(plainIndex!.bytes);
    await plain.context().close();
  });

  test('whole project, contracts of the second schema damaged: an error with the file path, no success and no files', async ({
    page,
  }) => {
    const contractsPath = await twoSchemas(page, {
      hasContracts: true,
      paymentsContracts: CORRUPT,
    });
    const out = await exportVia(page, 'wholeProject');

    expect(out.error).not.toBeNull();
    expect(out.error).toContain('payments.contracts.json');
    expect(out.error).not.toContain(base(contractsPath));
    expect(out.success).toBe(0);
    expect(out.names).toEqual([]);
    expect(await markdownOf(page)).toEqual([]);
  });

  const shots = async (page: Page) => {
    const result: Record<string, number[]> = {};

    for (const format of ['svg', 'png'] as const) {
      const out = await exportVia(page, 'currentDiagram', { format });

      expect(out.error).toBeNull();
      const files = await writtenFiles(page, `.${format}`);

      expect(files).toHaveLength(1);
      result[format] = files[0]!.bytes;
    }

    return result;
  };

  test('PNG and SVG: with a damaged contracts file the same bytes as with contracts, no error', async ({
    page,
  }) => {
    const { contractsPath } = await openWorld(page, tokenWorld());
    const withContracts = await shots(page);

    await put(page, contractsPath, CORRUPT);
    const corrupt = await shots(page);

    expect(corrupt.svg).toEqual(withContracts.svg);
    expect(corrupt.png).toEqual(withContracts.png);
  });

  test('PNG and SVG: without contracts the same bytes as with contracts, no error', async ({
    page,
    browser,
  }) => {
    await openWorld(page, tokenWorld());
    const withContracts = await shots(page);
    const plain = await freshPage(browser);

    await openWorld(plain, { ...tokenWorld(), contracts: null });
    const none = await shots(plain);

    expect(none.svg).toEqual(withContracts.svg);
    expect(none.png).toEqual(withContracts.png);
    await plain.context().close();
  });
});
