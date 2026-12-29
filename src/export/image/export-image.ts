import { getFontEmbedCSS, toSvg } from 'html-to-image';
import type { Options } from 'html-to-image/lib/types';
import type { ImageExportOptions, DataUrlParts } from '../../common/types/export/export-image';
import { normalizeSvg } from './normalize-svg';

// Fixed density so the file does not depend on the screen the export runs on.
const PNG_PIXEL_RATIO = 2;
// The largest side of the canvas, the same as in html-to-image.
const PNG_SIDE_LIMIT = 16384;
// A hidden window gives no frames: the picture does not wait for one longer than this.
const FRAME_WAIT_MS = 1000;

const CANVAS_COLOR_VARIABLE = '--color-canvas';

// The bytes every PNG file starts with: a byte with the high bit set, "PNG", CR LF, DOS end of file, LF.
const HIGH_BIT_BYTE = 0x89;
const LETTER_P_BYTE = 0x50;
const LETTER_N_BYTE = 0x4e;
const LETTER_G_BYTE = 0x47;
const CARRIAGE_RETURN_BYTE = 0x0d;
const LINE_FEED_BYTE = 0x0a;
const DOS_END_OF_FILE_BYTE = 0x1a;
const PNG_SIGNATURE = [
  HIGH_BIT_BYTE,
  LETTER_P_BYTE,
  LETTER_N_BYTE,
  LETTER_G_BYTE,
  CARRIAGE_RETURN_BYTE,
  LINE_FEED_BYTE,
  DOS_END_OF_FILE_BYTE,
  LINE_FEED_BYTE,
];

function resolveBackground(element: HTMLElement, options?: ImageExportOptions): string | undefined {
  if (options?.backgroundColor) {
    return options.backgroundColor;
  }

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

  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }

  return bytes;
}

function splitDataUrl(dataUrl: string): DataUrlParts {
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

function loadPicture(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const picture = new Image();

    picture.onload = () => resolve(picture);
    picture.onerror = () => reject(new Error('Image export: the browser did not load the picture'));
    picture.crossOrigin = 'anonymous';
    picture.decoding = 'async';
    picture.src = url;
  });
}

function waitForFrame(): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, FRAME_WAIT_MS);

    requestAnimationFrame(() => {
      clearTimeout(timer);
      resolve();
    });
  });
}

// The longer side becomes the limit. The canvas drops the fraction of the other one by itself: rounding
// here would change the file.
function fitToSideLimit(canvas: HTMLCanvasElement): void {
  if (canvas.width <= PNG_SIDE_LIMIT && canvas.height <= PNG_SIDE_LIMIT) {
    return;
  }

  if (canvas.width > canvas.height) {
    canvas.height *= PNG_SIDE_LIMIT / canvas.width;
    canvas.width = PNG_SIDE_LIMIT;
  } else {
    canvas.width *= PNG_SIDE_LIMIT / canvas.height;
    canvas.height = PNG_SIDE_LIMIT;
  }
}

// The last step of `toPng` of html-to-image 1.11.13, done here: the library has no rejection branch on
// `decode`, so a picture the browser refuses would never settle. The same steps keep the same bytes.
async function drawPng(svgUrl: string, backgroundColor: string | undefined): Promise<string> {
  const picture = await loadPicture(svgUrl);

  await picture.decode();
  await waitForFrame();
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');

  if (context === null) {
    throw new Error('Image export: the browser gave no 2d context');
  }

  canvas.width = picture.naturalWidth * PNG_PIXEL_RATIO;
  canvas.height = picture.naturalHeight * PNG_PIXEL_RATIO;
  fitToSideLimit(canvas);

  if (backgroundColor !== undefined) {
    context.fillStyle = backgroundColor;
    context.fillRect(0, 0, canvas.width, canvas.height);
  }

  context.drawImage(picture, 0, 0, canvas.width, canvas.height);

  return canvas.toDataURL();
}

export async function exportElementToPng(
  element: HTMLElement,
  options?: ImageExportOptions,
): Promise<Uint8Array> {
  let dataUrl: string;

  try {
    dataUrl = await withInlinedPatternPaint(element, async () => {
      const libraryOptions = await buildLibraryOptions(element, options);

      return drawPng(await toSvg(element, libraryOptions), libraryOptions.backgroundColor);
    });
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
