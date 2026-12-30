// See docs/code/testing.md, "tests/e2e/export: PNG the browser refuses".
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
  type SeedSchema,
  base64,
  entries,
} from './support';

test.use({ locale: 'ru-RU' });

const PNG_SIDE_LIMIT = 16384;
const DENSITY = 2;

function schema(
  file: string,
  name: string,
  {
    nodes = [],
    edit = () => {},
    edges = [],
  }: {
    nodes?: Parameters<typeof schemaText>[0]['nodes'];
    edit?: (doc: ReturnType<typeof JSON.parse>) => void;
    edges?: Parameters<typeof schemaText>[0]['edges'];
  } = {},
): SeedSchema {
  const doc = JSON.parse(schemaText({ id: `sch_${file}01`, name, nodes, edges }));

  edit(doc);

  return { id: `sch_${file}01`, file: `schemas/${file}.json`, name, text: JSON.stringify(doc) };
}

const pair = [
  { id: 'p1', type: 'service', name: 'First' },
  { id: 'p2', type: 'service', name: 'Second' },
];

const PROJECTS: SeedProject[] = [
  {
    folder: 'three',
    id: 'prj_three01',
    name: 'Three',
    schemas: [
      schema('alpha', 'Первая', { nodes: [{ id: 'a1', type: 'service', name: 'Alpha Node' }] }),
      schema('bravo', 'Вторая', { nodes: [{ id: 'b1', type: 'service', name: 'Bravo Node' }] }),
      schema('gamma', 'Третья', { nodes: [{ id: 'c1', type: 'service', name: 'Gamma Node' }] }),
    ],
  },
  {
    folder: 'sheets',
    id: 'prj_sheets1',
    name: 'Sheets',
    schemas: [
      schema('plain', 'Обычная', { nodes: [{ id: 'n1', type: 'service', name: 'Plain Node' }] }),
      schema('cyr', 'Кириллица', {
        nodes: [
          {
            id: 'n1',
            type: 'service',
            name: 'Очень длинное название сервиса расчётов с поставщиками и подрядчиками в три строки',
            description: 'Описание: щука, ёж, цапля',
          },
          { id: 'n2', type: 'service', name: 'База данных заказов' },
          { id: 'n3', type: 'note', name: 'Заметка на полях: съешь ещё этих мягких булок' },
        ],
        edit: (doc) => {
          doc.edges[0].name = 'передаёт заявки';
        },
        edges: [{ id: 'e1', type: 'http', from: 'n1', to: 'n2' }],
      }),
      schema('empty', 'Пустая'),
      schema('wide', 'Широкая', {
        nodes: pair,
        edit: (doc) => {
          doc.layout.nodes.p2 = { x: 9072, y: 96 };
        },
      }),
      schema('high', 'Высокая', {
        nodes: pair,
        edit: (doc) => {
          doc.layout.nodes.p2 = { x: 72, y: 9072 };
        },
      }),
    ],
  },
];

interface Probe {
  /** Numbers (from zero) of the sheet pictures whose decode or load the browser refuses. */
  refuseDecode: number[];
  refuseLoad: number[];
  /** The decode answers only after `release()`. */
  shouldHold: boolean;
  release: (() => void) | null;
  /** No more frames from the press of "Export". */
  shouldStopFrames: boolean;
  isFramesStopped: boolean;
  loads: number;
  decodes: number;
  /** How many off-screen sheets the document held at each decode: the control for "no sheet". */
  sheets: number[];
  log: string[];
  decodedAt: number;
}

interface Probed {
  probe899: Probe;
}

const FRESH: Omit<Probe, 'release'> = {
  refuseDecode: [],
  refuseLoad: [],
  shouldHold: false,
  shouldStopFrames: false,
  isFramesStopped: false,
  loads: 0,
  decodes: 0,
  sheets: [],
  log: [],
  decodedAt: 0,
};

