import ts from 'typescript'

import type { AstPatchEntry, AstPatchRequest, AstRange } from './types.ts'

type AstLayerVarNames = {
  ref: string
  system: string
  components: string
}

export type AstAnalysis = {
  patchMap: Record<string, AstPatchEntry>
  layerVars: AstLayerVarNames
}

const IDENTIFIER_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/
const INTEGER_KEY_RE = /^(?:0|[1-9]\d*)$/

function propNameText(name: ts.PropertyName): string | undefined {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name)) {
    return name.text
  }

  return undefined
}

function getLine(sf: ts.SourceFile, pos: number): number {
  return sf.getLineAndCharacterOfPosition(pos).line + 1
}

function isSimpleLiteral(node: ts.Expression): boolean {
  return (
    ts.isStringLiteral(node) ||
    ts.isNoSubstitutionTemplateLiteral(node) ||
    ts.isNumericLiteral(node) ||
    node.kind === ts.SyntaxKind.TrueKeyword ||
    node.kind === ts.SyntaxKind.FalseKeyword
  )
}

function isAliasExpression(node: ts.Expression, rootVars: Set<string>): boolean {
  let current: ts.Expression = node

  while (ts.isPropertyAccessExpression(current) || ts.isElementAccessExpression(current)) {
    current = current.expression
  }

  return ts.isIdentifier(current) && rootVars.has(current.text)
}

function getTokenCallName(node: ts.CallExpression): string | undefined {
  if (
    ts.isPropertyAccessExpression(node.expression) &&
    ts.isIdentifier(node.expression.expression) &&
    node.expression.expression.text === 'tokens'
  ) {
    return node.expression.name.text
  }

  return undefined
}

function unwrapChainableTokenCall(node: ts.Expression): ts.CallExpression | undefined {
  if (!ts.isCallExpression(node)) {
    return undefined
  }

  if (getTokenCallName(node)) {
    return node
  }

  // Handle chained `.describe(...)`, `.deprecate(...)`, `.extend(...)` on `tokens.*(...)`
  if (ts.isPropertyAccessExpression(node.expression)) {
    const method = node.expression.name.text

    if (method === 'describe' || method === 'deprecate' || method === 'extend') {
      return unwrapChainableTokenCall(node.expression.expression)
    }
  }

  return undefined
}

function parseObjectNode(
  sf: ts.SourceFile,
  code: string,
  obj: ts.ObjectLiteralExpression,
  prefix: string[],
  rootVars: Set<string>,
  patchMap: Record<string, AstPatchEntry>,
  themeKey?: string,
): void {
  for (const prop of obj.properties) {
    if (!ts.isPropertyAssignment(prop)) {
      continue
    }

    const name = propNameText(prop.name)

    if (!name) {
      continue
    }

    const path = [...prefix, name]
    const key = path.join('.')
    const mapKey = themeKey ? `theme:${themeKey}:${key}` : key
    const init = prop.initializer

    if (ts.isObjectLiteralExpression(init)) {
      parseObjectNode(sf, code, init, path, rootVars, patchMap, themeKey)
      continue
    }

    if (isAliasExpression(init, rootVars)) {
      const start = init.getStart(sf)
      const end = init.getEnd()
      patchMap[mapKey] = {
        key: mapKey,
        kind: themeKey ? 'theme-override' : 'alias',
        start,
        end,
        line: getLine(sf, start),
        raw: code.slice(start, end),
      }
      continue
    }

    const tokenCall = unwrapChainableTokenCall(init)

    if (tokenCall) {
      const callName = getTokenCallName(tokenCall)
      const arg = tokenCall.arguments[0]

      if (callName === 'generateColorScale' && arg && ts.isObjectLiteralExpression(arg)) {
        const start = arg.getStart(sf)
        const end = arg.getEnd()
        const options: Record<string, AstRange> = {}

        for (const optProp of arg.properties) {
          if (!ts.isPropertyAssignment(optProp)) {
            continue
          }

          const optName = propNameText(optProp.name)

          if (optName && isSimpleLiteral(optProp.initializer)) {
            const optStart = optProp.initializer.getStart(sf)
            const optEnd = optProp.initializer.getEnd()
            options[optName] = {
              start: optStart,
              end: optEnd,
              line: getLine(sf, optStart),
              raw: code.slice(optStart, optEnd),
            }
          }
        }

        patchMap[mapKey] = {
          key: mapKey,
          kind: 'scale-option',
          start,
          end,
          line: getLine(sf, start),
          raw: code.slice(start, end),
          scaleOptions: {
            objectEnd: end - 1,
            hasProperties: arg.properties.length > 0,
            options,
          },
        }
        continue
      }

      if (
        (callName === 'colorScale' ||
          callName === 'dimensionScale' ||
          callName === 'fontWeightScale' ||
          callName === 'durationScale' ||
          callName === 'numberScale') &&
        arg &&
        ts.isObjectLiteralExpression(arg)
      ) {
        for (const stepProp of arg.properties) {
          if (!ts.isPropertyAssignment(stepProp)) {
            continue
          }

          const stepName = propNameText(stepProp.name)

          if (!stepName) {
            continue
          }

          const stepKey = [...path, stepName].join('.')
          const stepMapKey = themeKey ? `theme:${themeKey}:${stepKey}` : stepKey
          const stepInit = stepProp.initializer

          if (isSimpleLiteral(stepInit)) {
            const start = stepInit.getStart(sf)
            const end = stepInit.getEnd()
            patchMap[stepMapKey] = {
              key: stepMapKey,
              kind: themeKey ? 'theme-override' : 'literal',
              start,
              end,
              line: getLine(sf, start),
              raw: code.slice(start, end),
            }
          } else {
            const start = stepInit.getStart(sf)
            patchMap[stepMapKey] = {
              key: stepMapKey,
              kind: 'readonly',
              start,
              end: stepInit.getEnd(),
              line: getLine(sf, start),
              raw: code.slice(start, stepInit.getEnd()),
            }
          }
        }

        continue
      }

      if (arg && isSimpleLiteral(arg)) {
        const start = arg.getStart(sf)
        const end = arg.getEnd()
        patchMap[mapKey] = {
          key: mapKey,
          kind: themeKey ? 'theme-override' : 'literal',
          start,
          end,
          line: getLine(sf, start),
          raw: code.slice(start, end),
        }
        continue
      }
    }

    // Fallback: record line number as read-only so Visual mode can jump to code.
    const start = init.getStart(sf)
    const end = init.getEnd()
    patchMap[mapKey] = {
      key: mapKey,
      kind: 'readonly',
      start,
      end,
      line: getLine(sf, start),
      raw: code.slice(start, end),
    }
  }
}

