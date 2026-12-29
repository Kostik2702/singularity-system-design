import type { Contract } from '@/common/types/model/contracts/contract';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { QueueMessageGroup, QueueCopy } from '@/common/types/model/contracts/queue';
import type { SchemaEdge, SchemaFile } from '@/common/types/model/schema/schema';
import type { ContractsMarkdownLabels } from './contracts-labels';
import type { MarkdownBlocks, MarkdownPartsContext } from './contracts-parts';

/** Renders the section «Контракты» of a schema spec (FR-102…FR-107). */
export interface ContractsMarkdownRenderer {
  /**
   * Blocks of the section (the heading first), or an empty array when no edge of the schema has contracts.
   * `names` are the display names of the nodes, already escaped. Records of `doc` for edges that are not
   * in the schema are not read (FR-89).
   */
  render(
    schema: SchemaFile,
    doc: ContractsFile,
    names: ReadonlyMap<string, string>,
  ): readonly (readonly string[])[];
}

export interface MarkdownQueueMember {
  queueId: string;
  anchor: string;
  group: QueueMessageGroup;
  copy: QueueCopy;
}

/** What a contract of any form has; the parts of a record that was not read are found in the raw value. */
export type ContractCommonParts = Pick<Contract, 'description' | 'responsibility'>;

/** The queue messages of a schema, as the sections of the edges and of the queues read them. */
export interface QueueIndex {
  /** Keyed by the record itself, not by its id. */
  readonly members: Map<unknown, MarkdownQueueMember>;
  /** The record that the parts of a message are taken from. */
  readonly samples: Map<QueueMessageGroup, unknown>;
  /** The anchors taken so far, in document order. */
  readonly used: Set<string>;
  readonly anchors: Map<QueueMessageGroup, string>;
  readonly byQueue: Map<string, readonly QueueMessageGroup[]>;
}

export interface EdgeSectionSource {
  readonly labels: ContractsMarkdownLabels;
  readonly doc: ContractsFile;
  readonly names: ReadonlyMap<string, string>;
  readonly members: ReadonlyMap<unknown, MarkdownQueueMember>;
}

/** The records of one edge while its subsection is written. */
export interface EdgeRecords {
  readonly edge: SchemaEdge;
  readonly ctx: MarkdownPartsContext;
  readonly blocks: MarkdownBlocks;
  /** The message lines that go into one list. */
  list: string[];
}

export interface QueueSectionSource {
  readonly labels: ContractsMarkdownLabels;
  readonly schema: SchemaFile;
  readonly names: ReadonlyMap<string, string>;
  readonly samples: ReadonlyMap<QueueMessageGroup, unknown>;
  readonly anchors: ReadonlyMap<QueueMessageGroup, string>;
}

/** The schema whose section is written, with its contracts and the display names of its nodes. */
export interface SectionSchema {
  readonly schema: SchemaFile;
  readonly doc: ContractsFile;
  readonly names: ReadonlyMap<string, string>;
}

/** The records of one queue, while its messages are indexed. */
export interface QueueGrouping {
  readonly queueId: string;
  /** The raw record of each copy of a message. */
  readonly rawOf: ReadonlyMap<unknown, unknown>;
}
