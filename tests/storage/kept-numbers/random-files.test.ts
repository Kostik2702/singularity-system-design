// @vitest-environment node
// Random schema files and `project.json` files, checked against the reference of the test.
import { describe, expect, it } from 'vitest';
import { projectSample, FILES, samples, schemaKind, projectKind } from './random-samples';
import { schemaSample } from './schema-sample';
import { outcome } from './world';

describe('random files against the reference of the test', () => {
  it.each([
    [
      'a schema file with dangerous numbers',
      { build: schemaSample, canBeDangerous: true, kind: schemaKind },
    ],
    [
      'a schema file without them',
      { build: schemaSample, canBeDangerous: false, kind: schemaKind },
    ],
    [
      'project.json with dangerous numbers',
      { build: projectSample, canBeDangerous: true, kind: projectKind },
    ],
    [
      'project.json without them',
      { build: projectSample, canBeDangerous: false, kind: projectKind },
    ],
  ] as const)(
    '%s',
    (_name, { build, canBeDangerous, kind }) => {
      const { parse, write } = kind;
      const seen = { opened: 0, refused: 0, dangerous: 0 };

      for (const sample of samples(build, canBeDangerous)) {
        const result = parse(sample.text);

        expect(outcome(result).sort(), sample.text).toEqual(sample.outcome);
        expect(result.ok, sample.text).toBe(sample.fault === null);

        if (!result.ok) {
          seen.refused++;
          continue;
        }

        seen.opened++;

        if (sample.dangerous > 0) {
          seen.dangerous++;
        }

        const written = write(result.data as never);

        if (written !== sample.canonical) {
          expect(written, sample.text).toBe(sample.canonical);
        }

        const again = parse(written);

        if (!again.ok || write(again.data as never) !== written) {
          expect.unreachable(`the second round differs: ${sample.text}`);
        }
      }

      // Controls: the sample has enough files of each kind
      expect(seen.opened).toBeGreaterThan(FILES * 0.6);
      expect(seen.refused).toBeGreaterThan(FILES * 0.3);

      if (canBeDangerous) {
        expect(seen.dangerous).toBeGreaterThan(FILES * 0.4);
      } else {
        expect(seen.dangerous).toBe(0);
      }
    },
    300_000,
  );
});
