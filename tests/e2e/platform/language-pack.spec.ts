/// <reference lib="dom" />
// ru and uk are files of the build loaded on demand, en is in the main chunk. Only a real build has these files. See
// docs/code/testing.md, "tests/e2e/platform".
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import {
  LANGUAGES,
  TEXT,
  chooseLanguage,
  languageBox,
  openSettings,
  row,
  settingsDialog,
  byTestId,
} from '@tests/e2e/projects/support';
import type { Language } from '@/common/types/i18n/languages';
import {
  APP_URL,
  buildAppFirst,
  diskFiles,
  expectFakeComplete,
  fakeTauri,
  serveBuilt,
} from './support';

type Pack = 'ru' | 'uk';
type Answer = 'serve' | 'hold' | 'refuse';

interface Shown {
  text: string;
  language: string;
}

type Recorded = Window & { __SHOWN__: Shown[] };

const PACKS: Pack[] = ['ru', 'uk'];
const SETTINGS_FILE = '/home/user/.config/com.singularity.systemdesign/settings.json';
const PROJECT_DIR = '/home/user/Documents/singularity-system-design/chat';
const LOADING = { en: 'Loading…', ru: 'Загрузка…', uk: 'Завантаження…' } as const;
/** 5 March 2026 as each language writes it. */
const DATE = { en: 'Mar 5, 2026', ru: '5 мар. 2026', uk: '5 бер. 2026' } as const;
const FAILED = {
  en: 'The app failed to start.',
  ru: 'Не удалось запустить приложение.',
  uk: 'Не вдалося запустити застосунок.',
} as const;
const FELL = {
  en: 'The app started over',
  ru: 'Приложение начало работу заново',
  uk: 'Застосунок почав роботу заново',
} as const;

const build = buildAppFirst();

function leaves(value: unknown): string[] {
  return typeof value === 'string' ? [value] : Object.values(value as object).flatMap(leaves);
}

/** The path of the file of the build that carries the translation `language` and nothing else; '' if there is none. */
function packPath(language: Pack): string {
  const source = fileURLToPath(
    new URL(`../../../src/i18n/locales/${language}.json`, import.meta.url),
  );
  const strings = leaves(JSON.parse(readFileSync(source, 'utf8'))).filter(
    (leaf) => !/["'`\\\n]/.test(leaf),
  );
  const entry = /<script\b[^>]*\bsrc="([^"]+)"/.exec(
    readFileSync(join(build.built, 'index.html'), 'utf8'),
  )![1]!;
  const found = readdirSync(join(build.built, 'assets'))
    .filter((name) => name.endsWith('.js') && !entry.endsWith(`/${name}`))
    .filter((name) => {
      const code = readFileSync(join(build.built, 'assets', name), 'utf8');

      return strings.every((text) => code.includes(text));
    });

  return found.length === 1 ? `/assets/${found[0]}` : '';
}

interface Start {
  /** The language in the settings file; without it there is no file. */
  setting?: Language;
  answers?: Partial<Record<Pack, Answer>>;
  /** The storage is refused, so the app cannot start. */
  isBroken?: boolean;
  /** The page before this one fell with a project open. */
  hasFallen?: boolean;
  query?: string;
}

interface App {
  /** The translations asked for, in order. */
  asked: Pack[];
  answers: Record<Pack, Answer>;
  /** The file held so far arrives and has been run by the page. */
  arrive(language: Pack): Promise<void>;
  /** Writes about a translation that has not come, by its language. */
  reasons(language: Pack): number;
  /** No refusal nobody has handled. */
  expectNoStrayFailures(): Promise<void>;
}

/** What one started page is served and what has been heard from it. */
interface Watch {
  /** The file of the build of each translation */
  paths: Record<Pack, string>;
  answers: Record<Pack, Answer>;
  /** The requests of each translation that are held */
  gates: Record<Pack, (() => void)[]>;
  asked: Pack[];
  log: string[];
  stray: string[];
}

function createWatch(answers: Start['answers']): Watch {
  return {
    paths: { ru: packPath('ru'), uk: packPath('uk') },
    answers: { ru: 'serve', uk: 'serve', ...answers },
    gates: { ru: [], uk: [] },
    asked: [],
    log: [],
    stray: [],
  };
}

