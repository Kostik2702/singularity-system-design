import type { TFunction } from 'i18next';
import type { SpokenNames } from '../common/types/canvas/spoken-names';
import type { SchemaEdge } from '../common/types/model/schema/schema';
import { i18n } from '../i18n';
import { ownName } from './edge-style';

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
