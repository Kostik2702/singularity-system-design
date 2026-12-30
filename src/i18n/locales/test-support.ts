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

/** Keys of the texts that say "schema" to a person; the name of a `{{…}}` placeholder is not shown. */
export function keysSayingSchema(texts: Record<string, unknown>): string[] {
  return Object.keys(texts).filter((key) =>
    /schema/i.test(String(texts[key]).replace(/\{\{[^}]*\}\}/g, '')),
  );
}

export function hasSchemaPlaceholder(texts: Record<string, unknown>): boolean {
  return Object.values(texts).some((text) => String(text).includes('{{schema}}'));
}