test.beforeEach(async ({ page }) => {
  await seedProjects(page, PROJECTS);

  await page.addInitScript((fresh) => {
    const probe: Probe = { ...structuredClone(fresh), release: null };

    (window as unknown as Probed).probe899 = probe;

    const proto = HTMLImageElement.prototype;
    const realDecode = proto.decode;

    proto.decode = async function () {
      const i = probe.decodes++;

      probe.sheets.push(document.querySelectorAll('[data-testid=export-sheet]').length);

      if (probe.refuseDecode.includes(i)) {
        throw new DOMException('The source image cannot be decoded.', 'EncodingError');
      }

      if (probe.shouldHold) {
        await new Promise<void>((resolve) => {
          probe.release = resolve;
        });
      }

      await realDecode.call(this);
      probe.log.push('decoded');
      probe.decodedAt = performance.now();
    };

    const sourceProperty = Object.getOwnPropertyDescriptor(proto, 'src')!;

    Object.defineProperty(proto, 'src', {
      ...sourceProperty,
      set(this: HTMLImageElement, url: string) {
        const isOfSheet = url.startsWith('data:image/svg+xml');
        const isBroken = isOfSheet && probe.refuseLoad.includes(probe.loads);

        if (isOfSheet) {
          probe.loads += 1;
        }

        sourceProperty.set!.call(this, isBroken ? 'data:image/svg+xml,<svg' : url);
      },
    });

    const realToDataUrl = HTMLCanvasElement.prototype.toDataURL;

    HTMLCanvasElement.prototype.toDataURL = function (...args) {
      probe.log.push('drawn');

      return realToDataUrl.apply(this, args);
    };

    const realFrame = window.requestAnimationFrame;

    window.requestAnimationFrame = (callback) =>
      probe.isFramesStopped ? 0 : realFrame.call(window, callback);

    document.addEventListener(
      'click',
      (event) => {
        const run = (event.target as Element).closest('[data-testid=export-run]');

        if (run && probe.shouldStopFrames) {
          probe.isFramesStopped = true;
        }
      },
      { capture: true },
    );
  }, FRESH);
});

/** New browser answers; the counters start from zero. */
function answer(page: Page, change: Partial<Omit<Probe, 'release'>> = {}) {
  return page.evaluate((next) => Object.assign((window as unknown as Probed).probe899, next), {
    ...FRESH,
    ...change,
  });
}

function probed(page: Page) {
  return page.evaluate(() => {
    const { decodes, loads, sheets, log, isFramesStopped, decodedAt } = (
      window as unknown as Probed
    ).probe899;

    return {
      decodes,
      loads,
      sheets,
      log,
      isFramesStopped,
      sinceDecode: performance.now() - decodedAt,
    };
  });
}

type ScopeName = 'Текущая схема' | 'Весь проект';

async function press(page: Page, scope: ScopeName) {
  await byTestId(page, 'export-scope').getByText(scope, { exact: true }).click();
  await byTestId(page, 'export-format-png').click();
  await byTestId(page, 'export-run').click();
}

async function folderOf(page: Page) {
  return (await byTestId(page, 'export-folder').textContent())!;
}

async function expectFailure(page: Page, path: string) {
  await expect(byTestId(page, 'export-error')).toHaveText(`Не удалось выполнить экспорт. ${path}`, {
    timeout: 15_000,
  });
  await expect(byTestId(page, 'export-success')).toHaveCount(0);
}

async function expectReady(page: Page) {
  await expect(byTestId(page, 'export-success')).toContainText('Экспорт готов', {
    timeout: 20_000,
  });
  await expect(byTestId(page, 'export-error')).toHaveCount(0);
}

type Step = 'refuseDecode' | 'refuseLoad';

function picturesOf(refusal: Partial<Record<Step, readonly number[]>>, step: Step): number[] {
  return [...(refusal[step] ?? [])];
}

