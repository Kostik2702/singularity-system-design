// Helpers of contracts file states and export for the export and compatibility tests (web build, ?storage=session).
// They repeat the techniques of faults/states.spec.ts; the expectations are in the tests.
import { readFileSync } from 'node:fs';
import { expect, type Page } from '@playwright/test';
import { byTestId } from '@tests/e2e/editor/support';
import {
  enterContracts,
  fileText,
  selectEdge,
  type World,
} from '@tests/e2e/contracts/support/world';
import type { Language } from '@/common/types/i18n/languages';
import type { StorageLogEntry } from '@tests/e2e/shared/types';
import { diskText, dragNode, saved, schemaPathOf, tokenWorld } from './two-files';

export const SAVE = 'ControlOrMeta+s';
export const CORRUPT = '{"formatVersion": 1, "edges": [oops';

export function startLog(page: Page) {
  return page.evaluate(() => window.__SSD_TEST__!.startLog());
}

export function takeLog(page: Page): Promise<StorageLogEntry[]> {
  return page.evaluate(() =>
    window.__SSD_TEST__!.takeLog().map((entry) => ({ op: entry.op, path: entry.path })),
  );
}

export function writesTo(log: StorageLogEntry[], path: string) {
  return log.filter((entry) => /^write/.test(entry.op) && entry.path === path);
}

export function touches(log: StorageLogEntry[], path: string) {
  return log.filter((entry) => entry.path === path);
}

export function put(page: Page, path: string, text: string) {
  return page.evaluate(([filePath, content]) => window.__SSD_TEST__!.putFile(filePath!, content!), [
    path,
    text,
  ] as const);
}

export async function setAutosave(page: Page, { isOn }: { isOn: boolean }): Promise<void> {
  const autosaveSwitch = page.locator('[data-testid=autosave-switch]:visible').first();

  const checked = await autosaveSwitch.getAttribute('aria-checked');

  if (checked !== String(isOn)) {
    await autosaveSwitch.click();
  }

  await expect(autosaveSwitch).toHaveAttribute('aria-checked', String(isOn));
}

export async function schemaIdOf(page: Page, contractsPath: string): Promise<string> {
  const content = await diskText(page, schemaPathOf(contractsPath), (content) => content !== null);

  return (JSON.parse(content!) as { id: string }).id;
}

/** A world where the index of link 2 in the schema promises contracts and the contracts file is absent. */
export function promised(): World {
  return {
    ...tokenWorld(),
    edges: tokenWorld().edges.map((edge) =>
      edge.id === 'e_web_auth' ? { ...edge, count: 2 } : edge,
    ),
    contracts: null,
  };
}

export async function enterAuth(page: Page): Promise<void> {
  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
}

/** Any write of the application moves the storage "disk" into the snapshot; a sheet edit is a schema step. */
export async function moveAndSaveSchema(page: Page, schemaPath: string): Promise<void> {
  const schemaBefore = await fileText(page, schemaPath);

  await dragNode(page, byTestId(page, 'canvas-node').filter({ hasText: 'Billing' }), {
    dx: 60,
    dy: 40,
  });
  await page.keyboard.press(SAVE);
  await diskText(page, schemaPath, (content) => content !== null && content !== schemaBefore);
  await saved(page);
}

/**
 * Adds the schema «Payments» (`sch_payments`) to project.json of the storage snapshot; `file` is its file.
 * With `isClone` it is a copy of the first schema (nodes, edges, contract index), otherwise it is empty.
 */
export async function addPayments(
  page: Page,
  file: string,
  { isClone = false }: { isClone?: boolean } = {},
): Promise<void> {
  await page.evaluate(
    ([relativePath, isClone]) => {
      const KEY = 'ssd.web-storage.v1';
      const snap = JSON.parse(window.sessionStorage.getItem(KEY)!) as {
        nodes: { path: string; kind: string; data?: string }[];
      };
      const enc = (content: string) =>
        btoa(String.fromCharCode(...new TextEncoder().encode(content)));
      const decode = (pathData: string) =>
        new TextDecoder().decode(
          Uint8Array.from(atob(pathData), (character) => character.charCodeAt(0)),
        );
      const projectJson = snap.nodes.find(
        (schemaNode) => schemaNode.kind === 'file' && schemaNode.path.endsWith('/project.json'),
      )!;
      const dir = projectJson.path.slice(0, -'/project.json'.length);
      const project = JSON.parse(decode(projectJson.data!)) as {
        schemas: Record<string, unknown>[];
      };
      const first = project.schemas[0]!;

      project.schemas.push({ ...first, id: 'sch_payments', name: 'Payments', file: relativePath });
      projectJson.data = enc(JSON.stringify(project, null, 2));
      const firstNode = snap.nodes.find(
        (schemaNode) => schemaNode.path === `${dir}/${String(first['file'])}`,
      )!;
      const schema = JSON.parse(decode(firstNode.data!)) as Record<string, unknown>;
      const renamed = { ...schema, id: 'sch_payments', name: 'Payments' };
      let body: Record<string, unknown> = renamed;

      if (!isClone) {
        body = { ...renamed, edges: [], nodes: [], layout: { nodes: {}, edges: {} } };
      }

      const path = `${dir}/${relativePath!}`;
      const node = snap.nodes.find((schemaNode) => schemaNode.path === path);

      if (node) {
        node.data = enc(JSON.stringify(body));
      } else {
        snap.nodes.push({ ...firstNode, path, data: enc(JSON.stringify(body)) });
      }

      window.sessionStorage.setItem(KEY, JSON.stringify(snap));
    },
    [file, isClone] as const,
  );
}

export async function reopenChat(page: Page): Promise<void> {
  await page.reload();
  await byTestId(page, 'project-row').filter({ hasText: 'Chat' }).click();
  await expect(byTestId(page, 'canvas-node')).toHaveCount(3);
}

function scopes(language: Language) {
  return (
    JSON.parse(
      readFileSync(new URL(`../../../src/i18n/locales/${language}.json`, import.meta.url), 'utf8'),
    ) as { export: { scope: { currentDiagram: string; wholeProject: string } } }
  ).export.scope;
}

export interface ExportOutcome {
  error: string | null;
  success: number;
  names: string[];
}

/** The export window from the current view: scope, format, run; waits for the result or the error and closes it. */
export async function exportVia(
  page: Page,
  scope: 'currentDiagram' | 'wholeProject',
  {
    format = 'markdown',
    language = 'en',
  }: { format?: 'markdown' | 'png' | 'svg'; language?: Language } = {},
): Promise<ExportOutcome> {
  await byTestId(page, 'btn-export').first().click();
  await expect(byTestId(page, 'export-dialog')).toBeVisible();
  await expect(byTestId(page, 'export-folder')).not.toBeEmpty();
  await byTestId(page, 'export-scope').getByText(scopes(language)[scope], { exact: true }).click();
  await byTestId(page, `export-format-${format}`).click();
  await byTestId(page, 'export-run').click();
  await expect(byTestId(page, 'export-result').or(byTestId(page, 'export-error'))).toBeVisible({
    timeout: 30_000,
  });
  const errorCount = await byTestId(page, 'export-error').count();
  const error = errorCount > 0 ? await byTestId(page, 'export-error').innerText() : null;
  const success = await byTestId(page, 'export-success').count();
  const names = await byTestId(page, 'export-result-file').allTextContents();

  await byTestId(page, 'export-cancel').click();
  await expect(byTestId(page, 'export-dialog')).toHaveCount(0);

  return { error, success, names };
}
