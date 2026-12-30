// What the random schema files and `project.json` files share: the version, the ids and the faults put into them.
import { BIG, MARK_KEY } from './documents';
import type { Spelled, Kit } from './random-values';

export type Fault = 'syntax' | 'key' | 'newer' | 'shape' | 'reference' | 'id' | null;

export interface Sample extends Spelled {
  /** What the reader must say: `outcome` of the file, the warnings of an opened one sorted. */
  outcome: string[];
}

const VERSIONS = ['1', '1', '1.0', '1e0', '1.0000000000000000001'];

export function version(kit: Kit, fault: Fault): Spelled {
  return {
    text: fault === 'newer' ? kit.random.pick(['2', BIG, '1e300']) : kit.random.pick(VERSIONS),
    canonical: '1',
  };
}

export const IDS = ['a', '10', 'x', '9', 'contractCount', 'waypoints', 'Узел', 'nodes', 'y'];

/** The BOM and the faults that are put into the finished text. */
interface Faulting {
  fault: Fault;
  warnings: string[];
  said: { shape: string; reference: string };
}

export function withFault(
  { random }: Kit,
  file: Spelled,
  { fault, warnings, said }: Faulting,
): Sample {
  const bom = random.pick(['', '', '\uFEFF']);
  const text = bom + random.pick(['', '\n', '\r\n']) + file.text;
  const open = `${text.slice(0, -1)},`;
  const canonical = `${file.canonical}\n`;

  if (fault === 'syntax') {
    const line = open.split('\n').length + 1;

    return { text: `${open}\n"last":-1e400x\n}`, canonical, outcome: [`invalid_json ${line}`] };
  }

  if (fault === 'key') {
    const own = `"last":{"k":[1e400,{"a":-0,${MARK_KEY}:"5"}]}}`;

    return { text: `${open}${own}`, canonical, outcome: ['reserved_key last.k[1]'] };
  }

  if (fault === 'newer') {
    return { text, canonical, outcome: ['newer_version formatVersion'] };
  }

  if (fault === 'shape' || fault === 'reference') {
    return { text, canonical, outcome: [said[fault]] };
  }

  return { text: text + random.pick(['', '\n']), canonical, outcome: warnings.sort() };
}
