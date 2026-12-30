// The export must be byte-stable, but html-to-image gives ::before/::after random class names and copies
// custom properties in a run-dependent order. This module rewrites only those two things.

import type { AttributeGroups, MarkupGroups } from '@/common/types/export/normalize-svg';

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

function compareNames(left: string, right: string): number {
  const nameA = propertyName(left);
  const nameB = propertyName(right);

  if (nameA < nameB) {
    return -1;
  }

  return nameA > nameB ? 1 : 0;
}

/** An entity that is not here stands for no character the split reads. */
const QUOTE_ENTITIES: Record<string, string> = { '&quot;': '"', '&apos;': "'", '&#39;': "'" };

/** Splits on `;` outside quotes and parentheses; `&quot;`-style entities count as the character they encode. */
function splitDeclarations(text: string): string[] {
  const parts: string[] = [];
  let start = 0;
  let depth = 0;
  let quote = '';

  for (let i = 0; i < text.length; i += 1) {
    let char = text.charAt(i);

    if (char === '&') {
      const entity = entityAt(text, i);

      if (entity !== undefined) {
        i += entity.length - 1;
        char = charOfEntity(entity);
      }
    }

    if (quote !== '') {
      if (char === '\\') {
        i += 1;
      } else if (char === quote) {
        quote = '';
      }
    } else if (isQuoteMark(char)) {
      quote = char;
    } else if (char === ';' && depth === 0) {
      parts.push(text.slice(start, i));
      start = i + 1;
    } else {
      depth = depthAfter(char, depth);
    }
  }

  parts.push(text.slice(start));

  return parts.map((part) => part.trim()).filter((part) => part !== '');
}

function entityAt(text: string, at: number): string | undefined {
  ENTITY.lastIndex = at;

  return ENTITY.exec(text)?.[0];
}

function charOfEntity(entity: string): string {
  return QUOTE_ENTITIES[entity] ?? '';
}

function isQuoteMark(char: string): boolean {
  return char === '"' || char === "'";
}

function depthAfter(char: string, depth: number): number {
  if (char === '(') {
    return depth + 1;
  }

  return char === ')' ? Math.max(0, depth - 1) : depth;
}

/**
 * Custom properties go last, sorted by name: their place among ordinary declarations does not matter to
 * rendering, as they only feed var(). The order among ordinary ones is kept.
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
 * Only classes the library generated (a `.u…::before|after{` rule in a <style>) are renamed, so application
 * classes and user text are never touched. Idempotent.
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
