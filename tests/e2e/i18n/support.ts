// SSD-900 (тестер): помощники сценариев смены языка: задержанный или отказавший файл перевода, журнал кадров,
// выбор языка в «Настройках». Ожидаемые строки читаются из файлов переводов на диске, а не из загрузчика.
import { readFileSync } from 'node:fs';
import { expect, type Locator, type Page } from '@playwright/test';
import { EDGE_LABEL, NODE_LABEL, byTestId } from '@tests/e2e/editor/support';
import { languageBox, settingsDialog } from '@tests/e2e/projects/support';

export type Language = 'en' | 'ru' | 'uk';
const LANGUAGES: Language[] = ['en', 'ru', 'uk'];
const NAMES: Record<Language, string> = { en: 'English', ru: 'Русский', uk: 'Українська' };

type Tree = { [key: string]: string | Tree };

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
  return key
    .split('.')
    .reduce<string | Tree>((node, part) => (node as Tree)[part]!, tree) as string;
}

/** Строка основного перевода и перевода контрактов, как она записана в файле языка. */
export function mainText(language: Language, key: string): string {
  return at(main[language], key);
}

export function contractsText(language: Language, key: string): string {
  return at(contracts[language], key);
}

/** Не перевод: названия типов английские во всех языках, а название схемы - данные человека. */
const NOT_TEXT = new Set<string>([
  ...Object.values(NODE_LABEL),
  ...Object.values(EDGE_LABEL),
  'Diagram 1',
]);

/** Каждая строка без подстановок -> языки, в файлах которых она есть. */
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
  /** Сколько раз файл запрошен. */
  reads(): number;
  release(): void;
  set(mode: 'hold' | 'abort' | 'pass'): void;
}
/** Файл перевода стоит до `release()`; `abort` - отказывает, `pass` - приходит сразу. */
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
  /** Языки текстов экрана, которых нет в языке `lang`: «текст» и его языки. */
  foreign: string[];
  /** Сколько текстов экрана узнано по файлам переводов. */
  known: number;
  said: string | null;
  /** Первый вход в «Контракты»: от нажатия до первого кадра с видом, и на странице нет ни одного текста. */
  blank: boolean;
}
interface Watch {
  frames: Frame[];
  languages: string[];
  focused: string[];
}
type Watched = Window & { __watch?: Watch };

/**
 * Журнал: каждый кадр (только при изменении), каждая запись `<html lang>` и каждый переход фокуса. В кадре
 * любой текст и `aria-label` экрана сверяется с файлами всех языков.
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
        blank: entry === 'loading' && all.every((text) => !text),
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
 * Кадры, где виден язык кроме `<html lang>`; пустой журнал - ошибка, а не «таких нет».
 * `firstEntry` - вид «Контракты» впервые открывают под журналом: пока грузится его код (`React.lazy`), на
 * странице может не быть ни одного текста (SSD-980). Только такие кадры (`blank`) не проверяются на число
 * узнанных текстов.
 */
export async function mixedFrames(
  page: Page,
  { firstEntry = false }: { firstEntry?: boolean } = {},
): Promise<Frame[]> {
  const { frames } = await watched(page);
  const judged = firstEntry ? frames.filter((frame) => !frame.blank) : frames;

  expect(judged.length).toBeGreaterThan(0);
  expect(Math.min(...judged.map((frame) => frame.known))).toBeGreaterThan(5);

  return frames.filter((frame) => frame.foreign.length > 0);
}

/** Десять отрисованных кадров: смена, которая могла случиться, уже случилась бы. */
export function settle(page: Page): Promise<void> {
  return page.evaluate(async () => {
    for (let i = 0; i < 10; i++) {
      await new Promise((done) => requestAnimationFrame(done));
    }
  });
}

export function view(page: Page): Locator {
  return byTestId(page, 'contracts-view');
}

export function said(page: Page): Locator {
  return byTestId(page, 'contracts-announcement');
}

/** Кнопка возврата вида: первая в нём. */
export function backButton(page: Page): Locator {
  return view(page).locator('[data-focus=back]').first();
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

/** Записи консоли о файле языка и необработанные отказы. */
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

/** Сырые ключи перевода контрактов на экране: текст или `aria-label`, равный ключу, а не строке. */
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