/**
 * Analyzes `recontent.config.ts` with the TypeScript parser and produces a map of
 * exact byte ranges for every patchable literal token, alias expression, OKLCH scale option,
 * and theme override.
 */
export function analyzeConfigAst(code: string): AstAnalysis {
  const sf = ts.createSourceFile(
    'recontent.config.ts',
    code,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  )
  const patchMap: Record<string, AstPatchEntry> = {}
  const layerVars: AstLayerVarNames = { ref: 'ref', system: 'system', components: 'components' }
  const rootVars = new Set<string>(['ref', 'system', 'components'])
  const themeDecls = new Map<string, { targetLayer: string; obj: ts.ObjectLiteralExpression }>()
  const axisDecls = new Map<
    string,
    Map<string, { targetLayer: string; obj: ts.ObjectLiteralExpression }>
  >()

  // Pass 1: discover variable names for layers and theme declarations.
  for (const stmt of sf.statements) {
    if (!ts.isVariableStatement(stmt)) {
      continue
    }

    for (const decl of stmt.declarationList.declarations) {
      if (
        !ts.isIdentifier(decl.name) ||
        !decl.initializer ||
        !ts.isCallExpression(decl.initializer)
      ) {
        continue
      }

      const varName = decl.name.text
      const call = decl.initializer
      const callee = ts.isIdentifier(call.expression) ? call.expression.text : undefined

      if (callee === 'defineReferenceTokens') {
        layerVars.ref = varName
        rootVars.add(varName)
      } else if (callee === 'defineSystemTokens') {
        layerVars.system = varName
        rootVars.add(varName)
      } else if (callee === 'defineComponentTokens') {
        layerVars.components = varName
        rootVars.add(varName)
      }
    }
  }

  // Pass 2: walk layer objects and theme definitions.
  for (const stmt of sf.statements) {
    if (!ts.isVariableStatement(stmt)) {
      continue
    }

    for (const decl of stmt.declarationList.declarations) {
      if (
        !ts.isIdentifier(decl.name) ||
        !decl.initializer ||
        !ts.isCallExpression(decl.initializer)
      ) {
        continue
      }

      const varName = decl.name.text
      const call = decl.initializer
      const callee = ts.isIdentifier(call.expression) ? call.expression.text : undefined

      if (
        callee === 'defineReferenceTokens' &&
        call.arguments[0] &&
        ts.isObjectLiteralExpression(call.arguments[0])
      ) {
        parseObjectNode(sf, code, call.arguments[0], ['ref'], rootVars, patchMap)
      } else if (
        callee === 'defineSystemTokens' &&
        call.arguments[0] &&
        ts.isObjectLiteralExpression(call.arguments[0])
      ) {
        parseObjectNode(sf, code, call.arguments[0], ['system'], rootVars, patchMap)
      } else if (
        callee === 'defineComponentTokens' &&
        call.arguments[0] &&
        ts.isObjectLiteralExpression(call.arguments[0])
      ) {
        parseObjectNode(sf, code, call.arguments[0], ['components'], rootVars, patchMap)
      } else if (
        callee === 'defineTheme' &&
        call.arguments.length >= 2 &&
        ts.isIdentifier(call.arguments[0]) &&
        ts.isObjectLiteralExpression(call.arguments[1])
      ) {
        const targetVar = call.arguments[0].text
        const targetLayer =
          targetVar === layerVars.components
            ? 'components'
            : targetVar === layerVars.ref
              ? 'ref'
              : 'system'
        themeDecls.set(varName, { targetLayer, obj: call.arguments[1] })
      } else if (
        callee === 'defineThemeAxis' &&
        call.arguments[0] &&
        ts.isObjectLiteralExpression(call.arguments[0])
      ) {
        const contexts = new Map<string, { targetLayer: string; obj: ts.ObjectLiteralExpression }>()

        for (const prop of call.arguments[0].properties) {
          if (
            ts.isPropertyAssignment(prop) &&
            propNameText(prop.name) === 'contexts' &&
            ts.isObjectLiteralExpression(prop.initializer)
          ) {
            for (const ctxProp of prop.initializer.properties) {
              if (!ts.isPropertyAssignment(ctxProp)) {
                continue
              }

              const ctxName = propNameText(ctxProp.name)

              if (!ctxName) {
                continue
              }

              if (
                ts.isCallExpression(ctxProp.initializer) &&
                ts.isIdentifier(ctxProp.initializer.expression) &&
                ctxProp.initializer.expression.text === 'defineTheme' &&
                ctxProp.initializer.arguments.length >= 2 &&
                ts.isIdentifier(ctxProp.initializer.arguments[0]) &&
                ts.isObjectLiteralExpression(ctxProp.initializer.arguments[1])
              ) {
                const targetVar = ctxProp.initializer.arguments[0].text
                const targetLayer =
                  targetVar === layerVars.components
                    ? 'components'
                    : targetVar === layerVars.ref
                      ? 'ref'
                      : 'system'
                contexts.set(ctxName, { targetLayer, obj: ctxProp.initializer.arguments[1] })
              } else if (ts.isIdentifier(ctxProp.initializer)) {
                const referenced = themeDecls.get(ctxProp.initializer.text)

                if (referenced) {
                  contexts.set(ctxName, referenced)
                }
              }
            }
          }
        }

        axisDecls.set(varName, contexts)
      }
    }
  }

  // Pass 3: resolve theme axis names from `defineConfig({ themes: ... })`.
  function registerThemesFromConfig(configObj: ts.ObjectLiteralExpression) {
    for (const prop of configObj.properties) {
      if (
        !ts.isPropertyAssignment(prop) ||
        propNameText(prop.name) !== 'themes' ||
        !ts.isObjectLiteralExpression(prop.initializer)
      ) {
        continue
      }

      for (const themeProp of prop.initializer.properties) {
        let axisOrThemeKey: string | undefined
        let expr: ts.Expression | undefined

        if (ts.isShorthandPropertyAssignment(themeProp)) {
          axisOrThemeKey = themeProp.name.text
          expr = themeProp.name
        } else if (ts.isPropertyAssignment(themeProp)) {
          axisOrThemeKey = propNameText(themeProp.name)
          expr = themeProp.initializer
        }

        if (!axisOrThemeKey || !expr) {
          continue
        }

        if (ts.isIdentifier(expr)) {
          const single = themeDecls.get(expr.text)

          if (single) {
            parseObjectNode(
              sf,
              code,
              single.obj,
              [single.targetLayer],
              rootVars,
              patchMap,
              axisOrThemeKey,
            )
            continue
          }

          const axis = axisDecls.get(expr.text)

          if (axis) {
            for (const [ctxName, ctxTarget] of axis) {
              parseObjectNode(
                sf,
                code,
                ctxTarget.obj,
                [ctxTarget.targetLayer],
                rootVars,
                patchMap,
                `${axisOrThemeKey}=${ctxName}`,
              )
            }
          }
        }
      }
    }
  }

  for (const stmt of sf.statements) {
    if (
      ts.isExportAssignment(stmt) &&
      ts.isCallExpression(stmt.expression) &&
      ts.isIdentifier(stmt.expression.expression) &&
      stmt.expression.expression.text === 'defineConfig' &&
      stmt.expression.arguments[0] &&
      ts.isObjectLiteralExpression(stmt.expression.arguments[0])
    ) {
      registerThemesFromConfig(stmt.expression.arguments[0])
    }
  }

  return { patchMap, layerVars }
}

