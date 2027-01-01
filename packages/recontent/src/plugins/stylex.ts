import {
  serializeCompositeCss,
  serializeValueCss,
  MemberResolver,
  CircularAliasError,
  getEntry,
  resolveEntryValue,
  themeCombinations,
  compositeMembers,
  expandedMembers,
  isCompositeType,
  isExpandedComposite,
  pathKey,
  ThemeAxis,
  ThemeOverride,
  TokenEntry,
  TokenTypeMap,
  GeneratorContext,
  OutputFile,
  PluginAnnotation,
  PluginAnnotationContext,
  PluginDiagnostic,
  RecontentPlugin,
  TokenUsage,
} from '@recontentapp/core'
/**
 * StyleX cannot reference a var from a different `defineVars` group, so all
 * three token layers live in ONE `defineVars` call with flat, layer-prefixed
 * keys. Aliases are preserved as derived functions
 * (`key: () => \`${vars.target}\``), which StyleX resolves through
 * arbitrarily long chains. `createTheme` overrides, by contrast, only ever
 * compile to CSS when given a *literal* value — a derived-function override
 * value silently produces no CSS rule (verified empirically against
 * @stylexjs/babel-plugin 0.19.0) — so every theme override below is
 * flattened to a literal via `serializeValueCss`/`member.$value`, never
 * re-aliased. That includes overrides that alias another token in the config:
 * they resolve to the target's value. This is safe: CSS custom-property cascade means overriding a
 * single upstream var (e.g. a ref color) already propagates to every token
 * that aliases it, without needing to redeclare the intermediate keys.
 */

import {
  docMetaFrom,
  DocMeta,
  escapeString,
  escapeTemplateLiteral,
  formatDocComment,
  GENERATED_TS_BANNER,
  objectPropertyKey,
  propertyAccess,
  quotedKey,
} from '../ts-source.js'
import { outputPlugin } from './factory.js'
import {
  capitalize,
  entryPath,
  scaleDocComment,
  scaleExportsForConfig,
  ScaleExport,
} from './shared/theme-module.js'
import {
  themeNameDiagnostics,
  validateIdentifierGuards,
  validateThemeNames,
} from './shared/theme-source.js'

function sanitizeSegment(segment: string): string {
  return segment.replaceAll(/[^a-zA-Z0-9]/g, '')
}

function capitalizeSegment(segment: string): string {
  return capitalize(sanitizeSegment(segment))
}

/**
 * Flattens a token path into a single camelCase identifier, since StyleX's
 * `defineVars` rejects nested objects: `["ref", "color", "gray900"]` becomes
 * `refColorGray900`; `["ref", "spacing", "0-5"]` becomes `refSpacing05`.
 */
function flatKey(path: readonly string[]): string {
  const [first, ...rest] = path
  const firstSanitized = sanitizeSegment(first ?? '')
  const firstKey = firstSanitized.charAt(0).toLowerCase() + firstSanitized.slice(1)

  return firstKey + rest.map(capitalizeSegment).join('')
}

/**
 * Maps every token identity to its flattened StyleX key up front.
 *
 * Plain entries are keyed by `pathKey(entry.path)`. Expanded composites
 * (`typography`, `transition`) additionally register one key per
 * `cssProperty`, keyed by `"<pathKey>.<cssProperty>"`, since each member
 * becomes its own flat `defineVars` key.
 *
 * Throws on collision: two distinct token identities flattening to the same
 * JS identifier is a naming conflict that must be fixed at the source, since
 * the generated keys are effectively public API for consumers.
 */
