// SSD-896: браузер не смог отдать картинку (`toDataURL` вернул не PNG). Сценарии S-1…S-5 тикета.
// Ответ браузера подставной: в странице заменён `HTMLCanvasElement.prototype.toDataURL`.
import { expect, test, type Page } from '@playwright/test';
import {
  asText,
  inspectPng,
  openExportDialog,
  openSeeded,
  parseXml,
  runExport,
  schemaText,
  seedProjects,
  byTestId,
  writtenFiles,
  type SeedProject,
} from './support';

test.use({ locale: 'ru-RU' });

function one(id: string, file: string, name: string, node: string) {
  return {
    id,
    file: `schemas/${file}.json`,
    name,
    text: schemaText({ id, name, nodes: [{ id: `${id}_n`, type: 'service', name: node }] }),
  };
}

/** Два узла на расстоянии 9000 точек: лист заведомо шире 8192. */
function wideText(): string {
  const doc = JSON.parse(
    schemaText({
      id: 'sch_wide001',
      name: 'Широкая',
      nodes: [
        { id: 'w1', type: 'service', name: 'Left' },
        { id: 'w2', type: 'service', name: 'Right' },
      ],
    }),
  );

  doc.layout.nodes.w2 = { x: 9072, y: 96 };

  return JSON.stringify(doc);
}

const PROJECTS: SeedProject[] = [
  {
    folder: 'three',
    id: 'prj_three01',
    name: 'Three',
    schemas: [
      one('sch_alpha01', 'alpha', 'Первая', 'Alpha Node'),
      one('sch_bravo01', 'bravo', 'Вторая', 'Bravo Node'),
      one('sch_gamma01', 'gamma', 'Третья', 'Gamma Node'),
    ],
  },
  {
    folder: 'sizes',
    id: 'prj_sizes01',
    name: 'Sizes',
    schemas: [
      one('sch_plain01', 'plain', 'Обычная', 'Plain Node'),
      {
        id: 'sch_empty01',
        file: 'schemas/empty.json',
        name: 'Пустая',
        text: schemaText({ id: 'sch_empty01', name: 'Пустая' }),
      },
      { id: 'sch_wide001', file: 'schemas/wide.json', name: 'Широкая', text: wideText() },
    ],
  },
];

interface Probe {
  /** Подставные ответы по номеру вызова (null — настоящий ответ браузера). */
  script: (string | null)[];
  /** Ответ на вызовы сверх `script`. */
  rest: string | null;
  answers: string[];
}

test.beforeEach(async ({ page }) => {
  await seedProjects(page, PROJECTS);
  await page.addInitScript(() => {
    const probe: Probe = { script: [], rest: null, answers: [] };

    (window as unknown as { probe: Probe }).probe = probe;
    const real = HTMLCanvasElement.prototype.toDataURL;

    HTMLCanvasElement.prototype.toDataURL = function (...args) {
      const i = probe.answers.length;
      const forced = i < probe.script.length ? probe.script[i] : probe.rest;
      const answer = forced ?? real.apply(this, args);

      probe.answers.push(answer);

      return answer;
    };
  });
});

function respond(page: Page, rest: string | null, script: (string | null)[] = []) {
  return page.evaluate(
    ([reason, samples]) => {
      const probe = (window as unknown as { probe: Probe }).probe;

      probe.rest = reason as string | null;
      probe.script = samples as (string | null)[];
      probe.answers = [];
    },
    [rest, script] as const,
  );
}

function answers(page: Page) {
  return page.evaluate(() => (window as unknown as { probe: Probe }).probe.answers);
}

/** Все записи хранилища (файлы и папки) внутри `folder`, включая её саму. */
function entries(page: Page, folder: string) {
  return page.evaluate((dir) => {
    const snap = JSON.parse(sessionStorage.getItem('ssd.web-storage.v1')!) as {
      nodes: { path: string; kind: string; data?: string }[];
    };

    return snap.nodes
      .filter((node) => node.path === dir || node.path.startsWith(`${dir}/`))
      .sort((left, right) => left.path.localeCompare(right.path));
  }, folder);
}

async function start(page: Page, scope: 'Текущая схема' | 'Весь проект', format: string) {
  await byTestId(page, 'export-scope').getByText(scope, { exact: true }).click();
  await byTestId(page, `export-format-${format}`).click();
  await byTestId(page, 'export-run').click();
  await expect(byTestId(page, 'export-success').or(byTestId(page, 'export-error'))).toBeVisible({
    timeout: 30_000,
  });
}

async function expectFailure(page: Page, path: string) {
  await expect(byTestId(page, 'export-success')).toHaveCount(0);
  await expect(byTestId(page, 'export-error')).toHaveText(`Не удалось выполнить экспорт. ${path}`);
}

function b64(bytes: number[]) {
  return Buffer.from(bytes).toString('base64');
}

const WEBP = [
  ...Buffer.from(
    'RIFF\x1a\0\0\0WEBPVP8L\x0d\0\0\0\x2f\0\0\0\x10\x07\x10\x11\x11\x88\x88\xfe\x07\0',
    'latin1',
  ),
];