/** Formats a token path (e.g. `['ref', 'color', 'blue', '500']`) as an idiomatic TypeScript alias expression. */
function formatAliasExpression(
  targetPath: string[],
  layerVars: AstLayerVarNames = { ref: 'ref', system: 'system', components: 'components' },
): string {
  if (targetPath.length === 0) {
    return ''
  }

  const [layer, ...rest] = targetPath
  let expr =
    layer === 'ref'
      ? layerVars.ref
      : layer === 'system'
        ? layerVars.system
        : layer === 'components'
          ? layerVars.components
          : layer

  for (const seg of rest) {
    if (INTEGER_KEY_RE.test(seg)) {
      expr += `[${seg}]`
    } else if (IDENTIFIER_RE.test(seg)) {
      expr += `.${seg}`
    } else {
      expr += `[${JSON.stringify(seg)}]`
    }
  }

  return expr
}

function formatLiteralReplacement(raw: string, value: string | number | boolean): string {
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value)
  }

  // Preserve original quote style (' vs ") when replacing a string literal.
  const quote = raw.startsWith('"') ? '"' : "'"
  const escaped = value.replaceAll('\\', '\\\\').replaceAll(quote, `\\${quote}`)

  return `${quote}${escaped}${quote}`
}

/**
 * Applies a lossless byte-range patch to `recontent.config.ts`, preserving all surrounding
 * comments, formatting, and quote style. Returns `null` if the target is not safely patchable.
 */
