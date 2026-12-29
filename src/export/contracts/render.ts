import type { ContractsMarkdownLabels } from '../../common/types/export/contracts-labels';
import type { MarkdownBlocks } from '../../common/types/export/contracts-parts';
import type {
  ContractsMarkdownRenderer,
  SectionSchema,
} from '../../common/types/export/contracts-render';
import { edgeSection } from './edge-section';
import { indexQueues } from './queue-index';
import { queueSection } from './queue-section';
import { append } from './render-common';

export function createContractsMarkdown(
  labels: ContractsMarkdownLabels,
): ContractsMarkdownRenderer {
  return {
    render: (schema, doc, names) => renderSection(labels, { schema, doc, names }),
  };
}

/** The edges in the order of the schema, then the queues; nothing when there is no contract to show. */
function renderSection(
  labels: ContractsMarkdownLabels,
  { schema, doc, names }: SectionSchema,
): MarkdownBlocks {
  const { members, samples, anchors, byQueue } = indexQueues(schema, doc);
  const body: MarkdownBlocks = [];

  for (const edge of schema.edges) {
    append(body, edgeSection({ labels, doc, names, members }, edge));
  }

  for (const [queueId, groups] of byQueue) {
    if (groups.length > 0) {
      append(body, queueSection({ labels, schema, names, samples, anchors }, queueId, groups));
    }
  }

  return body.length === 0 ? [] : [[`## ${labels.section}`], ...body];
}
