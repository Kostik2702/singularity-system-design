// @vitest-environment node
import type { Rule } from 'eslint';
import { ruleTester } from './rule-tester.js';
import testText from './test-text.js';

function russian(code: string) {
  return { code, errors: [{ messageId: 'russian' }] };
}

function guillemets(code: string) {
  return { code, errors: [{ messageId: 'guillemets' }] };
}

function numbered(code: string) {
  return { code, errors: [{ messageId: 'number' }] };
}

function opening(code: string) {
  return { code, errors: [{ messageId: 'opening' }] };
}

/** Real words of the shape of a code: each one opens a title. */
const WORDS = [
  'HTTP/2 is kept',
  'UTF-8 is decoded',
  'gRPC has no method',
  'WCAG 1.4.10 reflow holds',
  'C0 characters are dropped',
  'C1 control characters are dropped',
  'x1 moves down',
  'PERF500 opens in time',
  'the edge "E1" is removed',
  'Ctrl+C copies, Shift+F10 opens, V8 compiles',
  'the colour #E2 is kept since version 0.1.0 (WCAG 1.4.10)',
  'the schema "S" and `C` are data names',
  'a PERF500-C file of EDGE200',
  '45 drops keep the stamp',
  'the button "Сохранить" is focused',
  'the toast "Удалить «Заказы»?" is shown',
];

const CODES = [
  'SSD-905 the draft stays',
  'K5.4 the draft stays',
  'R-A1 the draft stays',
  'T517-P the draft stays',
  'W1 (+/−): the draft stays',
  'S23b, §9: the draft stays',
  'H6 (no draft) stays',
  'crit 1: the draft stays',
  '1: the draft stays',
  'the draft stays (SSD-905)',
  'the draft stays (crit 1, M5)',
  'the draft stays (1)–(3)',
  'B: the draft stays',
  'witness K8.5 of the draft',
  'the table of K-2 holds',
  'picks the A2 text',
  'keeps P1 to P4',
  'R-A deleteSchema keeps the file',
  'the example of 3.2.3 is accepted',
  'the rows of table 3.2.6',
  'CT-T2 criterion 5 holds',
  'removes S and C; other files stay',
];

ruleTester.run('test-text', testText as Rule.RuleModule, {
  valid: [
    ...WORDS.map((title) => `it('${title}', f);`),
    'it.each(rows)("%s is kept", f);',
    'it.skipIf(isSlow)("is kept", f);',
    'test.use({ locale: "ru-RU" });',
    'expect(text, "no label").toBe("Сохранить");',
    'expect(text).toBe("черновик S-1");',
    'console.log("NFR-07 замер");',
    'send("Отмена");',
    // The code at the start is a fault of a title only
    'new Error("B: is missing");',
    'it(row.name, f);',
    'it("[disk] a write fails", f);',
    // A ratio, a version from zero and a criterion of the standard are not sections of a document
    'it("is dimmed (0.5), not disabled", f);',
    'it("contrast is at least 4.5:1", f);',
    'it("the focus ring holds (WCAG 1.4.3)", f);',
    'it("reads a file of v1.2", f);',
    `it('"+" creates a schema', f);`,
    'it("-1 is refused", f);',
    'it("→, ↓ move the bend", f);',
    // A bracket or a dash at the start is a fault of a title only
    'new Error("(root) is missing");',
    'it("+1e400 on line 7 is kept", f);',
    'test.skip(isSlow, "needs a real disk");',
    'test.skip(isSlow, "- a slow disk");',
    'test.slow();',
    'test.skip("is kept", async () => {});',
    'expect(a, "- a line").toBe(1);',
  ],
  invalid: [
    ...CODES.map((title) => numbered(`it('${title}', f);`)),
    russian('it("черновик остаётся", f);'),
    russian('describe.each(rows)(`${name}: черновик`, f);'),
    russian('test.describe.only("черновик", f);'),
    russian('test.step("черновик", f);'),
    russian('it.skipIf(isSlow)("черновик", f);'),
    russian('it("the draft " + "остаётся", f);'),
    russian('it(isNew ? "новый" : "old", f);'),
    russian('it("кнопка «Готово» видна", f);'),
    russian('expect(a, "нет подписи").toBe(1);'),
    russian('expect.soft(a, `нет ${name}`).toBe(1);'),
    russian('expect.poll(read, { message: "нет подписи" }).toBe(1);'),
    russian('throw new Error("нет узла");'),
    russian('throw Error("нет узла");'),
    russian('it("the toast «Готово» is shown", f);'),
    russian('test.step("press «Дублировать»", f);'),
    russian('expect(a, "no «Сбросить изломы»").toBe(1);'),
    russian('throw new Error("no «Отмена»");'),
    guillemets('it("the toast «Saved» is shown", f);'),
    numbered('expect(a, "kept (SSD-1)").toBe(1);'),
    numbered('expect(a, "C is not read").toBe(1);'),
    numbered('throw new Error("no write of S");'),
    opening('it("(+) a bend", f);'),
    opening('it("(−): Esc", f);'),
    opening('test("(rename): a write", f);'),
    opening('describe("- a state", f);'),
    opening('it(`(${key}): click`, f);'),
    opening('it("+ a drop selects", f);'),
    opening('it("№5: link ids", f);'),
    russian('test.skip(isSlow, "нет диска");'),
    russian('test.fixme(isSlow, `нет ${name}`);'),
    russian('test.slow(isSlow, "долго");'),
    russian('test.fail(isSlow, "падает");'),
    russian('it.skip(isSlow, "долго");'),
    russian('test.skip("нет диска");'),
    russian('test.skip("черновик", async () => {});'),
    numbered('test.skip(isSlow, "waits for SSD-1");'),
    numbered('it("the export gets the contracts (3.6)", f);'),
    numbered('it("every form promises the same (ux.md 2.2)", f);'),
    numbered('it("tones of ux.md 2.1 hold", f);'),
  ],
});
