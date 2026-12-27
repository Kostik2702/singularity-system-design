import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('html-to-image', () => ({ toPng: vi.fn(), toSvg: vi.fn(), getFontEmbedCSS: vi.fn() }));

import { getFontEmbedCSS, toPng, toSvg } from 'html-to-image';
import { exportElementToPng, exportElementToSvg } from './index';

// 1x1 transparent PNG; the expected bytes are written by hand, not derived from the code under test.
const PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const PNG_BYTES = [
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x44, 0x41, 0x54, 0x78, 0xda, 0x63, 0x64, 0x60, 0xf8, 0x5f,
  0x0f, 0x00, 0x02, 0x87, 0x01, 0x80, 0xeb, 0x47, 0xba, 0x92, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45,
  0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
];

const SVG_TEXT =
  '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><text>Привет, Chat Server — 日本語</text></svg>';

// html-to-image copies the resolved display (`flow-root` for a clamped box) and loses `-webkit-box`, so the
// clone shows no ellipsis; this rule, shipped in the picture's own <style>, puts `-webkit-box` back.
const CLAMP_RULE =
  '[style*="-webkit-line-clamp: "]:not([style*="-webkit-line-clamp: none"]){display:-webkit-box!important}';
const EMBED_CSS = `FONTS\n${CLAMP_RULE}`;

let element: HTMLElement;

const PNG_SIGNATURE = PNG_BYTES.slice(0, 8);

const base64Of = (bytes: ArrayLike<number>): string =>
  btoa(String.fromCharCode(...Array.from(bytes)));

/** The fake library echoes what it was given inside the data URL (after the PNG signature), so the options show up in the function's result. */
function echoPng(): void {
  vi.mocked(toPng).mockImplementation(async (node, options) => {
    const echo = JSON.stringify({ sameElement: node === element, options });
    return `data:image/png;base64,${base64Of([...PNG_SIGNATURE, ...new TextEncoder().encode(echo)])}`;
  });
}

