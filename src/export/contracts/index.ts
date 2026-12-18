// Heavy entry point of the contracts export: the renderer of the section «Контракты» and the queue subsections.
// The markdown module takes only its types; the feature loads this module with `import()` at export time.
export type { ContractsMarkdownLabels } from './labels';
export { createContractsMarkdown, type ContractsMarkdownRenderer } from './render';
