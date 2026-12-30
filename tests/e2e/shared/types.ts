export type ThemeChoice = 'dark' | 'light';

export interface ScreenRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface StorageLogEntry {
  op: string;
  path: string;
}

export interface SchemaListEntry {
  id: string;
  name: string;
  file: string;
}

export type SchemaTableRow = [id: string, name: string, file: string];

export interface SchemaFilePaths {
  contractsPath: string;
  schemaPath: string;
}

export type RgbColor = [number, number, number];