function echoSvg(): void {
  vi.mocked(toSvg).mockImplementation(async (node, options) => {
    const echo = `<svg>${JSON.stringify({ sameElement: node === element, options })}</svg>`;
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(echo)}`;
  });
}

const decodeEcho = (bytes: Uint8Array): unknown =>
  JSON.parse(new TextDecoder().decode(bytes.subarray(PNG_SIGNATURE.length)));
const decodeSvgEcho = (svg: string): unknown =>
  JSON.parse(svg.slice('<svg>'.length, -'</svg>'.length));

beforeEach(() => {
  element = document.createElement('div');
  document.body.appendChild(element);
  document.documentElement.style.setProperty('--color-canvas', ' #1a1d22 ');
  vi.mocked(getFontEmbedCSS).mockResolvedValue('FONTS');
  vi.mocked(toPng).mockResolvedValue(`data:image/png;base64,${PNG_BASE64}`);
  vi.mocked(toSvg).mockResolvedValue(
    `data:image/svg+xml;charset=utf-8,${encodeURIComponent(SVG_TEXT)}`,
  );
});

afterEach(() => {
  element.remove();
  document.documentElement.style.removeProperty('--color-canvas');
  vi.resetAllMocks();
});

describe('exportElementToPng', () => {
  it('draws the element at pixelRatio 2 on the passed color, and the result is what the library drew', async () => {
    echoPng();
    const bytes = await exportElementToPng(element, { backgroundColor: '#ffffff' });
    expect(decodeEcho(bytes)).toEqual({
      sameElement: true,
      options: { backgroundColor: '#ffffff', pixelRatio: 2, fontEmbedCSS: EMBED_CSS },
    });
    expect(toPng).toHaveBeenCalledTimes(1);
    expect(toPng).toHaveBeenCalledWith(element, {
      backgroundColor: '#ffffff',
      pixelRatio: 2,
      fontEmbedCSS: EMBED_CSS,
    });
  });

  it('takes the sheet color from --color-canvas when no color is passed', async () => {
    echoPng();
    const bytes = await exportElementToPng(element);
    expect(decodeEcho(bytes)).toEqual({
      sameElement: true,
      options: { backgroundColor: '#1a1d22', pixelRatio: 2, fontEmbedCSS: EMBED_CSS },
    });
    expect(toPng).toHaveBeenCalledTimes(1);
  });

  it('draws without backgroundColor when the variable is empty', async () => {
    document.documentElement.style.removeProperty('--color-canvas');
    echoPng();
    const bytes = await exportElementToPng(element);
    // JSON drops undefined values, so a stray `backgroundColor: undefined` would not show here;
    // the exact call arguments are checked below.
    expect(decodeEcho(bytes)).toEqual({
      sameElement: true,
      options: { pixelRatio: 2, fontEmbedCSS: EMBED_CSS },
    });
    expect(toPng).toHaveBeenCalledTimes(1);
    expect(vi.mocked(toPng).mock.calls[0]?.[1]).not.toHaveProperty('backgroundColor');
  });

  it('prefers the passed color over --color-canvas', async () => {
    echoPng();
    const bytes = await exportElementToPng(element, { backgroundColor: 'rgb(1, 2, 3)' });
    expect(decodeEcho(bytes)).toMatchObject({ options: { backgroundColor: 'rgb(1, 2, 3)' } });
  });

  it('returns the decoded PNG bytes', async () => {
    const bytes = await exportElementToPng(element);
    expect(bytes).toBeInstanceOf(Uint8Array);
    expect(Array.from(bytes)).toEqual(PNG_BYTES);
  });

  it('wraps a library rejection with the original error as cause', async () => {
    const original = new Error('boom');
    vi.mocked(toPng).mockRejectedValue(original);
    const error = await exportElementToPng(element).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toMatch(/PNG/);
    expect((error as Error).cause).toBe(original);
  });

  // SSD-896: a browser that could not draw the canvas answers `data:,` instead of throwing.
  it.each([
    ['an empty answer', 'data:,'],
    ['a PNG header without data', 'data:image/png;base64,'],
    ['another picture type', `data:image/webp;base64,${btoa('RIFF\x1a\0\0\0WEBPVP8L')}`],
    [
      'seven bytes of the signature',
      `data:image/png;base64,${base64Of(PNG_SIGNATURE.slice(0, 7))}`,
    ],
    ['the start of the signature and text', `data:image/png;base64,${btoa('\x89PNG and text')}`],
  ])('rejects %s', async (_name, dataUrl) => {
    vi.mocked(toPng).mockResolvedValue(dataUrl);
    await expect(exportElementToPng(element)).rejects.toThrow(/not a PNG/);
  });

  it('accepts the bare signature whatever the header says: the bytes decide', async () => {
    vi.mocked(toPng).mockResolvedValue(`data:,${base64Of(PNG_SIGNATURE)}`);
    expect(Array.from(await exportElementToPng(element))).toEqual(PNG_SIGNATURE);
  });

  it('rejects a result that is not a data URL', async () => {
    vi.mocked(toPng).mockResolvedValue('nonsense');
    await expect(exportElementToPng(element)).rejects.toThrow(/data URL/);
  });
});

// SSD-354 (UX-14): the picture follows the theme; the values are those of tokens.css written by hand.
describe('the picture follows the theme', () => {
  const LIGHT = '#eef0f3';
  const DARK = '#1a1d22';

  it('PNG: the color is read at every call, so a theme change between two exports shows', async () => {
    echoPng();
    document.documentElement.style.setProperty('--color-canvas', LIGHT);
    expect(decodeEcho(await exportElementToPng(element))).toMatchObject({
      options: { backgroundColor: LIGHT },
    });
    document.documentElement.style.setProperty('--color-canvas', DARK);
    expect(decodeEcho(await exportElementToPng(element))).toMatchObject({
      options: { backgroundColor: DARK },
    });
  });

  it('SVG: the same, light then dark', async () => {
    echoSvg();
    document.documentElement.style.setProperty('--color-canvas', LIGHT);
    expect(decodeSvgEcho(await exportElementToSvg(element))).toMatchObject({
      options: { backgroundColor: LIGHT },
    });
    document.documentElement.style.setProperty('--color-canvas', DARK);
    expect(decodeSvgEcho(await exportElementToSvg(element))).toMatchObject({
      options: { backgroundColor: DARK },
    });
  });

  it('the color of the nested element is the one the theme sets on <html>', async () => {
    echoPng();
    const inner = document.createElement('div');
    element.appendChild(inner);
    document.documentElement.style.setProperty('--color-canvas', LIGHT);
    expect(decodeEcho(await exportElementToPng(inner))).toMatchObject({
      options: { backgroundColor: LIGHT },
    });
  });

  it('an own color wins over the theme in both formats', async () => {
    echoPng();
    echoSvg();
    document.documentElement.style.setProperty('--color-canvas', LIGHT);
    expect(
      decodeEcho(await exportElementToPng(element, { backgroundColor: '#000' })),
    ).toMatchObject({ options: { backgroundColor: '#000' } });
    expect(
      decodeSvgEcho(await exportElementToSvg(element, { backgroundColor: '#000' })),
    ).toMatchObject({ options: { backgroundColor: '#000' } });
  });
});

// SSD-393: the name of a node is clamped to two lines with an ellipsis on the sheet; the picture has to show it too.
describe('the ellipsis of a clamped text in the picture', () => {
  it('PNG: the fonts the library finds stay, and the rule that restores -webkit-box follows them', async () => {
    await exportElementToPng(element);
    expect(getFontEmbedCSS).toHaveBeenCalledWith(element, expect.any(Object));
    const css = vi.mocked(toPng).mock.calls[0]?.[1]?.fontEmbedCSS;
    expect(css).toBe(EMBED_CSS);
    expect(css).toContain('display:-webkit-box!important');
  });

  it('SVG: the same', async () => {
    await exportElementToSvg(element);
    expect(vi.mocked(toSvg).mock.calls[0]?.[1]?.fontEmbedCSS).toBe(EMBED_CSS);
  });

  it('a failure while collecting the fonts is an export error with the cause', async () => {
    const original = new Error('fonts');
    vi.mocked(getFontEmbedCSS).mockRejectedValue(original);
    const error = await exportElementToPng(element).catch((e: unknown) => e);
    expect((error as Error).message).toMatch(/PNG/);
    expect((error as Error).cause).toBe(original);
    expect(toPng).not.toHaveBeenCalled();
  });
});

describe('exportElementToSvg', () => {
  it('draws the element on the passed color without pixelRatio, and the result is what the library drew', async () => {
    echoSvg();
    const svg = await exportElementToSvg(element, { backgroundColor: '#ffffff' });
    expect(decodeSvgEcho(svg)).toEqual({
      sameElement: true,
      options: { backgroundColor: '#ffffff', fontEmbedCSS: EMBED_CSS },
    });
    expect(toSvg).toHaveBeenCalledTimes(1);
  });

  it('takes the sheet color from --color-canvas when no color is passed', async () => {
    echoSvg();
    const svg = await exportElementToSvg(element);
    expect(decodeSvgEcho(svg)).toEqual({
      sameElement: true,
      options: { backgroundColor: '#1a1d22', fontEmbedCSS: EMBED_CSS },
    });
    expect(toSvg).toHaveBeenCalledTimes(1);
  });

  it('draws without backgroundColor when the variable is empty', async () => {
    document.documentElement.style.removeProperty('--color-canvas');
    echoSvg();
    const svg = await exportElementToSvg(element);
    expect(decodeSvgEcho(svg)).toEqual({
      sameElement: true,
      options: { fontEmbedCSS: EMBED_CSS },
    });
    expect(toSvg).toHaveBeenCalledTimes(1);
    expect(vi.mocked(toSvg).mock.calls[0]?.[1]).not.toHaveProperty('backgroundColor');
  });

  it('returns the decoded SVG document including non-ASCII text', async () => {
    expect(await exportElementToSvg(element)).toBe(SVG_TEXT);
  });

  it('decodes a base64 data URL as UTF-8', async () => {
    const base64 = btoa(String.fromCharCode(...new TextEncoder().encode(SVG_TEXT)));
    vi.mocked(toSvg).mockResolvedValue(`data:image/svg+xml;base64,${base64}`);
    expect(await exportElementToSvg(element)).toBe(SVG_TEXT);
  });

  it('returns equal bytes for two library runs that differ only in the random pseudo class and custom property order', async () => {
    const run = (cls: string, custom: string): string =>
      `<svg><div class="a ${cls}" style="color: red; ${custom};"></div><style>.${cls}::before{content: ''; ${custom};}</style></svg>`;
    const dataUrl = (svg: string): string =>
      `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    vi.mocked(toSvg).mockResolvedValueOnce(dataUrl(run('ubd1h16', '--a: 1; --b: 2')));
    vi.mocked(toSvg).mockResolvedValueOnce(dataUrl(run('uq0z917', '--b: 2; --a: 1')));
    const first = await exportElementToSvg(element);
    const second = await exportElementToSvg(element);
    expect(first).toBe(second);
    expect(first).not.toContain('ubd1h16');
  });

  it('wraps a library rejection with the original error as cause', async () => {
    const original = new Error('boom');
    vi.mocked(toSvg).mockRejectedValue(original);
    const error = await exportElementToSvg(element).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toMatch(/SVG/);
    expect((error as Error).cause).toBe(original);
  });
});

