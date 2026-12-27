import { getFontEmbedCSS, toPng, toSvg } from 'html-to-image';
import type { Options } from 'html-to-image/lib/types';
import { normalizeSvg } from './normalize-svg';

export interface ImageExportOptions {
  /** Any CSS color. Default: the sheet color of the current theme (`--color-canvas`). */
  backgroundColor?: string;
}

// Fixed density so the file does not depend on the screen the export runs on.
const PNG_PIXEL_RATIO = 2;

const CANVAS_COLOR_VARIABLE = '--color-canvas';

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function resolveBackground(element: HTMLElement, options?: ImageExportOptions): string | undefined {
  if (options?.backgroundColor) return options.backgroundColor;
  // The export layer must not import src/ui, so the theme color is read from the computed style.
  const value = getComputedStyle(element).getPropertyValue(CANVAS_COLOR_VARIABLE).trim();
  return value === '' ? undefined : value;
}

// html-to-image copies the resolved style, and the browser resolves a clamped box (`display: -webkit-box`
// with `-webkit-line-clamp`) to `flow-root`: the clone keeps the clamp but not the box, and shows no
// ellipsis. The library puts `fontEmbedCSS` into a <style> inside the picture, so the rule rides there.
const LINE_CLAMP_RULE =
  '[style*="-webkit-line-clamp: "]:not([style*="-webkit-line-clamp: none"]){display:-webkit-box!important}';

async function buildLibraryOptions(
  element: HTMLElement,
  options?: ImageExportOptions,
): Promise<Options> {
  const backgroundColor = resolveBackground(element, options);
  const base: Options = backgroundColor === undefined ? {} : { backgroundColor };
  const fonts = await getFontEmbedCSS(element, base);
  return { ...base, fontEmbedCSS: `${fonts}\n${LINE_CLAMP_RULE}` };
}

// html-to-image copies the computed style onto every HTML node it clones, but an <svg> is cloned whole
// (cloneChildren returns early for it) and the stylesheet is not embedded in the picture. A shape inside a
// <pattern> (the grid dots) is painted only by a stylesheet rule, so it would come out in the default
// black. Its resolved paint is written inline for the length of the capture, then put back.
const PATTERN_SHAPES = 'pattern circle, pattern rect, pattern path, pattern line';
const PAINT_PROPERTIES = ['fill', 'stroke'] as const;

async function withInlinedPatternPaint<T>(
  element: HTMLElement,
  capture: () => Promise<T>,
): Promise<T> {
  const restore: Array<() => void> = [];
  for (const shape of element.querySelectorAll<SVGElement>(PATTERN_SHAPES)) {
    const computed = getComputedStyle(shape);
    for (const property of PAINT_PROPERTIES) {
      const before = shape.style.getPropertyValue(property);
      const priority = shape.style.getPropertyPriority(property);
      shape.style.setProperty(property, computed.getPropertyValue(property));
      restore.push(() =>
        before === ''
          ? shape.style.removeProperty(property)
          : shape.style.setProperty(property, before, priority),
      );
    }
  }
  try {
    return await capture();
  } finally {
    restore.forEach((undo) => undo());
  }
}

function decodeBase64(payload: string): Uint8Array {
  const binary = atob(payload);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function splitDataUrl(dataUrl: string): { header: string; payload: string } {
  const comma = dataUrl.indexOf(',');
  if (!dataUrl.startsWith('data:') || comma === -1) {
    throw new Error('Image export: the library returned something that is not a data URL');
  }
  return { header: dataUrl.slice(0, comma), payload: dataUrl.slice(comma + 1) };
}

function decodePngDataUrl(dataUrl: string): Uint8Array {
  const bytes = decodeBase64(splitDataUrl(dataUrl).payload);
  // A canvas the browser could not draw comes back as `data:,` without an error; the header is not trusted.
  if (PNG_SIGNATURE.some((byte, i) => bytes[i] !== byte)) {
    throw new Error('Image export: the browser returned something that is not a PNG picture');
  }
  return bytes;
}

function decodeSvgDataUrl(dataUrl: string): string {
  const { header, payload } = splitDataUrl(dataUrl);
  if (header.endsWith(';base64')) {
    return new TextDecoder().decode(decodeBase64(payload));
  }
  return decodeURIComponent(payload);
}

export async function exportElementToPng(
  element: HTMLElement,
  options?: ImageExportOptions,
): Promise<Uint8Array> {
  let dataUrl: string;
  try {
    dataUrl = await withInlinedPatternPaint(element, async () =>
      toPng(element, {
        ...(await buildLibraryOptions(element, options)),
        pixelRatio: PNG_PIXEL_RATIO,
      }),
    );
  } catch (cause) {
    throw new Error('Failed to export the element to PNG', { cause });
  }
  return decodePngDataUrl(dataUrl);
}

export async function exportElementToSvg(
  element: HTMLElement,
  options?: ImageExportOptions,
): Promise<string> {
  let dataUrl: string;
  try {
    dataUrl = await withInlinedPatternPaint(element, async () =>
      toSvg(element, await buildLibraryOptions(element, options)),
    );
  } catch (cause) {
    throw new Error('Failed to export the element to SVG', { cause });
  }
  return normalizeSvg(decodeSvgDataUrl(dataUrl));
}
