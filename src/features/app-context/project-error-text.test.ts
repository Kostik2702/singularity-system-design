import type { TFunction } from 'i18next';
import { describe, expect, it } from 'vitest';
import type { ProjectErrorCode } from '../../storage/projects';
import {
  errorReason,
  failedPathText,
  ProjectOpError,
  projectErrorText,
  type ProjectErrorPhase,
} from './project-error-text';

// Returns "<key>|<path>" so a test sees both the key and what was put into it.
const t = ((key: string, options?: { path?: string }) =>
  `${key}|${options?.path ?? ''}`) as unknown as TFunction;

const PATH = '/notes/a.json';

// Expectations taken from the code before the texts were gathered here: describeProjectError (read, write),
// failureReason of the close guard (write), the row of the projects list (list).
const EXPECTED: Record<ProjectErrorPhase, Record<ProjectErrorCode, string>> = {
  read: {
    not_found: `errors.readFailed|${PATH}`,
    corrupt: `errors.fileCorrupted|${PATH}`,
    newer_version: `errors.fileTooNew|${PATH}`,
    io: `errors.readFailed|${PATH}`,
    invalid_name: `errors.readFailed|${PATH}`,
    schema_not_found: `errors.readFailed|${PATH}`,
    unsafe_path: `errors.readFailed|${PATH}`,
  },
  write: {
    not_found: `errors.writeFailed|${PATH}`,
    corrupt: `errors.fileCorrupted|${PATH}`,
    newer_version: `errors.fileTooNew|${PATH}`,
    io: `errors.writeFailed|${PATH}`,
    invalid_name: `errors.writeFailed|${PATH}`,
    schema_not_found: `errors.writeFailed|${PATH}`,
    unsafe_path: `errors.writeFailed|${PATH}`,
  },
  list: {
    not_found: 'projects.corrupted|',
    corrupt: 'projects.corrupted|',
    newer_version: 'projects.newerVersion|',
    io: 'projects.corrupted|',
    invalid_name: 'projects.corrupted|',
    schema_not_found: 'projects.corrupted|',
    unsafe_path: 'projects.corrupted|',
  },
};

describe('projectErrorText', () => {
  const cases = (Object.keys(EXPECTED) as ProjectErrorPhase[]).flatMap((phase) =>
    (Object.keys(EXPECTED[phase]) as ProjectErrorCode[]).map(
      (code) => [phase, code, EXPECTED[phase][code]] as const,
    ),
  );

  it.each(cases)('phase %s, code %s -> %s', (phase, code, expected) => {
    expect(projectErrorText(t, { code, path: PATH }, phase)).toBe(expected);
  });

  it('the table has a row for every phase and a cell for every code', () => {
    expect(Object.keys(EXPECTED).sort()).toEqual(['list', 'read', 'write']);
    for (const phase of Object.keys(EXPECTED) as ProjectErrorPhase[]) {
      expect(Object.keys(EXPECTED[phase]).sort()).toEqual([
        'corrupt',
        'invalid_name',
        'io',
        'newer_version',
        'not_found',
        'schema_not_found',
        'unsafe_path',
      ]);
    }
  });
});

describe('failedPathText', () => {
  it('read and write name the path with their own key', () => {
    expect(failedPathText(t, 'read', PATH)).toBe(`errors.readFailed|${PATH}`);
    expect(failedPathText(t, 'write', PATH)).toBe(`errors.writeFailed|${PATH}`);
  });
});

describe('errorReason', () => {
  it('a ProjectOpError gives the text of its failure as a write', () => {
    expect(errorReason(t, new ProjectOpError({ code: 'corrupt', path: PATH }))).toBe(
      `errors.fileCorrupted|${PATH}`,
    );
    expect(errorReason(t, new ProjectOpError({ code: 'newer_version', path: PATH }))).toBe(
      `errors.fileTooNew|${PATH}`,
    );
    expect(errorReason(t, new ProjectOpError({ code: 'io', path: PATH }))).toBe(
      `errors.writeFailed|${PATH}`,
    );
  });

  it('an error that only has the shape of a project failure gives nothing', () => {
    const lookalike = Object.assign(new Error('x'), { projectError: { code: 'io', path: PATH } });
    expect(errorReason(t, lookalike)).toBe('');
  });

  it.each([new Error('boom'), null, undefined, 'text', { code: 'io', path: PATH }])(
    'a value that is not a ProjectOpError (%s) gives nothing',
    (value) => {
      expect(errorReason(t, value)).toBe('');
    },
  );
});

describe('ProjectOpError', () => {
  it('carries the failure and a name that names the class', () => {
    const error = new ProjectOpError({ code: 'io', path: PATH });
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('ProjectOpError');
    expect(error.projectError).toEqual({ code: 'io', path: PATH });
  });
});
