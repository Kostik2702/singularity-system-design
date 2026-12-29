import type { DetailItem } from './detail-model';

export type DetailCopyNames = ReadonlyMap<DetailItem, string>;

/** Names of the ends of the edge for the sides of a message. */
export interface EdgeEndNames {
  from: string;
  to: string;
}
