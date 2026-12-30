// SSD-47, §5 «Экспорт», сквозные: окно экспорта в веб-сборке с хранилищем `?storage=session`.
// Проекты кладутся в снимок до загрузки, записанные файлы читаются из него же. Кейсы X2, X8–X15, X17, X18: tests/export/TEST-CASES.md.
import { expect, test } from '@playwright/test';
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

test.describe('Экспорт: Markdown', () => {
  test('X2: «чат» через окно экспорта — записанный файл равен эталону, написанному руками', async ({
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

  // SSD-364 (UX-13 п.6): после успеха — значок, «Готово» основная, «Экспортировать» вторичная, путь один раз.
  test('X19: после экспорта Markdown успех выделен, «Готово» основная, папка в результате один раз', async ({
    page,
  }) => {
    await openSeeded(page, 'Chat App', 'Обзор системы');
    await byTestId(page, 'btn-export').click();
    await expect(byTestId(page, 'export-folder')).not.toBeEmpty();
    const folder = (await byTestId(page, 'export-folder').textContent())!.trim();
    const background = (id: string) =>
      byTestId(page, id).evaluate((element) => getComputedStyle(element).backgroundColor);
    const accent = await page.evaluate(() => {
      const probe = document.createElement('span');

      probe.style.color = 'var(--color-accent)';
      document.body.append(probe);
      const rgb = getComputedStyle(probe).color;

      probe.remove();

      return rgb;
    });

    // до запуска основная — «Экспортировать», «Отмена» без заливки акцентом
    expect(await background('export-run')).toBe(accent);
    expect(await background('export-cancel')).not.toBe(accent);

    await byTestId(page, 'export-scope').getByText('Текущая схема', { exact: true }).click();
    await byTestId(page, 'export-format-markdown').click();
    await byTestId(page, 'export-run').click();
    await expect(byTestId(page, 'export-result')).toBeVisible({ timeout: 30_000 });
    await expect(byTestId(page, 'export-cancel')).toHaveText('Готово');
    expect(await background('export-cancel')).toBe(accent);
    expect(await background('export-run')).not.toBe(accent);

    const result = byTestId(page, 'export-result').locator('..');
    const text = (await result.textContent())!;

    expect(text.split(folder).length - 1, `папка «${folder}» в результате`).toBe(1);
    await expect(byTestId(page, 'export-result-file')).toHaveText(['system-overview.md']);
    const success = byTestId(page, 'export-success');

    await expect(success).toBeVisible();
    await expect(success.locator('svg')).toHaveCount(1);
    const success_ = await page.evaluate(() => {
      const probe = document.createElement('span');

      probe.style.color = 'var(--color-success)';
      document.body.append(probe);
      const rgb = getComputedStyle(probe).color;

      probe.remove();

      return rgb;
    });

    expect(
      await success.locator('svg').evaluate((element) => getComputedStyle(element).color),
    ).toBe(success_);
  });
});

test.describe('Экспорт: SVG', () => {
  test('X8–X10: разбирается как XML, содержит названия всех узлов и штамп листа', async ({
    page,
  }) => {
    await openSeeded(page, 'Chat App', 'Обзор системы');
    const live = await stampText(byTestId(page, 'title-block'));

    expect(live, 'контроль: на листе штамп с проектом и схемой').toContain('Chat App');
    await runExport(page, 'Текущая схема', 'svg');
    const svg = await writtenFiles(page, '.svg');

    expect(svg).toHaveLength(1);
    const xml = await parseXml(page, asText(svg[0]!));

    expect(xml.root).toBe('svg');

    for (const name of CHAT_NAMES) {
      expect(xml.text, `узел «${name}»`).toContain(name);
    }

    expect(xml.stamp, 'в картинке есть штамп листа').not.toBeNull();
    const stamp = xml.stamp!.replace(/\s+/g, ' ').trim();

    expect(stamp).toContain('Chat App');
    expect(stamp).toContain('Обзор системы');

    // каждое слово штампа на листе (проект, схема, номер листа, дата) есть и в штампе картинки
    for (const token of live.split(' ').filter(Boolean)) {
      expect(stamp, `слово штампа «${token}»`).toContain(token);
    }

    // отрицательный контроль: названий узлов другой схемы в картинке нет
    for (const other of ADMIN_NAMES) {
      expect(xml.text).not.toContain(other);
    }
  });

  test('X9: названия с «&», «<» и кавычками экранированы: SVG остаётся корректным XML и несёт названия', async ({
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

test.describe('Экспорт: PNG', () => {
  test('X11–X12: настоящий PNG, не пустой, размеры согласованы с SVG листа; с узлами «чернил» больше, чем без', async ({
    page,
  }) => {
    await openSeeded(page, 'Chat App', 'Обзор системы');
    await runExport(page, 'Текущая схема', 'png');
    await runExport(page, 'Текущая схема', 'svg');
    const png = await writtenFiles(page, '.png');
    const svg = await writtenFiles(page, '.svg');

    expect(png).toHaveLength(1);
    expect(svg).toHaveLength(1);
    const chat = await inspectPng(page, png[0]!.bytes);

    expect(chat.signature, 'сигнатура PNG').toBe(true);
    expect(chat.width).toBeGreaterThan(200);
    expect(chat.height).toBeGreaterThan(200);
    expect(chat.colours, 'не однотонный').toBeGreaterThan(2);
    expect(chat.ink).toBeGreaterThan(1000);

    const xml = await parseXml(page, asText(svg[0]!));
    const [viewWidth, viewHeight] = (xml.viewBox ?? `0 0 ${xml.width} ${xml.height}`)
      .split(/[\s,]+/)
      .slice(2)
      .map(Number);

    expect(viewWidth).toBeGreaterThan(0);
    expect(viewHeight).toBeGreaterThan(0);
    const scale = chat.width / viewWidth!;

    expect(scale, 'PNG не мельче SVG').toBeGreaterThanOrEqual(1);
    expect(chat.height / viewHeight!, 'то же отношение сторон, что у SVG').toBeCloseTo(scale, 1);

    // Габарит листа, посчитанный руками из раскладки chat.schema.json (спека полей не задаёт, поэтому
    // проверяем «все узлы целиком помещаются» и «не в разы больше»):
    //   по x узлы стоят в 72…720, узел 184 шириной → 720 − 72 + 184 = 832;
    //   по y узлы в 96…480, нижний — заметка высотой 88 → 480 + 88 − 96 = 472; ниже узлов штамп
    //   (проект, схема, лист, дата — четыре строки) не ниже 80, итого высота ≥ 552.
    // Верхняя граница — втрое больше габарита (поля и запас под штамп не бывают в разы больше узлов).
    const MIN_WIDTH = 832;
    const MIN_HEIGHT = 472 + 80;
    const MAX_WIDTH = 3 * MIN_WIDTH;
    const MAX_HEIGHT = 3 * (472 + 120);

    expect(viewWidth, 'SVG: все узлы по ширине помещаются').toBeGreaterThanOrEqual(MIN_WIDTH);
    expect(viewWidth, 'SVG: не в разы шире узлов').toBeLessThanOrEqual(MAX_WIDTH);
    expect(viewHeight, 'SVG: узлы и штамп по высоте помещаются').toBeGreaterThanOrEqual(MIN_HEIGHT);
    expect(viewHeight, 'SVG: не в разы выше узлов').toBeLessThanOrEqual(MAX_HEIGHT);
    expect(chat.width, 'PNG: все узлы по ширине помещаются').toBeGreaterThanOrEqual(MIN_WIDTH);
    expect(chat.width, 'PNG: не в разы шире узлов').toBeLessThanOrEqual(MAX_WIDTH * scale);
    expect(chat.height, 'PNG: узлы и штамп по высоте помещаются').toBeGreaterThanOrEqual(
      MIN_HEIGHT,
    );
    expect(chat.height, 'PNG: не в разы выше узлов').toBeLessThanOrEqual(MAX_HEIGHT * scale);

    // контроль чувствительности: пустая схема тоже PNG, но «чернил» заметно меньше
    await byTestId(page, 'schema-item').filter({ hasText: 'Пустая' }).click();
    await expect(byTestId(page, 'title-block')).toContainText('Пустая');
    await runExport(page, 'Текущая схема', 'png');
    const all = await writtenFiles(page, '.png');

    expect(all).toHaveLength(2);
    const emptyFile = all.find((written) => base(written.path) === 'empty.png');

    expect(emptyFile, 'файл пустой схемы').toBeDefined();
    const empty = await inspectPng(page, emptyFile!.bytes);

    expect(empty.width).toBeGreaterThan(0);
    expect(empty.height).toBeGreaterThan(0);
    expect(chat.ink).toBeGreaterThan(empty.ink * 2);
  });
});

test.describe('Экспорт: область «весь проект»', () => {
  test('X13–X14: по файлу на схему в каждом формате; в каждом — узлы своей схемы; «текущая» даёт один', async ({
    page,
  }) => {
    // Четыре экспорта подряд с нагрузкой в страницу: соло 8,4–9,0 с, при нагрузке ядер 24–25 с,
    // при 36 холостых циклах на 12 ядер и 6 воркерах 32–36 с (SSD-486): запас ×3 от худшего замера 35,7 с,
    // проверки содержимого не ослаблены
    test.setTimeout(110_000);
    await openSeeded(page, 'Chat App', 'Обзор системы');
    const one = await runExport(page, 'Текущая схема', 'svg');

    expect(one, 'X14: область «схема» — один файл').toHaveLength(1);

    const markdownNames = await runExport(page, 'Весь проект', 'markdown');
    const svgNames = await runExport(page, 'Весь проект', 'svg');
    const pngNames = await runExport(page, 'Весь проект', 'png');

    expect(svgNames.map(base).sort()).toEqual(['admin.svg', 'empty.svg', 'system-overview.svg']);
    expect(pngNames.map(base).sort()).toEqual(['admin.png', 'empty.png', 'system-overview.png']);
    // Markdown: по файлу на схему плюс общий список схем проекта (index.md) — он не «схема»
    expect(markdownNames.map(base).sort()).toEqual([
      'admin.md',
      'empty.md',
      'index.md',
      'system-overview.md',
    ]);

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
      expect(markdownBy.get('index.md'), `индекс называет схему «${name}»`).toContain(name);
    }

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

  test('X18: схемы с одинаковым названием не затирают друг друга — два файла, содержимое своё', async ({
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

test.describe('Экспорт: пустая схема', () => {
  for (const format of ['markdown', 'svg', 'png'] as const) {
    test(`X15: пустая схема экспортируется в ${format} без ошибки, файл не пуст`, async ({
      page,
    }) => {
      await openSeeded(page, 'Chat App', 'Пустая');
      expect(await byTestId(page, 'canvas-node').count(), 'контроль: схема правда пуста').toBe(0);
      const names = await runExport(page, 'Текущая схема', format);

      expect(names).toHaveLength(1);
      const extension = format === 'markdown' ? '.md' : `.${format}`;
      const files = await writtenFiles(page, extension);

      expect(files).toHaveLength(1);
      expect(base(files[0]!.path)).toBe(`empty${extension}`);
      expect(files[0]!.bytes.length).toBeGreaterThan(0);

      if (format === 'markdown') {
        const text = asText(files[0]!);

        expect(text).toContain('Пустая');
        expect(text.split('\n').filter((line) => line.startsWith('- '))).toEqual([]);
      } else if (format === 'svg') {
        const xml = await parseXml(page, asText(files[0]!));

        expect(xml.root).toBe('svg');
        expect(xml.stamp).toContain('Chat App');
        expect(xml.text).not.toContain('Chat UI');
      } else {
        const png = await inspectPng(page, files[0]!.bytes);

        expect(png.signature).toBe(true);
        expect(png.width).toBeGreaterThan(0);
        expect(png.colours).toBeGreaterThan(1);
      }
    });
  }

  test('X17: проект из пустой и непустых схем — пустая без узлов, непустые с узлами (проверка видит данные)', async ({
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