function listen(page: Page, { paths, asked, log, stray }: Watch): void {
  page.on('console', (message) => {
    if (message.type() === 'error') {
      log.push(message.text());
    }
  });

  page.on('pageerror', (error) => stray.push(error.message));

  page.on('request', (request) => {
    const language = PACKS.find((pack) => new URL(request.url()).pathname === paths[pack]);

    if (language) {
      asked.push(language);
    }
  });
}

/** Answers for the file of each translation as `answers` says at the moment of the request. */
async function routePacks(page: Page, { paths, answers, gates }: Watch): Promise<void> {
  for (const language of PACKS) {
    if (paths[language] === '') {
      continue;
    }

    await page.route(`${APP_URL.slice(0, -1)}${paths[language]}`, async (route) => {
      if (answers[language] === 'refuse') {
        return route.fulfill({ status: 404, body: '' });
      }

      if (answers[language] === 'hold') {
        await new Promise<void>((go) => gates[language].push(go));
      }

      return route.fallback();
    });
  }
}

/** The files of the disk: an empty project and, with `setting`, the settings file. */
function diskOf(setting: Start['setting']): Record<string, string> {
  const files: Record<string, string> = {
    [`${PROJECT_DIR}/project.json`]: JSON.stringify({
      formatVersion: 1,
      id: 'prj_chat',
      name: 'Chat',
      createdAt: '2026-03-05T12:00:00.000Z',
      updatedAt: '2026-03-05T12:00:00.000Z',
      schemas: [],
    }),
  };

  if (setting) {
    files[SETTINGS_FILE] = JSON.stringify({ formatVersion: 1, language: setting });
  }

  return files;
}

/** A page script: puts the files on the fake disk; `fell` is the folder the page before this one had open. */
function fillDisk([disk, fell]: readonly [Record<string, string>, string]): void {
  const testWindow = window as unknown as {
    __FAKE_TAURI__: { put(path: string, text: string): void };
  };

  for (const [path, text] of Object.entries(disk)) {
    testWindow.__FAKE_TAURI__.put(path, text);
  }

  if (fell !== '') {
    sessionStorage.setItem('ssd.open-project.v1', fell);
  }
}

/** A page script: collects every new set of texts the page has shown. */
function recordShownTexts(): void {
  const testWindow = window as unknown as Recorded;

  testWindow.__SHOWN__ = [];
  const attributesOf = (element: Element) => {
    const found: string[] = [];

    for (const name of ['aria-label', 'title', 'placeholder']) {
      const value = element.getAttribute(name);

      if (value) {
        found.push(value);
      }
    }

    return found;
  };

  const visibleTextOf = (node: Node) => {
    if (node.nodeType !== Node.TEXT_NODE) {
      return '';
    }

    const isCode = /^(SCRIPT|STYLE)$/.test(node.parentElement!.tagName);

    return isCode ? '' : node.textContent!.trim();
  };

  const write = () => {
    if (!document.body) {
      return;
    }

    const parts: string[] = [];
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_ALL);

    for (let node: Node | null = walk.currentNode; node; node = walk.nextNode()) {
      if (node instanceof Element) {
        parts.push(...attributesOf(node));
      } else {
        const shown = visibleTextOf(node);

        if (shown !== '') {
          parts.push(shown);
        }
      }
    }

    const text = parts.join('\n');

    if (text !== (testWindow.__SHOWN__.at(-1)?.text ?? '')) {
      testWindow.__SHOWN__.push({ text, language: document.documentElement.lang });
    }
  };

  new MutationObserver(write).observe(document, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
  });
}

async function arrive(page: Page, watch: Watch, language: Pack): Promise<void> {
  watch.answers[language] = 'serve';
  watch.gates[language].splice(0).forEach((go) => go());
  // The same module of the same page: it has run, and what the app waits for it with has had its turn.
  await page.evaluate(
    `import(${JSON.stringify(watch.paths[language])}).then(() => new Promise((done) => {
      const { port1, port2 } = new MessageChannel();
      port1.onmessage = done;
      port2.postMessage(0);
    }))`,
  );
}

function countReasons({ log }: Watch, language: Pack): number {
  return log.filter((message) => message.startsWith(`Translation "${language}" is not loaded`))
    .length;
}

