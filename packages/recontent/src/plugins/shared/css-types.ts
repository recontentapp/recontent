import {
  cssVarName,
  expandedMembers,
  GeneratorContext,
  isExpandedComposite,
  OutputFile,
  pathKey,
  PluginDiagnostic,
  TokenTypeMap,
} from '@recontentapp/core'

import {
  docMetaFrom,
  formatTree,
  formatTypeTree,
  GENERATED_TS_BANNER,
  setTreeDoc,
  setTreeValue,
  sourceNodeToTypeNode,
  SourceTree,
  SourceTypeTree,
} from '../../ts-source.js'
import {
  capitalize,
  entryPath,
  generateScaleExports,
  generateScaleTypeExport,
  scaleExportsForConfig,
} from './theme-module.js'

export type CssTypesOption = boolean | 'css-vars' | 'types-only'
export type CssTypesMode = 'css-vars' | 'types-only'

const RESERVED_EXPORTS = new Set(['cssVars', 'CssVars', 'CssVarName', 'TokenPath'])

export function normalizeCssTypesMode(types: CssTypesOption | undefined): CssTypesMode | undefined {
  if (types === undefined || types === false) {
    return undefined
  }

  if (types === true || types === 'css-vars') {
    return 'css-vars'
  }

  if (types === 'types-only') {
    return 'types-only'
  }

  return undefined
}

export function tailwindNamespaceTypeName(namespace: string): string {
  return `Tailwind${capitalize(namespace)}`
}

export function cssTypesOptionDiagnostics(
  types: unknown,
  config: GeneratorContext,
  target: string,
  extraTypeNames: readonly string[] = [],
): PluginDiagnostic[] {
  if (types === undefined || types === false) {
    return []
  }

  if (types !== true && types !== 'css-vars' && types !== 'types-only') {
    return [
      {
        severity: 'error',
        message: `Invalid ${target} \`types\` option (${JSON.stringify(types)}): expected a boolean, "css-vars", or "types-only".`,
      },
    ]
  }

  const diagnostics: PluginDiagnostic[] = []
  const reserved = new Set<string>([...RESERVED_EXPORTS, ...extraTypeNames])
  const scales = scaleExportsForConfig(config)
  const groups = new Map<string, string[]>()

  for (const scale of scales) {
    const path = pathKey([scale.metadata.layer, ...scale.metadata.path])
    const list = groups.get(scale.typeName) ?? []
    list.push(path)
    groups.set(scale.typeName, list)

    if (
      reserved.has(scale.typeName) ||
      (types !== 'types-only' && reserved.has(scale.exportName))
    ) {
      const colliding = reserved.has(scale.typeName) ? scale.typeName : scale.exportName
      diagnostics.push({
        severity: 'error',
        message: `Scale export name "${colliding}" at "${path}" collides with a reserved export name in "${target}" TypeScript output. Rename the scale.`,
      })
    }
  }

  for (const [typeName, paths] of groups) {
    if (paths.length > 1) {
      diagnostics.push({
        severity: 'error',
        message: `Scale export name "${typeName}" collides between token paths ${paths.join(' and ')} in "${target}" TypeScript output. Rename one of these scales.`,
      })
    }
  }

  return diagnostics
}

export function cssTypesFilename(cssFilename: string, mode: CssTypesMode): string {
  const stem = cssFilename.replace(/\.css$/i, '')

  return mode === 'types-only' ? `${stem}.d.ts` : `${stem}.ts`
}

function emptyLayerTrees(): SourceTree {
  const tree = Object.create(null) as SourceTree
  tree.ref = Object.create(null) as SourceTree
  tree.system = Object.create(null) as SourceTree
  tree.components = Object.create(null) as SourceTree

  return tree
}

function applyGroupDocs(tree: SourceTree, config: GeneratorContext): void {
  if (!config.groups) {
    return
  }

  for (const group of config.groups.values()) {
    const doc = docMetaFrom(group)

    if (doc) {
      setTreeDoc(tree, [group.layer, ...entryPath({ path: group.path, layer: group.layer })], doc)
    }
  }
}

function formatStringUnion(values: readonly string[]): string {
  if (values.length === 0) {
    return 'never'
  }

  return values.map((v) => JSON.stringify(v)).join(' | ')
}

export function generateCssTypesFile(
  config: GeneratorContext,
  options: {
    cssFilename: string
    mode: CssTypesMode
    prefix?: string
    extraCssVars?: readonly string[]
    tailwindNamespaces?: Readonly<Record<string, readonly string[]>>
  },
): OutputFile {
  const { cssFilename, mode, prefix, extraCssVars = [], tailwindNamespaces } = options
  const tree = emptyLayerTrees()
  const cssVarSet = new Set<string>()
  const tokenPaths: string[] = []

  for (const entry of config.registry.values()) {
    const doc = docMetaFrom(entry)
    const basePath = [entry.layer, ...entryPath(entry)]
    tokenPaths.push(pathKey(entry.path))

    if (isExpandedComposite(entry.$type)) {
      const type = entry.$type

      for (const { cssProperty, varSuffix } of expandedMembers(
        type,
        entry.$value as TokenTypeMap[typeof type],
      )) {
        const varName = cssVarName([...entry.path, varSuffix], prefix)
        cssVarSet.add(varName)
        setTreeValue(tree, [...basePath, cssProperty], { value: `var(${varName})` })
      }

      setTreeDoc(tree, basePath, doc)
      continue
    }

    const varName = cssVarName(entry.path, prefix)
    cssVarSet.add(varName)
    setTreeValue(
      tree,
      basePath,
      doc ? { value: `var(${varName})`, doc } : { value: `var(${varName})` },
    )
  }

  for (const extra of extraCssVars) {
    cssVarSet.add(extra)
  }

  applyGroupDocs(tree, config)

  const typeTree = sourceNodeToTypeNode(tree) as SourceTypeTree
  const scaleExports = scaleExportsForConfig(config)
  const lines: string[] = [GENERATED_TS_BANNER.trimEnd()]

  lines.push(`export type CssVars = ${formatTypeTree(typeTree)};`)

  if (mode === 'css-vars') {
    lines.push('', `export const cssVars: CssVars = ${formatTree(tree)} as const;`)
  }

  for (const scale of scaleExports) {
    lines.push(
      '',
      mode === 'css-vars'
        ? generateScaleExports(scale, 'cssVars', 'CssVars')
        : generateScaleTypeExport(scale),
    )
  }

  if (tailwindNamespaces) {
    for (const [namespace, keys] of Object.entries(tailwindNamespaces)) {
      if (keys.length === 0) {
        continue
      }

      lines.push(
        '',
        `export type ${tailwindNamespaceTypeName(namespace)} = ${formatStringUnion(keys)};`,
      )
    }
  }

  lines.push(
    '',
    `export type CssVarName = ${formatStringUnion([...cssVarSet])};`,
    `export type TokenPath = ${formatStringUnion(tokenPaths)};`,
  )

  return {
    filename: cssTypesFilename(cssFilename, mode),
    content: `${lines.join('\n')}\n`,
  }
}
