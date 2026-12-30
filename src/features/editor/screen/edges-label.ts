import type { SchemaFile } from '@/common/types/model/schema/schema';
import { edgeArrow } from '@/model/registry';

/** Both views tell the same text. */
export function edgesLabel(schema: SchemaFile, edgeIds: readonly string[]): string {
  const name = (id: string) => schema.nodes.find((node) => node.id === id)?.name ?? id;

  return edgeIds
    .flatMap((id) => schema.edges.filter((edge) => edge.id === id))
    .map((edge) => `${name(edge.from.node)} ${edgeArrow(edge.type)} ${name(edge.to.node)}`)
    .join(', ');
}
