// SSD-899: браузер отказался разобрать промежуточную картинку - экспорт PNG кончается неудачей, а не ждёт вечно.
// Сценарии S-1…S-6, S-8, S-10 тикета (S-7 - юнит-тест export-image.test.ts, S-9 - замер при приёмке).
// Ответы браузера подставные: в странице заменены `HTMLImageElement.prototype.decode`, установка `src`
// и `requestAnimationFrame`. Хешей здесь нет: экспорт сравнивается с самим собой и с рисунком, который
// страница делает из SVG-экспорта той же схемы.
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
} from './support';

test.use({ locale: 'ru-RU' });

const PNG_SIDE_LIMIT = 16384;
const DENSITY = 2;

function schema(
  file: string,
  name: string,
  nodes: Parameters<typeof schemaText>[0]['nodes'] = [],
  edit: (doc: ReturnType<typeof JSON.parse>) => void = () => {},
  edges: Parameters<typeof schemaText>[0]['edges'] = [],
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
      schema('alpha', 'Первая', [{ id: 'a1', type: 'service', name: 'Alpha Node' }]),
      schema('bravo', 'Вторая', [{ id: 'b1', type: 'service', name: 'Bravo Node' }]),
      schema('gamma', 'Третья', [{ id: 'c1', type: 'service', name: 'Gamma Node' }]),
    ],
  },
  {
    folder: 'sheets',
    id: 'prj_sheets1',
    name: 'Sheets',
    schemas: [
      schema('plain', 'Обычная', [{ id: 'n1', type: 'service', name: 'Plain Node' }]),
      schema(
        'cyr',
        'Кириллица',
        [
          {
            id: 'n1',
            type: 'service',
            name: 'Очень длинное название сервиса расчётов с поставщиками и подрядчиками в три строки',
            description: 'Описание: щука, ёж, цапля',
          },
          { id: 'n2', type: 'service', name: 'База данных заказов' },
          { id: 'n3', type: 'note', name: 'Заметка на полях: съешь ещё этих мягких булок' },
        ],
        (doc) => {
          doc.edges[0].name = 'передаёт заявки';
        },
        [{ id: 'e1', type: 'http', from: 'n1', to: 'n2' }],
      ),
      schema('empty', 'Пустая'),
      schema('wide', 'Широкая', pair, (doc) => {
        doc.layout.nodes.p2 = { x: 9072, y: 96 };
      }),
      schema('high', 'Высокая', pair, (doc) => {
        doc.layout.nodes.p2 = { x: 72, y: 9072 };
      }),
    ],
  },
];

interface Probe {
  /** Номера картинок листа (с нуля), в разборе или загрузке которых браузер откажет. */
  refuseDecode: number[];
  refuseLoad: number[];
  /** Разбор отвечает только после `release()`. */
  hold: boolean;
  release: (() => void) | null;
  /** Кадров больше нет с нажатия «Экспорт». */
  stopFrames: boolean;
  framesStopped: boolean;
  loads: number;
  decodes: number;
  /** Сколько листов вне экрана было в документе при каждом разборе: контроль к «листа нет». */
  sheets: number[];
  log: string[];
  decodedAt: number;
}
type Probed = { probe899: Probe };

const FRESH: Omit<Probe, 'release'> = {
  refuseDecode: [],
  refuseLoad: [],
  hold: false,
  stopFrames: false,
  framesStopped: false,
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

      if (probe.hold) {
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
        const ofSheet = url.startsWith('data:image/svg+xml');
        const broken = ofSheet && probe.refuseLoad.includes(probe.loads);

        if (ofSheet) {
          probe.loads += 1;
        }

        sourceProperty.set!.call(this, broken ? 'data:image/svg+xml,<svg' : url);
      },
    });

    const realToDataUrl = HTMLCanvasElement.prototype.toDataURL;

    HTMLCanvasElement.prototype.toDataURL = function (...args) {
      probe.log.push('drawn');

      return realToDataUrl.apply(this, args);
    };

    const realFrame = window.requestAnimationFrame;

    window.requestAnimationFrame = (callback) =>
      probe.framesStopped ? 0 : realFrame.call(window, callback);
    document.addEventListener(
      'click',
      (event) => {
        const run = (event.target as Element).closest('[data-testid=export-run]');

        if (run && probe.stopFrames) {
          probe.framesStopped = true;
        }
      },
      { capture: true },
    );
  }, FRESH);
});

/** Новые ответы браузера; счётчики начинаются с нуля. */
function answer(page: Page, change: Partial<Omit<Probe, 'release'>> = {}) {
  return page.evaluate((next) => Object.assign((window as unknown as Probed).probe899, next), {
    ...FRESH,
    ...change,
  });
}

