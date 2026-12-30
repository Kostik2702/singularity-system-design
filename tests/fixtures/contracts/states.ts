// SSD-479 CT-T6: помощники состояний файла контрактов и экспорта для export-*/compat-* (веб-сборка, ?storage=session).
// Повторяют приёмы faults-states.spec.ts (журнал ручки, вторая схема в project.json); ожидания — в самих тестах.
import { readFileSync } from 'node:fs';
import { expect, type Page } from '@playwright/test';
import { tid } from '@tests/e2e/editor/support';
import {
  enterContracts,
  fileText,
  selectEdge,
  type World,
} from '@tests/e2e/contracts/support/world';
import { diskText, dragNode, saved, sPathOf, tokenWorld } from './two-files';

export type Entry = { op: string; path: string };
export const SAVE = 'ControlOrMeta+s';
export const CORRUPT = '{"formatVersion": 1, "edges": [oops';

export function startLog(page: Page) {
  return page.evaluate(() => window.__SSD_TEST__!.startLog());
}

export function takeLog(page: Page): Promise<Entry[]> {
  return page.evaluate(() =>
    window.__SSD_TEST__!.takeLog().map((entry) => ({ op: entry.op, path: entry.path })),
  );
}

export function writesTo(log: Entry[], path: string) {
  return log.filter((entry) => /^write/.test(entry.op) && entry.path === path);
}

export function touches(log: Entry[], path: string) {
  return log.filter((entry) => entry.path === path);
}

export function put(page: Page, path: string, text: string) {
  return page.evaluate(([filePath, content]) => window.__SSD_TEST__!.putFile(filePath!, content!), [
    path,
    text,
  ] as const);
}

export async function setAutosave(page: Page, on: boolean): Promise<void> {
  const sw = page.locator('[data-testid=autosave-switch]:visible').first();

  if ((await sw.getAttribute('aria-checked')) !== String(on)) {
    await sw.click();
  }

  await expect(sw).toHaveAttribute('aria-checked', String(on));
}

export async function schemaIdOf(page: Page, cPath: string): Promise<string> {
  const content = await diskText(page, sPathOf(cPath), (content) => content !== null);

  return (JSON.parse(content!) as { id: string }).id;
}

/** Мир, где по индексу схемы у связи 2 контракта, а файла C нет. */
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

/** Любая запись приложения переносит «диск» хранилища в снимок; правка листа — шаг схемы. */
export async function moveAndSaveSchema(page: Page, sPath: string): Promise<void> {
  const s0 = await fileText(page, sPath);

  await dragNode(page, tid(page, 'canvas-node').filter({ hasText: 'Billing' }), 60, 40);
  await page.keyboard.press(SAVE);
  await diskText(page, sPath, (content) => content !== null && content !== s0);
  await saved(page);
}

/**
 * Правит снимок хранилища: вторая схема «Payments» (`sch_payments`) в project.json, её файл — `file`.
 * `clone` — копия первой схемы (узлы, связи, индекс контрактов), иначе пустая схема.
 */
export async function addPayments(page: Page, file: string, clone = false): Promise<void> {
  await page.evaluate(
    ([rel, copy]) => {
      const KEY = 'ssd.web-storage.v1';
      const snap = JSON.parse(window.sessionStorage.getItem(KEY)!) as {
        nodes: { path: string; kind: string; data?: string }[];
      };
      const enc = (content: string) =>
        btoa(String.fromCharCode(...new TextEncoder().encode(content)));
      const dec = (pathData: string) =>
        new TextDecoder().decode(
          Uint8Array.from(atob(pathData), (character) => character.charCodeAt(0)),
        );
      const pj = snap.nodes.find(
        (schemaNode) => schemaNode.kind === 'file' && schemaNode.path.endsWith('/project.json'),
      )!;
      const dir = pj.path.slice(0, -'/project.json'.length);
      const project = JSON.parse(dec(pj.data!)) as { schemas: Record<string, unknown>[] };
      const first = project.schemas[0]!;

      project.schemas.push({ ...first, id: 'sch_payments', name: 'Payments', file: rel });
      pj.data = enc(JSON.stringify(project, null, 2));
      const firstNode = snap.nodes.find(
        (schemaNode) => schemaNode.path === `${dir}/${String(first['file'])}`,
      )!;
      const schema = JSON.parse(dec(firstNode.data!)) as Record<string, unknown>;
      const body = copy
        ? { ...schema, id: 'sch_payments', name: 'Payments' }
        : {
            ...schema,
            id: 'sch_payments',
            name: 'Payments',
            edges: [],
            nodes: [],
            layout: { nodes: {}, edges: {} },
          };
      const path = `${dir}/${rel!}`;
      const node = snap.nodes.find((schemaNode) => schemaNode.path === path);

      if (node) {
        node.data = enc(JSON.stringify(body));
      } else {
        snap.nodes.push({ ...firstNode, path, data: enc(JSON.stringify(body)) });
      }

      window.sessionStorage.setItem(KEY, JSON.stringify(snap));
    },
    [file, clone] as const,
  );
}

export async function reopenChat(page: Page): Promise<void> {
  await page.reload();
  await tid(page, 'project-row').filter({ hasText: 'Chat' }).click();
  await expect(tid(page, 'canvas-node')).toHaveCount(3);
}

type Lng = 'en' | 'ru' | 'uk';

function scopes(lng: Lng) {
  return (
    JSON.parse(
      readFileSync(new URL(`../../../src/i18n/locales/${lng}.json`, import.meta.url), 'utf8'),
    ) as { export: { scope: { currentDiagram: string; wholeProject: string } } }
  ).export.scope;
}

export interface ExportOutcome {
  error: string | null;
  success: number;
  names: string[];
}

/** Окно экспорта из текущего вида: область, формат, запуск; ждёт результат или ошибку, закрывает окно. */
export async function exportVia(
  page: Page,
  scope: 'currentDiagram' | 'wholeProject',
  format: 'markdown' | 'png' | 'svg' = 'markdown',
  lng: Lng = 'en',
): Promise<ExportOutcome> {
  await tid(page, 'btn-export').first().click();
  await expect(tid(page, 'export-dialog')).toBeVisible();
  await expect(tid(page, 'export-folder')).not.toBeEmpty();
  await tid(page, 'export-scope').getByText(scopes(lng)[scope], { exact: true }).click();
  await tid(page, `export-format-${format}`).click();
  await tid(page, 'export-run').click();
  await expect(tid(page, 'export-result').or(tid(page, 'export-error'))).toBeVisible({
    timeout: 30_000,
  });
  const error =
    (await tid(page, 'export-error').count()) > 0
      ? await tid(page, 'export-error').innerText()
      : null;
  const success = await tid(page, 'export-success').count();
  const names = await tid(page, 'export-result-file').allTextContents();

  await tid(page, 'export-cancel').click();
  await expect(tid(page, 'export-dialog')).toHaveCount(0);

  return { error, success, names };
}
