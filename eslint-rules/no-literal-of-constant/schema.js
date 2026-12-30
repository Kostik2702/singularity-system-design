// Numbers are let in because a map of constants may hold them; the rule itself looks at the strings only
const CONSTANT_MAP = {
  type: 'object',
  additionalProperties: { type: ['string', 'number'] },
};

export const SCHEMA = [
  {
    type: 'object',
    additionalProperties: false,
    required: ['maps'],
    properties: {
      /** The global maps: the name of the export, the absolute path of its file and its entries. */
      maps: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['name', 'file', 'entries'],
          properties: { name: { type: 'string' }, file: { type: 'string' }, entries: CONSTANT_MAP },
        },
      },
      /** The places where the compiler only knows `string`, by the map whose values are written there. */
      places: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['map'],
          properties: {
            map: { type: 'string' },
            firstArgumentOf: { type: 'array', items: { type: 'string' } },
            comparedWithProperty: { type: 'array', items: { type: 'string' } },
            comparedWithVariable: { type: 'array', items: { type: 'string' } },
            valueOfProperty: { type: 'array', items: { type: 'string' } },
          },
        },
      },
      /**
       * The layers that do not take every file: a file matching `from` takes the maps of the files matching
       * one of `to`. Without it every map is seen from everywhere.
       */
      layers: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['from', 'to'],
          properties: {
            from: { type: 'string' },
            to: { type: 'array', items: { type: 'string' } },
          },
        },
      },
      /** For moving a tree once: the files of each map, to choose between equal candidates. */
      prefer: {
        type: 'object',
        additionalProperties: { type: 'array', items: { type: 'string' } },
      },
      /** For moving a tree once: the words that no type and no place tells, named by hand. */
      byHand: {
        type: 'array',
        items: {
          type: 'object',
          required: ['file', 'line', 'map', 'values'],
          properties: {
            file: { type: 'string' },
            line: { type: 'string' },
            map: { type: 'string' },
            values: { type: 'array', items: { type: 'string' } },
          },
        },
      },
      /** The file of the `ValueOf` type, absolute. */
      valueOf: { type: 'string' },
    },
  },
];
