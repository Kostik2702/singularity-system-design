import { toPng, toSvg } from 'html-to-image';
import type { Options } from 'html-to-image/lib/types';
import { normalizeSvg } from './normalize-svg';

export interface ImageExportOptions {
  /** Any CSS color. Default: the sheet color of the current theme (`--color-canvas`). */
  backgroundColor?: string;
}

// Fixed density so the file does not depend on the screen the export runs on.
const PNG_PIXEL_RATIO = 2;

const CANVAS_COLOR_VARIABLE = '--color-canvas';

function resolveBackground(element: HTMLElement, options?: ImageExportOptions): string | undefined {
  if (options?.backgroundColor) return options.backgroundColor;
  // The export layer must not import src/ui, so the theme color is read from the computed style.
  const value = getComputedStyle(element).getPropertyValue(CANVAS_COLOR_VARIABLE).trim();
  return value === '' ? undefined : value;
}

function buildLibraryOptions(element: HTMLElement, options?: ImageExportOptions): Options {
  const backgroundColor = resolveBackground(element, options);
  return backgroundColor === undefined ? {} : { backgroundColor };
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
  return decodeBase64(splitDataUrl(dataUrl).payload);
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
    dataUrl = await toPng(element, {
      ...buildLibraryOptions(element, options),
      pixelRatio: PNG_PIXEL_RATIO,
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
    dataUrl = await toSvg(element, buildLibraryOptions(element, options));
  } catch (cause) {
    throw new Error('Failed to export the element to SVG', { cause });
  }
  return normalizeSvg(decodeSvgDataUrl(dataUrl));
}
