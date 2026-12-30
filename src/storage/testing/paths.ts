export function isContractsPath(path: string) {
  return path.endsWith('.contracts.json');
}

export function isManifestPath(path: string) {
  return path.endsWith('/project.json');
}
