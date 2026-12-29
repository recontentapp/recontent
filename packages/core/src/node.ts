// Node.js entrypoint (config loading, filesystem snapshot reading, TypeScript component introspection).

export {
  ConfigLoadError,
  DISCOVERABLE_CONFIG_NAMES,
  discoverConfigPath,
  expandHome,
  findConfigInDirectory,
  getTsconfigAliases,
  loadConfig,
  resolveConfigPath,
} from './config/load.js'

export { GuideLoadError, loadGuides, type LoadedGuides } from './guides/load.js'
export {
  applyBaseline,
  BaselineError,
  baselineKeyFile,
  baselineKeyOffenderFiles,
  baselineKeyRule,
  findingBaselineKey,
  pruneBaseline,
  readBaseline,
  writeBaseline,
  type BaselineFile,
} from './patterns/baseline.js'
export {
  collectRuntimeModuleSpecifiers,
  extractCompositionFromFiles,
  isBarrelModuleSource,
  type ExtractCompositionTreeOptions,
  type ExtractionDiagnostics,
  type ExtractionResult,
} from './patterns/extract/extract-node.js'
export { isLazyNonJsxModule } from './patterns/extract/scan-imports.js'
export {
  loadImportEdgeCache,
  type FileImportScan,
  type ImportEdgeCache,
} from './patterns/extract/import-edge-cache.js'
export { type DsComponentImport, type DsImportRoot } from './patterns/extract/resolve-imports.js'
export { type IntrospectionWarning } from './introspection/analysis.js'
export { introspect, watchableFiles, type IntrospectionResult } from './introspection/index.js'

export {
  loadIntrospection,
  loadProject,
  loadProjectGuides,
  resolveExtendedProject,
  resolveProjectPatterns,
  type Components,
  type Project,
  type ResolvedExtendedSnapshot,
} from './project.js'
export { isSnapshotFilePath, readSnapshot } from './snapshot/read.js'
