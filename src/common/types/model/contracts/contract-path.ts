/** Шаг пути: имя ключа, индекс или часть по id. */
export type ContractPath = readonly (string | number | ContractPartStep)[];

/** A step into the part of a list that has this id. */
export interface ContractPartStep {
  id: string;
}

// How a command, a path of a field and a path of a warning name an item of a list of parts (fields, responses,
// errors, replies). The app writes unique ids, but a file edited by hand or merged may repeat one: the first
// part with an id is named by the id, the second and later ones by their place in the list. The form fields and
// the warnings build the address with `partAddresses` (model/contracts/part-step.ts), so a warning is found under its own field.

/** The id of a part, or its place in the list when an earlier part has the same id. */
export type ContractPartAddress = string | number;

export interface IdentifiedPart {
  id: string;
}

export interface PartWithStep<Part> {
  part: Part;
  /** The step of a path that leads to the part. */
  step: number | ContractPartStep;
}
