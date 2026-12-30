/// <reference lib="dom" />
// Shared helpers of the export tests. A project is put into the storage of the web build (`?storage=session`) before
// the page loads and written files are read back. {version:1, nodes:[{path,kind:'dir'|'file',data:base64}]}
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Locator, type Page } from '@playwright/test';
import { byTestId } from '@tests/e2e/editor/support';

export { byTestId };

const here = path.dirname(fileURLToPath(import.meta.url));

export function fixture(name: string): string {
  return readFileSync(path.resolve(here, '../../fixtures/export', name), 'utf8');
}

const SNAPSHOT_KEY = 'ssd.web-storage.v1';
const PROJECTS_ROOT = '/projects';
const STAMP_DATE = '2026-12-07T08:30:00.000Z';

export interface SeedSchema {
  id: string;
  file: string; // relative to the project folder, for example "schemas/overview.json"
  name: string;
  text: string; // the content of the schema file
}

export interface SeedProject {
  folder: string;
  id: string;
  name: string;
  schemas: SeedSchema[];
}

interface SchemaTextParts {
  id: string;
  name: string;
  nodes?: { id: string; type: string; name: string; description?: string }[] | undefined;
  edges?: { id: string; type: string; from: string; to: string }[] | undefined;
}

export function schemaText({ id, name, nodes = [], edges = [] }: SchemaTextParts): string {
  return JSON.stringify({
    formatVersion: 1,
    id,
    kind: 'architecture',
    name,
    nodes,
    edges: edges.map((edge) => ({
      id: edge.id,
      type: edge.type,
      from: { node: edge.from },
      to: { node: edge.to },
    })),
    layout: {
      nodes: Object.fromEntries(
        nodes.map((node, i) => [
          node.id,
          { x: 72 + (i % 4) * 216, y: 96 + Math.floor(i / 4) * 172 },
        ]),
      ),
      edges: Object.fromEntries(edges.map((edge) => [edge.id, { waypoints: [] }])),
    },
  });
}

/** Puts projects into the storage snapshot before the page loads; a reload does not overwrite the snapshot. */
export async function seedProjects(page: Page, projects: SeedProject[]): Promise<void> {
  const files: Record<string, string> = {};

  for (const project of projects) {
    files[`${PROJECTS_ROOT}/${project.folder}/project.json`] = JSON.stringify({
      formatVersion: 1,
      id: project.id,
      name: project.name,
      createdAt: STAMP_DATE,
      updatedAt: STAMP_DATE,
      schemas: project.schemas.map((schema) => ({
        id: schema.id,
        file: schema.file,
        name: schema.name,
        updatedAt: STAMP_DATE,
      })),
    });

    for (const schema of project.schemas) {
      files[`${PROJECTS_ROOT}/${project.folder}/${schema.file}`] = schema.text;
    }
  }

  await page.addInitScript(
    ([key, root, entries]) => {
      if (sessionStorage.getItem(key as string)) {
        return;
      }

      const toBase64 = (text: string) => {
        const bytes = new TextEncoder().encode(text);
        let bin = '';

        for (const byte of bytes) {
          bin += String.fromCharCode(byte);
        }

        return btoa(bin);
      };

      const dirs = new Set<string>([root as string]);
      const nodes: { path: string; kind: string; data?: string }[] = [];

      for (const [filePath, text] of Object.entries(entries as Record<string, string>)) {
        const parts = filePath.split('/');

        for (let i = 2; i < parts.length; i++) {
          dirs.add(parts.slice(0, i).join('/'));
        }

        nodes.push({ path: filePath, kind: 'file', data: toBase64(text) });
      }

      const all = [...[...dirs].map((folder) => ({ path: folder, kind: 'dir' })), ...nodes];

      sessionStorage.setItem(key as string, JSON.stringify({ version: 1, nodes: all }));
    },
    [SNAPSHOT_KEY, PROJECTS_ROOT, files] as const,
  );
}

/** Opens a project from the projects screen and a schema from the list; waits for the sheet with that schema. */
export async function openSeeded(page: Page, projectName: string, schemaName: string) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/?storage=session');
  const row = byTestId(page, 'project-row').filter({ hasText: projectName });

  await expect(row).toHaveCount(1);
  await row.click();
  await expect(byTestId(page, 'schema-list')).toBeVisible();
  const item = byTestId(page, 'schema-item').filter({ hasText: schemaName });

  await expect(item).toHaveCount(1);
  await item.click();
  await expect(byTestId(page, 'title-block')).toContainText(schemaName);
}

export type Scope = 'Текущая схема' | 'Весь проект';
export type Format = 'markdown' | 'png' | 'svg';

