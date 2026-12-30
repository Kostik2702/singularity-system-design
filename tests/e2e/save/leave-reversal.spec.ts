/// <reference lib="dom" />
// SSD-822: уход к другой схеме, пока «⇄ Развернуть» ждёт чтения контрактов. S-16 тикета: лист и правая панель недоступны
// настоящим клавишам и мыши, из двух уходов действует последний (SSD-949, FR-4). И вопрос лида: «⇄ Развернуть» нельзя
// нажать, пока новая схема уже создаётся. Остальные сценарии - на уровне сессии и экрана,
// tests/editor/reverse-edge/leave-*.test.tsx.
import { expect, test, type Page } from '@playwright/test';
import { AUTH_WORLD, fileText, openWorld, selectEdge } from '@tests/e2e/contracts/support/world';
import {
  alerts,
  createSchema,
  expectState,
  nodeByName,
  schemaItem,
  selectNode,
  setAutosave,
  setDelay,
  setName,
  byTestId,
} from './support';

test.use({ locale: 'en-US' });

const ALPHA = 'Diagram 1';

function reverse(page: Page) {
  return byTestId(page, 'inspector-reverse');
}

function inspector(page: Page) {
  return byTestId(page, 'inspector');
}

function field(page: Page) {
  return page.getByRole('textbox', { name: 'Diagram name' });
}

function getEdge(page: Page) {
  return page.locator('[data-testid=canvas-edge][data-edge-id="e_web_auth"]');
}

const FORWARD = 'Edge from Web App to Auth Service';

interface Doc {
  updatedAt?: string;
  edges: { id: string; from: { node: string }; to: { node: string } }[];
}

async function docOf(page: Page, path: string) {
  return JSON.parse((await fileText(page, path))!) as Doc;
}

