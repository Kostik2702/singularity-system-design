// The files of the seeds before the project is opened: every edge counts one contract with a responsibility.
import { contractsFileOf } from '@/storage/projects';
import { contractsOf, schemaOf, toJsonText } from '@tests/storage/stale-project/support';
import type { Seed, World } from '@tests/storage/stale-project/support';

export async function putSeeds(world: World, seeds: Seed[]) {
  for (const seed of seeds) {
    const schema = schemaOf(seed.id, seed.name) as unknown as { edges: object[] };

    schema.edges = schema.edges.map((edge) => ({ ...edge, contractCount: 1 }));
    await world.put(seed.file, toJsonText(schema));
    const contracts = contractsOf(seed.id) as unknown as { edges: Record<string, object[]> };

    contracts.edges.e_1 = contracts.edges.e_1!.map((contract) => ({
      ...contract,
      responsibility: { from: 'A' },
    }));
    await world.put(contractsFileOf(seed.file), toJsonText(contracts));
  }
}
