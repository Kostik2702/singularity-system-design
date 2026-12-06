import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('html-to-image', () => ({ toPng: vi.fn(), toSvg: vi.fn() }));

import { toPng, toSvg } from 'html-to-image';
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

let element: HTMLElement;

beforeEach(() => {
  element = document.createElement('div');
  document.body.appendChild(element);
  document.documentElement.style.setProperty('--color-canvas', ' #1a1d22 ');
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
  it('calls the library with the element, pixelRatio 2 and the passed color', async () => {
    await exportElementToPng(element, { backgroundColor: '#ffffff' });
    expect(toPng).toHaveBeenCalledWith(element, { backgroundColor: '#ffffff', pixelRatio: 2 });
  });

  it('takes the sheet color from --color-canvas when no color is passed', async () => {
    await exportElementToPng(element);
    expect(toPng).toHaveBeenCalledWith(element, { backgroundColor: '#1a1d22', pixelRatio: 2 });
  });

  it('omits backgroundColor when the variable is empty', async () => {
    document.documentElement.style.removeProperty('--color-canvas');
    await exportElementToPng(element);
    expect(toPng).toHaveBeenCalledWith(element, { pixelRatio: 2 });
    expect(vi.mocked(toPng).mock.calls[0]?.[1]).not.toHaveProperty('backgroundColor');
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

  it('rejects a result that is not a data URL', async () => {
    vi.mocked(toPng).mockResolvedValue('nonsense');
    await expect(exportElementToPng(element)).rejects.toThrow(/data URL/);
  });
});

describe('exportElementToSvg', () => {
  it('calls the library with the element and the passed color, without pixelRatio', async () => {
    await exportElementToSvg(element, { backgroundColor: '#ffffff' });
    expect(toSvg).toHaveBeenCalledWith(element, { backgroundColor: '#ffffff' });
  });

  it('takes the sheet color from --color-canvas when no color is passed', async () => {
    await exportElementToSvg(element);
    expect(toSvg).toHaveBeenCalledWith(element, { backgroundColor: '#1a1d22' });
  });

  it('omits backgroundColor when the variable is empty', async () => {
    document.documentElement.style.removeProperty('--color-canvas');
    await exportElementToSvg(element);
    expect(toSvg).toHaveBeenCalledWith(element, {});
  });

  it('returns the decoded SVG document including non-ASCII text', async () => {
    expect(await exportElementToSvg(element)).toBe(SVG_TEXT);
  });

  it('decodes a base64 data URL as UTF-8', async () => {
    const base64 = btoa(String.fromCharCode(...new TextEncoder().encode(SVG_TEXT)));
    vi.mocked(toSvg).mockResolvedValue(`data:image/svg+xml;base64,${base64}`);
    expect(await exportElementToSvg(element)).toBe(SVG_TEXT);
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