async function middle(page: Page, testId: string) {
  const box = (await byTestId(page, testId).first().boundingBox())!;

  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** Alpha с правкой узла (шаг для отмены) записана, Beta и Gamma есть, на листе Alpha выделена связь с контрактами. */
async function start(page: Page): Promise<string> {
  const { contractsPath } = await openWorld(page, AUTH_WORLD);

  await setAutosave(page, { isOn: true });
  await createSchema(page, 'Beta');
  await createSchema(page, 'Gamma');
  await schemaItem(page, ALPHA).click();
  await expect(schemaItem(page, ALPHA)).toHaveAttribute('data-active', 'true');
  await selectNode(page, nodeByName(page, 'Billing'));
  await setName(page, 'Pay');
  await expectState(page, 'saved');
  await selectEdge(page, 'Web App', 'Auth Service');
  await expect(getEdge(page)).toHaveAttribute('aria-label', FORWARD);

  return contractsPath.replace(/\.contracts\.json$/, '.json');
}

test('R1: S-16, пока уход ждёт чтения, клавиши и мышь ничего не меняют, из двух уходов действует последний (SSD-949)', async ({
  page,
}) => {
  const errors: string[] = [];

  page.on('pageerror', (error) => errors.push(error.message));
  const schemaPath = await start(page);

  await expect.poll(async () => JSON.stringify(await docOf(page, schemaPath))).toContain('"Pay"');
  await expectState(page, 'saved');
  const before = await docOf(page, schemaPath);
  const places = () =>
    byTestId(page, 'canvas-node').evaluateAll((all) =>
      all.map(
        (element) => `${element.textContent} ${JSON.stringify(element.getBoundingClientRect())}`,
      ),
    );
  const sheet = await places();
  const at = {
    node: (await nodeByName(page, 'Pay').boundingBox())!,
    from: await middle(page, 'inspector-from'),
    reverse: await middle(page, 'inspector-reverse'),
  };
  const buttons = await inspector(page)
    .locator('button, input, textarea, [role=combobox]')
    .evaluateAll((all) =>
      all.map((element) => {
        const rect = element.getBoundingClientRect();

        return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
      }),
    );

  expect(buttons.length).toBeGreaterThan(4);

  await setDelay(page, 8000);
  await reverse(page).click();
  await expect(reverse(page)).toHaveAttribute('aria-busy', 'true');
  await schemaItem(page, 'Beta').click();

  for (const key of ['Delete', 'Backspace', 'ArrowRight', 'ArrowDown', 'Shift+ArrowRight']) {
    await page.keyboard.press(key);
  }

  await page.keyboard.press('ControlOrMeta+z');
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await page.mouse.move(at.node.x + 20, at.node.y + 20);
  await page.mouse.down();
  await page.mouse.move(at.node.x + 140, at.node.y + 120, { steps: 5 });
  await page.mouse.up();

  for (const spot of [at.from, at.reverse, ...buttons]) {
    await page.mouse.click(spot.x, spot.y);
  }

  await page.keyboard.type('xyz');
  await schemaItem(page, 'Gamma').click();

  expect(await places()).toEqual(sheet);
  await expect(getEdge(page)).toHaveAttribute('aria-label', FORWARD);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(alerts(page)).toHaveCount(0);
  expect(await docOf(page, schemaPath)).toEqual(before);
  // всё это снято, пока чтение ещё шло
  await expect(reverse(page)).toHaveAttribute('aria-busy', 'true');
  await expect(schemaItem(page, ALPHA)).toHaveAttribute('data-active', 'true');
  await setDelay(page, 20); // чтение уже идёт со своей задержкой, записи после него - с этой

  await expect(schemaItem(page, 'Gamma')).toHaveAttribute('data-active', 'true', {
    timeout: 20_000,
  });
  await expect(alerts(page)).toHaveCount(0);
  const after = await docOf(page, schemaPath);
  const turned = before.edges.map((edge) =>
    edge.id === 'e_web_auth' ? { ...edge, from: edge.to, to: edge.from } : edge,
  );

  expect({ ...after, updatedAt: null }).toEqual({ ...before, updatedAt: null, edges: turned });
  await page.waitForLoadState('networkidle');
  await expect(schemaItem(page, 'Gamma')).toHaveAttribute('data-active', 'true');
  expect(errors).toEqual([]);
});

test('R1к: контроль, те же щелчки по доступной правой панели действуют', async ({ page }) => {
  await start(page);
  await reverse(page).click();
  await expect(getEdge(page)).not.toHaveAttribute('aria-label', FORWARD);
});

for (const { id, how, delay } of [
  { id: 'R2', how: 'щелчок, создание ещё пишет', delay: 3000 },
  { id: 'R3', how: 'кнопка мыши нажата дольше, чем идёт создание', delay: 0 },
]) {
  test(`${id}: название набрано, нажатие с поля на «⇄ Развернуть»: ${how}`, async ({ page }) => {
    const schemaPath = await start(page);
    const before = await docOf(page, schemaPath);

    // каждое нажатие, дошедшее до кнопки, и каждое начало ожидания разворота
    await reverse(page).evaluate((element) => {
      const seen = ((window as unknown as { __seen: string[] }).__seen = []) as string[];

      element.addEventListener('click', () => seen.push('click'), true);
      new MutationObserver(() => seen.push('busy')).observe(element, {
        attributeFilter: ['aria-busy'],
      });
    });
    await byTestId(page, 'create-schema').click();
    await expect(field(page)).toBeFocused();
    await field(page).fill('Delta');
    const spot = await middle(page, 'inspector-reverse');

    // R2: запись держится, пока идут проверки после отпускания, потом задержка снимается
    await setDelay(page, delay);
    await page.mouse.move(spot.x, spot.y);
    await page.mouse.down();
    // нажатие без движения дольше 1 с само открывает новую схему (SSD-876): рука дрогнула, и лист ждёт отпускания,
    // сколько бы ни шли проверки на медленной машине (SSD-889)
    await page.mouse.move(spot.x + 1, spot.y);
    // то же нажатие увело фокус из поля и начало создание, но панель открыта: начатое действует в прежней схеме
    // (SSD-878, FR-6; раньше щелчок пропадал, и открывалась новая)
    expect(await reverse(page).evaluate((element) => element.closest('[inert]') !== null)).toBe(
      false,
    );

    if (delay === 0) {
      await expect(schemaItem(page, 'Delta')).toHaveCount(1);
    }

    await expect(schemaItem(page, ALPHA)).toHaveAttribute('data-active', 'true');
    await page.mouse.up();

    if (delay > 0) {
      await setDelay(page, 0);
    }

    await expect(getEdge(page)).not.toHaveAttribute('aria-label', FORWARD, { timeout: 20_000 });
    await expect(schemaItem(page, 'Delta')).toHaveCount(1, { timeout: 20_000 });
    await expect(field(page)).toHaveCount(0);
    const turned = before.edges.map((edge) =>
      edge.id === 'e_web_auth' ? { ...edge, from: edge.to, to: edge.from } : edge,
    );

    await expect
      .poll(async () => ({ ...(await docOf(page, schemaPath)), updatedAt: null }), {
        timeout: 20_000,
      })
      .toEqual({ ...before, updatedAt: null, edges: turned });
    const seen = await page.evaluate(() => (window as unknown as { __seen: string[] }).__seen);

    expect(seen.filter((what) => what === 'click')).toEqual(['click']);
    await expect(schemaItem(page, ALPHA)).toHaveAttribute('data-active', 'true');
  });
}
