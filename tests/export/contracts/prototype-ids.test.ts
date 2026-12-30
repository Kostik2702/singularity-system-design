// @vitest-environment node
// SSD-546: ids of queues, edges and contracts that are names of Object.prototype members ('__proto__', 'constructor',
// 'toString') must not merge, lose or mislink the queue message groups of the Markdown export. Expectations come from
// the input of each case (how many messages it declares, their names), not from the renderer. The document is built
// by JSON.parse so that '__proto__' is an OWN key, as in a file read from disk.
// Duplicate ids on ONE edge are a separate matter (SSD-718) and are deliberately not covered here.
import { describe, expect, it } from 'vitest';
import { blankSchema } from '@/model/fixtures';
import { emptyContractsFile } from '@/model/contracts';
import { createContractsMarkdown } from '@/export/contracts';
import { RU_LABELS } from '@/export/contracts/labels.fixture';

type Spec = {
  queues: { id: string; edgeId: string; contractIds: string[]; noEntry?: boolean }[];
};

function render(spec: Spec) {
  const nodes = [
    { id: 'svc', type: 'service', name: 'Svc' },
    ...spec.queues.map((queue) => ({ id: queue.id, type: 'queue', name: `Queue ${queue.id}` })),
  ];
  const edges = spec.queues.map((queue) => ({
    id: queue.edgeId,
    type: 'async',
    from: { node: 'svc' },
    to: { node: queue.id },
  }));
  const names: string[] = [];
  const entries = spec.queues
    .filter((queue) => queue.noEntry !== true)
    .map((queue, queueIndex) => {
      const list = queue.contractIds.map((contractId, i) => {
        const name = `Msg${queueIndex}x${i}`; // no '_' : a heading escapes it

        names.push(name);

        return {
          id: contractId,
          form: 'async',
          name,
          channel: 'ch',
          direction: 'forward',
          payload: [],
        };
      });

      return `${JSON.stringify(queue.edgeId)}:${JSON.stringify(list)}`;
    });
  const parsed = JSON.parse(`{${entries.join(',')}}`) as Record<string, unknown>;
  const doc = { ...emptyContractsFile('s'), edges: parsed };
  const nameOf = new Map(nodes.map((node) => [node.id, node.name] as const));
  const out = createContractsMarkdown(RU_LABELS)
    .render(blankSchema({ nodes, edges } as never), doc as never, nameOf)
    .map((block) => block.join('\n'))
    .join('\n\n');
  const headings = [...out.matchAll(/<a id="([^"]*)"><\/a>([^\n]*)/g)].map((match) => ({
    anchor: match[1]!,
    text: match[2]!,
  }));
  const links = [...out.matchAll(/\[([^\]]*)\]\(#([^)]*)\)/g)].map((match) => ({
    text: match[1]!,
    anchor: match[2]!,
  }));

  return { names, headings, links };
}

function expectConsistent(spec: Spec, messages: number) {
  const { names, headings, links } = render(spec);

  expect(names).toHaveLength(messages);
  // every declared message is its own heading, none lost or merged
  expect(headings).toHaveLength(messages);

  for (const name of names) {
    expect(headings.filter((heading) => heading.text.includes(name))).toHaveLength(1);
  }

  // anchors unique
  expect(new Set(headings.map((heading) => heading.anchor)).size).toBe(messages);
  // control: the links exist, so the checks below are not vacuous
  expect(links.length).toBeGreaterThanOrEqual(messages);

  // no dangling link; a link leads to the heading of the message it names
  for (const link of links) {
    const target = headings.find((heading) => heading.anchor === link.anchor);

    expect(target, `dangling #${link.anchor}`).toBeDefined();
    const name = names.find((candidate) => link.text.includes(candidate))!;

    expect(name, `link text ${link.text}`).toBeDefined();
    expect(target!.text).toContain(name);
  }
}

describe('SSD-546: prototype-like ids in the contracts export', () => {
  it('queue ids __proto__, constructor, toString: 3 queues, 3 headings, no merge', () => {
    expectConsistent(
      {
        queues: [
          { id: '__proto__', edgeId: 'e0', contractIds: ['m1'] },
          { id: 'constructor', edgeId: 'e1', contractIds: ['m1'] },
          { id: 'toString', edgeId: 'e2', contractIds: ['m1'] },
        ],
      },
      3,
    );
  });

  it('contract ids __proto__, constructor, toString on different edges and queues: 6 messages', () => {
    expectConsistent(
      {
        queues: [
          { id: 'q1', edgeId: 'e0', contractIds: ['__proto__', 'constructor', 'toString'] },
          { id: 'q2', edgeId: 'e1', contractIds: ['__proto__', 'constructor', 'toString'] },
        ],
      },
      6,
    );
  });

  it('edge ids __proto__ and constructor: 4 messages', () => {
    expectConsistent(
      {
        queues: [
          { id: 'q1', edgeId: '__proto__', contractIds: ['a', 'b'] },
          { id: 'q2', edgeId: 'constructor', contractIds: ['a', 'b'] },
        ],
      },
      4,
    );
  });

  it('prototype-like ids everywhere at once: queue, edge and contract id equal', () => {
    expectConsistent(
      {
        queues: [
          { id: '__proto__', edgeId: '__proto__', contractIds: ['__proto__', 'toString'] },
          { id: 'constructor', edgeId: 'constructor', contractIds: ['__proto__', 'constructor'] },
        ],
      },
      4,
    );
  });

  it('edges named constructor / toString with no contracts in the file add no heading', () => {
    expectConsistent(
      {
        queues: [
          { id: 'q1', edgeId: 'constructor', contractIds: [], noEntry: true },
          { id: 'q2', edgeId: 'toString', contractIds: [], noEntry: true },
          { id: 'q3', edgeId: 'e3', contractIds: ['a'] },
        ],
      },
      1,
    );
  });

  it('ids joined through "-" give distinct anchors: queue a-b + contract c vs queue a + contract b-c', () => {
    expectConsistent(
      {
        queues: [
          { id: 'a-b', edgeId: 'e0', contractIds: ['c', 'b-c'] },
          { id: 'a', edgeId: 'e1', contractIds: ['c', 'b-c'] },
        ],
      },
      4,
    );
  });
});
