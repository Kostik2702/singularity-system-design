/** A name of a letter with a number stays only when it repeats an identifier of the data of its file. */
import { declaredNames } from './declared-names.js';

const LETTER_NUMBER = /^[a-z]{1,2}\d{1,2}$/i;

/** `p95` is what the percentile is called, `m22` is a field of `DOMMatrix` that a fake repeats. */
const ALLOWED = new Set(['p95', 'm22']);

// the dates the tests give to their clocks, until they live in one shared module
const DATES_OF_TESTS = /^T\d$/;

function asData(text) {
  return text.replaceAll('_', '').toLowerCase();
}

export default {
  meta: {
    type: 'suggestion',
    schema: [],
    messages: { word: 'Name it with a word: a letter with a number says nothing' },
  },
  create(context) {
    const names = [];
    // a text of the data and the nodes that hold it
    const data = new Map();
    const hold = (text, node) => {
      const key = asData(text);

      data.set(key, (data.get(key) ?? new Set()).add(node));
    };

    const holdKey = ({ key, computed, shorthand }) => {
      // `{ s1 }` only passes the name on: it is not a key somebody wrote
      if (!computed && !shorthand && key.type === 'Identifier') {
        hold(key.name, key);
      }
    };

    const declarations = declaredNames(({ node, name }) => {
      if (LETTER_NUMBER.test(name) && !ALLOWED.has(name) && !DATES_OF_TESTS.test(name)) {
        names.push({ node, name });
      }
    });
    const texts = {
      Literal: (node) => {
        if (typeof node.value === 'string') {
          hold(node.value, node);
        }
      },
      TemplateElement: (node) => hold(node.value.raw, node),
      Property: holdKey,
      PropertyDefinition: holdKey,
      TSPropertySignature: holdKey,
    };
    const report = () => {
      for (const { node, name } of names) {
        // the key of a declared field is not its own witness
        const holders = [...(data.get(asData(name)) ?? [])];

        if (!holders.some((holder) => holder !== node)) {
          context.report({ node, messageId: 'word' });
        }
      }
    };

    const listeners = { ...declarations, 'Program:exit': report };

    for (const [type, handle] of Object.entries(texts)) {
      const declare = listeners[type];

      listeners[type] = (node) => {
        declare?.(node);
        handle(node);
      };
    }

    return listeners;
  },
};
