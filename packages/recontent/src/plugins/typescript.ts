import {
  createLogger,
  serializeCompositeCss,
  serializeFontWeight,
  serializeValueCss,
  MemberResolver,
  expandedMembers,
  isExpandedComposite,
  TokenEntry,
  TokenMember,
  TokenType,
  TokenTypeMap,
  GeneratorContext,
  OutputFile,
  PluginAnnotation,
  PluginAnnotationContext,
  RecontentPlugin,
  TokenUsage,
  pathKey,
} from '@recontentapp/core'

import {
  escapeString,
  escapeTemplateLiteral,
  objectPropertyKey,
  propertyAccess,
  SourceTree,
  SourceValue,
} from '../ts-source.js'
import { outputPlugin } from './factory.js'
import { entryPath, generateThemeModule, scaleExportsForConfig } from './shared/theme-module.js'
import {
  generateThemeSource,
  themeNameDiagnostics,
  MemberLookup,
  ThemeTargetSpec,
} from './shared/theme-source.js'

function scalarSourceValue(type: TokenType, value: TokenTypeMap[TokenType]): SourceValue {
  switch (type) {
    case 'fontWeight': {
      return {
        value: String(serializeFontWeight(value as TokenTypeMap['fontWeight'])),
        source: true,
      }
    }
    case 'number': {
      return { value: String((value as TokenTypeMap['number']).value), source: true }
    }
    case 'color':
    case 'dimension':
    case 'duration':
    case 'cubicBezier':
    case 'fontFamily':
    case 'strokeStyle': {
      return { value: serializeValueCss(type, value as never) }
    }
    default: {
      throw new Error(`The "typescript" output target cannot serialize scalar type "${type}".`)
    }
  }
}

function memberSourceValue(
  type: TokenType,
  member: TokenMember,
  lookup: MemberLookup,
): SourceValue {
  if (!member.alias) {
    return scalarSourceValue(type, member.$value)
  }

  const resolved = lookup(member.alias)

  return resolved.ref !== undefined
    ? { value: resolved.ref, source: true }
    : scalarSourceValue(type, resolved.value)
}

function inlineComposite(
  type: 'shadow' | 'border' | 'gradient',
  value: TokenTypeMap['shadow'] | TokenTypeMap['border'] | TokenTypeMap['gradient'],
  lookup: MemberLookup,
): SourceValue {
  function resolveGradient(member: { alias?: string[]; $value: unknown }) {
    return (member.alias ? lookup(member.alias).value : member.$value) as TokenTypeMap['gradient']
  }

  const resolve: MemberResolver = (memberType, member) => {
    if (!member.alias) {
      if (memberType === 'shadow') {
        return serializeCompositeCss(
          'shadow',
          member.$value as TokenTypeMap['shadow'],
          resolve,
          resolveGradient,
        )
      }

      return escapeTemplateLiteral(serializeValueCss(memberType, member.$value as never))
    }

    const resolved = lookup(member.alias)

    if (resolved.ref !== undefined) {
      return `\${${resolved.ref}}`
    }

    if (memberType === 'shadow') {
      return serializeCompositeCss(
        'shadow',
        resolved.value as TokenTypeMap['shadow'],
        resolve,
        resolveGradient,
      )
    }

    return escapeTemplateLiteral(serializeValueCss(memberType, resolved.value as never))
  }
  const template = serializeCompositeCss(type, value, resolve, resolveGradient)

  const literalResolve: MemberResolver = (memberType, member) => {
    const resolvedVal = member.alias ? lookup(member.alias).value : member.$value

    if (memberType === 'shadow') {
      return serializeCompositeCss(
        'shadow',
        resolvedVal as TokenTypeMap['shadow'],
        literalResolve,
        resolveGradient,
      )
    }

    return serializeValueCss(memberType, resolvedVal as never)
  }
  const literal = serializeCompositeCss(type, value, literalResolve, resolveGradient)

  return { value: `\`${template}\``, source: true, tsType: `'${escapeString(literal)}'` }
}

function expandedComposite(
  type: 'typography' | 'transition',
  value: TokenTypeMap['typography'] | TokenTypeMap['transition'],
  lookup: MemberLookup,
): SourceTree {
  const tree = Object.create(null) as SourceTree

  for (const { cssProperty, type: memberType, member } of expandedMembers(type, value)) {
    tree[cssProperty] = memberSourceValue(memberType, member, lookup)
  }

  return tree
}

const webSpec: ThemeTargetSpec = {
  scalar(type, value): SourceValue {
    return scalarSourceValue(type, value)
  },
  composite(entry: TokenEntry, resolved, member): SourceValue | SourceTree {
    if (isExpandedComposite(entry.$type)) {
      return expandedComposite(
        entry.$type,
        resolved as TokenTypeMap['typography'] | TokenTypeMap['transition'],
        member,
      )
    }

    return inlineComposite(
      entry.$type as 'shadow' | 'border' | 'gradient',
      resolved as TokenTypeMap['shadow'] | TokenTypeMap['border'] | TokenTypeMap['gradient'],
      member,
    )
  },
}

function generateTypeScriptSource(config: GeneratorContext): string {
  const logger = config.logger ?? createLogger()
  const scaleExports = scaleExportsForConfig(config)

  return generateThemeModule(
    config,
    generateThemeSource(config, webSpec, logger, 'typescript', scaleExports),
    scaleExports,
  )
}

export type TypeScriptPluginOptions = {
  outDir: string
  /** Defaults to `tokens.ts`. Set one when another plugin writes to the same `outDir`. */
  filename?: string
}

export function generateTypeScriptFiles(
  config: GeneratorContext,
  options: TypeScriptPluginOptions,
): OutputFile[] {
  return [{ filename: options.filename ?? 'tokens.ts', content: generateTypeScriptSource(config) }]
}

export function annotateThemeTarget(
  ctx: PluginAnnotationContext,
  target: string,
): PluginAnnotation {
  const tokens: Record<string, TokenUsage[]> = {}

  for (const entry of ctx.registry.values()) {
    tokens[pathKey(entry.path)] = [
      { target, syntax: propertyAccess('theme', [entry.layer, ...entryPath(entry)]) },
    ]
  }

  const contexts: Record<string, string> = {}

  if (ctx.themes.length === 1) {
    const axis = ctx.themes[0]

    for (const contextName of Object.keys(axis.contexts)) {
      contexts[contextName] = propertyAccess('themes', [contextName])
    }
  } else if (ctx.themes.length > 1) {
    for (const axis of ctx.themes) {
      for (const contextName of Object.keys(axis.contexts)) {
        contexts[`${axis.name}=${contextName}`] =
          `resolveTheme({ ${objectPropertyKey(axis.name)}: ${JSON.stringify(contextName)} })`
      }
    }
  }

  return {
    ...(Object.keys(tokens).length > 0 ? { tokens } : {}),
    ...(Object.keys(contexts).length > 0 ? { themes: { target, contexts } } : {}),
  }
}

export function typescript(options: TypeScriptPluginOptions): RecontentPlugin {
  return outputPlugin({
    name: 'recontent:typescript',
    outDir: options.outDir,
    dependsOn: ['tokens'],
    validate: themeNameDiagnostics('typescript'),
    annotate: (ctx) => annotateThemeTarget(ctx, 'ts'),
    generate: (ctx) => generateTypeScriptFiles(ctx, options),
  })
}
