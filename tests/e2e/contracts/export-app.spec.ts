// SSD-479 CT-T6, группа «экспорт»: US-17 из приложения — S-17.1, S-17.2, S-17.6, S-17.7, S-17.10…S-17.14, S-15.4,
// вторая половина S-16.17 (экспорт при занятом пути C). Переносы SSD-564: подписи на языке интерфейса (не en),
// своя схема — свои контракты при «весь проект» (без накопления чужих), экспорт не меняет фазу контрактов
// (после экспорта из вида схемы запись листа не пишет C), оглавление проекта побайтно то же, что без контрактов.
// Тексты Markdown по отдельности (ограды, метки, экранирование — S-17.3…S-17.5, S-17.8, S-17.9) — юниты
// tests/export/contracts/spec.test.ts; здесь — путь из окна экспорта обоих видов. Ожидания — из сценариев
// requirements.md US-17 и эталона 0.1.0 tests/fixtures/export/chat.expected.md.txt (не менялся с 13c748f).
import { expect, test, type Browser, type Page } from '@playwright/test';
import { setType, tid } from '@tests/e2e/editor/support';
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
  sPathOf,
  TOKEN,
  tokenWorld,
} from '@tests/fixtures/contracts/two-files';
import { fileText, http, openWorld, selectEdge } from './support/world';

function base(path: string) {
  return path.split('/').pop()!;
}

async function mdOf(page: Page): Promise<Written[]> {
  return writtenFiles(page, '.md');
}

const CHARGE = http('c_charge', { title: 'Charge card', method: 'POST', path: '/charge' });

test.describe('ru', () => {
  test.use({ locale: 'ru-RU' });

  test('S-17.1 / S-17.7 ru: из вида схемы, C не открывался — «Контракты» после «Связи», поля, коды; фаза прежняя', async ({
    page,
  }) => {
    const { cPath } = await openWorld(page, tokenWorld());

    await startLog(page);
    const out = await exportVia(page, 'currentDiagram', 'markdown', 'ru');

    expect(out.error).toBeNull();
    const md = await mdOf(page);

    expect(md).toHaveLength(1);
    const text = asText(md[0]!);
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
    expect(writesTo(await takeLog(page), cPath)).toEqual([]);
  });

  test('S-17.2 без контрактов: спека «чата» байт в байт равна эталону 0.1.0', async ({ page }) => {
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
    await tid(page, 'project-row').filter({ hasText: 'Chat App' }).click();
    await tid(page, 'schema-item').filter({ hasText: 'Обзор системы' }).click();
    await expect(tid(page, 'title-block')).toContainText('Обзор системы');
    const out = await exportVia(page, 'currentDiagram', 'markdown', 'ru');

    expect(out.error).toBeNull();
    const md = await mdOf(page);

    expect(md).toHaveLength(1);
    expect(asText(md[0]!)).toBe(fixture('chat.expected.md.txt'));
    expect(asText(md[0]!)).not.toContain('Контракты');
  });

  test('S-15.4 тип связи сменён на gRPC: «POST /oauth/token» в спеке с отметкой «(форма HTTP)»', async ({
    page,
  }) => {
    await openWorld(page, tokenWorld());
    await selectEdge(page, 'Web App', 'Auth Service');
    await setType(page, 'gRPC');
    const out = await exportVia(page, 'currentDiagram', 'markdown', 'ru');

    expect(out.error).toBeNull();
    const text = asText((await mdOf(page))[0]!);
    const at = text.indexOf('POST /oauth/token');

    expect(at).toBeGreaterThan(-1);
    expect(text).toContain('(форма HTTP)');
  });
});

