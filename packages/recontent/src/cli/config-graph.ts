import fs from 'node:fs'
import path from 'node:path'

import { collectRuntimeModuleSpecifiers, getTsconfigAliases } from '@recontentapp/core/node'

function isRelativeSpecifier(specifier: string): boolean {
  return (
    specifier === '.' ||
    specifier === '..' ||
    specifier.startsWith('./') ||
    specifier.startsWith('../')
  )
}

function collectAllSpecifiers(source: string, fileName: string): string[] {
  return collectRuntimeModuleSpecifiers(fileName, source)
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