function collectKeyMap(config: GeneratorContext): {
  keys: Map<string, string>
  collisions: PluginDiagnostic[]
} {
  const keys = new Map<string, string>()
  const owners = new Map<string, string>()
  const collisions: PluginDiagnostic[] = []

  function register(id: string, path: readonly string[], entryPathForDiag: string[]): void {
    const key = flatKey(path)
    const owner = owners.get(key)

    if (owner !== undefined && owner !== id) {
      collisions.push({
        severity: 'error',
        path: entryPathForDiag,
        message:
          `StyleX key collision: token paths "${owner}" and "${id}" both flatten to "${key}". ` +
          'Rename one of these tokens to avoid an ambiguous generated key.',
      })

      return
    }

    owners.set(key, id)
    keys.set(id, key)
  }

  for (const entry of config.registry.values()) {
    const base = [entry.layer, ...entryPath(entry)]

    if (isExpandedComposite(entry.$type)) {
      const type = entry.$type

      for (const { cssProperty } of expandedMembers(
        type,
        entry.$value as TokenTypeMap[typeof type],
      )) {
        register(`${pathKey(entry.path)}.${cssProperty}`, [...base, cssProperty], entry.path)
      }

      continue
    }

    register(pathKey(entry.path), base, entry.path)
  }

  return { keys, collisions }
}

function buildKeyMap(config: GeneratorContext): Map<string, string> {
  const { keys, collisions } = collectKeyMap(config)

  if (collisions.length > 0) {
    throw new Error(collisions[0].message)
  }

  return keys
}

type VarLine = { key: string; expression: string; doc?: DocMeta; derived?: boolean }

function quoteLiteral(value: string): string {
  return `'${escapeString(value)}'`
}

function derivedTemplate(reference: string): string {
  return `() => \`\${${reference}}\``
}

function resolveVariableReference(keys: Map<string, string>, target: TokenEntry): string {
  const flat = keys.get(pathKey(target.path))

  if (!flat) {
    throw new Error(`Missing generated StyleX key for token path: ${pathKey(target.path)}`)
  }

  return `vars.${flat}`
}

/**
 * Post-order DFS over the alias graph: dependencies (alias/member targets)
 * are visited before the entry that references them, so by the time an entry
 * is emitted into the `defineVars` object literal, every key its derived
 * function reads already exists earlier in the same literal.
 */
function topologicalEntries(config: GeneratorContext): TokenEntry[] {
  const { registry } = config
  const visiting = new Set<string>()
  const visited = new Set<string>()
  const order: TokenEntry[] = []

  function dependencies(entry: TokenEntry): string[] {
    if (entry.alias) {
      return [pathKey(entry.alias)]
    }

    if (isExpandedComposite(entry.$type)) {
      const type = entry.$type

      return expandedMembers(type, entry.$value as TokenTypeMap[typeof type])
        .filter(({ member }) => member.alias)
        .map(({ member }) => pathKey(member.alias!))
    }

    if (isCompositeType(entry.$type)) {
      const type = entry.$type
      const value = entry.$value as
        | TokenTypeMap['shadow']
        | TokenTypeMap['border']
        | TokenTypeMap['gradient']
      const members = collectCompositeMemberAliases(type, value)

      return members
    }

    return []
  }

  // Explicit stack rather than recursive `visit`, so alias chains far deeper
  // than the JS call stack (or a cycle, until it's caught) don't overflow it.
  type Frame = { key: string; entry: TokenEntry; deps: string[]; index: number }

  function visit(startKey: string): void {
    if (visited.has(startKey)) {
      return
    }

    const startEntry = getEntry(registry, startKey)
    visiting.add(startKey)
    const stack: Frame[] = [
      { key: startKey, entry: startEntry, deps: dependencies(startEntry), index: 0 },
    ]

    while (stack.length > 0) {
      const frame = stack.at(-1)!

      if (frame.index < frame.deps.length) {
        const dependency = frame.deps[frame.index]
        frame.index++

        if (visited.has(dependency)) {
          continue
        }

        if (visiting.has(dependency)) {
          throw new CircularAliasError(dependency)
        }

        const dependencyEntry = getEntry(registry, dependency)
        visiting.add(dependency)
        stack.push({
          key: dependency,
          entry: dependencyEntry,
          deps: dependencies(dependencyEntry),
          index: 0,
        })
      } else {
        stack.pop()
        visiting.delete(frame.key)
        visited.add(frame.key)
        order.push(frame.entry)
      }
    }
  }

  for (const key of registry.keys()) {
    visit(key)
  }

  return order
}

