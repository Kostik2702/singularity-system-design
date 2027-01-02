/**
 * What a question names as nowhere but in the window. With `contractsWithSheetEdit` the sheet file lies on disk,
 * but the sheet has an unsaved edit of its own.
 */
export const WINDOW_ONLY_PART = {
  schema: 'schema',
  contracts: 'contracts',
  contractsWithSheetEdit: 'contracts_with_sheet_edit',
} as const;
