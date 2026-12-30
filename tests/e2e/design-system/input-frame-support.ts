/// <reference lib="dom" />
// SSD-811: помощники спеки input-frame.spec.ts. Экраны приложения открываются через интерфейс, цвета читаются
// вычисленными и сводятся к непрозрачному цвету с учётом всех слоёв под элементом.
import { expect, type Locator, type Page } from '@playwright/test';
import {
  enterContracts,
  openWorld,
  selectEdge,
  setTheme,
  type World,
} from '@tests/e2e/contracts/support/world';
import { byTestId } from '@tests/e2e/editor/support';
import { openGallery, type Theme } from './support';

export type Rgb = [number, number, number];

/** Значения токенов до SSD-811 (src/ui/tokens/tokens.css на ea23468), записаны руками. */
export const OLD: Record<Theme, Record<'border' | 'edge' | 'accent' | 'accentHover', Rgb>> = {
  dark: {
    border: [0x36, 0x3c, 0x46],
    edge: [0x8d, 0x96, 0xa5],
    accent: [0x5b, 0x9d, 0xff],
    accentHover: [0x8d, 0xbb, 0xff],
  },
  light: {
    border: [0xd5, 0xd9, 0xe0],
    edge: [0x6b, 0x74, 0x82],
    accent: [0x1f, 0x6f, 0xeb],
    accentHover: [0x15, 0x58, 0xc0],
  },
};

export interface Look {
  /** Видимая рамка: внутренняя тень 1 px, иначе border; null, если нет ни той ни другой. */
  frame: Rgb | null;
  kind: 'border' | 'inset' | 'none';
  /** Свой фон элемента поверх того, что под ним. */
  own: Rgb;
  /** Фон под элементом: слои предков, сложенные до первого непрозрачного. */
  under: Rgb;
  /** Произведение прозрачностей элемента и предков. */
  opacity: number;
  color: Rgb;
}

/** Что нарисовано у элемента. Четыре стороны рамки обязаны быть одного цвета и по 1 px. */
export async function lookOf(target: Locator): Promise<Look> {
  return target.evaluate((node) => {
    const context = document
      .createElement('canvas')
      .getContext('2d', { willReadFrequently: true })!;

    type Rgba = [number, number, number, number];
    const parse = (css: string): Rgba => {
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = css;
      context.fillRect(0, 0, 1, 1);
      const [red, green, blue, alpha] = context.getImageData(0, 0, 1, 1).data;

      return [red!, green!, blue!, alpha! / 255];
    };

    const over = (top: Rgba, below: Rgba): Rgba => {
      const alpha = top[3];
      const mix = (i: 0 | 1 | 2) => Math.round(top[i] * alpha + below[i] * (1 - alpha));

      return [mix(0), mix(1), mix(2), 1];
    };

    const rgb = (color: Rgba): [number, number, number] => [color[0], color[1], color[2]];

    const layers: Rgba[] = [];
    let opacity = Number(getComputedStyle(node).opacity);
    let solid = false;

    for (let element = node.parentElement; element; element = element.parentElement) {
      const parentStyle = getComputedStyle(element);

      opacity *= Number(parentStyle.opacity);

      if (solid) {
        continue;
      }

      if (parentStyle.backgroundImage !== 'none') {
        throw new Error('под элементом картинка, фон не посчитать');
      }

      const color = parse(parentStyle.backgroundColor);

      layers.push(color);
      solid = color[3] === 1;
    }

    if (!solid) {
      throw new Error('под элементом нет непрозрачного фона');
    }

    const under = layers.reduceRight<Rgba>((below, top) => over(top, below), [0, 0, 0, 1]);

    const nodeStyle = getComputedStyle(node);
    const own = over(parse(nodeStyle.backgroundColor), under);
    // «rgb(…) 0px 0px 0px 1px inset»: слои тени делятся запятыми вне скобок
    const ring = nodeStyle.boxShadow
      .split(/,(?![^(]*\))/)
      .map((layer) => /^\s*(.+?) 0px 0px 0px 1px inset\s*$/.exec(layer)?.[1])
      .find((color) => color !== undefined && parse(color)[3] > 0);
    const sides = (['Top', 'Right', 'Bottom', 'Left'] as const).map((side) => ({
      width: nodeStyle[`border${side}Width`],
      css: nodeStyle[`border${side}Color`],
    }));
    let frame: Rgba | null = null;
    let kind: 'border' | 'inset' | 'none' = 'none';

    if (ring !== undefined) {
      frame = over(parse(ring), own);
      kind = 'inset';
    } else if (sides.some((side) => side.width !== '0px')) {
      const all = new Set(sides.map((side) => `${side.width} ${side.css}`));

      if (all.size !== 1 || sides[0]!.width !== '1px') {
        throw new Error(`рамка неровная: ${[...all].join(' ; ')}`);
      }

      frame = over(parse(sides[0]!.css), own);
      kind = 'border';
    }

    return {
      frame: frame && rgb(frame),
      kind,
      own: rgb(own),
      under: rgb(under),
      opacity,
      color: rgb(parse(nodeStyle.color)),
    };
  });
}