function collectCompositeMemberAliases(
  type: 'shadow' | 'border' | 'gradient',
  value: TokenTypeMap['shadow'] | TokenTypeMap['border'] | TokenTypeMap['gradient'],
): string[] {
  return compositeMembers(type, value)
    .filter(({ member }) => member.alias)
    .map(({ member }) => pathKey(member.alias!))
}

function expandedVarLines(
  config: GeneratorContext,
  keys: Map<string, string>,
  entry: TokenEntry,
): VarLine[] {
  const type = entry.$type as 'typography' | 'transition'
  const base = pathKey(entry.path)
  const doc = docMetaFrom(entry)

  if (entry.alias) {
    // Reference the immediate alias target so theme overrides on intermediate tokens propagate.
    const target = getEntry(config.registry, entry.alias)
    const targetBase = pathKey(target.path)

    return expandedMembers(type, entry.$value as TokenTypeMap[typeof type]).map(
      ({ cssProperty }) => {
        const flat = keys.get(`${base}.${cssProperty}`)!
        const targetFlat = keys.get(`${targetBase}.${cssProperty}`)

        if (!targetFlat) {
          throw new Error(
            `Missing generated StyleX key for token path: ${targetBase}.${cssProperty}`,
          )
        }

        return {
          key: flat,
          expression: derivedTemplate(`vars.${targetFlat}`),
          derived: true,
          ...(doc ? { doc } : {}),
        }
      },
    )
  }

  return expandedMembers(type, entry.$value as TokenTypeMap[typeof type]).map(
    ({ cssProperty, type: memberType, member }) => {
      const flat = keys.get(`${base}.${cssProperty}`)!

      if (member.alias) {
        const reference = resolveVariableReference(keys, getEntry(config.registry, member.alias))

        return {
          key: flat,
          expression: derivedTemplate(reference),
          derived: true,
          ...(doc ? { doc } : {}),
        }
      }

      return {
        key: flat,
        expression: quoteLiteral(serializeValueCss(memberType, member.$value)),
        ...(doc ? { doc } : {}),
      }
    },
  )
}

function inlineCompositeVarLine(
  config: GeneratorContext,
  keys: Map<string, string>,
  entry: TokenEntry,
): VarLine {
  const type = entry.$type as 'shadow' | 'border' | 'gradient'
  const flat = keys.get(pathKey(entry.path))!
  const doc = docMetaFrom(entry)

  if (entry.alias) {
    const reference = resolveVariableReference(keys, getEntry(config.registry, entry.alias))

    return {
      key: flat,
      expression: derivedTemplate(reference),
      derived: true,
      ...(doc ? { doc } : {}),
    }
  }

  const value = entry.$value as
    | TokenTypeMap['shadow']
    | TokenTypeMap['border']
    | TokenTypeMap['gradient']
  function resolveGradient(member: { alias?: string[]; $value: unknown }) {
    return (
      member.alias
        ? resolveEntryValue(config.registry, getEntry(config.registry, member.alias))
        : member.$value
    ) as TokenTypeMap['gradient']
  }

  let hasAlias = false
  const detectAndResolve: MemberResolver = (memberType, member) => {
    if (!member.alias) {
      return serializeValueCss(memberType, member.$value)
    }

    hasAlias = true

    return `\${${resolveVariableReference(keys, getEntry(config.registry, member.alias))}}`
  }
  const plain = serializeCompositeCss(type, value, detectAndResolve, resolveGradient)

  if (!hasAlias) {
    return { key: flat, expression: quoteLiteral(plain), ...(doc ? { doc } : {}) }
  }

  const templateResolve: MemberResolver = (memberType, member) => {
    if (!member.alias) {
      return escapeTemplateLiteral(serializeValueCss(memberType, member.$value))
    }

    return `\${${resolveVariableReference(keys, getEntry(config.registry, member.alias))}}`
  }
  const template = serializeCompositeCss(type, value, templateResolve, resolveGradient)

  return {
    key: flat,
    expression: `() => \`${template}\``,
    derived: true,
    ...(doc ? { doc } : {}),
  }
}

