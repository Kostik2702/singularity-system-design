// See docs/code/testing.md, "tests/e2e/export: export window".
import { expect, test, type Page } from '@playwright/test';
import {
  asText,
  fixture,
  inspectPng,
  openSeeded,
  parseXml,
  runExport,
  schemaText,
  seedProjects,
  stampText,
  byTestId,
  writtenFiles,
  type SeedProject,
} from './support';

test.use({ locale: 'ru-RU' });

const CHAT_NAMES = [
  'Chat UI',
  'API Gateway',
  'Chat Server',
  'Messages DB',
  'Presence Cache',
  'Delivery Queue',
  'Push Provider',
];
const ADMIN_NAMES = ['Admin & Co <UI>', 'Отчёты «квартал»'];

const PROJECTS: SeedProject[] = [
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
      {
        id: 'sch_empty01',
        file: 'schemas/empty.json',
        name: 'Пустая',
        text: schemaText({ id: 'sch_empty01', name: 'Пустая' }),
      },
      {
        id: 'sch_admin01',
        file: 'schemas/admin.json',
        name: 'Админка',
        text: schemaText({
          id: 'sch_admin01',
          name: 'Админка',
          nodes: [
            { id: 'a1', type: 'client', name: ADMIN_NAMES[0]! },
            { id: 'a2', type: 'service', name: ADMIN_NAMES[1]! },
          ],
          edges: [{ id: 'ae1', type: 'http', from: 'a1', to: 'a2' }],
        }),
      },
    ],
  },
  {
    folder: 'dup',
    id: 'prj_dup001',
    name: 'Dup',
    schemas: [
      {
        id: 'sch_dup001',
        file: 'schemas/a.json',
        name: 'Same',
        text: schemaText({
          id: 'sch_dup001',
          name: 'Same',
          nodes: [{ id: 'd1', type: 'service', name: 'First' }],
        }),
      },
      {
        id: 'sch_dup002',
        file: 'schemas/b.json',
        name: 'Same',
        text: schemaText({
          id: 'sch_dup002',
          name: 'Same',
          nodes: [{ id: 'd2', type: 'service', name: 'Second' }],
        }),
      },
    ],
  },
];

test.beforeEach(async ({ page }) => {
  await seedProjects(page, PROJECTS);
});

function base(path: string) {
  return path.slice(path.lastIndexOf('/') + 1);
}

function colourOf(page: Page, variable: string): Promise<string> {
  return page.evaluate((name) => {
    const probe = document.createElement('span');

    probe.style.color = `var(${name})`;
    document.body.append(probe);
    const rgb = getComputedStyle(probe).color;

    probe.remove();

    return rgb;
  }, variable);
}

async function expectAccent(
  page: Page,
  { main, other, accent }: { main: string; other: string; accent: string },
): Promise<void> {
  const background = (id: string) =>
    byTestId(page, id).evaluate((element) => getComputedStyle(element).backgroundColor);
  const mainBackground = await background(main);
  const otherBackground = await background(other);

  expect(mainBackground).toBe(accent);
  expect(otherBackground).not.toBe(accent);
}

test.describe('export: Markdown', () => {
  test('exporting "чат" through the export dialog writes a file equal to the hand-written sample', async ({
    page,
  }) => {
    await openSeeded(page, 'Chat App', 'Обзор системы');
    const names = await runExport(page, 'Текущая схема', 'markdown');

    expect(names).toHaveLength(1);
    const markdownFile = await writtenFiles(page, '.md');

    expect(markdownFile).toHaveLength(1);
    expect(base(markdownFile[0]!.path)).toBe('system-overview.md');
    expect(asText(markdownFile[0]!)).toBe(fixture('chat.expected.md.txt'));
  });

  // After success there is an icon, "Done" is the main button, "Export" is secondary and the path is shown once
  test('after a Markdown export success is highlighted, "Done" is primary, the folder shows once in the result', async ({
    page,
  }) => {
    await openSeeded(page, 'Chat App', 'Обзор системы');
    await byTestId(page, 'btn-export').click();
    await expect(byTestId(page, 'export-folder')).not.toBeEmpty();
    const folder = (await byTestId(page, 'export-folder').textContent())!.trim();
    const accent = await colourOf(page, '--color-accent');

    // Before the run "Export" is the main button and "Cancel" has no accent fill
    await expectAccent(page, { main: 'export-run', other: 'export-cancel', accent });

    await byTestId(page, 'export-scope').getByText('Текущая схема', { exact: true }).click();
    await byTestId(page, 'export-format-markdown').click();
    await byTestId(page, 'export-run').click();
    await expect(byTestId(page, 'export-result')).toBeVisible({ timeout: 30_000 });
    await expect(byTestId(page, 'export-cancel')).toHaveText('Готово');
    await expectAccent(page, { main: 'export-cancel', other: 'export-run', accent });

    const result = byTestId(page, 'export-result').locator('..');
    const text = (await result.textContent())!;

    expect(text.split(folder).length - 1, `the folder "${folder}" in the result`).toBe(1);
    await expect(byTestId(page, 'export-result-file')).toHaveText(['system-overview.md']);
    const success = byTestId(page, 'export-success');

    await expect(success).toBeVisible();
    await expect(success.locator('svg')).toHaveCount(1);
    const successColour = await colourOf(page, '--color-success');
    const iconColour = await success
      .locator('svg')
      .evaluate((element) => getComputedStyle(element).color);

    expect(iconColour).toBe(successColour);
  });
});