/** The export window: pick scope and format, run; returns the file names of the result. */
export async function runExport(page: Page, scope: Scope, format: Format): Promise<string[]> {
  await byTestId(page, 'btn-export').click();
  await expect(byTestId(page, 'export-dialog')).toBeVisible();
  // the window still reads settings and the folder; until then its buttons may be redrawn under the hand
  await expect(byTestId(page, 'export-folder')).not.toBeEmpty();
  await byTestId(page, 'export-scope').getByText(scope, { exact: true }).click();
  await byTestId(page, `export-format-${format}`).click();
  await byTestId(page, 'export-run').click();
  await expect(byTestId(page, 'export-result')).toBeVisible({ timeout: 30_000 });
  await expect(byTestId(page, 'export-error')).toHaveCount(0);
  const names = await byTestId(page, 'export-result-file').allTextContents();

  await byTestId(page, 'export-cancel').click();
  await expect(byTestId(page, 'export-dialog')).toHaveCount(0);

  return names;
}

export interface Written {
  path: string;
  bytes: number[];
}

/** The files of the storage snapshot (files only) whose path ends in `suffix`; bytes as numbers. */
export async function writtenFiles(page: Page, suffix: string): Promise<Written[]> {
  return page.evaluate(
    ([key, extension]) => {
      const raw = sessionStorage.getItem(key!);

      if (!raw) {
        return [];
      }

      const snap = JSON.parse(raw) as { nodes: { path: string; kind: string; data?: string }[] };

      return snap.nodes
        .filter(
          (node) =>
            node.kind === 'file' && node.path.endsWith(extension!) && node.data !== undefined,
        )
        .map((node) => ({
          path: node.path,
          bytes: [...Uint8Array.from(atob(node.data!), (character) => character.charCodeAt(0))],
        }));
    },
    [SNAPSHOT_KEY, suffix],
  );
}

export function asText(written: Written): string {
  return new TextDecoder().decode(Uint8Array.from(written.bytes));
}

/** Parses a text as XML in the page; returns the root and all visible text. */
export async function parseXml(
  page: Page,
  text: string,
): Promise<{
  root: string;
  text: string;
  stamp: string | null;
  width: string | null;
  height: string | null;
  viewBox: string | null;
}> {
  return page.evaluate((source) => {
    const doc = new DOMParser().parseFromString(source, 'image/svg+xml');
    const bad = doc.getElementsByTagName('parsererror');

    if (bad.length > 0) {
      throw new Error(`SVG не разобран как XML: ${bad[0]!.textContent}`);
    }

    const element = doc.documentElement;

    return {
      root: element.localName,
      text: element.textContent ?? '',
      stamp: element.querySelector('[data-testid="export-sheet-stamp"]')?.textContent ?? null,
      width: element.getAttribute('width'),
      height: element.getAttribute('height'),
      viewBox: element.getAttribute('viewBox'),
    };
  }, text);
}

/** Decodes a PNG in the page: size, number of colours, number of pixels unlike the most frequent colour. */
export async function inspectPng(
  page: Page,
  bytes: number[],
): Promise<{ width: number; height: number; colours: number; ink: number; hasSignature: boolean }> {
  return page.evaluate(async (data) => {
    const buffer = Uint8Array.from(data);
    const hasPngSignature = [137, 80, 78, 71, 13, 10, 26, 10].every(
      (byte, i) => buffer[i] === byte,
    );
    const bmp = await createImageBitmap(new Blob([buffer], { type: 'image/png' }));
    const canvas = document.createElement('canvas');

    canvas.width = bmp.width;
    canvas.height = bmp.height;
    const context = canvas.getContext('2d')!;

    context.drawImage(bmp, 0, 0);
    const px = context.getImageData(0, 0, bmp.width, bmp.height).data;
    const counts = new Map<number, number>();

    for (let i = 0; i < px.length; i += 4) {
      const key = ((px[i]! << 24) | (px[i + 1]! << 16) | (px[i + 2]! << 8) | px[i + 3]!) >>> 0;

      counts.set(key, (counts.get(key) ?? 0) + 1);
    }

    const most = Math.max(...counts.values());

    return {
      width: bmp.width,
      height: bmp.height,
      colours: counts.size,
      ink: bmp.width * bmp.height - most,
      hasSignature: hasPngSignature,
    };
  }, bytes);
}

export async function stampText(stamp: Locator): Promise<string> {
  return ((await stamp.textContent()) ?? '').replace(/\s+/g, ' ').trim();
}

/** Opens the export window on the open schema and waits until it has read the folder. */
export async function openExportDialog(page: Page): Promise<void> {
  await byTestId(page, 'btn-export').click();
  await expect(byTestId(page, 'export-dialog')).toBeVisible();
  await expect(byTestId(page, 'export-folder')).not.toBeEmpty();
}

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The box of an element on the page; fails when the element is absent or not drawn. */
export async function boxOf(locator: Locator): Promise<Box> {
  const box = await locator.boundingBox();

  if (!box) {
    throw new Error('у элемента нет рамки: он не нарисован');
  }

  return box;
}

export function entries(page: Page, folder: string) {
  return page.evaluate((dir) => {
    const snap = JSON.parse(sessionStorage.getItem('ssd.web-storage.v1') ?? '') as {
      nodes: { path: string; kind: string; data?: string }[];
    };

    return snap.nodes
      .filter((node) => node.path === dir || node.path.startsWith(`${dir}/`))
      .sort((left, right) => left.path.localeCompare(right.path));
  }, folder);
}

export function base64(bytes: number[]): string {
  return Buffer.from(bytes).toString('base64');
}