function scalarVarLine(
  config: GeneratorContext,
  keys: Map<string, string>,
  entry: TokenEntry,
): VarLine {
  const flat = keys.get(pathKey(entry.path))!
  const doc = docMetaFrom(entry)

  if (entry.alias) {
    const reference = resolveVariableReference(keys, getEntry(config.registry, entry.alias))

    return {
      key: flat,
      expression: derivedTemplate(reference),
      derived: true,
      ...(doc ? { doc } : {}),
    }
  }

  return {
    key: flat,
    expression: quoteLiteral(serializeValueCss(entry.$type, entry.$value)),
    ...(doc ? { doc } : {}),
  }
}

function tokenVarLines(config: GeneratorContext, keys: Map<string, string>): VarLine[] {
  const lines: VarLine[] = []

  for (const entry of topologicalEntries(config)) {
    if (isExpandedComposite(entry.$type)) {
      lines.push(...expandedVarLines(config, keys, entry))
      continue
    }

    if (isCompositeType(entry.$type)) {
      lines.push(inlineCompositeVarLine(config, keys, entry))
      continue
    }

    lines.push(scalarVarLine(config, keys, entry))
  }

  return lines
}

function formatVarLines(lines: readonly VarLine[], indent = '  '): string {
  if (lines.length === 0) {
    return '{}'
  }

  const body = lines
    .map(
      ({ key, expression, doc }) =>
        `${formatDocComment(doc, indent)}${indent}${key}: ${expression},`,
    )
    .join('\n')

  return `{\n${body}\n${indent.slice(2)}}`
}

function generateVarsSource(config: GeneratorContext, keys: Map<string, string>): string {
  const lines = tokenVarLines(config, keys)
  const hasDerived = lines.some((line) => line.derived)

  return [
    GENERATED_TS_BANNER.trimEnd(),
    // Derived entries (`() => \`${vars.other}\``) reference `vars` from inside
    // its own initializer. TS's real `defineVars` generic (unlike a plain
    // identity function) needs to fully resolve the argument's type to infer
    // the call's return type, which makes that self-reference circular and
    // raises TS7022. Only emit `@ts-nocheck` when derived entries exist.
    ...(hasDerived ? ['// @ts-nocheck'] : []),
    'import * as stylex from "@stylexjs/stylex";',
    '',
    `export const vars = stylex.defineVars(${formatVarLines(lines)});`,
    '',
  ].join('\n')
}

