import type * as i18n from '@/i18n';

export const namespaceFailure = { on: false };

// The module that draws pictures is loaded on demand: how often it was asked for, and whether it fails to come
export const sheetModule = { loads: 0, fail: false };

export function failingI18n(actual: typeof i18n) {
  return {
    ...actual,
    ensureContractsNamespace: () =>
      namespaceFailure.on ? Promise.reject(new Error('chunk')) : actual.ensureContractsNamespace(),
  };
}

export function countedSheet() {
  sheetModule.loads += 1;

  if (sheetModule.fail) {
    throw new Error('chunk');
  }

  return {
    domSheetRenderer: { png: async () => new Uint8Array([7]), svg: async () => '<svg>lazy</svg>' },
  };
}
