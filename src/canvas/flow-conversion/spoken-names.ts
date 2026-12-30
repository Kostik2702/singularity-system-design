import type { TFunction } from 'i18next';
import type { EdgeEndNames, SpokenNames } from '@/common/types/canvas/flow-conversion/spoken-names';
import type { SchemaEdge } from '@/common/types/model/schema/schema';
import { i18n } from '@/i18n';
import { ownName } from '@/canvas/edge/edge-style';

export function spokenNames(t: TFunction): SpokenNames {
  return {
    node: (name) => t('editor.canvas.node', { name }),
    edge: (name, source, target) =>
      name === undefined
        ? t('editor.canvas.edgeUnnamed', { source, target })
        : t('editor.canvas.edge', { name, source, target }),
  };
}

/** For callers that choose no language (the tests). */
export const currentLanguage: SpokenNames = spokenNames(i18n.t);

export function spokenEdge(edge: SchemaEdge, ends: EdgeEndNames, spoken: SpokenNames): string {
  return spoken.edge(ownName(edge), ends.source, ends.target);
}