function themeOverrideLines(
  config: GeneratorContext,
  keys: Map<string, string>,
  override: ThemeOverride,
): VarLine[] {
  const lines: VarLine[] = []
  const paths = [...override.keys()].toSorted()

  for (const path of paths) {
    const entry = config.registry.get(path)

    if (!entry) {
      throw new Error(`Theme override references an unknown token path: ${path}`)
    }

    // `createTheme` needs literals, so an aliased override is flattened to its target's value.
    const value = resolveEntryValue(config.registry, entry, override)

    if (isExpandedComposite(entry.$type)) {
      const type = entry.$type

      for (const { cssProperty, type: memberType, member } of expandedMembers(
        type,
        value as TokenTypeMap[typeof type],
      )) {
        const flat = keys.get(`${path}.${cssProperty}`)

        if (!flat) {
          throw new Error(`Missing generated StyleX key for token path: ${path}.${cssProperty}`)
        }

        const memberValue = member.alias
          ? resolveEntryValue(config.registry, getEntry(config.registry, member.alias), override)
          : member.$value
        lines.push({
          key: flat,
          expression: quoteLiteral(serializeValueCss(memberType, memberValue as never)),
        })
      }

      continue
    }

    if (isCompositeType(entry.$type)) {
      const type = entry.$type
      const flat = keys.get(path)

      if (!flat) {
        throw new Error(`Missing generated StyleX key for token path: ${path}`)
      }

      function resolveGradient(member: { alias?: string[]; $value: unknown }) {
        return (
          member.alias
            ? resolveEntryValue(config.registry, getEntry(config.registry, member.alias), override)
            : member.$value
        ) as TokenTypeMap['gradient']
      }

      const resolve: MemberResolver = (memberType, member) => {
        const memberValue = member.alias
          ? resolveEntryValue(config.registry, getEntry(config.registry, member.alias), override)
          : member.$value

        if (memberType === 'shadow') {
          return serializeCompositeCss(
            'shadow',
            memberValue as TokenTypeMap['shadow'],
            resolve,
            resolveGradient,
          )
        }

        return serializeValueCss(memberType, memberValue as never)
      }
      const literal = serializeCompositeCss(
        type,
        value as TokenTypeMap['shadow'] | TokenTypeMap['border'] | TokenTypeMap['gradient'],
        resolve,
        resolveGradient,
      )
      lines.push({ key: flat, expression: quoteLiteral(literal) })
      continue
    }

    const flat = keys.get(path)

    if (!flat) {
      throw new Error(`Missing generated StyleX key for token path: ${path}`)
    }

    lines.push({
      key: flat,
      expression: quoteLiteral(
        serializeValueCss(entry.$type, value as TokenTypeMap[typeof entry.$type]),
      ),
    })
  }

  return lines
}

const DEFAULT_MAX_COMBINATIONS = 64

function stylexCombinationError(
  themes: readonly ThemeAxis[],
  maxCombinations: number,
): string | undefined {
  if (!Number.isInteger(maxCombinations) || maxCombinations < 1) {
    return `Invalid stylex maxCombinations (${maxCombinations}): expected a positive integer.`
  }

  if (themes.length <= 1) {
    return undefined
  }

  const total = themes.reduce((acc, axis) => acc * (1 + Object.keys(axis.contexts).length), 1)

  if (total <= maxCombinations) {
    return undefined
  }

  const breakdown = themes
    .map((axis) => `${axis.name} (${1 + Object.keys(axis.contexts).length})`)
    .join(' × ')

  return `Multi-axis StyleX output requires materializing ${total} theme combinations (${breakdown}), exceeding maxCombinations (${maxCombinations}). StyleX createTheme() overrides on a single VarGroup are mutually exclusive; raise \`maxCombinations\` in stylex() options or reduce theme axes.`
}