/** A refusal of the test's own is heard, and it is the only one. */
async function expectNoStrayFailures(page: Page, { stray }: Watch): Promise<void> {
  const specimen = 'specimen: nobody handles this';

  await page.evaluate((text) => {
    void Promise.reject(new Error(text));
  }, specimen);

  await expect.poll(() => stray.length).toBeGreaterThan(0);
  expect(stray, 'refusals nobody has handled').toEqual([specimen]);
}

async function start(page: Page, options: Start = {}): Promise<App> {
  const watch = createWatch(options.answers);

  listen(page, watch);
  await serveBuilt(page, build.built);
  await routePacks(page, watch);
  await fakeTauri(page, options.isBroken ? { settings: 'fail' } : {});
  const fell = options.hasFallen ? PROJECT_DIR : '';

  await page.addInitScript(fillDisk, [diskOf(options.setting), fell] as const);
  await page.addInitScript(recordShownTexts);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${APP_URL}${options.query ?? ''}`);

  return {
    asked: watch.asked,
    answers: watch.answers,
    arrive: (language) => arrive(page, watch, language),
    reasons: (language) => countReasons(watch, language),
    expectNoStrayFailures: () => expectNoStrayFailures(page, watch),
  };
}

function readShown(page: Page) {
  return page.evaluate(() => (window as unknown as Recorded).__SHOWN__);
}

function forget(page: Page) {
  return page.evaluate(() => {
    (window as unknown as Recorded).__SHOWN__.splice(0);
  });
}

async function savedLanguage(page: Page): Promise<unknown> {
  return (JSON.parse((await diskFiles(page))[SETTINGS_FILE] ?? '{}') as { language?: unknown })
    .language;
}

/** The list of projects in `language`: the title, the button, the date of the project, `<html language>`. */
async function expectList(page: Page, language: Language): Promise<void> {
  await expect(page.locator('h1')).toHaveText(TEXT[language].projectsTitle);
  await expect(byTestId(page, 'create-project')).toContainText(TEXT[language].newProject);
  await expect(row(page, 'Chat')).toContainText(DATE[language]);
  await expect(page.locator('html')).toHaveAttribute('lang', language);
}

/** What is not translated in any language: the name of the app, of the project, and paths. */
function translated(text: string): string {
  return text
    .replaceAll('Singularity System Design', '')
    .replace(/^Chat$/gm, '')
    .replace(/\/home\/user\/\S*/g, '')
    .replaceAll('project.json', '');
}

/** No English word, and so no key either: a key is made of them. */
function expectNoLatin(records: Shown[]): void {
  for (const { text } of records) {
    expect(translated(text)).not.toMatch(/[A-Za-z]{2,}/);
  }
}

/** The languages of the headings in one record of the page. */
function languagesOf(text: string): Language[] {
  return LANGUAGES.filter((language) =>
    [
      TEXT[language].projectsTitle,
      TEXT[language].newProject,
      TEXT[language].settings,
      TEXT[language].autosave,
    ].some((phrase) => text.split('\n').includes(phrase)),
  );
}

test.describe('the start loads only the translations it needs', () => {
  const cases: { locale: string; setting?: Language; files: Pack[]; screen: Language }[] = [
    { locale: 'en-US', files: [], screen: 'en' },
    { locale: 'fr-FR', files: [], screen: 'en' },
    { locale: 'ru-RU', files: ['ru'], screen: 'ru' },
    { locale: 'uk-UA', files: ['uk'], screen: 'uk' },
    { locale: 'en-US', setting: 'uk', files: ['uk'], screen: 'uk' },
    { locale: 'ru-RU', setting: 'en', files: ['ru'], screen: 'en' },
    { locale: 'ru-RU', setting: 'uk', files: ['ru', 'uk'], screen: 'uk' },
  ];

  for (const { locale, setting, files, screen } of cases) {
    test.describe(() => {
      test.use({ locale });

      test(`system ${locale}, setting ${setting ?? 'none'}`, async ({ page }) => {
        const app = await start(page, { setting });

        await expectList(page, screen);
        expect(app.asked).toEqual(files);

        for (const language of PACKS) {
          expect(packPath(language), `the file of ${language}`).not.toBe('');
        }

        await expectFakeComplete(page);
      });
    });
  }
});

test.describe('the system is Russian', () => {
  test.use({ locale: 'ru-RU' });

  test('no English and no keys before the translation is here', async ({ page }) => {
    const app = await start(page, { answers: { ru: 'hold' } });

    await expect.poll(() => app.asked).toEqual(['ru']);
    expect(await readShown(page), 'the page is blank').toEqual([]);
    await app.arrive('ru');
    await expectList(page, 'ru');
    const records = await readShown(page);

    expect(records[0]).toEqual({ text: LOADING.ru, language: 'ru' });
    expectNoLatin(records);
  });

  test('the setting is another language and its file is late', async ({ page }) => {
    const app = await start(page, { setting: 'uk', answers: { uk: 'hold' } });

    await expect.poll(() => app.asked).toEqual(['ru', 'uk']);
    expect((await readShown(page)).map((shown) => shown.text)).toEqual([LOADING.ru]);
    await expect(byTestId(page, 'create-project')).toHaveCount(0);
    await app.arrive('uk');
    await expectList(page, 'uk');
    const lists = (await readShown(page)).filter((shown) => languagesOf(shown.text).length > 0);

    expect(lists.length).toBeGreaterThan(0);

    for (const { text } of lists) {
      expect(languagesOf(text)).toEqual(['uk']);
    }
  });

  test('a file dropped during the wait does not replace the page', async ({ page }) => {
    const path = test.info().outputPath('dropped.txt');

    writeFileSync(path, 'dropped');
    const data = { items: [], files: [path], dragOperationsMask: 1 | 2 | 16 };
    const drop = async (target: Page) => {
      const cdp = await page.context().newCDPSession(target);

      for (const type of ['dragEnter', 'dragOver', 'drop'] as const) {
        await cdp.send('Input.dispatchDragEvent', { type, x: 200, y: 200, data });
      }

      await cdp.detach();
    };

    await page.addInitScript(() => {
      const seen: DragEvent[] = [];

      Object.assign(window, { __DROPS__: seen });

      for (const type of ['dragover', 'drop'] as const) {
        window.addEventListener(type, (event) => seen.push(event), true);
      }
    });

    const app = await start(page, { answers: { ru: 'hold' } });

    await expect.poll(() => app.asked).toEqual(['ru']);
    await drop(page);
    expect(await readShown(page), 'the wait is not over').toEqual([]);
    const refused = await page.evaluate(() =>
      (window as unknown as { __DROPS__: DragEvent[] }).__DROPS__.map(
        (event) => event.defaultPrevented,
      ),
    );

    expect(refused.length).toBeGreaterThan(0);
    expect(refused).not.toContain(false);
    expect(page.url()).toBe(APP_URL);
    // The specimen: on an empty page the same file opens a tab; the only one, so the app has opened none.
    const empty = await page.context().newPage();

    await empty.goto('about:blank');
    await drop(empty);
    await expect.poll(() => page.context().pages().length).toBe(3);
    await app.arrive('ru');
    await expectList(page, 'ru');
    expect(page.context().pages()).toHaveLength(3);
  });

  test('the pseudo-language works over a translation that was loaded', async ({ page }) => {
    await start(page, { query: '?lang=qps' });
    await expect(page.locator('h1')).toHaveText(`⟦${TEXT.ru.projectsTitle}⟧`);
    await expect(row(page, 'Chat')).toContainText(`⟦изменён ${DATE.ru}`);
    await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
    const last = (await readShown(page)).at(-1)!.text.split('\n');
    const labels = last.filter((label) => /[^⟦⟧]/.test(translated(label)));

    expect(labels.length).toBeGreaterThan(5);

    for (const label of labels) {
      expect(label).toMatch(/^⟦.*[а-яё].*⟧$/i);
    }
  });
});

test.describe('the translation has not loaded at the start', () => {
  for (const { locale, setting, file } of <{ locale: string; setting?: Language; file: Pack }[]>[
    { locale: 'ru-RU', file: 'ru' },
    { locale: 'en-US', setting: 'uk', file: 'uk' },
  ]) {
    test.describe(() => {
      test.use({ locale });

      test(`system ${locale}, setting ${setting ?? 'none'}`, async ({ page }) => {
        const app = await start(page, { setting, answers: { [file]: 'refuse' } });

        await expectList(page, 'en');
        await expect(page.getByRole('alert')).toHaveCount(0);
        expect(app.reasons(file)).toBeGreaterThan(0);
        expect(await savedLanguage(page)).toBe(setting);
        await app.expectNoStrayFailures();
      });
    });
  }
});

test.describe('the system is Ukrainian', () => {
  test.use({ locale: 'uk-UA' });

  test('the translation of the setting has not loaded: the language of the system stays', async ({
    page,
  }) => {
    const app = await start(page, { setting: 'ru', answers: { ru: 'refuse' } });

    await expectList(page, 'uk');
    expectNoLatin(await readShown(page));
    expect(app.reasons('ru')).toBeGreaterThan(0);
    expect(app.reasons('uk')).toBe(0);
    expect(await savedLanguage(page)).toBe('ru');
    await app.expectNoStrayFailures();
  });
});

test.describe('the file of the translation is silent at the start', () => {
  for (const { locale, setting, before, screen } of <
    { locale: string; setting?: Language; before: string[]; screen: Language }[]
  >[
    { locale: 'ru-RU', before: [], screen: 'en' },
    { locale: 'uk-UA', setting: 'ru', before: [LOADING.uk], screen: 'uk' },
  ]) {
    test.describe(() => {
      test.use({ locale });

      test(`system ${locale}, setting ${setting ?? 'none'}`, async ({ page }) => {
        // The clock stands from the first script of the page: what passes on it is what the test lets pass.
        await page.clock.install({ time: new Date('2026-03-06T12:00:00Z') });
        await page.clock.pauseAt(new Date('2026-03-06T12:00:01Z'));
        const app = await start(page, { setting, answers: { ru: 'hold' } });

        await expect.poll(() => app.asked.filter((language) => language === 'ru')).toEqual(['ru']);
        await expect
          .poll(async () => (await readShown(page)).map((shown) => shown.text))
          .toEqual(before);
        await page.clock.runFor(2_900);
        expect((await readShown(page)).map((shown) => shown.text)).toEqual(before);
        expect(app.reasons('ru'), 'still waiting').toBe(0);

        await page.clock.runFor(1_100);
        await expectList(page, screen);
        expect(app.reasons('ru')).toBeGreaterThan(0);

        await forget(page);
        await app.arrive('ru');
        await expectList(page, screen);
        expect(await readShown(page), 'the late file changes nothing').toEqual([]);

        await page.clock.resume();
        app.asked.length = 0;
        await openSettings(page, screen);
        const other: Language = screen === 'en' ? 'uk' : 'en';

        await chooseLanguage(page, other);
        await expectList(page, other);
        await chooseLanguage(page, 'ru');
        await expectList(page, 'ru');
        expect(app.asked.filter((language) => language === 'ru')).toEqual([]);
        await app.expectNoStrayFailures();
      });
    });
  }
});

test.describe('the language is changed in the settings, the screen is English', () => {
  test.use({ locale: 'en-US' });

  /** The window of the settings and the list behind it. */
  async function expectScreen(page: Page, language: Language): Promise<void> {
    await expect(settingsDialog(page)).toContainText(TEXT[language].autosave);
    await expectList(page, language);
  }

  test('the screen waits for the translation, the setting does not', async ({ page }) => {
    const app = await start(page, { answers: { ru: 'hold' } });

    await openSettings(page);
    await forget(page);
    await chooseLanguage(page, 'ru');
    await expect(languageBox(page)).toContainText('Русский');
    await expect.poll(() => savedLanguage(page)).toBe('ru');
    await expect.poll(() => app.asked).toEqual(['ru']);
    await expectScreen(page, 'en');
    await app.arrive('ru');
    await expectScreen(page, 'ru');
    const seen = (await readShown(page)).map((shown) => languagesOf(shown.text).join('+'));

    expect(seen[0]).toBe('en');
    expect(seen.at(-1)).toBe('ru');
    expect(
      seen.filter((language) => language !== 'en' && language !== 'ru'),
      'two languages at once',
    ).toEqual([]);
    expect(seen.lastIndexOf('en'), 'one step').toBeLessThan(seen.indexOf('ru'));
  });

  test.describe('the last of two choices stays', () => {
    test('ru, then uk; uk arrives first', async ({ page }) => {
      const app = await start(page, { answers: { ru: 'hold', uk: 'hold' } });

      await openSettings(page);
      await chooseLanguage(page, 'ru');
      await chooseLanguage(page, 'uk');
      await expect.poll(() => app.asked).toEqual(['ru', 'uk']);
      await expectScreen(page, 'en');
      await app.arrive('uk');
      await expectScreen(page, 'uk');
      await forget(page);
      await app.arrive('ru');
      await expectScreen(page, 'uk');
      expect(await readShown(page), 'the file of the first choice changes nothing').toEqual([]);
      await expect(languageBox(page)).toContainText('Українська');
      await expect.poll(() => savedLanguage(page)).toBe('uk');
    });

    test('ru, then en; ru arrives after it', async ({ page }) => {
      const app = await start(page, { answers: { ru: 'hold' } });

      await openSettings(page);
      await chooseLanguage(page, 'ru');
      await expect.poll(() => app.asked).toEqual(['ru']);
      await chooseLanguage(page, 'en');
      await expect(languageBox(page)).toContainText('English');
      await forget(page);
      await app.arrive('ru');
      await expectScreen(page, 'en');
      expect(await readShown(page), 'the file of the first choice changes nothing').toEqual([]);
      await expect(languageBox(page)).toContainText('English');
      await expect.poll(() => savedLanguage(page)).toBe('en');
    });

    test('uk, then ru, which does not load: the language on the screen stays', async ({ page }) => {
      const app = await start(page, { answers: { uk: 'hold', ru: 'refuse' } });

      await openSettings(page);
      await chooseLanguage(page, 'uk');
      await chooseLanguage(page, 'ru');
      await expect.poll(() => app.reasons('ru')).toBeGreaterThan(0);
      await app.arrive('uk');
      await expectScreen(page, 'en');
      await expect.poll(() => savedLanguage(page)).toBe('ru');
      await app.expectNoStrayFailures();
    });
  });

  test('a language that was loaded is switched on without its file', async ({ page }) => {
    const app = await start(page);

    await openSettings(page);

    for (const language of ['ru', 'uk', 'en'] as const) {
      await chooseLanguage(page, language);
      await expectScreen(page, language);
    }

    expect(app.asked, 'specimen: the files were asked for').toEqual(['ru', 'uk']);
    app.answers.ru = 'refuse';
    app.answers.uk = 'refuse';

    for (const language of ['ru', 'uk', 'en'] as const) {
      await chooseLanguage(page, language);
      await expectScreen(page, language);
    }

    expect(app.asked).toEqual(['ru', 'uk']);
  });

  test('the translation has not loaded: the screen stays, the next choice works', async ({
    page,
  }) => {
    const app = await start(page, { answers: { ru: 'refuse' } });

    await openSettings(page);
    await chooseLanguage(page, 'ru');
    await expect.poll(() => app.reasons('ru')).toBe(1);
    await expect.poll(() => savedLanguage(page)).toBe('ru');
    await expectScreen(page, 'en');
    await app.expectNoStrayFailures();
    await chooseLanguage(page, 'uk');
    await expectScreen(page, 'uk');
  });
});

test.describe('the messages of the start are in the language of the system', () => {
  for (const [locale, language] of [
    ['ru-RU', 'ru'],
    ['uk-UA', 'uk'],
    ['fr-FR', 'en'],
  ] as const) {
    test.describe(locale, () => {
      test.use({ locale });

      test('the app has not started', async ({ page }) => {
        await start(page, { isBroken: true });
        await expect(page.getByRole('alert')).toContainText(FAILED[language]);
        await expect(page.locator('html')).toHaveAttribute('lang', language);

        if (language !== 'en') {
          expectNoLatin(await readShown(page));
        }
      });

      test('the page before has fallen', async ({ page }) => {
        await start(page, { hasFallen: true });
        await expect(page.getByRole('dialog', { name: FELL[language], exact: true })).toBeVisible();
        await expect(page.locator('html')).toHaveAttribute('lang', language);

        if (language !== 'en') {
          expectNoLatin(await readShown(page));
        }
      });
    });
  }
});
