// Экспорт, сквозные: связь с изломами далеко от узлов целиком видна
// в настоящем PNG и SVG из окна экспорта; рамка картинки без изломов (или с изломами внутри рамки узлов)
// прежняя. Оракул — числа, посчитанные руками из раскладки (не из кода под проверкой):
//   ширина листа W = span_x*1.25 + 96, высота области над штампом H = span_y*1.25 + 96 (не меньше 352×192),
//   где span — размах узлов или 2×(дальность самого далёкого излома от центра рамки узлов);
//   холст вписывает узлы с масштабом 1 по центру, так что точка (x,y) листа лежит в (W/2 + x − cx, H/2 + y − cy).
// Узел: 184×64 (NODE_WIDTH 46×4, NODE_HEIGHT 16×4). PNG снимается с pixelRatio 2.
//
// Кейсы:
//  W1 излом сверху   — горизонтальный отрезок y=−600 от x=240 до 424 целиком в PNG и в SVG;
//  W2 излом снизу    — отрезок y=700;   W3 слева — вертикальный отрезок x=−600;   W4 справа — x=800;
//  W5 (−) изломы внутри рамки узлов — рамка такая же, как без изломов (926×192);
//  W6 (−) без изломов — рамка 926×192, на месте «далёкого» отрезка чернил нет (контроль детектора).
import { expect, test, type Page } from '@playwright/test';
import {
  asText,
  openSeeded,
  runExport,
  seedProjects,
  writtenFiles,
  type SeedProject,
} from './support';

test.use({ locale: 'ru-RU' });

type Point = { x: number; y: number };
interface Case {
  id: string;
  name: string;
  nodes: Point[]; // A, B — левый верхний угол узлов
  waypoints: Point[];
  // ожидание, посчитанное руками (в px листа, масштаб 1)
  width: number;
  height: number;
  // дальний отрезок между двумя изломами: ось, координата на листе картинки, начало и конец
  segment: { axis: 'row' | 'col'; at: number; from: number; to: number } | null;
}

// Горизонтальная раскладка: A(0,0), B(480,0) → рамка узлов x 0..664, y 0..64, центр (332,32), W = 664*1.25+96 = 926.
// Вертикальная: A(0,0), B(0,400) → рамка x 0..184, y 0..464, центр (92,232), H = 464*1.25+96 = 676.
const CASES: Case[] = [
  {
    id: 'W1',
    name: 'Излом сверху',
    nodes: [
      { x: 0, y: 0 },
      { x: 480, y: 0 },
    ],
    waypoints: [
      { x: 240, y: -600 },
      { x: 424, y: -600 },
    ],
    // дальность по y: |−600 − 32| = 632 → H = 1264*1.25+96 = 1676; строка 838 − 632 = 206; x: 463−92=371 .. 463+92=555
    width: 926,
    height: 1676,
    segment: { axis: 'row', at: 206, from: 371, to: 555 },
  },
  {
    id: 'W2',
    name: 'Излом снизу',
    nodes: [
      { x: 0, y: 0 },
      { x: 480, y: 0 },
    ],
    waypoints: [
      { x: 240, y: 700 },
      { x: 424, y: 700 },
    ],
    // |700 − 32| = 668 → H = 1336*1.25+96 = 1766; строка 883 + 668 = 1551
    width: 926,
    height: 1766,
    segment: { axis: 'row', at: 1551, from: 371, to: 555 },
  },
  {
    id: 'W3',
    name: 'Излом слева',
    nodes: [
      { x: 0, y: 0 },
      { x: 0, y: 400 },
    ],
    waypoints: [
      { x: -600, y: 160 },
      { x: -600, y: 304 },
    ],
    // |−600 − 92| = 692 → W = 1384*1.25+96 = 1826; столбец 913 − 692 = 221; y: 338−72=266 .. 338+72=410
    width: 1826,
    height: 676,
    segment: { axis: 'col', at: 221, from: 266, to: 410 },
  },
  {
    id: 'W4',
    name: 'Излом справа',
    nodes: [
      { x: 0, y: 0 },
      { x: 0, y: 400 },
    ],
    waypoints: [
      { x: 800, y: 160 },
      { x: 800, y: 304 },
    ],
    // |800 − 92| = 708 → W = 1416*1.25+96 = 1866; столбец 933 + 708 = 1641
    width: 1866,
    height: 676,
    segment: { axis: 'col', at: 1641, from: 266, to: 410 },
  },
  {
    id: 'W5',
    name: 'Изломы внутри рамки',
    nodes: [
      { x: 0, y: 0 },
      { x: 480, y: 0 },
    ],
    waypoints: [
      { x: 240, y: 0 },
      { x: 424, y: 64 },
    ],
    // рамка как без изломов: W = 926, H = max(64*1.25+96 = 176, 192) = 192
    width: 926,
    height: 192,
    segment: null,
  },
  {
    id: 'W6',
    name: 'Без изломов',
    nodes: [
      { x: 0, y: 0 },
      { x: 480, y: 0 },
    ],
    waypoints: [],
    width: 926,
    height: 192,
    segment: null,
  },
];

