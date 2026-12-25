import fs from 'node:fs'
import path from 'node:path'

import { getTsconfigAliases } from '@recontentapp/core/node'
import ts from 'typescript'

function isRelativeSpecifier(specifier: string): boolean {
  return (
    specifier === '.' ||
    specifier === '..' ||
    specifier.startsWith('./') ||
    specifier.startsWith('../')
  )
}

function collectFromNode(node: ts.Node, specifiers: Set<string>): void {
  if (ts.isImportDeclaration(node)) {
    if (node.importClause?.isTypeOnly) {
      return
    }

    if (
      !node.importClause?.name &&
      node.importClause?.namedBindings &&
      ts.isNamedImports(node.importClause.namedBindings) &&
      node.importClause.namedBindings.elements.length > 0 &&
      node.importClause.namedBindings.elements.every((element) => element.isTypeOnly)
    ) {
      return
    }

    if (ts.isStringLiteral(node.moduleSpecifier)) {
      specifiers.add(node.moduleSpecifier.text)
    }

    return
  }

  if (ts.isExportDeclaration(node)) {
    if (node.isTypeOnly) {
      return
    }

    if (
      node.exportClause &&
      ts.isNamedExports(node.exportClause) &&
      node.exportClause.elements.length > 0 &&
      node.exportClause.elements.every((element) => element.isTypeOnly)
    ) {
      return
    }

    if (node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      specifiers.add(node.moduleSpecifier.text)
    }

    return
  }

  if (ts.isImportEqualsDeclaration(node)) {
    if (
      ts.isExternalModuleReference(node.moduleReference) &&
      ts.isStringLiteral(node.moduleReference.expression)
    ) {
      specifiers.add(node.moduleReference.expression.text)
    }

    return
  }

  if (ts.isCallExpression(node)) {
    const isDynamicImport = node.expression.kind === ts.SyntaxKind.ImportKeyword
    const isRequire = ts.isIdentifier(node.expression) && node.expression.text === 'require'

    if (
      (isDynamicImport || isRequire) &&
      node.arguments.length > 0 &&
      ts.isStringLiteral(node.arguments[0])
    ) {
      specifiers.add(node.arguments[0].text)
    }
  }

  ts.forEachChild(node, (child) => collectFromNode(child, specifiers))
}

function collectAllSpecifiers(source: string, fileName: string): string[] {
  const sourceFile = ts.createSourceFile(fileName, source, ts.ScriptTarget.ESNext, true)
  const specifiers = new Set<string>()
  ts.forEachChild(sourceFile, (node) => collectFromNode(node, specifiers))

  return Array.from(specifiers)
}

const RESOLVABLE_EXTENSIONS = [
  '.ts',
  '.tsx',
  '.mts',
  '.cts',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.json',
]
const JS_TO_TS_EXTENSION: Record<string, string[]> = {
  '.js': ['.ts', '.tsx'],
  '.jsx': ['.tsx', '.ts'],
  '.mjs': ['.mts'],
  '.cjs': ['.cts'],
}

function resolveFileFromBase(base: string): string | undefined {
  const ext = path.extname(base)
  const remapped =
    JS_TO_TS_EXTENSION[ext]?.map((tsExt) => `${base.slice(0, -ext.length)}${tsExt}`) ?? []
  const candidates = [base, ...remapped, ...RESOLVABLE_EXTENSIONS.map((e) => `${base}${e}`)]

  for (const candidate of candidates) {
    if (fs.statSync(candidate, { throwIfNoEntry: false })?.isFile()) {
      return candidate
    }
  }

  for (const e of RESOLVABLE_EXTENSIONS) {
    const indexCandidate = path.join(base, `index${e}`)

    if (fs.statSync(indexCandidate, { throwIfNoEntry: false })?.isFile()) {
      return indexCandidate
    }
  }

  return undefined
}

function resolveRelativeFile(fromFile: string, specifier: string): string | undefined {
  return resolveFileFromBase(path.resolve(path.dirname(fromFile), specifier))
}

function resolveAliasedFile(
  specifier: string,
  aliasEntries: readonly [string, string][],
): string | undefined {
  for (const [prefix, target] of aliasEntries) {
    if (specifier === prefix) {
      return resolveFileFromBase(target)
    }

    if (specifier.startsWith(`${prefix}/`)) {
      const rest = specifier.slice(prefix.length + 1)

      return resolveFileFromBase(path.join(target, rest))
    }
  }

  return undefined
}

/**
 * Recursively resolves relative and tsconfig-aliased import/require/export specifiers
 * starting from `entry`, returning the full set of local files reachable from it
 * (including `entry` itself). Used to watch every file a config depends on,
 * not just the config file — a config that splits tokens across files
 * (`./tokens/colors.ts`, a shared preset, ...) is the normal shape of a real
 * design system.
 */
export function collectLocalImports(entry: string): Set<string> {
  const resolvedEntry = path.resolve(entry)
  const aliasEntries = Object.entries(getTsconfigAliases(path.dirname(resolvedEntry))).toSorted(
    ([a], [b]) => b.length - a.length,
  )
  const visited = new Set<string>()
  const queue = [resolvedEntry]

  while (queue.length > 0) {
    const current = queue.pop()!

    if (visited.has(current)) {
      continue
    }

    if (!fs.existsSync(current)) {
      continue
    }

    visited.add(current)

    if (/\.json$/i.test(current)) {
      continue
    }

    let source: string

    try {
      source = fs.readFileSync(current, 'utf8')
    } catch {
      continue
    }

    const specifiers = collectAllSpecifiers(source, current)

    for (const specifier of specifiers) {
      const resolved = isRelativeSpecifier(specifier)
        ? resolveRelativeFile(current, specifier)
        : aliasEntries.length > 0
          ? resolveAliasedFile(specifier, aliasEntries)
          : undefined

      if (resolved && !visited.has(resolved)) {
        queue.push(resolved)
      }
    }
  }

  return visited
}
