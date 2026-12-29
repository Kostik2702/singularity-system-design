import type { QueueKey, QueueCopy } from './queue';

export interface ChainItem {
  key: QueueKey;
  publisher: QueueCopy;
  reader: QueueCopy;
}

export interface ChainMessages {
  items: readonly ChainItem[];
  conflicts: number;
}

/** An item with the keys the items of a chain are sorted by. */
export interface SortableChainItem {
  item: ChainItem;
  name: string;
  channel: string;
  publisherOnFirst: boolean;
}
