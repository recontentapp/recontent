import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'

import type typescript from 'typescript'

export let ts!: typeof typescript

let cachedTsVersion: string | undefined

export function loadTs(): typeof typescript {
  if (!ts) {
    const require = createRequire(import.meta.url)
    ts = require('typescript') as typeof typescript
  }

  return ts
}

export function getTsVersion(): string {
  if (!cachedTsVersion) {
    const require = createRequire(import.meta.url)
    cachedTsVersion = (require('typescript/package.json') as { version: string }).version
  }

  return cachedTsVersion
}

/** Searches upward from `startDir` for a regular file named `fileName`. */
export function findFileUpward(startDir: string, fileName: string): string | undefined {
  let current = path.resolve(startDir)

  while (true) {
    const candidate = path.join(current, fileName)

    if (fs.statSync(candidate, { throwIfNoEntry: false })?.isFile()) {
      return candidate
    }

    const parent = path.dirname(current)

    if (parent === current) {
      return undefined
    }

    current = parent
  }
}

/** Strips JSONC comments and trailing commas while preserving string literals (including `"@/*"`). */
function stripJsonc(input: string): string {
  let out = ''
  let i = 0
  const len = input.length

  while (i < len) {
    const ch = input[i]

    if (ch === '"') {
      out += ch
      i++

      while (i < len) {
        const c = input[i]
        out += c
        i++

        if (c === '\\' && i < len) {
          out += input[i]
          i++
        } else if (c === '"') {
          break
        }
      }

      continue
    }

    if (ch === '/' && input[i + 1] === '/') {
      i += 2

      while (i < len && input[i] !== '\n') {
        i++
      }

      continue
    }

    if (ch === '/' && input[i + 1] === '*') {
      i += 2

      while (i < len && !(input[i] === '*' && input[i + 1] === '/')) {
        i++
      }

      i += 2
      continue
    }

    out += ch
    i++
  }

  // Second pass: remove trailing commas before `}` or `]` outside strings.
  let cleaned = ''
  i = 0
  const outLen = out.length

  while (i < outLen) {
    const ch = out[i]

    if (ch === '"') {
      cleaned += ch
      i++

      while (i < outLen) {
        const c = out[i]
        cleaned += c
        i++

        if (c === '\\' && i < outLen) {
          cleaned += out[i]
          i++
        } else if (c === '"') {
          break
        }
      }

      continue
    }

    if (ch === ',') {
      let j = i + 1

      while (j < outLen && /\s/.test(out[j])) {
        j++
      }

      if (out[j] === '}' || out[j] === ']') {
        i++
        continue
      }
    }

    cleaned += ch
    i++
  }

  return cleaned
}

export type SimpleTsconfigResult =
  | { kind: 'ok'; baseUrl?: string; paths?: Record<string, string[]> }
  | { kind: 'complex' }
  | { kind: 'invalid' }

/**
 * Fast-path reader for `tsconfig.json` / `jsconfig.json` that avoids loading the
 * `typescript` compiler when the config has no `extends` or `${configDir}` placeholders.
 * Returns `{ kind: 'complex' }` whenever TypeScript's full config parser should take over.
 */
export function parseSimpleTsconfigJson(filePath: string): SimpleTsconfigResult {
  let raw: string

  try {
    raw = fs.readFileSync(filePath, 'utf8')
  } catch {
    return { kind: 'invalid' }
  }

  if (raw.includes('${configDir}')) {
    return { kind: 'complex' }
  }

  let parsed: unknown

  try {
    parsed = JSON.parse(stripJsonc(raw))
  } catch {
    return { kind: 'complex' }
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { kind: 'invalid' }
  }

  const obj = parsed as Record<string, unknown>

  if (obj.extends !== undefined) {
    return { kind: 'complex' }
  }

  const compilerOptions = obj.compilerOptions

  if (!compilerOptions || typeof compilerOptions !== 'object' || Array.isArray(compilerOptions)) {
    return { kind: 'ok' }
  }

  const opts = compilerOptions as Record<string, unknown>
  const baseUrl = typeof opts.baseUrl === 'string' && opts.baseUrl !== '' ? opts.baseUrl : undefined
  const rawPaths =
    opts.paths && typeof opts.paths === 'object' && !Array.isArray(opts.paths)
      ? (opts.paths as Record<string, unknown>)
      : undefined

  let paths: Record<string, string[]> | undefined

  if (rawPaths) {
    paths = {}

    for (const [key, value] of Object.entries(rawPaths)) {
      if (Array.isArray(value)) {
        paths[key] = value.filter((item): item is string => typeof item === 'string')
      }
    }
  }

  return {
    kind: 'ok',
    ...(baseUrl !== undefined ? { baseUrl } : {}),
    ...(paths !== undefined ? { paths } : {}),
  }
}