for (const [step, which, scope, file, refusal, decodes] of [
  ['decoding', 'only', 'Текущая схема', 'alpha.png', { refuseDecode: [0] }, 1],
  ['loading', 'only', 'Текущая схема', 'alpha.png', { refuseLoad: [0] }, 0],
  ['decoding', 'second', 'Весь проект', 'bravo.png', { refuseDecode: [1] }, 2],
  ['loading', 'second', 'Весь проект', 'bravo.png', { refuseLoad: [1] }, 1],
] as const) {
  test(`${step} of the ${which} picture fails, "${scope}": a failure with the path ${file}, nothing written`, async ({
    page,
  }) => {
    await openSeeded(page, 'Three', 'Первая');
    await openExportDialog(page);
    const folder = await folderOf(page);

    await answer(page, {
      refuseDecode: picturesOf(refusal, 'refuseDecode'),
      refuseLoad: picturesOf(refusal, 'refuseLoad'),
    });
    await press(page, scope);
    await expectFailure(page, `${folder}/${file}`);
    expect((await probed(page)).decodes, 'the refusal hit its own picture').toBe(decodes);
    expect(await entries(page, folder)).toEqual([]);
    expect(await writtenFiles(page, '.png')).toEqual([]);

    // Control: the same query finds the folder and the files when nothing is refused
    await answer(page);
    await byTestId(page, 'export-run').click();
    await expectReady(page);
    const names = scope === 'Весь проект' ? ['alpha', 'bravo', 'gamma'] : ['alpha'];

    expect((await entries(page, folder)).map((entry) => entry.path)).toEqual([
      folder,
      ...names.map((name) => `${folder}/${name}.png`),
    ]);
  });
}

for (const [way, close] of [
  ['"Cancel"', (page: Page) => byTestId(page, 'export-cancel').click()],
  ['Escape', (page: Page) => page.keyboard.press('Escape')],
  ['a click outside the dialog', (page: Page) => page.mouse.click(8, 450)],
] as const) {
  test(`after a refusal ${way} closes the dialog, the previous file is intact, no sheet remains`, async ({
    page,
  }) => {
    await openSeeded(page, 'Three', 'Первая');
    await runExport(page, 'Текущая схема', 'png');
    await openExportDialog(page);
    const folder = await folderOf(page);
    const before = await entries(page, folder);

    expect(before.map((entry) => entry.path)).toEqual([folder, `${folder}/alpha.png`]);

    await answer(page, { refuseDecode: [0] });
    await press(page, 'Текущая схема');
    await expectFailure(page, `${folder}/alpha.png`);
    expect(
      (await probed(page)).sheets,
      'control: the sheet was in the document during decoding',
    ).toEqual([1]);
    await close(page);
    await expect(byTestId(page, 'export-dialog')).toHaveCount(0);
    await expect(byTestId(page, 'export-sheet')).toHaveCount(0);
    expect(await entries(page, folder)).toEqual(before);
  });
}

for (const [where, shouldReopen] of [
  ['in the same dialog', false],
  ['after closing and reopening the dialog', true],
] as const) {
  test(`a retry ${where} after a refusal writes a normal file`, async ({ page }) => {
    await openSeeded(page, 'Three', 'Первая');
    await runExport(page, 'Текущая схема', 'png');
    const usual = await writtenFiles(page, '/alpha.png');

    expect(usual).toHaveLength(1);

    await openExportDialog(page);
    const folder = await folderOf(page);

    await answer(page, { refuseDecode: [0] });
    await press(page, 'Текущая схема');
    await expectFailure(page, `${folder}/alpha.png`);

    if (shouldReopen) {
      await byTestId(page, 'export-cancel').click();
      await expect(byTestId(page, 'export-dialog')).toHaveCount(0);
      await openExportDialog(page);
      await expect(byTestId(page, 'export-error')).toHaveCount(0);
    }

    await answer(page);
    await press(page, 'Текущая схема');
    await expectReady(page);
    expect((await probed(page)).log, 'the retry drew anew').toEqual(['decoded', 'drawn']);
    expect(await writtenFiles(page, '/alpha.png')).toEqual(usual);
  });
}

