/// <reference lib="dom" />
// Colours are read as computed and flattened through every layer under the element to an opaque one.
import { expect, type Locator, type Page } from '@playwright/test';
import {
  enterContracts,
  openWorld,
  selectEdge,
  setTheme,
  type World,
} from '@tests/e2e/contracts/support/world';
import { byTestId } from '@tests/e2e/editor/support';
import type { ThemeChoice, RgbColor } from '@tests/e2e/shared/types';
import { openGallery } from './support';

/** Token values of src/ui/tokens/tokens.css before the frames were made stronger, copied by hand. */
export const OLD: Record<
  ThemeChoice,
  Record<'border' | 'edge' | 'accent' | 'accentHover', RgbColor>
> = {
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
  /** An inset 1 px shadow, else the border; null when there is neither. */
  frame: RgbColor | null;
  kind: 'border' | 'inset' | 'none';
  own: RgbColor;
  /** Layers of the ancestors, put together up to the first opaque one. */
  under: RgbColor;
  opacity: number;
  color: RgbColor;
}

/** The four sides of the frame must be of one colour and 1 px wide. */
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

    // The opacity of the node with its ancestors and the colour painted under it
    const surfaceOf = () => {
      const layers: Rgba[] = [];
      let opacity = Number(getComputedStyle(node).opacity);
      let isSolid = false;

      for (let element = node.parentElement; element; element = element.parentElement) {
        const parentStyle = getComputedStyle(element);

        opacity *= Number(parentStyle.opacity);

        if (isSolid) {
          continue;
        }

        if (parentStyle.backgroundImage !== 'none') {
          throw new Error('there is an image under the element, the background cannot be computed');
        }

        const color = parse(parentStyle.backgroundColor);

        layers.push(color);
        isSolid = color[3] === 1;
      }

      if (!isSolid) {
        throw new Error('there is no opaque background under the element');
      }

      let under: Rgba = [0, 0, 0, 1];

      for (const layer of [...layers].reverse()) {
        under = over(layer, under);
      }

      return { opacity, under };
    };

    const { opacity, under } = surfaceOf();
    const nodeStyle = getComputedStyle(node);
    const own = over(parse(nodeStyle.backgroundColor), under);
    // The layers of a shadow are separated by commas that are outside brackets.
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
        throw new Error(`uneven border: ${[...all].join(' ; ')}`);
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

export function contrast(left: RgbColor, right: RgbColor): number {
  const lum = (rgb: RgbColor) => {
    const [red, green, blue] = rgb.map((channel) => {
      const x = channel / 255;

      return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
    }) as RgbColor;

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

export async function openPlace(page: Page, place: Place, theme: ThemeChoice): Promise<void> {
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

export async function openGalleryAt(page: Page, theme: ThemeChoice): Promise<void> {
  await openGallery(page, theme);
}

function textbox(page: Page, name: string) {
  return byTestId(page, 'contract-editor').getByRole('textbox', { name, exact: true });
}

/** Every locator must match exactly one element. */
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

  const checkedState = await autosaveSwitch.getAttribute('aria-checked');

  if (checkedState === 'true') {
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