function schemaWithBends(testCase: Case): string {
  return JSON.stringify({
    formatVersion: 1,
    id: `sch_${testCase.id.toLowerCase()}wp01`,
    kind: 'architecture',
    name: testCase.name,
    nodes: [
      { id: 'na', type: 'service', name: 'Alpha' },
      { id: 'nb', type: 'service', name: 'Beta' },
    ],
    edges: [{ id: 'e1', type: 'http', from: { node: 'na' }, to: { node: 'nb' } }],
    layout: {
      nodes: { na: testCase.nodes[0], nb: testCase.nodes[1] },
      edges: { e1: { waypoints: testCase.waypoints } },
    },
  });
}

const PROJECT: SeedProject = {
  folder: 'bends',
  id: 'prj_bends001',
  name: 'Bends',
  schemas: CASES.map((testCase) => ({
    id: `sch_${testCase.id.toLowerCase()}wp01`,
    file: `schemas/${testCase.id.toLowerCase()}.json`,
    name: testCase.name,
    text: schemaWithBends(testCase),
  })),
};

interface Run {
  start: number;
  end: number;
  line: number;
  cover: number;
}
interface Scan {
  width: number;
  height: number;
  best: Run; // строка/столбец окна ±6 px с наибольшей долей «не фона» на отрезке
  control: Run; // то же на 300 px дальше от узлов — там чернил быть не должно (нет посторонней линии)
}

/**
 * Растр (PNG-байты или SVG-текст, отрисованный в canvas) → самый длинный непрерывный отрезок пикселей,
 * отличных от самого частого цвета, вдоль строки/столбца `at*scale ± 6*scale`.
 */