function generateThemesSource(
  config: GeneratorContext,
  keys: Map<string, string>,
  maxCombinations = DEFAULT_MAX_COMBINATIONS,
): string {
  if (config.themes.length === 0) {
    return `${GENERATED_TS_BANNER}export {};\n`
  }

  if (config.themes.length === 1) {
    const axis = config.themes[0]
    const themeNames = Object.keys(axis.contexts).toSorted()

    if (themeNames.length === 0) {
      return `${GENERATED_TS_BANNER}export {};\n`
    }

    validateThemeNames(themeNames, 'stylex')

    const lines = [
      GENERATED_TS_BANNER.trimEnd(),
      'import * as stylex from "@stylexjs/stylex";',
      'import { vars } from "./tokens.stylex.js";',
      '',
    ]

    for (const themeName of themeNames) {
      const override = axis.contexts[themeName]
      const tokenLines = themeOverrideLines(config, keys, override)
      lines.push(
        `export const ${themeName}Theme = stylex.createTheme(vars, ${formatVarLines(tokenLines)});`,
        '',
      )
    }

    return lines.join('\n')
  }

  const comboError = stylexCombinationError(config.themes, maxCombinations)

  if (comboError) {
    throw new Error(comboError)
  }

  const lines = [
    GENERATED_TS_BANNER.trimEnd(),
    'import * as stylex from "@stylexjs/stylex";',
    'import { vars } from "./tokens.stylex.js";',
    '',
  ]

  const nonDefaultCombos = themeCombinations(config.themes).filter(
    (combo) => combo.override !== undefined,
  )

  const mapEntries: string[] = []

  for (const [index, combo] of nonDefaultCombos.entries()) {
    const varName = `_theme${index}`
    const tokenLines = themeOverrideLines(config, keys, combo.override!)
    lines.push(`const ${varName} = stylex.createTheme(vars, ${formatVarLines(tokenLines)});`, '')
    const comboKey = config.themes.map((axis) => combo.selection[axis.name]).join('|')
    mapEntries.push(`  ${JSON.stringify(comboKey)}: ${varName},`)
  }

  const selectionFields = config.themes.map((axis) => {
    const prop = /^[A-Za-z_$][\w$]*$/.test(axis.name) ? axis.name : JSON.stringify(axis.name)
    const union = [axis.default, ...Object.keys(axis.contexts)]
      .map((name) => JSON.stringify(name))
      .join(' | ')

    return `  ${prop}?: ${union};`
  })

  const keyParts = config.themes
    .map(
      (axis) =>
        `\${${propertyAccess('selection', [axis.name])} ?? ${JSON.stringify(axis.default)}}`,
    )
    .join('|')

  lines.push(
    'export type ThemeSelection = {',
    ...selectionFields,
    '};',
    '',
    'const combinations = {',
    ...mapEntries,
    '} as const;',
    '',
    'export function getTheme(',
    '  selection: ThemeSelection = {},',
    '): (typeof combinations)[keyof typeof combinations] | undefined {',
    `  const key = \`${keyParts}\`;`,
    '  return (combinations as Record<string, (typeof combinations)[keyof typeof combinations] | undefined>)[key];',
    '}',
    '',
  )

  return lines.join('\n')
}

/**
 * A scalar scale export maps each scale key to `vars.<flatKey>`. Expanded
 * composite scales (`typography`, `transition`) emit a composable
 * `stylex.create({ ... })` map binding every CSS sub-property to its flat
 * `vars.*` token so consumers can pass `stylex.props(systemTypography.heading)`
 * instead of repeating 5 individual properties.
 */
function generateScaleSource(
  config: GeneratorContext,
  keys: Map<string, string>,
  scale: ScaleExport,
): string {
  const type = scale.metadata.keys.map(quotedKey).join(' | ')
  const doc = scaleDocComment(scale.metadata)
  const typeDeclaration = `${doc}export type ${scale.typeName} = ${type};`

  if (isExpandedComposite(scale.metadata.type)) {
    const styleEntries = scale.metadata.keys.map((key) => {
      const tokenPath = [...scale.metadata.path, key]
      const base = pathKey(tokenPath)
      const entry = config.registry.get(base)
      const typeKey = scale.metadata.type as 'typography' | 'transition'

      if (!entry) {
        throw new Error(`Missing token entry for composite scale member: ${base}`)
      }

      const props = expandedMembers(typeKey, entry.$value as TokenTypeMap[typeof typeKey]).map(
        ({ cssProperty }) => {
          const flat = keys.get(`${base}.${cssProperty}`)

          if (!flat) {
            throw new Error(`Missing generated StyleX key for scale member: ${base}.${cssProperty}`)
          }

          return `    ${cssProperty}: vars.${flat},`
        },
      )

      return `  ${quotedKey(key)}: {\n${props.join('\n')}\n  },`
    })

    return `${typeDeclaration}\n\n${doc}export const ${scale.exportName} = stylex.create({\n${styleEntries.join('\n')}\n});`
  }

  const entries = scale.metadata.keys.map((key) => {
    const path = [...scale.metadata.path, key]
    const flat = keys.get(pathKey(path))

    if (!flat) {
      throw new Error(`Missing generated StyleX key for scale member: ${pathKey(path)}`)
    }

    return `  ${quotedKey(key)}: vars.${flat},`
  })

  return `${typeDeclaration}\n\n${doc}export const ${scale.exportName} = {\n${entries.join('\n')}\n} as const;`
}

