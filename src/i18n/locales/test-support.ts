export function flattenTranslations(source: object, prefix = ''): Record<string, unknown> {
  const out: Record<string, unknown> = {};

  for (const [keyName, value] of Object.entries(source)) {
    const key = prefix ? `${prefix}.${keyName}` : keyName;

    if (value !== null && typeof value === 'object') {
      Object.assign(out, flattenTranslations(value, key));
    } else {
      out[key] = value;
    }
  }

  return out;
}
