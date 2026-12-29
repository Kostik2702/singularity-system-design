import type { ContractFormKey } from '@/common/types/model/contracts/contract';

/**
 * Ready-made strings in the interface language (FR-109). The renderer adds no natural-language words of
 * its own; marks are given without parentheses, the renderer wraps them: `(<incomplete>)`.
 */
export interface ContractsMarkdownLabels {
  /** Heading of the section, after «Связи». */
  readonly section: string;
  /** Title of a contract that has neither a title nor a signature. */
  readonly untitled: string;
  /** Name of a queue message that has no name. */
  readonly unnamedMessage: string;
  /** Mark: a required part is empty (FR-107). */
  readonly incomplete: string;
  /** Start of the mark «<formMismatch> HTTP»: the form of the contract differs from the edge type (FR-107). */
  readonly formMismatch: string;
  /** Mark: the contract cannot be read (unknown or damaged form). */
  readonly unknownForm: string;
  /** Mark: another message of the queue has the same name and channel but other content (FR-71). */
  readonly conflict: string;
  /** Names of the forms (not translated, FR-109). */
  readonly forms: Readonly<Record<ContractFormKey, string>>;
  readonly signature: string;
  readonly parties: string;
  readonly description: string;
  readonly responsibility: string;
  /** Roles of the sides of a contract. */
  readonly initiator: string;
  readonly provider: string;
  /** The side «to» of a Data contract (FR-65). */
  readonly storage: string;
  readonly opensConnection: string;
  readonly acceptsConnection: string;
  readonly sender: string;
  readonly receiver: string;
  /** Added to the role of the side that sends a gRPC stream (FR-52). */
  readonly streamRequests: string;
  readonly streamResponses: string;
  /** Roles on an edge with a queue. */
  readonly publishes: string;
  readonly reads: string;
  readonly queueEnd: string;
  /** Heading of a queue subsection: «<queue> Orders Queue». */
  readonly queue: string;
  readonly publishers: string;
  readonly readers: string;
  /** Columns of the field table. */
  readonly fieldName: string;
  readonly fieldType: string;
  readonly fieldRequired: string;
  readonly fieldDescription: string;
  readonly yes: string;
  readonly no: string;
  /** Columns of the error table. */
  readonly code: string;
  readonly status: string;
  /** Captions of the parts of the forms. */
  readonly example: string;
  readonly pathParams: string;
  readonly query: string;
  readonly headers: string;
  readonly contentType: string;
  readonly body: string;
  readonly request: string;
  readonly response: string;
  readonly responseBody: string;
  /** Heading of the HTTP responses that are not errors. */
  readonly responses: string;
  readonly metadata: string;
  readonly path: string;
  readonly message: string;
  readonly reply: string;
  readonly when: string;
  readonly payload: string;
  readonly errors: string;
  readonly condition: string;
  readonly conditionText: string;
  readonly dataIn: string;
  readonly result: string;
  readonly consistency: string;
  readonly input: string;
  readonly inputExample: string;
  readonly output: string;
  readonly outputExample: string;
}