function probed(page: Page) {
  return page.evaluate(() => {
    const { decodes, loads, sheets, log, framesStopped, decodedAt } = (window as unknown as Probed)
      .probe899;

    return {
      decodes,
      loads,
      sheets,
      log,
      framesStopped,
      sinceDecode: performance.now() - decodedAt,
    };
  });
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

for (const [step, which, scope, file, refusal, decodes] of [
  ['разбор', 'единственной', 'Текущая схема', 'alpha.png', { refuseDecode: [0] }, 1],
  ['загрузка', 'единственной', 'Текущая схема', 'alpha.png', { refuseLoad: [0] }, 0],
  ['разбор', 'второй', 'Весь проект', 'bravo.png', { refuseDecode: [1] }, 2],
  ['загрузка', 'второй', 'Весь проект', 'bravo.png', { refuseLoad: [1] }, 1],
] as const) {
  test(`S-1: ${step} ${which} картинки, ${scope}: неудача с путём ${file}, не записано ничего`, async ({
    page,
  }) => {
    await openSeeded(page, 'Three', 'Первая');
    await openExportDialog(page);
    const folder = await folderOf(page);

    await answer(page, {
      refuseDecode: [...('refuseDecode' in refusal ? refusal.refuseDecode : [])],
      refuseLoad: [...('refuseLoad' in refusal ? refusal.refuseLoad : [])],
    });
    await press(page, scope);
    await expectFailure(page, `${folder}/${file}`);
    expect((await probed(page)).decodes, 'отказ сработал на своей картинке').toBe(decodes);
    expect(await entries(page, folder)).toEqual([]);
    expect(await writtenFiles(page, '.png')).toEqual([]);

    // контроль: тот же запрос находит папку и файлы, когда отказа нет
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
  ['«Отмена»', (page: Page) => byTestId(page, 'export-cancel').click()],
  ['Escape', (page: Page) => page.keyboard.press('Escape')],
  ['нажатие мимо окна', (page: Page) => page.mouse.click(8, 450)],
] as const) {
  test(`S-2: после отказа окно закрывает ${way}, прежний файл цел, листа нет`, async ({ page }) => {
    await openSeeded(page, 'Three', 'Первая');
    await runExport(page, 'Текущая схема', 'png');
    await openExportDialog(page);
    const folder = await folderOf(page);
    const before = await entries(page, folder);

    expect(before.map((entry) => entry.path)).toEqual([folder, `${folder}/alpha.png`]);

    await answer(page, { refuseDecode: [0] });
    await press(page, 'Текущая схема');
    await expectFailure(page, `${folder}/alpha.png`);
    expect((await probed(page)).sheets, 'контроль: при разборе лист в документе был').toEqual([1]);
    await close(page);
    await expect(byTestId(page, 'export-dialog')).toHaveCount(0);
    await expect(byTestId(page, 'export-sheet')).toHaveCount(0);
    expect(await entries(page, folder)).toEqual(before);
  });
}

for (const [where, reopen] of [
  ['в том же окне', false],
  ['закрыв и снова открыв окно', true],
] as const) {
  test(`S-3: повтор после отказа ${where} пишет обычный файл`, async ({ page }) => {
    await openSeeded(page, 'Three', 'Первая');
    await runExport(page, 'Текущая схема', 'png');
    const usual = await writtenFiles(page, '/alpha.png');

    expect(usual).toHaveLength(1);

    await openExportDialog(page);
    const folder = await folderOf(page);

    await answer(page, { refuseDecode: [0] });
    await press(page, 'Текущая схема');
    await expectFailure(page, `${folder}/alpha.png`);

    if (reopen) {
      await byTestId(page, 'export-cancel').click();
      await expect(byTestId(page, 'export-dialog')).toHaveCount(0);
      await openExportDialog(page);
      await expect(byTestId(page, 'export-error')).toHaveCount(0);
    }

    await answer(page);
    await press(page, 'Текущая схема');
    await expectReady(page);
    expect((await probed(page)).log, 'повтор рисовал заново').toEqual(['decoded', 'drawn']);
    expect(await writtenFiles(page, '/alpha.png')).toEqual(usual);
  });
}

async function setTheme(page: Page, name: 'Тёмная' | 'Светлая') {
  await byTestId(page, 'btn-settings').click();
  await byTestId(page, 'settings-theme').getByRole('radio', { name, exact: true }).click();
  await byTestId(page, 'settings-done').click();
  await expect(byTestId(page, 'settings-dialog')).toHaveCount(0);
}

/** Рисует SVG-экспорт на холсте заданного размера и отдаёт байты PNG: образец, который не идёт через код экспорта. */
function drawSvg(page: Page, svg: string, width: number, height: number) {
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

function base64(bytes: number[]) {
  return Buffer.from(bytes).toString('base64');
}

/** Экспорт открытой схемы в SVG и PNG: размер листа из SVG, байты PNG, образец из SVG на холсте `sides(лист)`. */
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
  const sample = await drawSvg(page, svg, ...expected);

  return { sheet, expected, size: [width, height], png: base64(png), sample };
}

for (const [name, file] of [
  ['Обычная', 'plain'],
  ['Кириллица', 'cyr'],
  ['Пустая', 'empty'],
] as const) {
  test(`S-4: ${name}: картинка вдвое больше листа и равна рисунку из SVG в двух темах`, async ({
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
      expect(got.png === got.sample, `${theme}: байты равны образцу`).toBe(true);
      seen.push(got.png);
    }

    expect(seen[0] === seen[1], 'контроль: темы дают разные картинки').toBe(false);
  });
}

for (const [name, file, long] of [
  ['Широкая', 'wide', 0],
  ['Высокая', 'high', 1],
] as const) {
  test(`S-5: ${name}: длинная сторона 16384, дробь другой отброшена`, async ({ page }) => {
    await openSeeded(page, 'Sheets', name);
    const got = await pictureAndSample(page, file, (sheetWidth, sheetHeight) => {
      const sides: [number, number] = [sheetWidth * DENSITY, sheetHeight * DENSITY];
      const other = 1 - long;

      sides[other] = Math.floor((sides[other]! * PNG_SIDE_LIMIT) / sides[long]!);
      sides[long] = PNG_SIDE_LIMIT;

      return sides;
    });

    expect(got.sheet[long]! * DENSITY, 'лист больше предела').toBeGreaterThan(PNG_SIDE_LIMIT);
    expect(got.size).toEqual(got.expected);
    expect(got.png === got.sample, 'байты равны образцу').toBe(true);
  });
}

for (const [format, extension] of [
  ['svg', '.svg'],
  ['markdown', '.md'],
] as const) {
  test(`S-6: ${format}: отказ разбора картинок файл не меняет`, async ({ page }) => {
    await openSeeded(page, 'Sheets', 'Кириллица');
    await runExport(page, 'Текущая схема', format);
    const usual = await writtenFiles(page, extension);

    expect(usual).toHaveLength(1);
    expect(asText(usual[0]!)).toContain('База данных заказов');

    await answer(page, { refuseDecode: [0, 1, 2, 3] });
    await runExport(page, 'Текущая схема', format);
    expect(await writtenFiles(page, extension)).toEqual(usual);

    // контроль: отказ был включён, PNG той же схемы не выходит
    await openExportDialog(page);
    await press(page, 'Текущая схема');
    await expectFailure(page, `${await folderOf(page)}/cyr.png`);
  });
}

test('S-8: разбор отвечает через 40 секунд - экспорт ждёт и пишет файл', async ({ page }) => {
  // часы страницы переводятся вперёд: предел, поставленный на разбор, сработал бы
  await page.clock.install();
  await openSeeded(page, 'Three', 'Первая');
  await openExportDialog(page);
  await answer(page, { hold: true });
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

  expect((await probed(page)).log, 'до ответа ничего не нарисовано').toEqual([]);

  await page.evaluate(() => (window as unknown as Probed).probe899.release!());
  await expectReady(page);
  expect((await probed(page)).log).toEqual(['decoded', 'drawn']);
  expect(await writtenFiles(page, '/alpha.png')).toHaveLength(1);
});

for (const [scope, count] of [
  ['Текущая схема', 1],
  ['Весь проект', 3],
] as const) {
  test(`S-10: ${scope}: кадров нет, файлы те же, что с кадрами`, async ({ page }) => {
    await openSeeded(page, 'Three', 'Первая');
    await runExport(page, scope, 'png');
    const usual = await writtenFiles(page, '.png');

    expect(usual).toHaveLength(count);

    await openExportDialog(page);
    await answer(page, { stopFrames: true });
    await press(page, scope);
    await expectReady(page);
    const after = await probed(page);

    expect(after.framesStopped, 'контроль: кадры остановлены').toBe(true);
    expect(after.decodes, 'каждая картинка нарисована заново').toBe(count);
    expect(after.sinceDecode, 'AC-4: не позже 5 с после разбора').toBeLessThan(5_000);
    await expect(byTestId(page, 'export-sheet')).toHaveCount(0);
    expect(await writtenFiles(page, '.png')).toEqual(usual);
  });
}

test('экспорты подряд дают одни и те же файлы, лист каждый раз снят', async ({ page }) => {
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
    'три схемы - три картинки',
  ).toBe(3);
});