function generateScalesSource(config: GeneratorContext, keys: Map<string, string>): string {
  const scaleExports = scaleExportsForConfig(config)
  validateIdentifierGuards(config, 'stylex', scaleExports)

  if (scaleExports.length === 0) {
    return `${GENERATED_TS_BANNER}export {};\n`
  }

  const hasComposite = scaleExports.some((scale) => isExpandedComposite(scale.metadata.type))
  const lines = [
    GENERATED_TS_BANNER.trimEnd(),
    ...(hasComposite ? ['import * as stylex from "@stylexjs/stylex";'] : []),
    'import { vars } from "./tokens.stylex.js";',
    '',
  ]

  for (const scale of scaleExports) {
    lines.push(generateScaleSource(config, keys, scale), '')
  }

  return lines.join('\n')
}

export type StylexPluginOptions = {
  outDir: string
  /** Optional module or alias prefix for generated files (e.g. `"@acme/tokens"`), used in inspect/docs import hints instead of project-root-relative `outDir`. */
  importPath?: string
  /** Maximum number of multi-axis theme combinations to materialize (default: 64). */
  maxCombinations?: number
}

export function generateStylexFiles(
  config: GeneratorContext,
  options?: Partial<StylexPluginOptions>,
): OutputFile[] {
  const keys = buildKeyMap(config)

  return [
    { filename: 'tokens.stylex.ts', content: generateVarsSource(config, keys) },
    {
      filename: 'themes.ts',
      content: generateThemesSource(config, keys, options?.maxCombinations),
    },
    { filename: 'scales.ts', content: generateScalesSource(config, keys) },
  ]
}

