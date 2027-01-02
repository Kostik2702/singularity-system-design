import type { FamiliarSheets, SheetVerdict } from '@/common/types/storage/projects/schema/sheet';
import { parseSchemaFile, serializeSchema } from '@/storage/serialization';

/** Whether the sheet found is one the window knows, in its very text or in what the app reads from it. */
export function judgeSheet(bytes: Uint8Array, { texts, name }: FamiliarSheets): SheetVerdict {
  const lying = new TextDecoder().decode(bytes);

  if (texts.includes(lying)) {
    return { seen: lying };
  }

  const parsed = parseSchemaFile(lying);

  if (!parsed.ok) {
    return {};
  }

  // Never known: the entries that were not read would be gone
  if (parsed.hasRepeatedKey) {
    return { hasRepeatedKey: true };
  }

  // The name the window writes anyway is no difference
  const written = parsed.data.name === name ? name : null;
  const read = serializeSchema(parsed.data);

  const isKnown = texts.some((text) => text !== null && rebuilt(text, written) === read);

  return isKnown ? { seen: lying } : {};
}

function rebuilt(text: string, name: string | null): string | null {
  const parsed = parseSchemaFile(text);

  if (!parsed.ok) {
    return null;
  }

  return serializeSchema(name === null ? parsed.data : { ...parsed.data, name });
}
