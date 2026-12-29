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
import { tid } from '@tests/e2e/editor/support';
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
    const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;

    type Rgba = [number, number, number, number];
    const parse = (css: string): Rgba => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = css;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;

      return [r!, g!, b!, a! / 255];
    };

    const over = (top: Rgba, below: Rgba): Rgba => {
      const a = top[3];
      const mix = (i: 0 | 1 | 2) => Math.round(top[i] * a + below[i] * (1 - a));

      return [mix(0), mix(1), mix(2), 1];
    };

    const rgb = (c: Rgba): [number, number, number] => [c[0], c[1], c[2]];

    const layers: Rgba[] = [];
    let opacity = Number(getComputedStyle(node).opacity);
    let solid = false;

    for (let el = node.parentElement; el; el = el.parentElement) {
      const s = getComputedStyle(el);

      opacity *= Number(s.opacity);

      if (solid) {
        continue;
      }

      if (s.backgroundImage !== 'none') {
        throw new Error('под элементом картинка, фон не посчитать');
      }

      const c = parse(s.backgroundColor);

      layers.push(c);
      solid = c[3] === 1;
    }

    if (!solid) {
      throw new Error('под элементом нет непрозрачного фона');
    }

    const under = layers.reduceRight<Rgba>((below, top) => over(top, below), [0, 0, 0, 1]);

    const s = getComputedStyle(node);
    const own = over(parse(s.backgroundColor), under);
    // «rgb(…) 0px 0px 0px 1px inset»: слои тени делятся запятыми вне скобок
    const ring = s.boxShadow
      .split(/,(?![^(]*\))/)
      .map((l) => /^\s*(.+?) 0px 0px 0px 1px inset\s*$/.exec(l)?.[1])
      .find((c) => c !== undefined && parse(c)[3] > 0);
    const sides = (['Top', 'Right', 'Bottom', 'Left'] as const).map((side) => ({
      width: s[`border${side}Width`],
      css: s[`border${side}Color`],
    }));
    let frame: Rgba | null = null;
    let kind: 'border' | 'inset' | 'none' = 'none';

    if (ring !== undefined) {
      frame = over(parse(ring), own);
      kind = 'inset';
    } else if (sides.some((x) => x.width !== '0px')) {
      const all = new Set(sides.map((x) => `${x.width} ${x.css}`));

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
      color: rgb(parse(s.color)),
    };
  });
}

/** Контраст WCAG 2.x двух непрозрачных цветов. */
export function contrast(a: Rgb, b: Rgb): number {
  const lum = (c: Rgb) => {
    const [r, g, bl] = c.map((v) => {
      const x = v / 255;

      return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
    }) as Rgb;

    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };

  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x) as [number, number];

  return (hi + 0.05) / (lo + 0.05);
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
    await expect(tid(page, 'contract-editor')).toBeVisible();
  }

  if (place === 'settings') {
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await expect(tid(page, 'settings-dialog')).toBeVisible();
  }

  if (place === 'export') {
    await tid(page, 'btn-export').click();
    await expect(tid(page, 'export-folder')).not.toBeEmpty();
  }

  if (place === 'rename') {
    await tid(page, 'schema-item').getByRole('button', { name: 'Rename', exact: true }).click();
    await expect(tid(page, 'schema-name-editor')).toBeVisible();
  }

  await page.evaluate(() => document.fonts.ready);
  await page.mouse.move(0, 0);
}

export async function openGalleryAt(page: Page, theme: Theme): Promise<void> {
  await openGallery(page, theme);
}

const textbox = (page: Page, name: string) =>
  tid(page, 'contract-editor').getByRole('textbox', { name, exact: true });

/** Элементы ввода на своих экранах; каждый локатор обязан находить ровно один элемент. */
export const CONTROLS = {
  input: { place: 'edit', at: (p: Page) => textbox(p, 'Title') },
  textarea: { place: 'edit', at: (p: Page) => textbox(p, 'Behavior') },
  select: {
    place: 'edit',
    at: (p: Page) =>
      tid(p, 'contract-editor').getByRole('combobox', { name: 'Method', exact: true }),
  },
  required: {
    place: 'edit',
    at: (p: Page) =>
      tid(p, 'contract-editor').getByRole('switch', { name: 'Req.', exact: true }).first(),
  },
  autosave: { place: 'sheet', at: (p: Page) => tid(p, 'autosave-switch') },
  segmented: { place: 'settings', at: (p: Page) => tid(p, 'settings-theme') },
  card: { place: 'export', at: (p: Page) => tid(p, 'export-format-svg') },
  rename: {
    place: 'rename',
    at: (p: Page) => tid(p, 'schema-name-editor').getByRole('textbox'),
  },
} as const satisfies Record<string, { place: Place; at: (p: Page) => Locator }>;

export async function turnOff(page: Page, sw: Locator): Promise<void> {
  await expect(sw).toBeVisible();

  if ((await sw.getAttribute('aria-checked')) === 'true') {
    await sw.click();
  }

  await expect(sw).toHaveAttribute('aria-checked', 'false');
  await page.mouse.move(0, 0);
}

export interface Box {
  what: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Прямоугольники всех элементов ввода экрана в порядке DOM. */
export async function inputBoxes(page: Page): Promise<Box[]> {
  return page.evaluate(() => {
    const all = document.querySelectorAll<HTMLElement>(
      'input, textarea, [role=combobox], [role=switch], [role=radiogroup], [role=radio], [role=switch] > span',
    );
    const round = (v: number) => Math.round(v * 100) / 100;

    return [...all]
      .filter((e) => e.getClientRects().length > 0 && !e.closest('[aria-hidden=true]'))
      .map((e) => {
        const r = e.getBoundingClientRect();
        const what = e.getAttribute('role') ?? e.tagName.toLowerCase();

        return { what, x: round(r.x), y: round(r.y), w: round(r.width), h: round(r.height) };
      });
  });
}