async function scanSegment(
  page: Page,
  source: { png?: number[]; svg?: string },
  scale: number,
  segment: { axis: 'row' | 'col'; at: number; ctl: number; from: number; to: number },
): Promise<Scan> {
  return page.evaluate(
    async ({ source, scale, segment }) => {
      let image: CanvasImageSource & { width: number; height: number };

      if (source.png) {
        image = await createImageBitmap(
          new Blob([Uint8Array.from(source.png)], { type: 'image/png' }),
        );
      } else {
        const element = new Image();

        element.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(source.svg!);
        await element.decode();
        image = element;
      }

      const width = Math.round(image.width * scale) || image.width;
      const height = Math.round(image.height * scale) || image.height;
      const canvas = document.createElement('canvas');

      canvas.width = source.png ? image.width : width;
      canvas.height = source.png ? image.height : height;
      const context = canvas.getContext('2d')!;

      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const px = context.getImageData(0, 0, canvas.width, canvas.height).data;
      const key = (i: number) => (px[i]! << 16) | (px[i + 1]! << 8) | px[i + 2]!;
      const counts = new Map<number, number>();

      for (let i = 0; i < px.length; i += 4) {
        counts.set(key(i), (counts.get(key(i)) ?? 0) + 1);
      }

      let background = 0;
      let most = -1;

      for (const [color, count] of counts) {
        if (count > most) {
          [background, most] = [color, count];
        }
      }

      const ink = (x: number, y: number) => {
        const i = (y * canvas.width + x) * 4;
        const color = key(i);
        const distance =
          Math.abs(((color >> 16) & 255) - ((background >> 16) & 255)) +
          Math.abs(((color >> 8) & 255) - ((background >> 8) & 255)) +
          Math.abs((color & 255) - (background & 255));

        return distance > 40;
      };

      const ratio = source.png ? scale : scale; // px картинки на px листа
      // По каждой строке/столбцу окна: первый и последний пиксель «чернил» и доля чернил между ними
      // на отрезке [from−20, to+20] (подпись связи стоит на середине ломаной и разрывает сплошной отрезок).
      const longest = (at: number): { start: number; end: number; line: number; cover: number } => {
        let best = { start: 0, end: -1, line: -1, cover: 0 };
        const center = Math.round(at * ratio);
        const lim = segment.axis === 'row' ? canvas.height : canvas.width;
        const length = segment.axis === 'row' ? canvas.width : canvas.height;
        const low = Math.max(0, Math.round((segment.from - 20) * ratio));
        const high = Math.min(length - 1, Math.round((segment.to + 20) * ratio));

        for (
          let line = Math.max(0, center - 6 * ratio);
          line <= Math.min(lim - 1, center + 6 * ratio);
          line++
        ) {
          let first = -1;
          let last = -1;
          let inkCount = 0;

          for (let offset = low; offset <= high; offset++) {
            if (segment.axis === 'row' ? ink(offset, line) : ink(line, offset)) {
              if (first < 0) {
                first = offset;
              }

              last = offset;
              inkCount++;
            }
          }

          const span = (segment.to - segment.from) * ratio;
          const cover = span > 0 ? inkCount / span : 0;

          if (cover > best.cover) {
            best = { start: first, end: last, line, cover };
          }
        }

        return {
          start: best.start / ratio,
          end: best.end / ratio,
          line: best.line / ratio,
          cover: best.cover,
        };
      };

      return {
        width: canvas.width,
        height: canvas.height,
        best: longest(segment.at),
        control: longest(segment.ctl),
      };
    },
    { source, scale, segment },
  );
}

/** Ширина и высота области над штампом из SVG: стиль первого блока листа (data-testid=export-sheet). */
async function paneOf(
  page: Page,
  svgText: string,
): Promise<{ width: number; height: number; svgWidth: number }> {
  return page.evaluate((text) => {
    const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
    const sheet = doc.querySelector('[data-testid="export-sheet"]') as HTMLElement | null;

    if (!sheet) {
      throw new Error('в SVG нет export-sheet');
    }

    // первый дочерний div (html-to-image кладёт перед ним <style> псевдоэлементов)
    const pane = [...sheet.children].find((element) => element.localName === 'div');

    if (!pane) {
      throw new Error('в SVG нет области над штампом');
    }

    // html-to-image вписывает вычисленные стили в атрибут style; ширину/высоту берём оттуда
    const style = pane.getAttribute('style') ?? '';
    const readProperty = (name: string) =>
      parseFloat(new RegExp(`(?:^|;)\\s*${name}:\\s*([\\d.]+)px`).exec(style)?.[1] ?? 'NaN');

    return {
      width: readProperty('width'),
      height: readProperty('height'),
      svgWidth: parseFloat(doc.documentElement.getAttribute('width') ?? 'NaN'),
    };
  }, svgText);
}

test.beforeEach(async ({ page }) => {
  await seedProjects(page, [PROJECT]);
});