test.describe('export: SVG', () => {
  test('parses as XML and contains every node name and the sheet title block', async ({ page }) => {
    await openSeeded(page, 'Chat App', 'Обзор системы');
    const live = await stampText(byTestId(page, 'title-block'));

    expect(live, 'control: the sheet has a title block with the project and schema').toContain(
      'Chat App',
    );
    await runExport(page, 'Текущая схема', 'svg');
    const svg = await writtenFiles(page, '.svg');

    expect(svg).toHaveLength(1);
    const xml = await parseXml(page, asText(svg[0]!));

    expect(xml.root).toBe('svg');

    for (const name of CHAT_NAMES) {
      expect(xml.text, `node "${name}"`).toContain(name);
    }

    expect(xml.stamp, 'the picture has the sheet title block').not.toBeNull();
    const stamp = xml.stamp!.replace(/\s+/g, ' ').trim();

    expect(stamp).toContain('Chat App');
    expect(stamp).toContain('Обзор системы');

    // Every word of the sheet title block (project, schema, sheet number, date) is in the picture title block too
    for (const token of live.split(' ').filter(Boolean)) {
      expect(stamp, `the title block word "${token}"`).toContain(token);
    }

    // Negative control: the picture has no node names of another schema
    for (const other of ADMIN_NAMES) {
      expect(xml.text).not.toContain(other);
    }
  });

  test('names with "&", "<" and quotes are escaped: the SVG stays valid XML and carries the names', async ({
    page,
  }) => {
    await openSeeded(page, 'Chat App', 'Админка');
    await runExport(page, 'Текущая схема', 'svg');
    const svg = await writtenFiles(page, '.svg');

    expect(svg).toHaveLength(1);
    const xml = await parseXml(page, asText(svg[0]!));

    for (const name of ADMIN_NAMES) {
      expect(xml.text).toContain(name);
    }

    expect(xml.text).not.toContain('Presence Cache');
  });
});

/** The open chat schema as PNG and SVG: what the PNG shows and the sheet size from the SVG. */
async function chatPictures(page: Page) {
  await openSeeded(page, 'Chat App', 'Обзор системы');
  await runExport(page, 'Текущая схема', 'png');
  await runExport(page, 'Текущая схема', 'svg');
  const png = await writtenFiles(page, '.png');
  const svg = await writtenFiles(page, '.svg');

  expect(png).toHaveLength(1);
  expect(svg).toHaveLength(1);
  const chat = await inspectPng(page, png[0]!.bytes);
  const xml = await parseXml(page, asText(svg[0]!));
  const [viewWidth, viewHeight] = (xml.viewBox ?? `0 0 ${xml.width} ${xml.height}`)
    .split(/[\s,]+/)
    .slice(2)
    .map(Number);

  return { chat, viewWidth: viewWidth!, viewHeight: viewHeight! };
}

