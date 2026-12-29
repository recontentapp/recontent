import { parseSync as nativeParseSync, rawTransferSupported } from 'oxc-parser'

import { type CompositionNode } from '../spec/model.js'
import { type AstNode, langForFile, walkAstChildren } from './ast-helpers.js'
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

let rawTransferState: 'uninitialized' | 'enabled' | 'disabled' = 'uninitialized'

const defaultParseSync: OxcParseSync = (filename, sourceText, options) => {
  if (rawTransferState === 'enabled') {
    return nativeParseSync(filename, sourceText, { ...options, rawTransfer: true })
  }

  if (rawTransferState === 'disabled') {
    return nativeParseSync(filename, sourceText, options)
  }

  if (rawTransferSupported()) {
    try {
      const result = nativeParseSync(filename, sourceText, { ...options, rawTransfer: true })
      rawTransferState = 'enabled'

      return result
    } catch {
      rawTransferState = 'disabled'
    }
  } else {
    rawTransferState = 'disabled'
  }

  return nativeParseSync(filename, sourceText, options)
}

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
  const { cwd, parseSync = defaultParseSync, ...rest } = options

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
  return scanFileImportsWithParser(filePath, code, defaultParseSync)
}

export function isBarrelModuleSource(code: string): boolean {
  return scanFileImports('__barrel__.ts', code).isBarrel
}

/**
 * Extracts all runtime module specifiers referenced by static imports/exports
 * (excluding type-only declarations), `import x = require(...)`, dynamic `import(...)`,
 * and `require(...)` calls using `oxc-parser`.
 */
export function collectRuntimeModuleSpecifiers(fileName: string, source: string): string[] {
  const parsed = defaultParseSync(fileName, source, {
    lang: langForFile(fileName),
  })
  const specifiers = new Set<string>()

  function visit(node: AstNode): void {
    const type = node.type

    if (type === 'ImportDeclaration') {
      if (node.importKind === 'type') {
        return
      }

      const specs = node.specifiers as AstNode[] | undefined

      if (
        specs &&
        specs.length > 0 &&
        specs.every((s) => s.type === 'ImportSpecifier' && s.importKind === 'type')
      ) {
        return
      }

      if (typeof node.source?.value === 'string') {
        specifiers.add(node.source.value)
      }

      return
    }

    if (type === 'ExportNamedDeclaration') {
      if (node.exportKind === 'type') {
        return
      }

      const specs = node.specifiers as AstNode[] | undefined

      if (specs && specs.length > 0 && specs.every((s) => s.exportKind === 'type')) {
        return
      }

      if (typeof node.source?.value === 'string') {
        specifiers.add(node.source.value)
      }

      if (node.declaration) {
        visit(node.declaration)
      }

      return
    }

    if (type === 'ExportAllDeclaration') {
      if (node.exportKind !== 'type' && typeof node.source?.value === 'string') {
        specifiers.add(node.source.value)
      }

      return
    }

    if (type === 'TSImportEqualsDeclaration') {
      if (
        node.importKind !== 'type' &&
        node.moduleReference?.type === 'TSExternalModuleReference' &&
        node.moduleReference.expression?.type === 'Literal' &&
        typeof node.moduleReference.expression.value === 'string'
      ) {
        specifiers.add(node.moduleReference.expression.value)
      }

      return
    }

    if (type === 'ImportExpression') {
      if (node.source?.type === 'Literal' && typeof node.source.value === 'string') {
        specifiers.add(node.source.value)
      }
    } else if (type === 'CallExpression') {
      const callee = node.callee
      const firstArg = node.arguments?.[0]

      if (
        callee?.type === 'Identifier' &&
        callee.name === 'require' &&
        firstArg?.type === 'Literal' &&
        typeof firstArg.value === 'string'
      ) {
        specifiers.add(firstArg.value)
      }
    }

    walkAstChildren(node, visit)
  }

  const program = parsed.program as AstNode | undefined

  if (program) {
    visit(program)
  }

  // `oxc-parser` leaves `program.body` empty on syntax errors (e.g. mid-edit config files),
  // but still populates `parsed.module`. Fall back to it so watch graphs keep existing edges.
  if (parsed.errors.length > 0 && !((program?.body as unknown[] | undefined)?.length ?? 0)) {
    for (const imp of parsed.module.staticImports) {
      if (imp.entries.length > 0 && imp.entries.every((e) => e.isType)) {
        continue
      }

      specifiers.add(imp.moduleRequest.value)
    }

    for (const exp of parsed.module.staticExports) {
      for (const entry of exp.entries) {
        if (!entry.isType && entry.moduleRequest?.value) {
          specifiers.add(entry.moduleRequest.value)
        }
      }
    }

    for (const dyn of parsed.module.dynamicImports ?? []) {
      const raw = source.slice(dyn.moduleRequest.start, dyn.moduleRequest.end).trim()

      if (raw.length >= 2 && (raw[0] === "'" || raw[0] === '"') && raw.at(-1) === raw[0]) {
        specifiers.add(raw.slice(1, -1))
      }
    }

    if (source.includes('require')) {
      for (const match of source.matchAll(/\brequire\s*\(\s*(['"])([^'"\n\r]+)\1\s*\)/g)) {
        specifiers.add(match[2])
      }
    }
  }

  return Array.from(specifiers)
}