test.describe('Экспорт: связь с изломами за пределами узлов', () => {
  for (const testCase of CASES) {
    test(`${testCase.id}: ${testCase.name} — рамка ${testCase.width}×${testCase.height}${testCase.segment ? ', дальний отрезок целиком в PNG и SVG' : ''}`, async ({
      page,
    }) => {
      await openSeeded(page, 'Bends', testCase.name);
      await runExport(page, 'Текущая схема', 'png');
      await runExport(page, 'Текущая схема', 'svg');
      const png = await writtenFiles(page, '.png');
      const svg = await writtenFiles(page, '.svg');

      expect(png).toHaveLength(1);
      expect(svg).toHaveLength(1);
      const svgText = asText(svg[0]!);
      // артефакты рядом с результатом: картинки экспорта остаются для разбора падения
      const fs = await import('node:fs/promises');

      await fs.writeFile(
        test.info().outputPath(`${testCase.id}.png`),
        Uint8Array.from(png[0]!.bytes),
      );
      await fs.writeFile(test.info().outputPath(`${testCase.id}.svg`), svgText);

      // рамка: оракул — числа выше
      const pane = await paneOf(page, svgText);

      expect(pane.width, `${testCase.id}: ширина листа`).toBe(testCase.width);
      expect(pane.height, `${testCase.id}: высота над штампом`).toBe(testCase.height);
      expect(pane.svgWidth, `${testCase.id}: ширина SVG`).toBe(testCase.width);

      // где искать «пустоту» для контроля: на 300 px дальше от узлов, чем отрезок (или там, где был бы W1)
      const segment = testCase.segment ?? { axis: 'row' as const, at: 40, from: 371, to: 555 };
      const span = segment.axis === 'row' ? testCase.height : testCase.width;
      const away = segment.at < span / 2 ? -1 : 1;
      const ctl = Math.min(Math.max(segment.at + away * 300, 10), span - 10);

      const pngScan = await scanSegment(page, { png: png[0]!.bytes }, 2, {
        axis: segment.axis,
        at: segment.at,
        ctl,
        from: segment.from,
        to: segment.to,
      });

      expect(pngScan.width, `${testCase.id}: ширина PNG = 2×W`).toBe(2 * testCase.width);
      const svgScan = await scanSegment(page, { svg: svgText }, 1, {
        axis: segment.axis,
        at: segment.at,
        ctl,
        from: segment.from,
        to: segment.to,
      });

      if (testCase.segment) {
        for (const [kind, scan] of [
          ['PNG', pngScan],
          ['SVG', svgScan],
        ] as const) {
          // отрезок между изломами виден целиком: длина ≥ длины по раскладке минус два радиуса углов (5 px) и
          // запас 4 px, начало/конец на своих местах ±8 px
          // концы отрезка (углы ломаной) на своих местах ±8 px, а чернила покрывают не меньше 60% его длины
          // (подпись «HTTP» ~48 px из 144–184 стоит на середине и чернилами не считается)
          expect(scan.best.start, `${kind} ${testCase.id}: начало отрезка`).toBeGreaterThanOrEqual(
            segment.from - 8,
          );
          expect(scan.best.start, `${kind} ${testCase.id}: начало отрезка`).toBeLessThanOrEqual(
            segment.from + 8,
          );
          expect(scan.best.end, `${kind} ${testCase.id}: конец отрезка`).toBeGreaterThanOrEqual(
            segment.to - 8,
          );
          expect(scan.best.end, `${kind} ${testCase.id}: конец отрезка`).toBeLessThanOrEqual(
            segment.to + 8,
          );
          expect(
            scan.best.cover,
            `${kind} ${testCase.id}: доля линии на отрезке`,
          ).toBeGreaterThanOrEqual(0.6);
          expect(
            Math.abs(scan.best.line - segment.at),
            `${kind} ${testCase.id}: линия на месте`,
          ).toBeLessThanOrEqual(3);
        }
      } else {
        // контроль детектора: в W5/W6 на строке 40 длинного отрезка нет (там только точки сетки)
        expect(
          pngScan.best.cover,
          `${testCase.id}: на строке 40 линии нет (точки сетки дают ~0.1)`,
        ).toBeLessThan(0.3);
      }

      // за отрезком (дальше от узлов) посторонней линии нет
      expect(
        pngScan.control.cover,
        `${testCase.id}: контрольная полоса пуста (точки сетки дают ~0.1)`,
      ).toBeLessThan(0.3);
    });
  }
});
