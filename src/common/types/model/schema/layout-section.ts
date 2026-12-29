/** One section of the layout and the ids of the elements that the schema has for it. */
export interface LayoutSection<Value> {
  name: 'nodes' | 'edges';
  entries: Record<string, Value>;
  known: ReadonlySet<string>;
}
