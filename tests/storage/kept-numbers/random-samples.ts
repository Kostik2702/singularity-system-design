// Random `project.json` files made of the random values, some with a fault that must be refused, and the run of the
// samples of a kind.
import {
  parseProjectFile,
  parseSchemaFile,
  serializeProject,
  serializeSchema,
} from '@/storage/serialization';
import { IDS, version, withFault, type Fault, type Sample } from './faulty-file';
import {
  plain,
  isDangerous,
  createRandom,
  randomNumber,
  same,
  string,
  type Kit,
  object,
  list,
  foreignKeys,
} from './random-values';
import { AT } from './world';

export function projectSample(kit: Kit, fault: Fault): Sample {
  const { random } = kit;
  const ids = IDS.slice(0, 2 + random.nextInteger(4));
  const ENTRY = ['id', 'file', 'name', 'updatedAt'];
  const schemas = ids.map((id, i) => {
    // `updatedAt` of an entry is written among the unknown keys
    const date = fault === 'shape' && i === 0 ? same('1e400') : string(AT);
    const unknown = foreignKeys(kit, 2, { own: ENTRY });

    if (i === 0 || random.nextInteger(2) === 0) {
      unknown.push(['updatedAt', date]);
    }

    const own = fault === 'reference' && i === 1 ? ids[0]! : id;

    return object(kit, 2, {
      known: [
        ['id', string(own)],
        ['file', string(`schemas/${i}.json`)],
        ['name', string('1e400')],
      ],
      unknown,
    });
  });
  const ROOT = ['formatVersion', 'id', 'name', 'createdAt', 'updatedAt', 'schemas'];
  const file = object(kit, 0, {
    known: [
      ['formatVersion', version(kit, fault)],
      ['id', string('p')],
      ['name', string('P')],
      ['createdAt', string(AT)],
      ['updatedAt', string(AT)],
      ['schemas', list(kit, 1, schemas)],
    ],
    unknown: foreignKeys(kit, 0, { own: ROOT }),
  });

  return withFault(kit, file, {
    fault,
    warnings: [],
    said: {
      shape: 'invalid_shape schemas[0].updatedAt',
      reference: 'duplicate_id schemas[1].id',
    },
  });
}

export const FILES = Number(process.env['SSD844_FILES'] ?? 5000);
const SEED = Number(process.env['SSD844_SEED'] ?? 844);
const FAULTS: Fault[] = ['syntax', 'key', 'newer', 'shape', 'reference'];

/** `count` files of one kind; every third one is broken. */
export function* samples(
  build: (kit: Kit, fault: Fault) => Sample,
  canBeDangerous: boolean,
  count = FILES,
): Generator<Sample & { fault: Fault; dangerous: number }> {
  const random = createRandom(SEED + (canBeDangerous ? 0 : 1));

  for (let i = 0; i < count; i++) {
    const kit: Kit = {
      random,
      dangerous: 0,
      foreign: () => {
        let text = randomNumber(random);

        while (!canBeDangerous && isDangerous(text)) {
          text = randomNumber(random);
        }

        if (isDangerous(text)) {
          kit.dangerous++;
        }

        return { text, canonical: isDangerous(text) ? text : plain(text) };
      },
    };
    const fault = i % 3 === 2 ? random.pick(FAULTS) : null;
    const sample = build(kit, fault);

    yield { ...sample, fault, dangerous: kit.dangerous };
  }
}

export const schemaKind = {
  parse: (text: string) => parseSchemaFile(text),
  write: (data: never) => serializeSchema(data),
};
export const projectKind = {
  parse: (text: string) => parseProjectFile(text),
  write: (data: never) => serializeProject(data),
};
