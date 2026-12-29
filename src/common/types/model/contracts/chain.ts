import type { QueueKey, QueueCopy } from './queue';

export interface ChainItem {
  key: QueueKey;
  publisher: QueueCopy;
  reader: QueueCopy;
}