test.describe('export: PNG', () => {
  test('a real, non-empty PNG with dimensions that agree with the sheet SVG', async ({ page }) => {
    const { chat, viewWidth, viewHeight } = await chatPictures(page);

    expect(chat.hasSignature, 'the PNG signature').toBe(true);
    expect(chat.width).toBeGreaterThan(200);
    expect(chat.height).toBeGreaterThan(200);
    expect(chat.colours, 'not a single flat colour').toBeGreaterThan(2);
    expect(chat.ink).toBeGreaterThan(1000);
    expect(viewWidth).toBeGreaterThan(0);
    expect(viewHeight).toBeGreaterThan(0);
    const scale = chat.width / viewWidth;

    expect(scale, 'the PNG is no smaller than the SVG').toBeGreaterThanOrEqual(1);
    expect(chat.height / viewHeight, 'the same aspect ratio as the SVG').toBeCloseTo(scale, 1);
  });

  test('in SVG and PNG all nodes and the title block fit, and the sheet is not many times larger than them', async ({
    page,
  }) => {
    const { chat, viewWidth, viewHeight } = await chatPictures(page);
    const scale = chat.width / viewWidth;

    // Sheet size counted by hand from chat.schema.json (the spec gives no margins, so: all nodes fit and not many times
    // more): nodes at x 72..720, 184 wide, give 832; at y 96..480, the note 88 high, give 472; the title block below
    // is at least 80, so height >= 552. The upper bound is three times that.
    const MIN_WIDTH = 832;
    const MIN_HEIGHT = 472 + 80;
    const MAX_WIDTH = 3 * MIN_WIDTH;
    const MAX_HEIGHT = 3 * (472 + 120);

    expect(viewWidth, 'SVG: all nodes fit by width').toBeGreaterThanOrEqual(MIN_WIDTH);
    expect(viewWidth, 'SVG: not many times wider than the nodes').toBeLessThanOrEqual(MAX_WIDTH);
    expect(viewHeight, 'SVG: the nodes and title block fit by height').toBeGreaterThanOrEqual(
      MIN_HEIGHT,
    );
    expect(viewHeight, 'SVG: not many times taller than the nodes').toBeLessThanOrEqual(MAX_HEIGHT);
    expect(chat.width, 'PNG: all nodes fit by width').toBeGreaterThanOrEqual(MIN_WIDTH);
    expect(chat.width, 'PNG: not many times wider than the nodes').toBeLessThanOrEqual(
      MAX_WIDTH * scale,
    );
    expect(chat.height, 'PNG: the nodes and title block fit by height').toBeGreaterThanOrEqual(
      MIN_HEIGHT,
    );
    expect(chat.height, 'PNG: not many times taller than the nodes').toBeLessThanOrEqual(
      MAX_HEIGHT * scale,
    );
  });

  test('a PNG with nodes has more "ink" than one of an empty schema', async ({ page }) => {
    const { chat } = await chatPictures(page);

    // Sensitivity control: an empty schema is a PNG too, but has clearly less ink
    await byTestId(page, 'schema-item').filter({ hasText: 'Пустая' }).click();
    await expect(byTestId(page, 'title-block')).toContainText('Пустая');
    await runExport(page, 'Текущая схема', 'png');
    const all = await writtenFiles(page, '.png');

    expect(all).toHaveLength(2);
    const emptyFile = all.find((written) => base(written.path) === 'empty.png');

    expect(emptyFile, 'the file of the empty schema').toBeDefined();
    const empty = await inspectPng(page, emptyFile!.bytes);

    expect(empty.width).toBeGreaterThan(0);
    expect(empty.height).toBeGreaterThan(0);
    expect(chat.ink).toBeGreaterThan(empty.ink * 2);
  });
});

test.describe('export: the "whole project" scope', () => {
  test('one file per schema in every format; "current" gives one', async ({ page }) => {
    // Four exports in a row load the page: 8.4-9.0 s alone, 32-36 s on a loaded machine.
    // The limit is three times the worst.
    test.setTimeout(110_000);
    await openSeeded(page, 'Chat App', 'Обзор системы');
    const one = await runExport(page, 'Текущая схема', 'svg');

    expect(one, 'the "schema" scope gives one file').toHaveLength(1);

    const markdownNames = await runExport(page, 'Весь проект', 'markdown');
    const svgNames = await runExport(page, 'Весь проект', 'svg');
    const pngNames = await runExport(page, 'Весь проект', 'png');

    expect(svgNames.map(base).sort()).toEqual(['admin.svg', 'empty.svg', 'system-overview.svg']);
    expect(pngNames.map(base).sort()).toEqual(['admin.png', 'empty.png', 'system-overview.png']);
    // Markdown: a file per schema plus the list of the project schemas (index.md), which is not a schema
    expect(markdownNames.map(base).sort()).toEqual([
      'admin.md',
      'empty.md',
      'index.md',
      'system-overview.md',
    ]);
  });

  test('in the whole project Markdown each schema has its own content, and index.md names them all', async ({
    page,
  }) => {
    await openSeeded(page, 'Chat App', 'Обзор системы');
    await runExport(page, 'Весь проект', 'markdown');

    const markdownFile = await writtenFiles(page, '.md');
    const markdownBy = new Map(
      markdownFile.map((written) => [base(written.path), asText(written)]),
    );

    expect(markdownBy.get('system-overview.md')).toBe(fixture('chat.expected.md.txt'));
    expect(markdownBy.get('admin.md')).toContain('Admin & Co');
    expect(markdownBy.get('admin.md')).not.toContain('Chat Server');
    expect(markdownBy.get('empty.md')).toContain('Пустая');
    expect(markdownBy.get('empty.md')).not.toContain('Chat');
    expect(markdownBy.get('empty.md')).not.toContain('Admin');

    for (const name of ['Обзор системы', 'Пустая', 'Админка']) {
      expect(markdownBy.get('index.md'), `the index names the schema "${name}"`).toContain(name);
    }
  });

  test('in the whole project SVG and PNG there is one picture per schema, each with its own nodes', async ({
    page,
  }) => {
    // Two exports of the whole project load the page as above, so the limit is the same.
    test.setTimeout(110_000);
    await openSeeded(page, 'Chat App', 'Обзор системы');
    await runExport(page, 'Весь проект', 'svg');
    await runExport(page, 'Весь проект', 'png');

    const svg = await writtenFiles(page, '.svg');

    expect(svg).toHaveLength(3);
    const svgBy = new Map<string, string>();

    for (const written of svg) {
      svgBy.set(base(written.path), (await parseXml(page, asText(written))).text);
    }

    for (const name of CHAT_NAMES) {
      expect(svgBy.get('system-overview.svg')).toContain(name);
    }

    for (const name of ADMIN_NAMES) {
      expect(svgBy.get('admin.svg')).toContain(name);
    }

    expect(svgBy.get('admin.svg')).not.toContain('Chat Server');
    expect(svgBy.get('empty.svg')).not.toContain('Chat Server');

    const png = await writtenFiles(page, '.png');

    expect(png).toHaveLength(3);

    for (const written of png) {
      expect((await inspectPng(page, written.bytes)).width).toBeGreaterThan(0);
    }
  });

  test('schemas with the same name do not overwrite each other: two files, each with its own content', async ({
    page,
  }) => {
    await page.goto('/?storage=session');
    await byTestId(page, 'project-row').filter({ hasText: 'Dup' }).click();
    await expect(byTestId(page, 'schema-item')).toHaveCount(2);
    await byTestId(page, 'schema-item').first().click();
    await expect(byTestId(page, 'title-block')).toContainText('Same');
    const names = await runExport(page, 'Весь проект', 'svg');

    expect(new Set(names.map(base)).size).toBe(2);
    const svg = await writtenFiles(page, '.svg');

    expect(svg).toHaveLength(2);
    const texts = await Promise.all(
      svg.map(async (written) => (await parseXml(page, asText(written))).text),
    );

    expect(texts.filter((text) => text.includes('First'))).toHaveLength(1);
    expect(texts.filter((text) => text.includes('Second'))).toHaveLength(1);
  });
});