// SSD-358: the grid dots sit in an SVG <pattern> and are painted by a stylesheet rule only; html-to-image
// does not carry that rule into the picture, so the paint has to be inline while it captures.
describe('the paint of shapes inside an SVG pattern', () => {
  const DOT_COLOR = 'rgb(195, 201, 210)';
  let style: HTMLStyleElement;
  let dot: SVGCircleElement;
  let outside: SVGCircleElement;

  beforeEach(() => {
    style = document.createElement('style');
    style.textContent = '.dots { fill: rgb(195, 201, 210); }';
    document.head.appendChild(style);
    element.innerHTML =
      '<svg><pattern id="p"><circle class="dots" id="dot"></circle></pattern><circle class="dots" id="outside"></circle></svg>';
    dot = element.querySelector<SVGCircleElement>('#dot')!;
    outside = element.querySelector<SVGCircleElement>('#outside')!;
  });

  afterEach(() => style.remove());

  it('PNG: the dot has its resolved fill inline at capture time, and the element is left as it was', async () => {
    const seen: string[] = [];
    vi.mocked(toPng).mockImplementation(async () => {
      seen.push(dot.style.getPropertyValue('fill'));
      return `data:image/png;base64,${PNG_BASE64}`;
    });
    await exportElementToPng(element);
    expect(seen).toEqual([DOT_COLOR]);
    expect(dot.getAttribute('style') ?? '').not.toContain('fill');
  });

  it('SVG: the same', async () => {
    const seen: string[] = [];
    vi.mocked(toSvg).mockImplementation(async () => {
      seen.push(dot.style.getPropertyValue('fill'));
      return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(SVG_TEXT)}`;
    });
    await exportElementToSvg(element);
    expect(seen).toEqual([DOT_COLOR]);
    expect(dot.getAttribute('style') ?? '').not.toContain('fill');
  });

  it('a shape outside a pattern is not touched; an own inline fill comes back after a failed capture', async () => {
    dot.style.setProperty('fill', 'red');
    const seen: string[] = [];
    vi.mocked(toPng).mockImplementation(async () => {
      seen.push(outside.style.getPropertyValue('fill'));
      throw new Error('boom');
    });
    await expect(exportElementToPng(element)).rejects.toThrow(/PNG/);
    expect(seen).toEqual(['']);
    expect(dot.style.getPropertyValue('fill')).toBe('red');
  });
});
