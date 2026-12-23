// Node.js entrypoint (config loading, filesystem snapshot reading, TypeScript component introspection).

export {
  ConfigLoadError,
  discoverConfigPath,
  findConfigInDirectory,
  loadConfig,
  resolveConfigPath,
} from './config/load.js'

export { GuideLoadError, loadGuides, type LoadedGuides } from './guides/load.js'
export {
  applyBaseline,
  BaselineError,
  baselineKeyFile,
  findingBaselineKey,
  pruneBaseline,
  readBaseline,
  writeBaseline,
  type BaselineFile,
} from './patterns/baseline.js'
export {
  extractCompositionFromFiles,
  extractCompositionTreeFromTsx,
  isBarrelModuleSource,
  isLazyNonJsxModule,
  scanStaticImportSpecifiers,
  type ExtractCompositionTreeOptions,
  type ExtractionDiagnostics,
  type ExtractionResult,
} from './patterns/extract-tsx.js'
export {
  loadImportEdgeCache,
  type FileImportScan,
  type ImportEdgeCache,
} from './patterns/import-edge-cache.js'
export { PatternLoadError, loadPatterns, type LoadedPatterns } from './patterns/load.js'
export { type DsComponentImport, type DsImportRoot } from './patterns/resolve-imports.js'
export { type IntrospectionWarning } from './introspection/analysis.js'
export { introspect, watchableFiles, type IntrospectionResult } from './introspection/index.js'
export { createIntrospectionProgram, resolveInputs } from './introspection/program.js'

export {
  loadIntrospection,
  loadProject,
  loadProjectGuides,
  loadProjectPatterns,
  type Components,
  type Project,
} from './project.js'
export { isSnapshotFilePath, readSnapshot } from './snapshot/read.js'
