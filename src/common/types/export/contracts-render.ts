import type { Contract } from '../model/contracts/contract';
import type { ContractsFile } from '../model/contracts/contracts-file';
import type { QueueMessageGroup, QueueCopy } from '../model/contracts/queue';
import type { SchemaFile } from '../model/schema/schema';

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
