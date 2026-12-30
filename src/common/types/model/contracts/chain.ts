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

export interface SortableChainItem {
  item: ChainItem;
  name: string;
  channel: string;
  isPublisherOnFirst: boolean;
}
