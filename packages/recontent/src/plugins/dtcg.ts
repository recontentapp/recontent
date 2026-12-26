import {
  entryToDtcgNode,
  setNested,
  themedEntry,
  compositeMembers,
  isCompositeType,
  CompositeTokenType,
  pathKey,
  TokenMetadata,
  ThemeOverride,
  TokenGroups,
  TokenRegistry,
  DimensionValue,
  StrokeStyleValue,
  TokenType,
  TokenTypeMap,
  GeneratorContext,
  OutputFile,
  PluginContext,
  PluginDiagnostic,
  RecontentPlugin,
} from '@recontentapp/core'

import { outputPlugin } from './factory.js'

export type DtcgOutput = Record<string, unknown>

function isConfig(input: TokenRegistry | GeneratorContext): input is GeneratorContext {
  return 'registry' in input
}

function applyGroupMetadata(
  output: DtcgOutput,
  registry: TokenRegistry,
  groups: TokenGroups | undefined,
): void {
  const seen = new Set<string>()
  const sources: (TokenMetadata & { path: string[]; layer: string })[] = []

  for (const entry of registry.values()) {
    if (entry.scale) {
      sources.push(entry.scale)
    }
  }

  sources.push(...(groups?.values() ?? []))

  for (const source of sources) {
    const key = `${source.layer}:${pathKey(source.path)}`

    if (seen.has(key)) {
      continue
    }

    seen.add(key)

    let group: unknown = output

    for (const segment of source.path) {
      group = (group as Record<string, unknown> | undefined)?.[segment]
    }

    if (typeof group !== 'object' || group === null) {
      continue
    }

    const node = group as Record<string, unknown>

    if (source.$description !== undefined) {
      node.$description = source.$description
    }

    if (source.$deprecated !== undefined) {
      node.$deprecated = source.$deprecated
    }

    if (source.$extensions !== undefined) {
      node.$extensions = source.$extensions
    }
  }
}

function isTokenNode(node: unknown): node is Record<string, unknown> {
  return typeof node === 'object' && node !== null && '$value' in node
}

function hoistNode(node: Record<string, unknown>): {
  type: string | null | undefined
  count: number
} {
  let singleType: string | null | undefined
  let count = 0

  for (const key in node) {
    if (key.charCodeAt(0) === 36) {
      continue
    }

    const child = node[key]

    if (isTokenNode(child)) {
      const childType = child.$type as string

      if (singleType === undefined) {
        singleType = childType
      } else if (singleType !== childType) {
        singleType = null
      }

      count += 1
      continue
    }

    if (typeof child === 'object' && child !== null) {
      const result = hoistNode(child as Record<string, unknown>)
      count += result.count

      if (result.type === null) {
        singleType = null
      } else if (result.type !== undefined) {
        if (singleType === undefined) {
          singleType = result.type
        } else if (singleType !== result.type) {
          singleType = null
        }
      }
    }
  }

  if (typeof singleType === 'string' && count >= 2) {
    node.$type = singleType

    for (const key in node) {
      if (key.charCodeAt(0) === 36) {
        continue
      }

      const child = node[key]

      if (
        typeof child === 'object' &&
        child !== null &&
        (child as Record<string, unknown>).$type === singleType
      ) {
        delete (child as Record<string, unknown>).$type
      }
    }
  }

  return { type: singleType, count }
}

function hoistGroupTypes(output: DtcgOutput): DtcgOutput {
  hoistNode(output)

  return output
}

export function generateDtcg(input: TokenRegistry | GeneratorContext): DtcgOutput {
  const registry = isConfig(input) ? input.registry : input
  const output: DtcgOutput = {}

  for (const entry of registry.values()) {
    setNested(output, entry.path, entryToDtcgNode(entry))
  }

  applyGroupMetadata(output, registry, isConfig(input) ? input.groups : undefined)

  return hoistGroupTypes(output)
}

export function generateDtcgDelta(registry: TokenRegistry, override: ThemeOverride): DtcgOutput {
  for (const key of override.keys()) {
    if (!registry.has(key)) {
      throw new Error(`Theme override references an unknown token path: ${key}`)
    }
  }

  const output: DtcgOutput = {}

  for (const [key, entry] of registry) {
    if (!override.has(key)) {
      continue
    }

    const resolved = themedEntry(entry, override)
    const deltaEntry = {
      path: resolved.path,
      $type: resolved.$type,
      $value: resolved.$value,
      layer: resolved.layer,
      ...(resolved.alias ? { alias: resolved.alias } : {}),
    }
    setNested(output, deltaEntry.path, entryToDtcgNode(deltaEntry))
  }

  return hoistGroupTypes(output)
}

export function generateDtcgResolver(ctx: GeneratorContext): DtcgOutput {
  const multiAxis = ctx.themes.length > 1
  const modifiers: Record<string, unknown> = {}

  for (const axis of ctx.themes) {
    const contexts: Record<string, unknown[]> = {
      [axis.default]: [],
    }

    for (const contextName of Object.keys(axis.contexts)) {
      const stem = multiAxis ? `${axis.name}-${contextName}` : contextName
      contexts[contextName] = [{ $ref: `./themes/${stem}.tokens.json` }]
    }

    modifiers[axis.name] = {
      ...(axis.description !== undefined ? { description: axis.description } : {}),
      default: axis.default,
      contexts,
    }
  }

  return {
    $schema: 'https://www.designtokens.org/schemas/2025.10/resolver.json',
    version: '2025.10',
    sets: {
      base: { sources: [{ $ref: './tokens.tokens.json' }] },
    },
    modifiers,
    resolutionOrder: [
      { $ref: '#/sets/base' },
      ...ctx.themes.map((axis) => ({ $ref: `#/modifiers/${axis.name}` })),
    ],
  }
}

