// SSD-901 (тестер): страница экрана проекта стоит на месте. Общие замеры для ssd901-page-still.spec.ts и
// editor/page-still.spec.ts: размеры страницы, области прокрутки и видимость элемента в ней.
import { expect, type Locator, type Page } from '@playwright/test';

export interface Place {
  /** Содержимое и окно страницы, её прокрутка, верх шапки. */
  page: { height: number; width: number; y: number; x: number; header: number };
  window: { height: number; width: number };
  /** Область: ближайший прокручиваемый по вертикали предок элемента. */
  area: { top: number; max: number; scrollWidth: number };
}

/** Замер после того, как ничего не менялось 8 кадров подряд. `inside` - любой элемент внутри области. */
export async function placeOf(inside: Locator): Promise<Place> {
  return inside.evaluate(async (from) => {
    let area: Element | null = from;

    while (area !== null && !/auto|scroll/.test(getComputedStyle(area).overflowY)) {
      area = area.parentElement;
    }

    if (area === null) {
      throw new Error('нет области прокрутки');
    }

    const root = document.documentElement;
    const read = () => ({
      page: {
        height: root.scrollHeight,
        width: root.scrollWidth,
        y: window.scrollY,
        x: window.scrollX,
        header: document.querySelector('header')!.getBoundingClientRect().top,
      },
      window: { height: root.clientHeight, width: root.clientWidth },
      area: {
        top: area.scrollTop,
        max: area.scrollHeight - area.clientHeight,
        scrollWidth: area.scrollWidth,
      },
    });
    let last = '';
    let still = 0;

    for (let i = 0; i < 300; i++) {
      await new Promise((done) => requestAnimationFrame(done));
      const now = read();
      const text = JSON.stringify(now);

      still = text === last ? still + 1 : 0;
      last = text;

      if (still === 8) {
        return now;
      }
    }

    throw new Error('экран не успокоился за 300 кадров');
  });
}

/** Прокрутка области до конца: высота невиденных строк приблизительная, поэтому до тех пор, пока конец не уйдёт дальше. */
export async function areaToEnd(inside: Locator): Promise<Place> {
  for (let i = 0; i < 40; i++) {
    const now = await placeOf(inside);

    if (now.area.top >= now.area.max - 1) {
      return now;
    }

    await inside.evaluate((from) => {
      let area: Element = from;

      while (!/auto|scroll/.test(getComputedStyle(area).overflowY)) {
        area = area.parentElement!;
      }

      area.scrollTop = area.scrollHeight;
    });
  }

  throw new Error('область не дошла до конца');
}

/** Контроль: область прокручивается сама, иначе проверка страницы пустая. */
export function expectAreaScrolls(place: Place): void {
  expect(place.area.max, 'содержимое области длиннее области').toBeGreaterThan(100);
}

/** FR-1: содержимое страницы не выше и не шире окна, страница не прокручена, шапка у верхнего края. */
export function expectPageStill(place: Place): void {
  expect(place.page).toEqual({ ...place.window, y: 0, x: 0, header: 0 });
}

/** Элемент виден целиком: его четыре края внутри окна и ни одна прокручиваемая область его не обрезает. */
export async function expectWhole(what: Locator): Promise<void> {
  const cut = await what.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const out: string[] = [];
    const check = (name: string, top: number, bottom: number) => {
      if (box.top < top - 1 || box.bottom > bottom + 1) {
        out.push(`${name}: ${box.top}..${box.bottom} вне ${top}..${bottom}`);
      }
    };

    check('окно', 0, window.innerHeight);

    for (let up = element.parentElement; up !== null; up = up.parentElement) {
      if (/auto|scroll/.test(getComputedStyle(up).overflowY)) {
        const rect = up.getBoundingClientRect();

        check(up.tagName, rect.top, rect.bottom);
      }
    }

    return out;
  });

  expect(cut).toEqual([]);
}

/** Колесо над серединой элемента `over`: `times` щелчков вниз. */
export async function wheelDown(page: Page, over: Locator, times: number): Promise<void> {
  const box = (await over.boundingBox())!;
  const { height } = page.viewportSize()!;
  const top = Math.max(box.y, 0);
  const bottom = Math.min(box.y + box.height, height);

  await page.mouse.move(box.x + box.width / 2, (top + bottom) / 2);

  for (let i = 0; i < times; i++) {
    await page.mouse.wheel(0, 900);
  }
}