export function stylex(options: StylexPluginOptions): RecontentPlugin {
  const checkNames = themeNameDiagnostics('stylex')

  return outputPlugin({
    name: 'recontent:stylex',
    outDir: options.outDir,
    dependsOn: ['tokens'],
    validate: (ctx): PluginDiagnostic[] => {
      const comboError = stylexCombinationError(
        ctx.themes,
        options.maxCombinations ?? DEFAULT_MAX_COMBINATIONS,
      )
      const { collisions } = collectKeyMap(ctx)

      return [
        ...checkNames(ctx),
        ...collisions,
        ...(comboError ? [{ severity: 'error' as const, message: comboError }] : []),
      ]
    },
    annotate: (ctx: PluginAnnotationContext): PluginAnnotation => {
      const { keys } = collectKeyMap(ctx)
      const tokens: Record<string, TokenUsage[]> = {}
      const compositeScales = scaleExportsForConfig(ctx).filter((scale) =>
        isExpandedComposite(scale.metadata.type),
      )
      const compositeScaleSyntax = new Map<string, string>()

      for (const scale of compositeScales) {
        for (const key of scale.metadata.keys) {
          compositeScaleSyntax.set(
            pathKey([...scale.metadata.path, key]),
            `stylex.props(${propertyAccess(scale.exportName, [key])})`,
          )
        }
      }

      for (const entry of ctx.registry.values()) {
        const base = pathKey(entry.path)

        if (isExpandedComposite(entry.$type)) {
          const usages: TokenUsage[] = []
          const scaleSyntax = compositeScaleSyntax.get(base)

          if (scaleSyntax) {
            usages.push({ target: 'stylex', syntax: scaleSyntax })
          }

          for (const { cssProperty } of expandedMembers(
            entry.$type,
            entry.$value as TokenTypeMap[typeof entry.$type],
          )) {
            const flat = keys.get(`${base}.${cssProperty}`)

            if (flat) {
              usages.push({ target: 'stylex', syntax: `vars.${flat}` })
            }
          }

          if (usages.length > 0) {
            tokens[base] = usages
          }
        } else {
          const flat = keys.get(base)

          if (flat) {
            tokens[base] = [{ target: 'stylex', syntax: `vars.${flat}` }]
          }
        }
      }

      const contexts: Record<string, string> = {}

      if (ctx.themes.length === 1) {
        const axis = ctx.themes[0]

        for (const contextName of Object.keys(axis.contexts)) {
          contexts[contextName] = `${contextName}Theme`
        }
      } else if (ctx.themes.length > 1) {
        for (const axis of ctx.themes) {
          for (const contextName of Object.keys(axis.contexts)) {
            contexts[`${axis.name}=${contextName}`] =
              `getTheme({ ${objectPropertyKey(axis.name)}: ${JSON.stringify(contextName)} })`
          }
        }
      }

      const explicitImport = options.importPath?.trim().replace(/\/+$/, '')
      const outDir = options.outDir.replaceAll('\\', '/').replace(/\/+$/, '')
      const base = explicitImport || outDir
      const projectRelative = !explicitImport
      const rawImport = base ? `${base}/tokens.stylex` : 'tokens.stylex'
      const themesImport = base ? `${base}/themes` : 'themes'
      const scalesImport = base ? `${base}/scales` : 'scales'

      const notes: string[] = []

      if (ctx.themes.length > 1) {
        const axesList = ctx.themes.map((axis) => `\`${axis.name}\``).join(', ')
        notes.push(
          `Multi-axis StyleX themes export \`getTheme(selection?: ThemeSelection)\` from \`${themesImport}\` (axes: ${axesList}).`,
        )
      }

      if (compositeScales.length > 0) {
        const MAX_SCALE_KEYS_SHOWN = 8
        const scaleDescriptions = compositeScales.map((scale) => {
          const shownKeys = scale.metadata.keys
            .slice(0, MAX_SCALE_KEYS_SHOWN)
            .map((key) => `\`${key}\``)
          const extra =
            scale.metadata.keys.length > MAX_SCALE_KEYS_SHOWN
              ? `, +${scale.metadata.keys.length - MAX_SCALE_KEYS_SHOWN} more`
              : ''

          return shownKeys.length > 0
            ? `\`${scale.exportName}\` (${shownKeys.join(', ')}${extra})`
            : `\`${scale.exportName}\``
        })
        const sample = compositeScales[0]
        const sampleKey = sample.metadata.keys[0]
        const sampleUsage =
          sampleKey !== undefined
            ? ` (e.g. \`stylex.props(${propertyAccess(sample.exportName, [sampleKey])})\`)`
            : ''
        notes.push(
          `Composite scales (${scaleDescriptions.join('; ')}) are exported as composable \`stylex.create\` maps from \`${scalesImport}\`${sampleUsage}.`,
        )
      }

      const hasCompositeScales = compositeScales.length > 0

      return {
        ...(Object.keys(tokens).length > 0
          ? {
              tokenImport: {
                target: 'stylex',
                from: rawImport,
                ...(projectRelative ? { projectRelative: true } : {}),
                ...(hasCompositeScales ? { exports: ['vars'] } : {}),
              },
              ...(hasCompositeScales
                ? {
                    tokenImports: [
                      {
                        target: 'stylex',
                        from: scalesImport,
                        ...(projectRelative ? { projectRelative: true } : {}),
                        exports: compositeScales.map((scale) => scale.exportName),
                      },
                    ],
                  }
                : {}),
              tokens,
            }
          : {}),
        ...(Object.keys(contexts).length > 0
          ? {
              themes: {
                target: 'stylex',
                from: themesImport,
                ...(projectRelative ? { projectRelative: true } : {}),
                contexts,
              },
            }
          : {}),
        ...(notes.length > 0 ? { notes } : {}),
      }
    },
    generate: (ctx) => generateStylexFiles(ctx, options),
  })
}
