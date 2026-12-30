import { render, screen } from '@testing-library/react';
import { vi } from 'vitest';
import type { ProjectSchemaEntry } from '@/common/types/model/schema/project-file';
import { SchemaList } from '@/features/editor/left-panel/schema-list';
import { initI18n } from '@/i18n';

export const SCHEMAS: ProjectSchemaEntry[] = [
  { id: 'sch_a', file: 'schemas/a.json', name: 'Обзор системы' },
  { id: 'sch_b', file: 'schemas/b.json', name: 'Обмен сообщениями' },
  { id: 'sch_c', file: 'schemas/c.json', name: 'Хранение истории' },
];

export function setup(
  activeId: string | null = 'sch_a',
  overrides: Partial<{
    schemas: ProjectSchemaEntry[];
    onCreate: () => Promise<boolean> | boolean;
    onRename: () => Promise<boolean> | boolean;
  }> = {},
) {
  const handlers = {
    onSelect: vi.fn(),
    onCreate: vi.fn(overrides.onCreate ?? (() => true)),
    onRename: vi.fn(overrides.onRename ?? (() => true)),
    onDelete: vi.fn(),
  };

  render(<SchemaList schemas={overrides.schemas ?? SCHEMAS} activeId={activeId} {...handlers} />);

  return handlers;
}

/** A write the test finishes by hand. */
export function deferred() {
  let resolve!: (value: boolean) => void;
  const promise = new Promise<boolean>((settle) => {
    resolve = settle;
  });

  return { promise, resolve };
}

export function createEntry(id: string, name: string): ProjectSchemaEntry {
  return {
    id,
    file: `schemas/${id}.json`,
    name,
  };
}

export function row(i: number) {
  return screen.getAllByTestId('schema-item')[i]!;
}

export function resetRussianPage() {
  window.history.replaceState({}, '', '/');
  initI18n('ru');
}
