import { pathKey, TokenLayer, TokenScaleMetadata, GeneratorContext } from '@recontentapp/core'

import {
  docMetaFrom,
  formatDocComment,
  GENERATED_TS_BANNER,
  propertyAccess,
  quotedKey,
  typePropertyAccess,
} from '../../ts-source.js'

export type ScaleExport = {
  metadata: TokenScaleMetadata
  typeName: string
  exportName: string
}

export function entryPath(entry: { path: string[]; layer: TokenLayer }): string[] {
  return entry.layer === 'components' ? entry.path : entry.path.slice(1)
}

function scaleNameSegments(scale: TokenScaleMetadata): string[] {
  return scale.path[0] === scale.layer ? scale.path : [scale.layer, ...scale.path]
}

export function capitalize(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1)
}

function capitalizeSegment(segment: string): string {
  return capitalize(segment.replaceAll(/[^a-zA-Z0-9_$]/g, ''))
}

function scaleExportNames(scale: TokenScaleMetadata): {
  typeName: string
  exportName: string
} {
  const typeName = scaleNameSegments(scale).map(capitalizeSegment).join('')

  return {
    typeName,
    exportName: typeName.charAt(0).toLowerCase() + typeName.slice(1),
  }
}

export function scaleExportsForConfig(config: GeneratorContext): ScaleExport[] {
  const scales = new Map<string, TokenScaleMetadata>()

  for (const entry of config.registry.values()) {
    if (entry.scale) {
      scales.set(`${entry.scale.layer}:${pathKey(entry.scale.path)}`, entry.scale)
    }
  }

  return [...scales.values()].map((metadata) => ({
    metadata,
    ...scaleExportNames(metadata),
  }))
}

export function scaleDocComment(scale: TokenScaleMetadata): string {
  return formatDocComment(docMetaFrom(scale))
}

export function generateScaleTypeExport(scale: ScaleExport): string {
  const type = scale.metadata.keys.map(quotedKey).join(' | ')
  const doc = scaleDocComment(scale.metadata)

  return `${doc}export type ${scale.typeName} = ${type};`
}

export function generateScaleExports(scale: ScaleExport, root = 'vars', typeRoot?: string): string {
  const typeDecl = generateScaleTypeExport(scale)
  const doc = scaleDocComment(scale.metadata)
  const segments = [
    scale.metadata.layer,
    ...entryPath({ path: scale.metadata.path, layer: scale.metadata.layer }),
  ]
  const annotation = typeRoot ? `: ${typePropertyAccess(typeRoot, segments)}` : ''

  return `${typeDecl}\n\n${doc}export const ${scale.exportName}${annotation} = ${propertyAccess(root, segments)};`
}

/** The theme source `body` followed by the scale exports and the `themes` map (or `resolveTheme` types for multi-axis). */
export function generateThemeModule(
  config: GeneratorContext,
  body: string,
  scaleExports = scaleExportsForConfig(config),
): string {
  if (config.themes.length > 1) {
    const lines = [
      `${GENERATED_TS_BANNER}${body}`,
      ...scaleExports.map((scale) => `${generateScaleExports(scale, 'theme', 'BaseTheme')}\n`),
    ]

    return `${lines.join('\n').trimEnd()}\n`
  }

  const singleAxis = config.themes[0]
  const themeConstNames = [
    'theme',
    ...(singleAxis ? Object.keys(singleAxis.contexts).toSorted() : []),
  ]
  const themesType = themeConstNames.map((name) => `readonly ${name}: typeof ${name}`).join('; ')
  const lines = [
    `${GENERATED_TS_BANNER}${body}`,
    ...scaleExports.map((scale) => `${generateScaleExports(scale, 'theme', 'BaseTheme')}\n`),
    `export const themes: { ${themesType} } = { ${themeConstNames.join(', ')} } as const;`,
    'export type ThemeName = keyof typeof themes;',
    'export type Theme = (typeof themes)[ThemeName];',
  ]

  return `${lines.join('\n')}\n`
}