/** Контраст WCAG 2.x двух непрозрачных цветов. */
export function contrast(left: Rgb, right: Rgb): number {
  const lum = (rgb: Rgb) => {
    const [red, green, blue] = rgb.map((channel) => {
      const x = channel / 255;

      return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
    }) as Rgb;

    return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  };

  const [high, low] = [lum(left), lum(right)].sort((x, y) => y - x) as [number, number];

  return (high + 0.05) / (low + 0.05);
}

const WORLD: World = {
  nodes: [
    { id: 'n_web', type: 'client', name: 'Web App', x: 120, y: 120 },
    { id: 'n_auth', type: 'service', name: 'Auth Service', x: 480, y: 120 },
  ],
  edges: [{ id: 'e1', type: 'http', from: 'n_web', to: 'n_auth' }],
  contracts: {
    e1: [
      {
        id: 'c1',
        form: 'http',
        method: 'POST',
        path: '/login',
        title: 'Login',
        contentType: 'application/json',
        body: [
          { id: 'f1', name: 'user', type: 'string' },
          { id: 'f2', name: 'pass', type: 'string', required: true },
        ],
        responses: [{ id: 'r1', status: 200, description: 'Token issued' }],
      },
    ],
  },
};

export type Place = 'sheet' | 'edge' | 'read' | 'edit' | 'settings' | 'export' | 'rename';

export async function openPlace(page: Page, place: Place, theme: Theme): Promise<void> {
  await openWorld(page, WORLD, { schemaName: 'Overview' });
  await setTheme(page, theme);

  if (place === 'edge' || place === 'read' || place === 'edit') {
    await selectEdge(page, 'Web App', 'Auth Service');
  }

  if (place === 'read' || place === 'edit') {
    await enterContracts(page);
    await page.locator('[data-row-key="e1/c1"]').click();
    await expect(page.getByRole('article')).toBeVisible();
  }

  if (place === 'edit') {
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await expect(byTestId(page, 'contract-editor')).toBeVisible();
  }

  if (place === 'settings') {
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await expect(byTestId(page, 'settings-dialog')).toBeVisible();
  }

  if (place === 'export') {
    await byTestId(page, 'btn-export').click();
    await expect(byTestId(page, 'export-folder')).not.toBeEmpty();
  }

  if (place === 'rename') {
    await byTestId(page, 'schema-item')
      .getByRole('button', { name: 'Rename', exact: true })
      .click();
    await expect(byTestId(page, 'schema-name-editor')).toBeVisible();
  }

  await page.evaluate(() => document.fonts.ready);
  await page.mouse.move(0, 0);
}

export async function openGalleryAt(page: Page, theme: Theme): Promise<void> {
  await openGallery(page, theme);
}

function textbox(page: Page, name: string) {
  return byTestId(page, 'contract-editor').getByRole('textbox', { name, exact: true });
}

/** Элементы ввода на своих экранах; каждый локатор обязан находить ровно один элемент. */
export const CONTROLS = {
  input: { place: 'edit', at: (page: Page) => textbox(page, 'Title') },
  textarea: { place: 'edit', at: (page: Page) => textbox(page, 'Behavior') },
  select: {
    place: 'edit',
    at: (page: Page) =>
      byTestId(page, 'contract-editor').getByRole('combobox', { name: 'Method', exact: true }),
  },
  required: {
    place: 'edit',
    at: (page: Page) =>
      byTestId(page, 'contract-editor').getByRole('switch', { name: 'Req.', exact: true }).first(),
  },
  autosave: { place: 'sheet', at: (page: Page) => byTestId(page, 'autosave-switch') },
  segmented: { place: 'settings', at: (page: Page) => byTestId(page, 'settings-theme') },
  card: { place: 'export', at: (page: Page) => byTestId(page, 'export-format-svg') },
  rename: {
    place: 'rename',
    at: (page: Page) => byTestId(page, 'schema-name-editor').getByRole('textbox'),
  },
} as const satisfies Record<string, { place: Place; at: (page: Page) => Locator }>;

export async function turnOff(page: Page, autosaveSwitch: Locator): Promise<void> {
  await expect(autosaveSwitch).toBeVisible();

  if ((await autosaveSwitch.getAttribute('aria-checked')) === 'true') {
    await autosaveSwitch.click();
  }

  await expect(autosaveSwitch).toHaveAttribute('aria-checked', 'false');
  await page.mouse.move(0, 0);
}

export interface Box {
  what: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Прямоугольники всех элементов ввода экрана в порядке DOM. */
export async function inputBoxes(page: Page): Promise<Box[]> {
  return page.evaluate(() => {
    const all = document.querySelectorAll<HTMLElement>(
      'input, textarea, [role=combobox], [role=switch], [role=radiogroup], [role=radio], [role=switch] > span',
    );
    const round = (value: number) => Math.round(value * 100) / 100;

    return [...all]
      .filter(
        (element) => element.getClientRects().length > 0 && !element.closest('[aria-hidden=true]'),
      )
      .map((element) => {
        const rect = element.getBoundingClientRect();
        const what = element.getAttribute('role') ?? element.tagName.toLowerCase();

        return {
          what,
          x: round(rect.x),
          y: round(rect.y),
          width: round(rect.width),
          height: round(rect.height),
        };
      });
  });
}