export function applyAstPatch(code: string, patch: AstPatchRequest): string | null {
  const { patchMap, layerVars } = analyzeConfigAst(code)

  if (patch.kind === 'literal') {
    const entry = patchMap[patch.key]

    if (entry?.kind !== 'literal') {
      return null
    }

    const replacement = formatLiteralReplacement(entry.raw, patch.value)

    return code.slice(0, entry.start) + replacement + code.slice(entry.end)
  }

  if (patch.kind === 'alias') {
    const entry = patchMap[patch.key]

    if (entry?.kind !== 'alias') {
      return null
    }

    const replacement = formatAliasExpression(patch.targetPath, layerVars)

    return code.slice(0, entry.start) + replacement + code.slice(entry.end)
  }

  if (patch.kind === 'scale-option') {
    const entry = patchMap[patch.key]

    if (entry?.kind !== 'scale-option' || !entry.scaleOptions) {
      return null
    }

    const existing = entry.scaleOptions.options[patch.option]

    if (existing) {
      const replacement = formatLiteralReplacement(existing.raw, patch.value)

      return code.slice(0, existing.start) + replacement + code.slice(existing.end)
    }

    // Insert new option property before the closing `}` of the options object.
    const formattedVal = formatLiteralReplacement("'", patch.value)
    const insertAt = entry.scaleOptions.objectEnd
    const rawBefore = code.slice(0, insertAt)
    const trimmedBefore = rawBefore.trimEnd()
    const trailingWs = rawBefore.slice(trimmedBefore.length)
    const needsComma = entry.scaleOptions.hasProperties && !trimmedBefore.endsWith(',')
    const insertion = `${needsComma ? ',' : ''} ${patch.option}: ${formattedVal}${trailingWs || ' '}`

    return trimmedBefore + insertion + code.slice(insertAt)
  }

  if (patch.kind === 'theme-override-literal' || patch.kind === 'theme-override-alias') {
    const mapKey = `theme:${patch.themeKey}:${patch.tokenKey}`
    const entry = patchMap[mapKey]

    if (entry?.kind !== 'theme-override') {
      return null
    }

    const replacement =
      patch.kind === 'theme-override-literal'
        ? formatLiteralReplacement(entry.raw, patch.value)
        : formatAliasExpression(patch.targetPath, layerVars)

    return code.slice(0, entry.start) + replacement + code.slice(entry.end)
  }

  return null
}
