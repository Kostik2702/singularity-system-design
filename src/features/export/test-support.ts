import { screen } from '@testing-library/react';

export function listedExportFiles() {
  return screen.getAllByTestId('export-result-file').map((element) => element.textContent);
}
