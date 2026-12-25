import { parseSync as nativeParseSync } from 'oxc-parser'

import { type CompositionNode } from '../spec/model.js'
import {
  type ExtractCompositionBaseOptions,
  type ExtractionDiagnostics,
  type ExtractionResult,
  extractCompositionFromFilesWithPlatform,
} from './extract-tsx.js'
import { type OxcParseSync } from './parser-types.js'
import { createNodeImportResolverPlatform } from './resolve-imports-node.js'
import {
  type FileImportScan,
  scanFileImports as scanFileImportsWithParser,
} from './scan-imports.js'

export type { ExtractionDiagnostics, ExtractionResult }

export type ExtractCompositionTreeOptions = ExtractCompositionBaseOptions & {
  /** Optional project root directory for `tsconfig.json` `paths` / `baseUrl` resolution. */
  cwd?: string
  /** Optional parser override (defaults to native `oxc-parser`'s `parseSync`). */
  parseSync?: OxcParseSync
}

export function extractCompositionFromFiles(
  options: ExtractCompositionTreeOptions,
): ExtractionResult {
  const { cwd, parseSync = nativeParseSync, ...rest } = options

  return extractCompositionFromFilesWithPlatform(
    { ...rest, parseSync },
    createNodeImportResolverPlatform(cwd),
  )
}

/**
 * Extracts a `CompositionNode[]` tree from TSX/JSX/CSS/CSS.TS source files using `oxc-parser`.
 */
export function extractCompositionTreeFromTsx(
  options: ExtractCompositionTreeOptions,
): CompositionNode[] {
  return extractCompositionFromFiles(options).tree
}

export function scanFileImports(filePath: string, code: string): FileImportScan {
  return scanFileImportsWithParser(filePath, code, nativeParseSync)
}

export function isBarrelModuleSource(code: string): boolean {
  return scanFileImports('__barrel__.ts', code).isBarrel
}
