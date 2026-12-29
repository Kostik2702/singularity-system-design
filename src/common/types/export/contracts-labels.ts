import type { ContractFormKey } from '@/common/types/model/contracts/contract';

/**
 * Strings in the interface language: the renderer adds no words of its own. Marks come without
 * parentheses, the renderer wraps them: `(<incomplete>)`.
 */
export interface ContractsMarkdownLabels {
  /** Heading of the section that follows the edges. */
  readonly section: string;
  /** Title of a contract that has neither a title nor a signature. */
  readonly untitled: string;
  /** Name of a queue message that has no name. */
  readonly unnamedMessage: string;
  /** Mark: a required part is empty. */
  readonly incomplete: string;
  /** Start of the mark `<formMismatch> HTTP`: the form of the contract differs from the edge type. */
  readonly formMismatch: string;
  /** Mark: the contract cannot be read (unknown or damaged form). */
  readonly unknownForm: string;
  /** Mark: another message of the queue has the same name and channel but other content. */
  readonly conflict: string;
  /** Not translated. */
  readonly forms: Readonly<Record<ContractFormKey, string>>;
  readonly signature: string;
  readonly parties: string;
  readonly description: string;
  readonly responsibility: string;
  readonly initiator: string;
  readonly provider: string;
  /** The `to` side of a Data contract. */
  readonly storage: string;
  readonly opensConnection: string;
  readonly acceptsConnection: string;
  readonly sender: string;
  readonly receiver: string;
  /** Added to the role of the side that sends a gRPC stream. */
  readonly streamRequests: string;
  readonly streamResponses: string;
  readonly publishes: string;
  readonly reads: string;
  readonly queueEnd: string;
  /** A queue subsection is headed `<queue> Orders Queue`. */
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
