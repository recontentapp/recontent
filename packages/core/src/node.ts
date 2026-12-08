// Node.js entrypoint (config loading, filesystem snapshot reading, TypeScript component introspection).

export {
  ConfigLoadError,
  discoverConfigPath,
  findConfigInDirectory,
  loadConfig,
  resolveConfigPath,
} from './config/load.js'

export { GuideLoadError, loadGuides, type LoadedGuides } from './guides/load.js'
export { type IntrospectionWarning } from './introspection/analysis.js'
export { introspect, watchableFiles, type IntrospectionResult } from './introspection/index.js'
export { createIntrospectionProgram, resolveInputs } from './introspection/program.js'

export {
  loadIntrospection,
  loadProject,
  loadProjectGuides,
  type Components,
  type Project,
} from './project.js'
export { isSnapshotFilePath, readSnapshot } from './snapshot/read.js'
