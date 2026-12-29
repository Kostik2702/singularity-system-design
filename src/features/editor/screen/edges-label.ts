import type { SchemaFile } from '../../../common/types/model/schema/schema';
import { edgeArrow } from '../../../model/registry';

/** FR-85: the edges a step of the contracts touched, as the user reads them; both views tell the same text. */
export function edgesLabel(schema: SchemaFile, edgeIds: readonly string[]): string {
  const name = (id: string) => schema.nodes.find((n) => n.id === id)?.name ?? id;

  return edgeIds
    .flatMap((id) => schema.edges.filter((e) => e.id === id))
    .map((e) => `${name(e.from.node)} ${edgeArrow(e.type)} ${name(e.to.node)}`)
    .join(', ');
}
