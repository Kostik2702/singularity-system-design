// Helpers of the language switch scenarios: a held or refused locale file, a frame log, the choice in Settings.
// Expected strings are read from the locale files on disk, not from the loader.
import { readFileSync } from 'node:fs';
import { expect, type Locator, type Page } from '@playwright/test';
import { EDGE_LABEL, NODE_LABEL, byTestId } from '@tests/e2e/editor/support';
import { languageBox, settingsDialog } from '@tests/e2e/projects/support';
import type { Language } from '@/common/types/i18n/languages';
import { contractsView } from '@tests/e2e/contracts/support/rows';

const LANGUAGES: Language[] = ['en', 'ru', 'uk'];
const NAMES: Record<Language, string> = { en: 'English', ru: 'Русский', uk: 'Українська' };

interface Tree {
  [key: string]: string | Tree;
}

function read(path: string): Tree {
  return JSON.parse(
    readFileSync(new URL(`../../../src/i18n/locales/${path}.json`, import.meta.url), 'utf8'),
  ) as Tree;
}

const main = Object.fromEntries(LANGUAGES.map((language) => [language, read(language)])) as Record<
  Language,
  Tree
>;
const contracts = Object.fromEntries(
  LANGUAGES.map((language) => [language, read(`contracts/${language}`)]),
) as Record<Language, Tree>;

function at(tree: Tree, key: string): string {
  let node: string | Tree = tree;

  for (const part of key.split('.')) {
    node = (node as Tree)[part]!;
  }

  return node as string;
}

/** A string of the main or the contracts translation as the locale file has it. */
export function mainText(language: Language, key: string): string {
  return at(main[language], key);
}

export function contractsText(language: Language, key: string): string {
  return at(contracts[language], key);
}

/** Not translation: type names are English in every language, and a schema name is the person's data. */
const NOT_TEXT = new Set<string>([
  ...Object.values(NODE_LABEL),
  ...Object.values(EDGE_LABEL),
  'Diagram 1',
]);

/** Every string without placeholders, mapped to the languages whose files have it. */
function dictionary(): Record<string, Language[]> {
  const found = new Map<string, Set<Language>>();
  const walk = (language: Language, node: string | Tree): void => {
    if (typeof node !== 'string') {
      return Object.values(node).forEach((next) => walk(language, next));
    }

    if (node.includes('{{') || NOT_TEXT.has(node)) {
      return;
    }

    found.set(node, (found.get(node) ?? new Set()).add(language));
  };

  for (const language of LANGUAGES) {
    [main[language], contracts[language]].forEach((tree) => walk(language, tree));
  }

  return Object.fromEntries([...found].map(([text, languages]) => [text, [...languages]]));
}

export interface Gate {
  /** How many times the file was asked for. */
  reads(): number;
  release(): void;
  set(mode: 'hold' | 'abort' | 'pass'): void;
}

/** The locale file waits until `release()`; `abort` refuses it, `pass` lets it through at once. */
export async function gate(
  page: Page,
  kind: 'main' | 'contracts',
  language: Language,
): Promise<Gate> {
  let mode: 'hold' | 'abort' | 'pass' = 'hold';
  let reads = 0;
  let release!: () => void;
  const opened = new Promise<void>((done) => {
    release = done;
  });
  const folder = kind === 'main' ? 'i18n/locales' : 'locales/contracts';

  await page.route(new RegExp(`/${folder}/${language}\\.json`), async (route) => {
    reads += 1;

    if (mode === 'abort') {
      return route.abort();
    }

    if (mode === 'hold') {
      await opened;
    }

    return route.continue();
  });

  return {
    reads: () => reads,
    release,
    set: (next) => {
      mode = next;
    },
  };
}

export interface Frame {
  language: string;
  /** Languages of screen texts that are absent from language `lang`: the text and its languages. */
  foreign: string[];
  /** How many screen texts were recognised by the locale files. */
  known: number;
  said: string | null;
  /** The first entry into "Contracts": from the press to the first frame with the view, with no text on the page. */
  isBlank: boolean;
}

interface Watch {
  frames: Frame[];
  languages: string[];
  focused: string[];
}

type Watched = Window & { __watch?: Watch };

/**
 * The log: every frame (only on change), every write of `<html lang>` and every focus move. In a frame each text and
 * `aria-label` of the screen is checked against the files of all languages.
 */