for (const key of [
  { lng: 'uk', locale: 'uk-UA', section: 'Контракти' },
  { lng: 'en', locale: 'en-US', section: 'Contracts' },
] as const) {
  test.describe(key.lng, () => {
    test.use({ locale: key.locale });
    test(`S-17.7 ${key.lng}: раздел «${key.section}», «POST» и «401» не переведены (перенос SSD-564: не en по умолчанию)`, async ({
      page,
    }) => {
      await openWorld(page, tokenWorld());
      const out = await exportVia(page, 'currentDiagram', 'markdown', key.lng);

      expect(out.error).toBeNull();
      const text = asText((await mdOf(page))[0]!);

      expect(text).toMatch(new RegExp(`^#+ ${key.section}$`, 'm'));
      expect(text).toContain('POST /oauth/token');
      expect(text).toMatch(/\b401\b/);
      expect(text).not.toMatch(/^#+ Контракты$/m);
    });
  });
}

test.describe('en', () => {
  test.use({ locale: 'en-US' });

  test('S-17.1 / перенос SSD-564 «смена фазы»: экспорт из вида схемы читает C, но запись листа после него C не пишет; вход — тот же список', async ({
    page,
  }) => {
    const { cPath } = await openWorld(page, tokenWorld());
    const out = await exportVia(page, 'currentDiagram');

    expect(out.error).toBeNull();
    expect(asText((await mdOf(page))[0]!)).toContain('Issue token');
    await startLog(page);
    await moveAndSaveSchema(page, sPathOf(cPath));
    const log = await takeLog(page);

    expect(writesTo(log, sPathOf(cPath)).length).toBeGreaterThan(0);
    expect(writesTo(log, cPath)).toEqual([]);
    await enterAuth(page);
    await expect(rows(page)).toHaveCount(1);
  });

  test('S-17.13 несохранённое описание попадает в спеку из вида контрактов и из вида схемы; C на диске прежний', async ({
    page,
  }) => {
    const { cPath } = await openWorld(page, tokenWorld(), { schemaName: 'Overview' });

    await setAutosave(page, false);
    await enterAuth(page);
    await rows(page).first().click();
    await page.getByRole('button', { name: 'Edit' }).click();
    await box(editor(page), 'Behavior').fill('Fresh unsaved text');
    await blurField(page);
    const before = await fileText(page, cPath);
    const fromContracts = await exportVia(page, 'currentDiagram');

    expect(fromContracts.error).toBeNull();
    expect(asText((await mdOf(page))[0]!)).toContain('Fresh unsaved text');
    // в правке контракта путь к листу — крошка схемы «Overview»
    await page.getByRole('button', { name: 'Overview', exact: true }).click();
    await expect(tid(page, 'canvas-node')).toHaveCount(3);
    const fromSchema = await exportVia(page, 'currentDiagram');

    expect(fromSchema.error).toBeNull();
    const text = asText((await mdOf(page))[0]!);

    expect(text).toContain('Fresh unsaved text');
    expect(text).not.toContain('| abc');
    expect(await fileText(page, cPath)).toBe(before);
  });

  const blocked: {
    state: string;
    setup: (page: Page) => Promise<string>;
  }[] = [
    {
      state: 'не найден, а по индексу у связи есть контракты',
      setup: async (page) => (await openWorld(page, promised())).cPath,
    },
    {
      state: 'повреждён',
      setup: async (page) => {
        const { cPath } = await openWorld(page, promised());

        await put(page, cPath, CORRUPT);

        return cPath;
      },
    },
    {
      state: 'принадлежит другой схеме проекта',
      setup: async (page) => {
        const { cPath } = await openWorld(page, { ...tokenWorld(), contracts: null });

        await moveAndSaveSchema(page, sPathOf(cPath));
        await addPayments(page, 'schemas/payments.json');
        await reopenChat(page);
        await put(
          page,
          cPath,
          JSON.stringify({ formatVersion: 1, schemaId: 'sch_payments', edges: {} }),
        );

        return cPath;
      },
    },
    {
      state: 'записан более новой версией',
      setup: async (page) => {
        const { cPath } = await openWorld(page, { ...tokenWorld(), contracts: null });

        await moveAndSaveSchema(page, sPathOf(cPath));
        const sid = await schemaIdOf(page, cPath);

        await put(page, cPath, JSON.stringify({ formatVersion: 2, schemaId: sid, edges: {} }));

        return cPath;
      },
    },
    {
      state: 'ошибка чтения',
      setup: async (page) => {
        const { cPath } = await openWorld(page, tokenWorld());

        await page.route('**/src/storage/projects/contracts.ts*', (route) => route.abort());

        return cPath;
      },
    },
    {
      state: 'путь файла контрактов занят другой схемой (S-16.17, вторая половина)',
      setup: async (page) => {
        const { cPath } = await openWorld(page, tokenWorld());

        await moveAndSaveSchema(page, sPathOf(cPath));
        await addPayments(page, `schemas/${base(cPath)}`);
        await reopenChat(page);

        return cPath;
      },
    },
  ];

  for (const key of blocked) {
    test(`S-17.11 ${key.state}: ошибка экспорта с путём C, спеки нет, C не тронут`, async ({
      page,
    }) => {
      const cPath = await key.setup(page);
      const held = await fileText(page, cPath);

      await startLog(page);
      const out = await exportVia(page, 'currentDiagram');

      expect(out.error).not.toBeNull();
      expect(out.error).toContain(cPath);
      expect(out.error).toContain('Diagram 1');
      expect(out.success).toBe(0);
      expect(await mdOf(page)).toEqual([]);
      expect(writesTo(await takeLog(page), cPath)).toEqual([]);
      expect(await fileText(page, cPath)).toBe(held);

      if (key.state.startsWith('путь')) {
        // S-16.17: схема при этом сохраняется
        await startLog(page);
        await moveAndSaveSchema(page, sPathOf(cPath));
        expect(writesTo(await takeLog(page), cPath)).toEqual([]);
        expect(await fileText(page, cPath)).toBe(held);
      }
    });
  }

  /** Проект «Chat»: Overview (TOKEN) и копия Payments со своим C; `withC=false` — те же схемы без файлов C. */
  async function twoSchemas(page: Page, withC: boolean, paymentsC?: string): Promise<string> {
    const world = withC ? tokenWorld() : { ...tokenWorld(), contracts: null };
    const { cPath } = await openWorld(page, world);

    await moveAndSaveSchema(page, sPathOf(cPath));
    await addPayments(page, 'schemas/payments.json', true);
    await reopenChat(page);

    if (withC) {
      // reload теряет файлы, положенные ручкой до первой записи приложением: C обеих схем — после открытия
      await put(
        page,
        cPath,
        JSON.stringify({
          formatVersion: 1,
          schemaId: await schemaIdOf(page, cPath),
          edges: { e_web_auth: [TOKEN] },
        }),
      );
      const payC = cPath.replace(/[^/]+$/, 'payments.contracts.json');

      await put(
        page,
        payC,
        paymentsC ??
          JSON.stringify({
            formatVersion: 1,
            schemaId: 'sch_payments',
            edges: { e_web_auth: [CHARGE] },
          }),
      );
    }

    return cPath;
  }

  async function freshPage(browser: Browser): Promise<Page> {
    const ctx = await browser.newContext({ locale: 'en-US' });

    return ctx.newPage();
  }

  test('S-17.6 весь проект: у каждой схемы свои контракты (без накопления чужих), оглавление байт в байт как без контрактов', async ({
    page,
    browser,
  }) => {
    await twoSchemas(page, true);
    const out = await exportVia(page, 'wholeProject');

    expect(out.error).toBeNull();
    const md = await mdOf(page);
    const byName = (name: string) => md.find((written) => base(written.path) === name);
    const index = byName('index.md');

    expect(index).toBeDefined();
    const others = md.filter((written) => base(written.path) !== 'index.md').map(asText);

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

    const plain = await freshPage(browser);

    await twoSchemas(plain, false);
    const plainOut = await exportVia(plain, 'wholeProject');

    expect(plainOut.error).toBeNull();
    const plainMd = await mdOf(plain);
    const plainIndex = plainMd.find((written) => base(written.path) === 'index.md');

    expect(plainIndex).toBeDefined();
    expect(
      plainMd
        .filter((written) => base(written.path) !== 'index.md')
        .map(asText)
        .join('\n'),
    ).not.toContain('Contracts');
    expect(index!.bytes).toEqual(plainIndex!.bytes);
    await plain.context().close();
  });

  test('S-17.12 весь проект, C второй схемы повреждён: ошибка с путём C второй схемы, успеха и файлов нет', async ({
    page,
  }) => {
    const cPath = await twoSchemas(page, true, CORRUPT);
    const out = await exportVia(page, 'wholeProject');

    expect(out.error).not.toBeNull();
    expect(out.error).toContain('payments.contracts.json');
    expect(out.error).not.toContain(base(cPath));
    expect(out.success).toBe(0);
    expect(out.names).toEqual([]);
    expect(await mdOf(page)).toEqual([]);
  });

  /** PNG и SVG открытой схемы: без ошибки, по одному файлу. */
  const shots = async (page: Page) => {
    const result: Record<string, number[]> = {};

    for (const format of ['svg', 'png'] as const) {
      const out = await exportVia(page, 'currentDiagram', format);

      expect(out.error).toBeNull();
      const files = await writtenFiles(page, `.${format}`);

      expect(files).toHaveLength(1);
      result[format] = files[0]!.bytes;
    }

    return result;
  };

  test('S-17.10 / S-17.14 PNG и SVG: с повреждённым C — те же байты, что с контрактами, без ошибки', async ({
    page,
  }) => {
    const { cPath } = await openWorld(page, tokenWorld());
    const withC = await shots(page);

    await put(page, cPath, CORRUPT);
    const corrupt = await shots(page);

    expect(corrupt.svg).toEqual(withC.svg);
    expect(corrupt.png).toEqual(withC.png);
  });

  test('S-17.10 / S-17.14 PNG и SVG: без контрактов — те же байты, что с контрактами, без ошибки', async ({
    page,
    browser,
  }) => {
    await openWorld(page, tokenWorld());
    const withC = await shots(page);
    const plain = await freshPage(browser);

    await openWorld(plain, { ...tokenWorld(), contracts: null });
    const none = await shots(plain);

    expect(none.svg).toEqual(withC.svg);
    expect(none.png).toEqual(withC.png);
    await plain.context().close();
  });
});
