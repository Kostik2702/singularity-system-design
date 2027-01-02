// A copy of a sheet and one of a contracts file lie side by side; their names tell them apart.
const TIME = String.raw`\.\d{8}T\d{6}Z(-\d+)?\.bak\.json$`;
const CONTRACTS_COPY = new RegExp(String.raw`\.contracts${TIME}`);
const ANY_COPY = new RegExp(TIME);

export function isContractsCopy(path: string): boolean {
  return CONTRACTS_COPY.test(path);
}

export function isSheetCopy(path: string): boolean {
  return ANY_COPY.test(path) && !isContractsCopy(path);
}