const BAD: [string, string][] = [
  ['data:,', 'data:,'],
  ['PNG без данных', 'data:image/png;base64,'],
  ['WebP', `data:image/webp;base64,${b64(WEBP)}`],
  ['семь байт подписи', `data:image/png;base64,${b64([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a])}`],
  [
    '89 50 4E 47 и текст',
    `data:image/png;base64,${b64([0x89, 0x50, 0x4e, 0x47, ...Buffer.from(' and some text')])}`,
  ],
];

for (const [label, bad] of BAD) {
  test(`S-1: ответ «${label}» — неудача, прежний файл цел`, async ({ page }) => {
    await openSeeded(page, 'Three', 'Первая');
    await openExportDialog(page);
    const folder = (await byTestId(page, 'export-folder').textContent())!;

    await start(page, 'Текущая схема', 'png');
    await expect(byTestId(page, 'export-success')).toContainText('Экспорт готов');
    const before = await entries(page, folder);

    expect(before.filter((entry) => entry.kind === 'file').map((entry) => entry.path)).toEqual([
      `${folder}/alpha.png`,
    ]);
    await byTestId(page, 'export-cancel').click();

    await respond(page, bad);
    await openExportDialog(page);
    await start(page, 'Текущая схема', 'png');
    expect(await answers(page)).toEqual([bad]);
    await expectFailure(page, `${folder}/alpha.png`);
    expect(await entries(page, folder)).toEqual(before);
  });
}

test('S-2: третья картинка проекта не вышла — не записано ничего, папки нет', async ({ page }) => {
  await openSeeded(page, 'Three', 'Первая');
  await openExportDialog(page);
  const folder = (await byTestId(page, 'export-folder').textContent())!;

  expect(await entries(page, folder)).toEqual([]);
  await respond(page, null, [null, null, 'data:,']);
  await start(page, 'Весь проект', 'png');
  const got = await answers(page);

  expect(got).toHaveLength(3);
  expect(got.map((answer) => answer.startsWith('data:image/png;base64,iVBOR'))).toEqual([
    true,
    true,
    false,
  ]);
  await expectFailure(page, `${folder}/gamma.png`);
  expect(await entries(page, folder)).toEqual([]);
  expect(await writtenFiles(page, '.png')).toEqual([]);

  // контроль: тот же запрос находит папку и файлы после удачного экспорта
  await respond(page, null);
  await start(page, 'Весь проект', 'png');
  const after = await entries(page, folder);

  expect(after.map((entry) => entry.path)).toEqual(
    ['', '/alpha.png', '/bravo.png', '/gamma.png'].map((path) => `${folder}${path}`),
  );
});

for (const [schema, file, wide] of [
  ['Обычная', 'plain', false],
  ['Пустая', 'empty', false],
  ['Широкая', 'wide', true],
] as const) {
  test(`S-3: ${schema} — файл байт в байт равен ответу браузера`, async ({ page }) => {
    await openSeeded(page, 'Sizes', schema);
    // ширина листа берётся из SVG: он холст не использует
    await runExport(page, 'Текущая схема', 'svg');
    const svg = await writtenFiles(page, `/${file}.svg`);
    const sheet = Number((await parseXml(page, asText(svg[0]!))).width);

    expect(sheet).toBeGreaterThan(0);
    expect(sheet > 8192).toBe(wide);

    await respond(page, null);
    await runExport(page, 'Текущая схема', 'png');
    const got = await answers(page);

    expect(got).toHaveLength(1);
    const png = await writtenFiles(page, `/${file}.png`);

    expect(png).toHaveLength(1);
    expect(b64(png[0]!.bytes)).toBe(got[0]!.slice('data:image/png;base64,'.length));
    const info = await inspectPng(page, png[0]!.bytes);

    expect(info.signature).toBe(true);
    expect(info.width).toBe(wide ? 16384 : sheet * 2);
  });
}

test('S-4: после неудачи экспорт повторяется в том же окне', async ({ page }) => {
  await openSeeded(page, 'Three', 'Первая');
  await openExportDialog(page);
  const folder = (await byTestId(page, 'export-folder').textContent())!;

  await respond(page, 'data:,');
  await start(page, 'Текущая схема', 'png');
  await expectFailure(page, `${folder}/alpha.png`);

  await respond(page, null);
  await byTestId(page, 'export-run').click();
  await expect(byTestId(page, 'export-success')).toContainText('Экспорт готов', {
    timeout: 30_000,
  });
  await expect(byTestId(page, 'export-error')).toHaveCount(0);
  const files = await writtenFiles(page, '.png');

  expect(files.map((written) => written.path)).toEqual([`${folder}/alpha.png`]);
  expect((await inspectPng(page, files[0]!.bytes)).signature).toBe(true);
});

for (const [format, extension] of [
  ['svg', '.svg'],
  ['markdown', '.md'],
] as const) {
  test(`S-5: ${format} не зависит от холста`, async ({ page }) => {
    await openSeeded(page, 'Three', 'Первая');
    await respond(page, 'data:,');
    await runExport(page, 'Текущая схема', format);
    const files = await writtenFiles(page, extension);

    expect(files).toHaveLength(1);
    expect(asText(files[0]!)).toContain('Alpha Node');
  });
}
