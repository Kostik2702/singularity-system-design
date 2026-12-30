// @vitest-environment node
import type { Rule } from 'eslint';
import rule from './await-in-condition.js';
import { ruleTester } from './rule-tester.js';

const hidden = [{ messageId: 'hidden' }];

function inAsync(code: string) {
  return `async function run() { ${code} }`;
}

ruleTester.run('no-await-in-condition', rule as Rule.RuleModule, {
  valid: [
    'const isSaved = await save(); if (isSaved) {}',
    'if (isHeld) { await save(); }',
    'for (let i = await first(); i < 2; i += 1) {}',
    'switch (side) { case 1: await save(); }',
    'const name = (await load()) ?? fallback;',
    'const name = isReady ? await load() : fallback;',
    'if (list.some(async (item) => await check(item))) {}',
    'const run = isReady && (async () => await save());',
  ].map(inAsync),
  invalid: [
    'if (await save()) {}',
    'if (isHeld && !(await isSettled())) {}',
    'if ((await first()) && (await second())) {}',
    'while (await next()) {}',
    'do {} while (await next());',
    'for (; await next(); ) {}',
    'switch (await kind()) {}',
    'const name = (await save()) ? first : second;',
    'const isDone = isHeld || (await isSettled());',
    'return isHeld && (await isSettled());',
    'send(isHeld && check(await load()));',
  ].map((code) => ({ code: inAsync(code), errors: hidden })),
});