async function setTheme(page: Page, name: 'Тёмная' | 'Светлая') {
  await byTestId(page, 'btn-settings').click();
  await byTestId(page, 'settings-theme').getByRole('radio', { name, exact: true }).click();
  await byTestId(page, 'settings-done').click();
  await expect(byTestId(page, 'settings-dialog')).toHaveCount(0);
}

/** Draws the SVG export on a canvas of the given size and returns PNG bytes: a sample that skips the export code. */
function drawSvg(page: Page, svg: string, { width, height }: { width: number; height: number }) {
  return page.evaluate(
    async ([text, canvasWidth, canvasHeight]) => {
      const picture = new Image();

      picture.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}`;
      await picture.decode();
      const canvas = document.createElement('canvas');

      canvas.width = canvasWidth;
      canvas.height = canvasHeight;
      const context = canvas.getContext('2d')!;

      context.fillStyle = getComputedStyle(document.documentElement).getPropertyValue(
        '--color-canvas',
      );
      context.fillRect(0, 0, canvasWidth, canvasHeight);
      context.drawImage(picture, 0, 0, canvasWidth, canvasHeight);

      return canvas.toDataURL().slice('data:image/png;base64,'.length);
    },
    [svg, width, height] as const,
  );
}

/**
 * Exports the open schema to SVG and PNG: sheet size from the SVG, PNG bytes, a sample from the SVG on `sides(sheet)`.
 */
async function pictureAndSample(
  page: Page,
  file: string,
  sides: (sheetWidth: number, sheetHeight: number) => [number, number],
) {
  await runExport(page, 'Текущая схема', 'svg');
  const svg = asText((await writtenFiles(page, `/${file}.svg`))[0]!);
  const root = await parseXml(page, svg);
  const sheet = [Number(root.width), Number(root.height)] as const;
  const expected = sides(...sheet);

  await runExport(page, 'Текущая схема', 'png');
  const png = (await writtenFiles(page, `/${file}.png`))[0]!.bytes;
  const { width, height } = await inspectPng(page, png);
  const [canvasWidth, canvasHeight] = expected;
  const sample = await drawSvg(page, svg, { width: canvasWidth, height: canvasHeight });

  return { sheet, expected, size: [width, height], png: base64(png), sample };
}

for (const [name, file] of [
  ['Обычная', 'plain'],
  ['Кириллица', 'cyr'],
  ['Пустая', 'empty'],
] as const) {
  test(`"${name}": the picture is twice the sheet size and equals the drawing from SVG in both themes`, async ({
    page,
  }) => {
    await openSeeded(page, 'Sheets', name);
    const seen: string[] = [];

    for (const theme of ['Тёмная', 'Светлая'] as const) {
      await setTheme(page, theme);
      const got = await pictureAndSample(page, file, (sheetWidth, sheetHeight) => [
        sheetWidth * DENSITY,
        sheetHeight * DENSITY,
      ]);

      expect(got.sheet[0]).toBeGreaterThan(0);
      expect(got.size).toEqual(got.expected);
      expect(got.png === got.sample, `${theme}: the bytes equal the sample`).toBe(true);
      seen.push(got.png);
    }

    expect(seen[0] === seen[1], 'control: the themes give different pictures').toBe(false);
  });
}

for (const [name, file, long] of [
  ['Широкая', 'wide', 0],
  ['Высокая', 'high', 1],
] as const) {
  test(`"${name}": the long side is 16384, the fraction of the other is dropped`, async ({
    page,
  }) => {
    await openSeeded(page, 'Sheets', name);
    const got = await pictureAndSample(page, file, (sheetWidth, sheetHeight) => {
      const sides: [number, number] = [sheetWidth * DENSITY, sheetHeight * DENSITY];
      const other = 1 - long;

      sides[other] = Math.floor((sides[other]! * PNG_SIDE_LIMIT) / sides[long]!);
      sides[long] = PNG_SIDE_LIMIT;

      return sides;
    });

    expect(got.sheet[long]! * DENSITY, 'the sheet is larger than the limit').toBeGreaterThan(
      PNG_SIDE_LIMIT,
    );
    expect(got.size).toEqual(got.expected);
    expect(got.png === got.sample, 'the bytes equal the sample').toBe(true);
  });
}

for (const [format, extension] of [
  ['svg', '.svg'],
  ['markdown', '.md'],
] as const) {
  test(`${format}: a refusal to decode pictures does not change the file`, async ({ page }) => {
    await openSeeded(page, 'Sheets', 'Кириллица');
    await runExport(page, 'Текущая схема', format);
    const usual = await writtenFiles(page, extension);

    expect(usual).toHaveLength(1);
    expect(asText(usual[0]!)).toContain('База данных заказов');

    await answer(page, { refuseDecode: [0, 1, 2, 3] });
    await runExport(page, 'Текущая схема', format);
    expect(await writtenFiles(page, extension)).toEqual(usual);

    // Control: the refusal was on, the PNG of the same schema does not come out
    await openExportDialog(page);
    await press(page, 'Текущая схема');
    await expectFailure(page, `${await folderOf(page)}/cyr.png`);
  });
}

test('decoding answers after 40 seconds: the export waits and writes the file', async ({
  page,
}) => {
  // The page clock is moved forward: a limit set on the decode would fire
  await page.clock.install();
  await openSeeded(page, 'Three', 'Первая');
  await openExportDialog(page);
  await answer(page, { shouldHold: true });
  await press(page, 'Текущая схема');
  await expect.poll(async () => (await probed(page)).decodes).toBe(1);

  for (const step of [2_000, 38_000]) {
    await page.clock.fastForward(step);
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 50))),
        ),
    );
    await expect(byTestId(page, 'export-error')).toHaveCount(0);
    await expect(byTestId(page, 'export-success')).toHaveCount(0);
    await expect(byTestId(page, 'export-run')).toBeDisabled();
  }

  expect((await probed(page)).log, 'nothing is drawn before the answer').toEqual([]);

  await page.evaluate(() => (window as unknown as Probed).probe899.release!());
  await expectReady(page);
  expect((await probed(page)).log).toEqual(['decoded', 'drawn']);
  expect(await writtenFiles(page, '/alpha.png')).toHaveLength(1);
});

for (const [scope, count] of [
  ['Текущая схема', 1],
  ['Весь проект', 3],
] as const) {
  test(`"${scope}": with no animation frames the files are the same as with them`, async ({
    page,
  }) => {
    await openSeeded(page, 'Three', 'Первая');
    await runExport(page, scope, 'png');
    const usual = await writtenFiles(page, '.png');

    expect(usual).toHaveLength(count);

    await openExportDialog(page);
    await answer(page, { shouldStopFrames: true });
    await press(page, scope);
    await expectReady(page);
    const after = await probed(page);

    expect(after.isFramesStopped, 'control: animation frames are stopped').toBe(true);
    expect(after.decodes, 'every picture is drawn anew').toBe(count);
    expect(after.sinceDecode, 'no later than 5 s after decoding').toBeLessThan(5_000);
    await expect(byTestId(page, 'export-sheet')).toHaveCount(0);
    expect(await writtenFiles(page, '.png')).toEqual(usual);
  });
}

test('exports in a row give the same files, and the sheet is removed each time', async ({
  page,
}) => {
  await openSeeded(page, 'Three', 'Первая');
  await openExportDialog(page);
  const seen: unknown[] = [];

  for (const scope of ['Текущая схема', 'Весь проект', 'Весь проект'] as const) {
    await press(page, scope);
    await expectReady(page);
    await expect(byTestId(page, 'export-sheet')).toHaveCount(0);
    seen.push(await writtenFiles(page, '/alpha.png'));
  }

  expect(seen[1]).toEqual(seen[0]);
  expect(seen[2]).toEqual(seen[0]);
  const all = await writtenFiles(page, '.png');

  expect(
    new Set(all.map((written) => base64(written.bytes))).size,
    'three schemas give three pictures',
  ).toBe(3);
});