export async function watch(page: Page): Promise<void> {
  await page.evaluate((dict) => {
    const log: Watch = { frames: [], languages: [], focused: [] };

    (window as Watched).__watch = log;
    const root = document.documentElement;
    const texts = (): string[] => {
      const out: string[] = [];
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);

      while (walker.nextNode()) {
        out.push(walker.currentNode.textContent!.trim());
      }

      for (const element of document.body.querySelectorAll('[aria-label]')) {
        out.push(element.getAttribute('aria-label')!);
      }

      return out;
    };

    let entry: 'none' | 'loading' | 'shown' = 'none';

    document.addEventListener(
      'click',
      (event) => {
        const pressed = (event.target as Element).closest('[data-testid=contracts-entry]');

        if (entry === 'none' && pressed) {
          entry = 'loading';
        }
      },
      true,
    );

    let last = '';
    const frame = () => {
      if (entry === 'loading' && document.querySelector('[data-testid=contracts-view]')) {
        entry = 'shown';
      }

      const all = texts();
      const known = all.filter((text) => Object.hasOwn(dict, text));
      const now: Frame = {
        language: root.lang,
        foreign: known.filter((text) => !(dict[text] as string[]).includes(root.lang)),
        known: known.length,
        said: document.querySelector('[data-testid=contracts-announcement]')?.textContent ?? null,
        isBlank: entry === 'loading' && all.every((text) => !text),
      };
      const text = JSON.stringify(now);

      if (text !== last) {
        log.frames.push(now);
      }

      last = text;
      requestAnimationFrame(frame);
    };

    frame();
    new MutationObserver((records) => records.forEach(() => log.languages.push(root.lang))).observe(
      root,
      { attributeFilter: ['lang'] },
    );

    document.addEventListener('focusin', (event) => {
      const element = event.target as HTMLElement;
      const place = element.closest('[data-testid=contracts-view]') ? 'view' : 'elsewhere';

      log.focused.push(`${place}: ${element.dataset.testid ?? element.tagName}`);
    });
  }, dictionary());
}

export function watched(page: Page): Promise<Watch> {
  return page.evaluate(() => (window as Watched).__watch!);
}

/**
 * Frames showing a language other than `<html lang>`; an empty log is an error, not "none". `isFirstEntry`: the view is
 * first opened under the log, and while its code loads a frame may hold no text: only those are not counted.
 */
export async function mixedFrames(
  page: Page,
  { isFirstEntry = false }: { isFirstEntry?: boolean } = {},
): Promise<Frame[]> {
  const { frames } = await watched(page);
  const judged = isFirstEntry ? frames.filter((frame) => !frame.isBlank) : frames;

  expect(judged.length).toBeGreaterThan(0);
  expect(Math.min(...judged.map((frame) => frame.known))).toBeGreaterThan(5);

  return frames.filter((frame) => frame.foreign.length > 0);
}

/** Ten painted frames: a change that could happen would have happened. */
export function settle(page: Page): Promise<void> {
  return page.evaluate(async () => {
    for (let i = 0; i < 10; i++) {
      await new Promise((done) => requestAnimationFrame(done));
    }
  });
}

export function said(page: Page): Locator {
  return byTestId(page, 'contracts-announcement');
}

/** The back button of the view: the first one in it. */
export function backButton(page: Page): Locator {
  return contractsView(page).locator('[data-focus=back]').first();
}

export function settingsButton(page: Page, language: Language): Locator {
  return page
    .locator(`button[aria-label="${mainText(language, 'settings.title')}"]:visible`)
    .first();
}

export async function openSettings(page: Page, shown: Language): Promise<void> {
  await settingsButton(page, shown).click();
  await expect(settingsDialog(page)).toBeVisible();
}

export async function closeSettings(page: Page): Promise<void> {
  await byTestId(page, 'settings-done').click();
  await expect(settingsDialog(page)).toHaveCount(0);
}

export async function pick(page: Page, language: Language): Promise<void> {
  await languageBox(page).click();
  await page.getByRole('option', { name: NAMES[language], exact: true }).click();
  await expect(languageBox(page)).toHaveText(NAMES[language]);
}

export function htmlLanguage(page: Page): Locator {
  return page.locator('html');
}

export async function expectLanguage(page: Page, language: Language): Promise<void> {
  await expect(htmlLanguage(page)).toHaveAttribute('lang', language);
}

/** Console records about a locale file and unhandled refusals. */
export function complaints(
  page: Page,
  language: Language,
): { told: string[]; unhandled: string[] } {
  const out = { told: [] as string[], unhandled: [] as string[] };

  page.on('pageerror', (error) => out.unhandled.push(error.message));

  page.on('console', (message) => {
    if (message.type() === 'error' && message.text().includes(`"${language}"`)) {
      out.told.push(message.text());
    }
  });

  return out;
}

/** Raw contracts translation keys on screen: a text or `aria-label` equal to the key instead of the string. */
export async function rawKeys(page: Page): Promise<string[]> {
  const keys: string[] = [];
  const walk = (node: string | Tree, path: string[]): void => {
    if (typeof node === 'string') {
      keys.push(path.join('.').replace(/_(one|few|many|other)$/, ''));
    } else {
      for (const [part, next] of Object.entries(node)) {
        walk(next, [...path, part]);
      }
    }
  };

  walk(contracts.en, []);

  return page.evaluate((all) => {
    const shown: string[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);

    while (walker.nextNode()) {
      shown.push(walker.currentNode.textContent!.trim());
    }

    for (const element of document.body.querySelectorAll('[aria-label]')) {
      shown.push(element.getAttribute('aria-label')!);
    }

    return shown.filter((text) => all.includes(text));
  }, keys);
}
