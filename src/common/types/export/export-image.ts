export interface ImageExportOptions {
  /** Any CSS color. Default: the sheet color of the current theme (`--color-canvas`). */
  backgroundColor?: string;
}

export interface DataUrlParts {
  header: string;
  payload: string;
}
