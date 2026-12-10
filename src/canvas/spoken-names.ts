import type { TFunction } from 'i18next';
import { i18n } from '../i18n';
import type { SchemaEdge } from '../model';
import { ownName } from './edge-style';

/**
 * What a screen reader is told of the objects of the sheet. The converters keep what they made, so
 * this must keep its identity while the language stays: the sheet makes one per `t`, which changes
 * only with the language, and makes the converters anew when it changes (`spokenNames`).
 */
export interface SpokenNames {
  node(name: string): string;
  /** `name` is the edge's own name; an edge without one is told by its ends alone. */
  edge(name: string | undefined, source: string, target: string): string;
}

/** The spoken names in the language of `t`. */
export function spokenNames(t: TFunction): SpokenNames {
  return {
    node: (name) => t('editor.canvas.node', { name }),
    edge: (name, source, target) =>
      name === undefined
        ? t('editor.canvas.edgeUnnamed', { source, target })
        : t('editor.canvas.edge', { name, source, target }),
  };
}

/** For callers that do not choose a language (the tests): the app's current one. */
export const currentLanguage: SpokenNames = spokenNames(i18n.t);

/** What is told of an edge: its own name, if it has one, and the names of its two ends. */
export function spokenEdge(
  edge: SchemaEdge,
  source: string,
  target: string,
  spoken: SpokenNames,
): string {
  return spoken.edge(ownName(edge), source, target);
}
