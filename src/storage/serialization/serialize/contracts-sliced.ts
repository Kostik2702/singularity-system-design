import type { ContractsFile } from '../../../common/types/model/contracts/contracts-file';
import type { EncodeSlicedOptions } from '../../../common/types/storage/encode-sliced';
import type { GlobalWithScheduler } from '../../../common/types/storage/serialize';
import { CONTRACTS_FILE_KEYS, unmarkExactNumbers } from '../../../model';
import { isKeyedObject } from '../keyed-object';
import { emitContract, serializeContracts } from './contracts-file';
import { INDENT, arrayOf, byCodeUnits, definedKeys, record } from './emit';

const DEFAULT_SLICE_MS = 8;

// A raw NUL cannot occur in the skeleton text otherwise: JSON.stringify escapes control characters in strings and keys.
const EDGES_HERE = '\u0000edges\u0000';

const emitEdgeEntry = arrayOf(emitContract);

/** The next task of the page: `scheduler.yield` where there is one, a zero timeout elsewhere (WebKit of Tauri). */
export function yieldToEventLoop(): Promise<void> {
  const scheduler = (globalThis as GlobalWithScheduler).scheduler;

  if (typeof scheduler?.yield === 'function') {
    return scheduler.yield();
  }

  return new Promise((resolve) => setTimeout(resolve, 0));
}

/** The file without its entries: `EDGES_HERE` stands where the text of `edges` goes. */
function skeletonOf(doc: ContractsFile): string {
  return unmarkExactNumbers(record(CONTRACTS_FILE_KEYS, { edges: () => EDGES_HERE })(doc, 0));
}

/** A member of `edges` as `emitMembers` writes it at depth 1. */
function edgeMember(entries: Record<string, unknown>, key: string): string {
  return `${INDENT.repeat(2)}${JSON.stringify(key)}: ${unmarkExactNumbers(emitEdgeEntry(entries[key], 2))}`;
}

/** A finished slice is joined into `joined` (a rope), so no one task copies the whole file. */
function withSlice(joined: string, slice: readonly string[]): string {
  return `${joined}${joined === '' ? '' : ',\n'}${slice.join(',\n')}`;
}

function insertEdges(skeleton: string, edgesText: string): string {
  const at = skeleton.indexOf(EDGES_HERE);

  return `${skeleton.slice(0, at)}${edgesText}${skeleton.slice(at + EDGES_HERE.length)}\n`;
}

/**
 * The text of `serializeContracts`, byte for byte, with the main thread given back between the entries of `edges`
 * once a slice has run `sliceMs` (default 8 ms; 3.2.9). The document is immutable, so an edit made while this waits
 * does not reach the text: the writer compares the revision of the part after the write (К-08).
 */
export async function serializeContractsSliced(
  doc: ContractsFile,
  options: Pick<EncodeSlicedOptions, 'sliceMs' | 'yieldToMain'> = {},
): Promise<string> {
  const { sliceMs = DEFAULT_SLICE_MS, yieldToMain = yieldToEventLoop } = options;
  const edges: unknown = doc.edges;

  // not an object of entries: a damaged file kept as it came (`emitContractsByEdge`), nothing to cut into slices
  if (!isKeyedObject(edges)) {
    return serializeContracts(doc);
  }

  const skeleton = skeletonOf(doc);
  const keys = byCodeUnits(definedKeys(edges));
  let text = '{}';

  if (keys.length > 0) {
    let joined = '';
    let slice: string[] = [];
    let sliceStart = performance.now();

    for (const key of keys) {
      slice.push(edgeMember(edges, key));

      if (performance.now() - sliceStart >= sliceMs) {
        joined = withSlice(joined, slice);
        slice = [];
        await yieldToMain();
        sliceStart = performance.now();
      }
    }

    if (slice.length > 0) {
      joined = withSlice(joined, slice);
    }

    text = `{\n${joined}\n${INDENT}}`;
  }

  return insertEdges(skeleton, text);
}