export type DtcgPluginOptions = {
  outDir: string
}

export function generateDtcgFiles(
  ctx: GeneratorContext,
  _options: DtcgPluginOptions = { outDir: '' },
): OutputFile[] {
  const files: OutputFile[] = [
    {
      filename: 'tokens.tokens.json',
      content: `${JSON.stringify(generateDtcg(ctx), null, 2)}\n`,
    },
  ]

  if (ctx.themes.length === 0) {
    return files
  }

  const fileErrors = themeFileDiagnostics(ctx)

  if (fileErrors.length > 0) {
    throw new Error(fileErrors[0].message)
  }

  files.push({
    filename: 'tokens.resolver.json',
    content: `${JSON.stringify(generateDtcgResolver(ctx), null, 2)}\n`,
  })

  const multiAxis = ctx.themes.length > 1

  for (const axis of ctx.themes) {
    for (const [contextName, override] of Object.entries(axis.contexts)) {
      const stem = multiAxis ? `${axis.name}-${contextName}` : contextName
      files.push({
        filename: `themes/${stem}.tokens.json`,
        content: `${JSON.stringify(generateDtcgDelta(ctx.registry, override), null, 2)}\n`,
      })
    }
  }

  return files
}

/** Where a literal value (not an alias) is a dimension in `em`: the value itself, or the members of a composite. */
function emDimensionLocations(type: TokenType, value: unknown): string[] {
  function isEm(candidate: unknown) {
    return (candidate as DimensionValue).unit === 'em'
  }

  if (type === 'dimension') {
    return isEm(value) ? [''] : []
  }

  if (type === 'strokeStyle') {
    const stroke = value as StrokeStyleValue

    return 'dashArray' in stroke &&
      stroke.dashArray.some((member) => !member.alias && isEm(member.$value))
      ? ['dashArray']
      : []
  }

  if (!isCompositeType(type)) {
    return []
  }

  return compositeMembers(type, value as TokenTypeMap[CompositeTokenType])
    .filter(({ type: memberType, member }) => memberType === 'dimension' && !member.alias)
    .filter(({ member }) => isEm(member.$value))
    .map(({ key }) => key)
}

/** DTCG has no `em`, so those dimensions are exported as `rem` with the same value, which is relative to something else. */
function emDimensionWarnings(ctx: PluginContext): PluginDiagnostic[] {
  const diagnostics: PluginDiagnostic[] = []

  function checkSource(
    path: string[],
    key: string,
    type: TokenType,
    value: unknown,
    where: string,
  ) {
    const locations = emDimensionLocations(type, value)

    for (let i = 0; i < locations.length; i++) {
      const location = locations[i]
      diagnostics.push({
        severity: 'warning',
        path,
        message: `"${key}${location && `.${location}`}"${where} is in "em", which DTCG does not support: it is exported as "rem" with the same value. Use "rem" or "px" instead.`,
      })
    }
  }

  for (const [key, entry] of ctx.registry) {
    if (!entry.alias) {
      checkSource(entry.path, key, entry.$type, entry.$value, '')
    }
  }

  const multiAxis = ctx.themes.length > 1

  for (const axis of ctx.themes) {
    for (const [contextName, override] of Object.entries(axis.contexts)) {
      const where = ` in theme "${multiAxis ? `${axis.name}=${contextName}` : contextName}"`

      for (const [key, themed] of override) {
        if (themed.alias) {
          continue
        }

        const entry = ctx.registry.get(key)

        if (entry) {
          checkSource(entry.path, key, entry.$type, themed.$value, where)
        }
      }
    }
  }

  return diagnostics
}

function themeFileDiagnostics(ctx: Pick<GeneratorContext, 'themes'>): PluginDiagnostic[] {
  const diagnostics: PluginDiagnostic[] = []
  const multiAxis = ctx.themes.length > 1
  const seen = new Map<string, { stem: string; label: string }>()

  for (const axis of ctx.themes) {
    for (const contextName of Object.keys(axis.contexts)) {
      const stem = multiAxis ? `${axis.name}-${contextName}` : contextName
      const label = multiAxis ? `${axis.name}=${contextName}` : contextName
      const lower = stem.toLowerCase()
      const previous = seen.get(lower)

      if (previous) {
        diagnostics.push({
          severity: 'error',
          message:
            previous.stem === stem
              ? `Themes "${previous.label}" and "${label}" both write themes/${stem}.tokens.json; rename an axis or context.`
              : `Themes "${previous.label}" and "${label}" differ only by case (themes/${previous.stem}.tokens.json vs themes/${stem}.tokens.json) and would collide on case-insensitive filesystems; rename one.`,
        })
      } else {
        seen.set(lower, { stem, label })
      }
    }
  }

  return diagnostics
}

export function dtcg(options: DtcgPluginOptions): RecontentPlugin {
  return outputPlugin({
    name: 'recontent:dtcg',
    outDir: options.outDir,
    dependsOn: ['tokens'],
    validate: (ctx) => [...themeFileDiagnostics(ctx), ...emDimensionWarnings(ctx)],
    generate: (ctx) => generateDtcgFiles(ctx, options),
  })
}
