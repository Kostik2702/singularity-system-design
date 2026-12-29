// html-to-image output differs between two runs over the same tree for two reasons, and the export
// must be byte-stable (SSD-303):
//  1. a ::before/::after of a node gets a class `u<4 random base36><counter>` (util.ts `uuid`), with a
//     `<style>.<class>::before{...}</style>` child and the class appended to the node's class list;
//  2. custom properties copied from the computed style come in a run-dependent order.
// This module rewrites only those two things; everything else in the document is left as is.

import type { AttributeGroups, MarkupGroups } from '../../common/types/export/normalize-svg';

const GENERATED_CLASS_PREFIX = 'pseudo-';

// `\d+` is the library's global counter, the four characters before it are the random part.
const GENERATED_CLASS = /^u[0-9a-z]{4}\d+$/;
const PSEUDO_SELECTOR = /\.(u[0-9a-z]{4}\d+)(?=::?(?:before|after)\{)/g;

// A <style> element with its text, or any other start tag. `<` and `>` never appear raw in text
// nodes or attribute values of serialized XML, so user text cannot be mistaken for markup.
const MARKUP = /(<style\b[^<>]*>)([^<]*)(<\/style>)|<[a-zA-Z][^<>]*>/g;
const STYLE_ELEMENT = /<style\b[^<>]*>([^<]*)<\/style>/g;
// One whole `name="value"` pair per match. A `"` inside a value is escaped as `&quot;`, so a value ends at
// the next `"`, and text such as ` style="` inside another attribute's value is consumed with that value.
const ATTRIBUTE = /(\s+)([^\s="<>/]+)="([^"]*)"/g;
const RULE_BLOCK = /\{([^{}]*)\}/g;
const ENTITY = /&(?:quot|apos|amp|lt|gt|#\d+|#x[0-9a-fA-F]+);/y;

function isCustomProperty(declaration: string): boolean {
  return declaration.startsWith('--');
}

function propertyName(declaration: string): string {
  const colon = declaration.indexOf(':');

  return (colon === -1 ? declaration : declaration.slice(0, colon)).trim();
}

function compareNames(a: string, b: string): number {
  const nameA = propertyName(a);
  const nameB = propertyName(b);

  if (nameA < nameB) {
    return -1;
  }

  return nameA > nameB ? 1 : 0;
}

/** The quote a character entity stands for; an entity that is not here stands for no character the split reads. */
const QUOTE_ENTITIES: Record<string, string> = { '&quot;': '"', '&apos;': "'", '&#39;': "'" };

/** Splits on `;` outside quotes and parentheses; `&quot;`-style entities count as the character they encode. */
function splitDeclarations(text: string): string[] {
  const parts: string[] = [];
  let start = 0;
  let depth = 0;
  let quote = '';

  for (let i = 0; i < text.length; i += 1) {
    let ch = text.charAt(i);

    if (ch === '&') {
      const entity = entityAt(text, i);

      if (entity !== undefined) {
        i += entity.length - 1;
        ch = charOfEntity(entity);
      }
    }

    if (quote !== '') {
      if (ch === '\\') {
        i += 1;
      } else if (ch === quote) {
        quote = '';
      }
    } else if (isQuoteMark(ch)) {
      quote = ch;
    } else if (ch === ';' && depth === 0) {
      parts.push(text.slice(start, i));
      start = i + 1;
    } else {
      depth = depthAfter(ch, depth);
    }
  }

  parts.push(text.slice(start));

  return parts.map((part) => part.trim()).filter((part) => part !== '');
}

/** The character entity that starts at `at`. */
function entityAt(text: string, at: number): string | undefined {
  ENTITY.lastIndex = at;

  return ENTITY.exec(text)?.[0];
}

function charOfEntity(entity: string): string {
  return QUOTE_ENTITIES[entity] ?? '';
}

function isQuoteMark(ch: string): boolean {
  return ch === '"' || ch === "'";
}

/** How deep in parentheses the text is after `ch`. */
function depthAfter(ch: string, depth: number): number {
  if (ch === '(') {
    return depth + 1;
  }

  return ch === ')' ? Math.max(0, depth - 1) : depth;
}

/**
 * Custom properties go last, sorted by name. Their position relative to ordinary declarations does not
 * matter to rendering (they only feed var() at computed-value time); the order among ordinary ones is kept.
 */
function sortCustomProperties(declarations: string): string {
  if (!declarations.includes('--')) {
    return declarations;
  }

  const parts = splitDeclarations(declarations);
  const custom = parts.filter(isCustomProperty);

  if (custom.length === 0) {
    return declarations;
  }

  const ordinary = parts.filter((part) => !isCustomProperty(part));

  custom.sort(compareNames);
  const lead = /^\s*/.exec(declarations)?.[0] ?? '';
  const tail = /\s*$/.exec(declarations)?.[0] ?? '';
  const terminator = declarations.trimEnd().endsWith(';') ? ';' : '';

  return `${lead}${[...ordinary, ...custom].join('; ')}${terminator}${tail}`;
}

function collectGeneratedClasses(svg: string): Set<string> {
  const found = new Set<string>();

  for (const [, body] of svg.matchAll(STYLE_ELEMENT)) {
    for (const [, name] of (body ?? '').matchAll(PSEUDO_SELECTOR)) {
      if (name !== undefined && GENERATED_CLASS.test(name)) {
        found.add(name);
      }
    }
  }

  return found;
}

/**
 * Makes two exports of the same tree byte-equal: pseudo-element classes get stable names in order of
 * first appearance, and custom properties are written in a stable order. Only classes that the library
 * generated (a `.u…::before|after{` rule in a <style> element) are renamed, so application classes and
 * user text are never touched. Idempotent.
 */
export function normalizeSvg(svg: string): string {
  const generated = collectGeneratedClasses(svg);
  const names = new Map<string, string>();
  const rename = (name: string): string => {
    let stable = names.get(name);

    if (stable === undefined) {
      stable = `${GENERATED_CLASS_PREFIX}${names.size}`;
      names.set(name, stable);
    }

    return stable;
  };

  const renameIfGenerated = (name: string): string => (generated.has(name) ? rename(name) : name);

  return svg.replace(MARKUP, (markup: string, ...[open, body, close]: MarkupGroups): string => {
    if (open !== undefined && body !== undefined && close !== undefined) {
      const selectors = body.replace(PSEUDO_SELECTOR, (_match, name: string) =>
        generated.has(name) ? `.${rename(name)}` : `.${name}`,
      );

      return `${open}${selectors.replace(RULE_BLOCK, (_block, declarations: string) => `{${sortCustomProperties(declarations)}}`)}${close}`;
    }

    return markup.replace(
      ATTRIBUTE,
      (attribute: string, ...[space, name, value]: AttributeGroups) => {
        if (name === 'class') {
          return `${space}class="${value.replace(/[^\s]+/g, renameIfGenerated)}"`;
        }

        return name === 'style' ? `${space}style="${sortCustomProperties(value)}"` : attribute;
      },
    );
  });
}
