export type ContractPath = readonly (string | number | ContractPartStep)[];

export interface ContractPartStep {
  id: string;
}

// A file edited by hand or merged may repeat an id: the first part with an id is named by it, later
// ones by their place in the list. Fields and warnings both build the address with `partAddresses`
// (model/contracts/part-step.ts), so a warning is found under its own field.

/** The id of a part, or its place in the list when an earlier part has the same id. */
export type ContractPartAddress = string | number;

export interface IdentifiedPart {
  id: string;
}

export interface PartWithStep<Part> {
  part: Part;
  step: number | ContractPartStep;
}