function expectEmptyMarkdown(text: string): void {
  expect(text).toContain('Пустая');
  expect(text.split('\n').filter((line) => line.startsWith('- '))).toEqual([]);
}

async function expectEmptySvg(page: Page, text: string): Promise<void> {
  const xml = await parseXml(page, text);

  expect(xml.root).toBe('svg');
  expect(xml.stamp).toContain('Chat App');
  expect(xml.text).not.toContain('Chat UI');
}

async function expectEmptyPng(page: Page, bytes: number[]): Promise<void> {
  const png = await inspectPng(page, bytes);

  expect(png.hasSignature).toBe(true);
  expect(png.width).toBeGreaterThan(0);
  expect(png.colours).toBeGreaterThan(1);
}

test.describe('export: an empty schema', () => {
  for (const format of ['markdown', 'svg', 'png'] as const) {
    test(`an empty schema exports to ${format} without an error, and the file is not empty`, async ({
      page,
    }) => {
      await openSeeded(page, 'Chat App', 'Пустая');
      expect(
        await byTestId(page, 'canvas-node').count(),
        'control: the schema really is empty',
      ).toBe(0);
      const names = await runExport(page, 'Текущая схема', format);

      expect(names).toHaveLength(1);
      const extension = format === 'markdown' ? '.md' : `.${format}`;
      const files = await writtenFiles(page, extension);

      expect(files).toHaveLength(1);
      expect(base(files[0]!.path)).toBe(`empty${extension}`);
      expect(files[0]!.bytes.length).toBeGreaterThan(0);

      if (format === 'markdown') {
        expectEmptyMarkdown(asText(files[0]!));
      } else if (format === 'svg') {
        await expectEmptySvg(page, asText(files[0]!));
      } else {
        await expectEmptyPng(page, files[0]!.bytes);
      }
    });
  }

  test('a project of empty and non-empty schemas: only the non-empty have nodes (the check sees the data)', async ({
    page,
  }) => {
    await openSeeded(page, 'Chat App', 'Пустая');
    await runExport(page, 'Весь проект', 'markdown');
    const markdownFile = await writtenFiles(page, '.md');
    const by = new Map(markdownFile.map((written) => [base(written.path), asText(written)]));

    expect(
      by
        .get('empty.md')
        ?.split('\n')
        .filter((line) => line.startsWith('- ')),
    ).toEqual([]);
    expect(
      by
        .get('admin.md')
        ?.split('\n')
        .filter((line) => line.startsWith('- ')).length,
    ).toBeGreaterThan(0);
  });
});
