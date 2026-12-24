import { parseSync } from 'oxc-parser'

import {
  extractCssComments,
  parseIgnoreDirectivesFromComments,
  type IgnoreDirective,
} from './ignore-directives.js'
import { buildLineStarts, offsetToLine } from './line-index.js'
import {
  CompositionNode,
  CssVarReference,
  DEFAULT_TRANSPARENT_HTML_TAGS,
  InlineStyleOccurrence,
  InlineStyleProperty,
  PatternConfig,
} from './model.js'
import {
  createImportResolver,
  type DsComponentImport,
  type DsImportRoot,
  type ImportResolution,
  type ImportResolver,
} from './resolve-imports.js'
import {
  isBarrelModuleSource,
  isLazyNonJsxModule,
  scanStaticImportSpecifiers,
} from './scan-imports.js'

export type ExtractCompositionTreeOptions = {
  /** Single file or multi-file map (e.g. `{ 'prototype.tsx': '...', 'components/Footer.tsx': '...' }`). */
  files?: Record<string, string>
  /**
   * Relative posix file paths to read lazily via `readFile` (mutually exclusive with `files`).
   * Allows discarding each file's source text immediately after parsing to keep peak memory low.
   */
  filePaths?: readonly string[]
  /** Lazy source reader paired with `filePaths`. */
  readFile?: (filePath: string) => string
  /** Optional project root directory for `tsconfig.json` `paths` / `baseUrl` resolution. */
  cwd?: string
  /** Optional pre-scanned set of existing non-JSX local files (relative posix paths). */
  existingLocalFiles?: ReadonlySet<string>
  /** Module specifiers treated as Design System imports (defaults to `['design-system']`). */
  dsSpecifiers?: readonly string[]
  /**
   * Relative posix paths of DS barrel/component entry files (e.g. `['src/components.ts']`)
   * so relative imports like `import { Button } from '../../components'` resolve as DS imports.
   */
  dsEntryFiles?: readonly string[]
  /** Exact DS component import metadata (from introspection or snapshot). */
  dsComponentImports?: readonly DsComponentImport[]
  /** DS import root configs (`importPath: { root, prefix? }`). */
  dsImportRoots?: readonly DsImportRoot[]
  /** Optional known DS component names for canonicalizing renamed subpath imports. */
  knownDsComponents?: readonly string[]
  /** Optional pattern config (`transparentComponents`, `transparentHtmlTags`, `maxInlineDepth`, `maxInlinedNodes`). */
  patternConfig?: PatternConfig
  /** Maximum depth when inlining local helper components (default 8). */
  maxInlineDepth?: number
  /** Maximum total inlined composition nodes before stopping further inlining (default 500_000). */
  maxInlinedNodes?: number
  /**
   * Allow bare unimported PascalCase identifiers matching `knownDsComponents` to resolve as DS.
   * Defaults to `false` (import-source identity is required).
   */
  allowBareKnownComponents?: boolean
  /**
   * Optional set of directly changed seed files (relative posix paths) for `--affected` runs.
   * When provided, non-affected CSS files are skipped without reading, JS/TS files are scanned
   * lightly for static import edges to compute the affected closure, and only files in the
   * affected closure are fully parsed and evaluated.
   */
  affectedSeeds?: ReadonlySet<string>
  /**
   * Optional cached scanner for raw static import/re-export specifiers (and barrel status for
   * non-JSX `.ts`/`.js` files) used during `--affected` candidate-graph construction so unchanged
   * files are not re-read from disk on repeated runs.
   */
  getFileImportScan?: (
    filePath: string,
  ) => { specifiers: readonly string[]; isBarrel: boolean } | undefined
}

export type ExtractionDiagnostics = {
  parseErrors: { file: string; message: string }[]
  unresolvedImports: { file: string; specifier: string }[]
  filesParsed: number
  barrelsParsed?: number
  filesSkipped: number
  inlinedNodes?: number
  inlineBudgetExceeded?: boolean
}

const DEFAULT_MAX_INLINE_DEPTH = 8
const DEFAULT_MAX_INLINED_NODES = 500_000

export type ExtractionResult = {
  tree: CompositionNode[]
  directives: IgnoreDirective[]
  /** File -> set of local files it imports (relative posix paths in `files`). */
  importEdges: Map<string, Set<string>>
  /** Exact affected files (`{seeds ∩ allFiles} ∪ transitive importers`) when `affectedSeeds` is set. */
  affectedFiles?: Set<string>
  diagnostics: ExtractionDiagnostics
}

function computeReverseClosure(
  seeds: ReadonlySet<string>,
  allFiles: ReadonlySet<string>,
  edges: ReadonlyMap<string, ReadonlySet<string>>,
): Set<string> {
  const reverseGraph = new Map<string, Set<string>>()

  for (const [importer, targets] of edges) {
    for (const target of targets) {
      let dependents = reverseGraph.get(target)

      if (!dependents) {
        dependents = new Set()
        reverseGraph.set(target, dependents)
      }

      dependents.add(importer)
    }
  }

  const visited = new Set<string>()
  const queue: string[] = []

  for (const seed of seeds) {
    if ((allFiles.has(seed) || reverseGraph.has(seed)) && !visited.has(seed)) {
      visited.add(seed)
      queue.push(seed)
    }
  }

  for (let i = 0; i < queue.length; i++) {
    const dependents = reverseGraph.get(queue[i])

    if (!dependents) {
      continue
    }

    for (const dep of dependents) {
      if (!visited.has(dep)) {
        visited.add(dep)
        queue.push(dep)
      }
    }
  }

  const affected = new Set<string>()

  for (const file of visited) {
    if (allFiles.has(file)) {
      affected.add(file)
    }
  }

  return affected
}

function computeForwardClosure(
  startFiles: ReadonlySet<string>,
  edges: ReadonlyMap<string, ReadonlySet<string>>,
): Set<string> {
  const closure = new Set<string>(startFiles)
  const queue = [...startFiles]

  for (let i = 0; i < queue.length; i++) {
    const targets = edges.get(queue[i])

    if (!targets) {
      continue
    }

    for (const target of targets) {
      if (!closure.has(target)) {
        closure.add(target)
        queue.push(target)
      }
    }
  }

  return closure
}

// ---------------------------------------------------------------------------
// Style detection helpers
// ---------------------------------------------------------------------------

/** Standard W3C CSS Color Level 4 named colors (excluding `transparent`, `currentcolor`, `inherit`). */
const CSS_NAMED_COLORS = new Set([
  'aliceblue',
  'antiquewhite',
  'aqua',
  'aquamarine',
  'azure',
  'beige',
  'bisque',
  'black',
  'blanchedalmond',
  'blue',
  'blueviolet',
  'brown',
  'burlywood',
  'cadetblue',
  'chartreuse',
  'chocolate',
  'coral',
  'cornflowerblue',
  'cornsilk',
  'crimson',
  'cyan',
  'darkblue',
  'darkcyan',
  'darkgoldenrod',
  'darkgray',
  'darkgreen',
  'darkgrey',
  'darkkhaki',
  'darkmagenta',
  'darkolivegreen',
  'darkorange',
  'darkorchid',
  'darkred',
  'darksalmon',
  'darkseagreen',
  'darkslateblue',
  'darkslategray',
  'darkslategrey',
  'darkturquoise',
  'darkviolet',
  'deeppink',
  'deepskyblue',
  'dimgray',
  'dimgrey',
  'dodgerblue',
  'firebrick',
  'floralwhite',
  'forestgreen',
  'fuchsia',
  'gainsboro',
  'ghostwhite',
  'gold',
  'goldenrod',
  'gray',
  'green',
  'greenyellow',
  'grey',
  'honeydew',
  'hotpink',
  'indianred',
  'indigo',
  'ivory',
  'khaki',
  'lavender',
  'lavenderblush',
  'lawngreen',
  'lemonchiffon',
  'lightblue',
  'lightcoral',
  'lightcyan',
  'lightgoldenrodyellow',
  'lightgray',
  'lightgreen',
  'lightgrey',
  'lightpink',
  'lightsalmon',
  'lightseagreen',
  'lightskyblue',
  'lightslategray',
  'lightslategrey',
  'lightsteelblue',
  'lightyellow',
  'lime',
  'limegreen',
  'linen',
  'magenta',
  'maroon',
  'mediumaquamarine',
  'mediumblue',
  'mediumorchid',
  'mediumpurple',
  'mediumseagreen',
  'mediumslateblue',
  'mediumspringgreen',
  'mediumturquoise',
  'mediumvioletred',
  'midnightblue',
  'mintcream',
  'mistyrose',
  'moccasin',
  'navajowhite',
  'navy',
  'oldlace',
  'olive',
  'olivedrab',
  'orange',
  'orangered',
  'orchid',
  'palegoldenrod',
  'palegreen',
  'paleturquoise',
  'palevioletred',
  'papayawhip',
  'peachpuff',
  'peru',
  'pink',
  'plum',
  'powderblue',
  'purple',
  'rebeccapurple',
  'red',
  'rosybrown',
  'royalblue',
  'saddlebrown',
  'salmon',
  'sandybrown',
  'seagreen',
  'seashell',
  'sienna',
  'silver',
  'skyblue',
  'slateblue',
  'slategray',
  'slategrey',
  'snow',
  'springgreen',
  'steelblue',
  'tan',
  'teal',
  'thistle',
  'tomato',
  'turquoise',
  'violet',
  'wheat',
  'white',
  'whitesmoke',
  'yellow',
  'yellowgreen',
])

const COLOR_FUNC_OR_HEX_RE =
  /(?:#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b|\b(?:rgba?|hsla?|oklch|oklab|lab|lch|hwb|color)\s*\()/i
const CSS_WORD_TOKEN_RE = /[a-zA-Z0-9_-]+/g
const NON_ZERO_LEN_RE = /(?:^|[\s,(/])-?(?:[1-9]\d*(?:\.\d+)?|0?\.\d+)(?:px|rem|em)\b/i
const NON_ZERO_NUM_RE = /^-?(?:[1-9]\d*(?:\.\d+)?|0?\.\d+)$/

const COLOR_PROP_KEY_RE =
  /^(?:color|fill|stroke|outline|outlineColor|outline-color|border(?:(?:Top|Right|Bottom|Left|Inline|InlineStart|InlineEnd|Block|BlockStart|BlockEnd)?(?:Color)?|(?:-(?:top|right|bottom|left|inline|inline-start|inline-end|block|block-start|block-end))?(?:-color)?))$/
const BG_PROP_KEY_RE = /^(?:background|backgroundColor|background-color)$/
const SPACING_PROP_KEY_RE =
  /^(?:(?:padding|margin)(?:(?:Top|Right|Bottom|Left|Inline|InlineStart|InlineEnd|Block|BlockStart|BlockEnd)|(?:-(?:top|right|bottom|left|inline|inline-start|inline-end|block|block-start|block-end)))?|gap|rowGap|columnGap|row-gap|column-gap)$/
const RADIUS_PROP_KEY_RE =
  /^(?:border(?:TopLeft|TopRight|BottomLeft|BottomRight|StartStart|StartEnd|EndStart|EndEnd)?Radius|border(?:-(?:top-left|top-right|bottom-left|bottom-right|start-start|start-end|end-start|end-end))?-radius)$/
const TYPOGRAPHY_PROP_KEY_RE =
  /^(?:fontSize|font-size|fontFamily|font-family|fontWeight|font-weight|lineHeight|line-height|letterSpacing|letter-spacing|font)$/
const SHADOW_PROP_KEY_RE = /^(?:boxShadow|box-shadow|textShadow|text-shadow)$/
const BORDER_PROP_KEY_RE =
  /^(?:border(?:(?:Top|Right|Bottom|Left|Inline|InlineStart|InlineEnd|Block|BlockStart|BlockEnd)?Width|(?:Top|Right|Bottom|Left|Inline|InlineStart|InlineEnd|Block|BlockStart|BlockEnd))?|border(?:-(?:top|right|bottom|left|inline|inline-start|inline-end|block|block-start|block-end))?(?:-width)?|outlineWidth|outline-width)$/

const TW_COLOR_RE =
  /\b(?:text|border|ring|outline|fill|stroke|accent|caret|decoration|divide)-\[(?:#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})|(?:rgba?|hsla?|oklch|oklab|lab|lch|hwb|color)\([^)]+\))\]/gi
const TW_BG_RE =
  /\bbg-\[(?:#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})|(?:rgba?|hsla?|oklch|oklab|lab|lch|hwb|color)\([^)]+\))\]/gi
const TW_SPACING_RE =
  /\b(?:p|px|py|pt|pr|pb|pl|ps|pe|m|mx|my|mt|mr|mb|ml|ms|me|gap|gap-x|gap-y|space-x|space-y|w|h|min-w|max-w|min-h|max-h)-\[-?(?:[1-9]\d*(?:\.\d+)?|0?\.\d+)(?:px|rem|em)\]/gi
const TW_RADIUS_RE = /\brounded(?:-[a-z]+)?-\[(?:[1-9]\d*(?:\.\d+)?|0?\.\d+)(?:px|rem|em)\]/gi
const TW_TYPOGRAPHY_RE =
  /\b(?:text|leading|tracking)-\[(?:[1-9]\d*(?:\.\d+)?|0?\.\d+)(?:px|rem|em)\]/gi
const TW_SHADOW_RE = /\bshadow-\[[^\]]+\]/gi
const TW_BORDER_RE = /\bborder(?:-[trblxyse])?-\[(?:[1-9]\d*(?:\.\d+)?|0?\.\d+)(?:px|rem|em)\]/gi

const CSS_VAR_CALL_RE = /var\(\s*(--[a-zA-Z0-9_-]+)/gi

function extractCssVarRefs(
  val: string,
  property: string | undefined,
  sourceLoc: string | undefined,
): CssVarReference[] {
  if (!val.includes('--')) {
    return []
  }

  const refs: CssVarReference[] = []
  CSS_VAR_CALL_RE.lastIndex = 0
  let match: RegExpExecArray | null

  while ((match = CSS_VAR_CALL_RE.exec(val)) !== null) {
    refs.push({
      name: match[1],
      ...(property !== undefined ? { property } : {}),
      ...(sourceLoc !== undefined ? { sourceLoc } : {}),
    })
  }

  return refs
}

function stripCssVarCalls(val: string): string {
  if (!val.includes('var(') && !val.includes('VAR(') && !/var\s*\(/i.test(val)) {
    return val
  }

  let out = ''
  let i = 0

  while (i < val.length) {
    if (
      (i === 0 || !/[a-zA-Z0-9_-]/.test(val[i - 1])) &&
      val.slice(i, i + 4).toLowerCase() === 'var('
    ) {
      let j = i + 4

      while (j < val.length && /\s/.test(val[j])) {
        j++
      }

      if (val[j] === '-' && val[j + 1] === '-') {
        let depth = 1
        j += 2

        while (j < val.length && depth > 0) {
          if (val[j] === '(') {
            depth++
          } else if (val[j] === ')') {
            depth--
          }

          j++
        }

        out += ' '
        i = j
        continue
      }
    }

    out += val[i]
    i++
  }

  return out
}

function hasHardcodedColor(stripped: string): boolean {
  if (!stripped) {
    return false
  }

  if (COLOR_FUNC_OR_HEX_RE.test(stripped)) {
    return true
  }

  CSS_WORD_TOKEN_RE.lastIndex = 0
  let match: RegExpExecArray | null

  while ((match = CSS_WORD_TOKEN_RE.exec(stripped)) !== null) {
    if (CSS_NAMED_COLORS.has(match[0].toLowerCase())) {
      return true
    }
  }

  return false
}

function detectTailwindArbitraryOccurrences(
  className: string,
  baseOffset: number,
  filePath: string,
  lineStarts: readonly number[],
): InlineStyleOccurrence[] {
  const occurrences: InlineStyleOccurrence[] = []
  const patterns: [InlineStyleProperty, RegExp][] = [
    ['color', TW_COLOR_RE],
    ['background', TW_BG_RE],
    ['spacing', TW_SPACING_RE],
    ['radius', TW_RADIUS_RE],
    ['typography', TW_TYPOGRAPHY_RE],
    ['shadow', TW_SHADOW_RE],
    ['border', TW_BORDER_RE],
  ]

  for (const [category, re] of patterns) {
    re.lastIndex = 0
    let match: RegExpExecArray | null

    while ((match = re.exec(className)) !== null) {
      occurrences.push({
        category,
        property: match[0],
        sourceLoc: formatLoc(filePath, lineStarts, baseOffset + match.index),
      })
    }
  }

  return occurrences
}

function classifyStylePropValue(
  key: string,
  val: string | number,
): InlineStyleProperty | undefined {
  if (typeof val === 'string') {
    const stripped = stripCssVarCalls(val).trim()

    if (!stripped) {
      return undefined
    }

    if (COLOR_PROP_KEY_RE.test(key) && hasHardcodedColor(stripped)) {
      return 'color'
    }

    if (BG_PROP_KEY_RE.test(key) && hasHardcodedColor(stripped)) {
      return 'background'
    }

    if (
      SPACING_PROP_KEY_RE.test(key) &&
      (NON_ZERO_LEN_RE.test(stripped) || NON_ZERO_NUM_RE.test(stripped))
    ) {
      return 'spacing'
    }

    if (
      RADIUS_PROP_KEY_RE.test(key) &&
      (NON_ZERO_LEN_RE.test(stripped) || NON_ZERO_NUM_RE.test(stripped))
    ) {
      return 'radius'
    }

    if (
      SHADOW_PROP_KEY_RE.test(key) &&
      !/^(?:none|inherit|initial|unset|revert)$/i.test(stripped)
    ) {
      return 'shadow'
    }

    if (TYPOGRAPHY_PROP_KEY_RE.test(key)) {
      if (
        /^(?:fontFamily|font-family|font)$/i.test(key) &&
        !/^(?:inherit|initial|unset|revert)$/i.test(stripped)
      ) {
        return 'typography'
      }

      if (NON_ZERO_LEN_RE.test(stripped) || NON_ZERO_NUM_RE.test(stripped)) {
        return 'typography'
      }
    }

    if (
      BORDER_PROP_KEY_RE.test(key) &&
      (NON_ZERO_LEN_RE.test(stripped) || NON_ZERO_NUM_RE.test(stripped))
    ) {
      return 'border'
    }

    return undefined
  }

  // Numeric literal (React / vanilla-extract treats non-zero numbers as px)
  if (val === 0) {
    return undefined
  }

  if (SPACING_PROP_KEY_RE.test(key)) {
    return 'spacing'
  }

  if (RADIUS_PROP_KEY_RE.test(key)) {
    return 'radius'
  }

  if (TYPOGRAPHY_PROP_KEY_RE.test(key)) {
    return 'typography'
  }

  if (BORDER_PROP_KEY_RE.test(key)) {
    return 'border'
  }

  return undefined
}

// ---------------------------------------------------------------------------
// Line/column helpers
// ---------------------------------------------------------------------------

function formatLoc(filePath: string, lineStarts: readonly number[], offset: number): string {
  const line = offsetToLine(lineStarts, offset)
  const col = offset - (lineStarts[line - 1] ?? 0) + 1

  return `${filePath}:${line}:${col}`
}

// ---------------------------------------------------------------------------
// CSS & .css.ts extraction
// ---------------------------------------------------------------------------

function extractCssNodes(filePath: string, css: string): CompositionNode[] {
  const lineStarts = buildLineStarts(css)
  const nodes: CompositionNode[] = []
  let i = 0
  const len = css.length

  while (i < len) {
    // Skip comments without disturbing offsets
    if (css[i] === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2)
      i = end === -1 ? len : end + 2
      continue
    }

    // Skip strings
    if (css[i] === '"' || css[i] === "'") {
      const q = css[i++]

      while (i < len && css[i] !== q) {
        if (css[i] === '\\') {
          i++
        }

        i++
      }

      i++
      continue
    }

    // Look for property declaration `prop: value;` inside blocks
    if (/[a-zA-Z-]/.test(css[i])) {
      const propStart = i

      while (i < len && /[a-zA-Z0-9_-]/.test(css[i])) {
        i++
      }

      const propName = css.slice(propStart, i).toLowerCase()
      let ws = i

      while (ws < len && (css[ws] === ' ' || css[ws] === '\t')) {
        ws++
      }

      if (css[ws] === ':' && !propName.startsWith('--')) {
        // Avoid pseudo-classes like `:hover {` by checking if `;` or `}` comes before `{`
        let valPos = ws + 1
        let hasOpenBrace = false

        while (valPos < len && css[valPos] !== ';' && css[valPos] !== '}') {
          const ch = css[valPos]

          if (ch === '"' || ch === "'") {
            const quote = ch
            valPos++

            while (valPos < len) {
              if (css[valPos] === '\\') {
                valPos += 2
                continue
              }

              if (css[valPos] === quote) {
                valPos++
                break
              }

              valPos++
            }

            continue
          }

          if (ch === '{') {
            hasOpenBrace = true
            break
          }

          if (ch === '/' && css[valPos + 1] === '*') {
            const end = css.indexOf('*/', valPos + 2)
            valPos = end === -1 ? len : end + 2
            continue
          }

          valPos++
        }

        if (!hasOpenBrace) {
          const rawVal = css
            .slice(ws + 1, valPos)
            .replaceAll(/\/\*[\s\S]*?\*\//g, '')
            .trim()
          const kind = classifyStylePropValue(propName, rawVal)
          const sourceLoc = formatLoc(filePath, lineStarts, propStart)
          const cssVarReferences = extractCssVarRefs(rawVal, propName, sourceLoc)

          if (kind || cssVarReferences.length > 0) {
            nodes.push({
              kind: 'html',
              tag: 'style',
              ...(kind
                ? {
                    inlineStyleProperties: [kind],
                    inlineStyleOccurrences: [
                      {
                        category: kind,
                        property: propName,
                        value: rawVal,
                        sourceLoc,
                      },
                    ],
                  }
                : {}),
              ...(cssVarReferences.length > 0 ? { cssVarReferences } : {}),
              styleSignature: `${propName}:${rawVal}`,
              sourceLoc,
              children: [],
            })
          }

          i = valPos + 1
          continue
        }
      }

      continue
    }

    i++
  }

  return nodes
}

// ---------------------------------------------------------------------------
// Generic AST types (oxc-parser ESTree nodes)
// ---------------------------------------------------------------------------

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AstNode = Record<string, any>

function unwrapExpression(node: AstNode | null | undefined): AstNode | null {
  let cur = node ?? null

  while (cur) {
    if (
      cur.type === 'ParenthesizedExpression' ||
      cur.type === 'TSAsExpression' ||
      cur.type === 'TSSatisfiesExpression' ||
      cur.type === 'TSNonNullExpression' ||
      cur.type === 'TSTypeAssertion'
    ) {
      cur = cur.expression ?? null
      continue
    }

    break
  }

  return cur
}

function getPropertyKeyName(prop: AstNode): string | undefined {
  if (!prop.key) {
    return undefined
  }

  if (prop.computed) {
    if (prop.key.type === 'Literal' && typeof prop.key.value === 'string') {
      return prop.key.value
    }

    return undefined
  }

  if (prop.key.type === 'Identifier') {
    return prop.key.name
  }

  if (prop.key.type === 'Literal' && typeof prop.key.value === 'string') {
    return prop.key.value
  }

  return undefined
}

function getStaticLiteral(node: AstNode | null | undefined): string | number | boolean | undefined {
  const expr = unwrapExpression(node)

  if (!expr) {
    return undefined
  }

  if (expr.type === 'Literal') {
    if (
      typeof expr.value === 'string' ||
      typeof expr.value === 'number' ||
      typeof expr.value === 'boolean'
    ) {
      return expr.value
    }

    return undefined
  }

  if (
    expr.type === 'TemplateLiteral' &&
    Array.isArray(expr.expressions) &&
    expr.expressions.length === 0 &&
    Array.isArray(expr.quasis) &&
    expr.quasis.length === 1
  ) {
    return expr.quasis[0]?.value?.cooked ?? expr.quasis[0]?.value?.raw
  }

  if (
    expr.type === 'UnaryExpression' &&
    expr.operator === '-' &&
    expr.argument?.type === 'Literal' &&
    typeof expr.argument.value === 'number'
  ) {
    return -expr.argument.value
  }

  return undefined
}

function isNullishLiteral(node: AstNode | null | undefined): boolean {
  const expr = unwrapExpression(node)

  if (!expr) {
    return false
  }

  return (
    (expr.type === 'Identifier' && expr.name === 'undefined') ||
    (expr.type === 'Literal' && expr.value === null)
  )
}

/**
 * Extracts static string/number literals from a style property value expression,
 * including `ConditionalExpression` when both branches are static literals/nullish.
 */
function extractStaticStyleLiterals(node: AstNode | null | undefined): (string | number)[] {
  const expr = unwrapExpression(node)

  if (!expr) {
    return []
  }

  const lit = getStaticLiteral(expr)

  if (typeof lit === 'string' || typeof lit === 'number') {
    return [lit]
  }

  if (expr.type === 'ConditionalExpression') {
    const leftNullish = isNullishLiteral(expr.consequent)
    const leftLits = leftNullish ? [] : extractStaticStyleLiterals(expr.consequent)

    if (!leftNullish && leftLits.length === 0) {
      return []
    }

    const rightNullish = isNullishLiteral(expr.alternate)
    const rightLits = rightNullish ? [] : extractStaticStyleLiterals(expr.alternate)

    if (!rightNullish && rightLits.length === 0) {
      return []
    }

    return [...leftLits, ...rightLits]
  }

  return []
}

function detectStyleMetaFromObjectExpression(
  objExpr: AstNode,
  filePath: string,
  lineStarts: readonly number[],
): {
  occurrences: InlineStyleOccurrence[]
  cssVarReferences: CssVarReference[]
  styleProps: Record<string, string | number>
} {
  const occurrences: InlineStyleOccurrence[] = []
  const cssVarReferences: CssVarReference[] = []
  const styleProps: Record<string, string | number> = {}

  if (objExpr.type !== 'ObjectExpression' || !Array.isArray(objExpr.properties)) {
    return { occurrences, cssVarReferences, styleProps }
  }

  for (const prop of objExpr.properties) {
    if (prop.type !== 'Property') {
      continue
    }

    const key = getPropertyKeyName(prop)

    if (!key) {
      continue
    }

    const lits = extractStaticStyleLiterals(prop.value)

    if (lits.length === 0) {
      continue
    }

    if (lits.length === 1) {
      styleProps[key] = lits[0]
    }

    const sourceLoc = formatLoc(filePath, lineStarts, prop.start ?? prop.value?.start ?? 0)
    let matchedCategory: InlineStyleProperty | undefined
    const matchedValues: string[] = []

    for (const lit of lits) {
      if (typeof lit === 'string') {
        cssVarReferences.push(...extractCssVarRefs(lit, key, sourceLoc))
      }

      const kind = classifyStylePropValue(key, lit)

      if (kind) {
        matchedCategory ??= kind
        const str = String(lit)

        if (!matchedValues.includes(str)) {
          matchedValues.push(str)
        }
      }
    }

    if (matchedCategory) {
      occurrences.push({
        category: matchedCategory,
        property: key,
        value: matchedValues.join(' | '),
        sourceLoc,
      })
    }
  }

  return { occurrences, cssVarReferences, styleProps }
}

const VANILLA_EXTRACT_CALLEES = new Set(['style', 'styleVariants', 'globalStyle', 'recipe'])

function extractVanillaExtractNodes(
  filePath: string,
  code: string,
  program: AstNode,
): CompositionNode[] {
  const lineStarts = buildLineStarts(code)
  const nodes: CompositionNode[] = []

  function walkStyleObject(obj: AstNode): void {
    if (!obj || typeof obj !== 'object') {
      return
    }

    if (obj.type === 'ArrayExpression' && Array.isArray(obj.elements)) {
      for (const el of obj.elements) {
        walkStyleObject(unwrapExpression(el)!)
      }

      return
    }

    if (obj.type === 'CallExpression' && Array.isArray(obj.arguments)) {
      for (const arg of obj.arguments) {
        walkStyleObject(unwrapExpression(arg)!)
      }

      return
    }

    if (obj.type !== 'ObjectExpression' || !Array.isArray(obj.properties)) {
      return
    }

    for (const prop of obj.properties) {
      if (prop.type !== 'Property') {
        continue
      }

      const key = getPropertyKeyName(prop)
      const val = unwrapExpression(prop.value)

      if (!key || !val) {
        continue
      }

      if (
        val.type === 'ObjectExpression' ||
        val.type === 'ArrayExpression' ||
        val.type === 'CallExpression'
      ) {
        walkStyleObject(val)
        continue
      }

      const lits = extractStaticStyleLiterals(val)

      if (lits.length === 0) {
        continue
      }

      const sourceLoc = formatLoc(filePath, lineStarts, prop.start ?? val.start ?? 0)
      let matchedCategory: InlineStyleProperty | undefined
      const matchedValues: string[] = []
      const cssVarReferences: CssVarReference[] = []

      for (const lit of lits) {
        if (typeof lit === 'string') {
          cssVarReferences.push(...extractCssVarRefs(lit, key, sourceLoc))
        }

        const kind = classifyStylePropValue(key, lit)

        if (kind) {
          matchedCategory ??= kind
          const str = String(lit)

          if (!matchedValues.includes(str)) {
            matchedValues.push(str)
          }
        }
      }

      if (matchedCategory || cssVarReferences.length > 0) {
        const displayVal =
          matchedValues.length > 0 ? matchedValues.join(' | ') : lits.map(String).join(' | ')
        nodes.push({
          kind: 'html',
          tag: 'style',
          ...(matchedCategory
            ? {
                inlineStyleProperties: [matchedCategory],
                inlineStyleOccurrences: [
                  {
                    category: matchedCategory,
                    property: key,
                    value: displayVal,
                    sourceLoc,
                  },
                ],
              }
            : {}),
          ...(cssVarReferences.length > 0 ? { cssVarReferences } : {}),
          styleSignature: `${key}:${displayVal}`,
          sourceLoc,
          children: [],
        })
      }
    }
  }

  function visitAst(node: AstNode | null | undefined): void {
    if (!node || typeof node !== 'object') {
      return
    }

    if (node.type === 'CallExpression') {
      const callee = node.callee
      const calleeName =
        callee?.type === 'Identifier'
          ? callee.name
          : callee?.type === 'MemberExpression' && callee.property?.type === 'Identifier'
            ? callee.property.name
            : undefined

      if (calleeName && VANILLA_EXTRACT_CALLEES.has(calleeName) && Array.isArray(node.arguments)) {
        for (const arg of node.arguments) {
          walkStyleObject(unwrapExpression(arg)!)
        }

        return
      }
    }

    for (const key in node) {
      if (key === 'start' || key === 'end' || key === 'type' || key === 'loc') {
        continue
      }

      const child = node[key]

      if (Array.isArray(child)) {
        for (const item of child) {
          if (item && typeof item === 'object' && typeof item.type === 'string') {
            visitAst(item)
          }
        }
      } else if (child && typeof child === 'object' && typeof child.type === 'string') {
        visitAst(child)
      }
    }
  }

  visitAst(program)

  return nodes
}

// ---------------------------------------------------------------------------
// Compact Single-Parse IR (full ASTs are never retained across files)
// ---------------------------------------------------------------------------

type IrLocalTarget =
  | { kind: 'local-def'; name: string }
  | { kind: 'local-import'; file: string; exportName: string; subPath?: string }
  | { kind: 'local-ns'; file: string; exportName: string }

type IrNode =
  | { kind: 'static'; node: CompositionNode }
  | {
      kind: 'element'
      elementKind: 'html' | 'ds' | 'opaque-custom'
      tagOrComponent: string
      props?: Record<string, string | boolean | number>
      presentProps?: string[]
      styleProps?: Record<string, string | number>
      hasSpreadProps?: boolean
      hasDynamicChildren?: boolean
      hasTextChildren?: boolean
      inlineStyleProperties?: InlineStyleProperty[]
      inlineStyleOccurrences?: InlineStyleOccurrence[]
      cssVarReferences?: CssVarReference[]
      textSample?: string
      sourceLoc: string
      spreadSources?: ('props' | 'rest')[]
      explicitAttrNames?: string[]
      jsxProps?: [string, IrNode[]][]
      bodyChildren: IrNode[]
    }
  | {
      kind: 'fragment'
      hasDynamicChildren?: boolean
      sourceLoc: string
      children: IrNode[]
    }
  | {
      kind: 'branch'
      branches: IrNode[][]
      sourceLoc?: string
    }
  | {
      kind: 'slot-ref'
      propName: string
      /** True when directly inside JSX children so an empty slot marks `hasDynamicChildren`. */
      markDynamicIfEmpty?: boolean
    }
  | {
      kind: 'local-call'
      tagName: string
      target: IrLocalTarget
      props?: Record<string, string | boolean | number>
      presentProps?: string[]
      styleProps?: Record<string, string | number>
      hasSpreadProps?: boolean
      hasDynamicChildren?: boolean
      hasTextChildren?: boolean
      inlineStyleProperties?: InlineStyleProperty[]
      inlineStyleOccurrences?: InlineStyleOccurrence[]
      cssVarReferences?: CssVarReference[]
      textSample?: string
      sourceLoc: string
      spreadSources?: ('props' | 'rest')[]
      explicitAttrNames?: string[]
      jsxProps?: [string, IrNode[]][]
      bodyChildren: IrNode[]
    }

type CompiledComponentDef = {
  name: string
  exported: boolean
  body: IrNode[]
  /** Compiled default JSX expressions for destructured props referenced in `body`. */
  propDefaults?: Map<string, IrNode[]>
  /** Destructured prop names excluded from `...rest` forwarding. */
  destructuredProps?: Set<string>
}

type RawComponentDef = {
  name: string
  start: number
  exported: boolean
  fnNode: AstNode
}

type FileImportInfo = {
  /** Local identifier -> canonical DS component name. */
  dsNamed: Map<string, string>
  /** Confirmed DS namespace identifiers (`import * as DS from 'design-system'`). */
  dsNamespaces: Set<string>
  /** Local identifier -> `{ file, exportName }` for local project files. */
  localImports: Map<string, { file: string; exportName: string }>
  /** Local identifier -> namespace local file (`import * as Mod from './Mod'`). */
  localNamespaces: Map<string, string>
  /** Local identifiers imported from non-DS external packages or unresolved local paths. */
  nonDsImports: Set<string>
}

type FileExportEntry =
  | { kind: 'local'; localName: string }
  | { kind: 'reexport'; file: string; exportName: string }
  | { kind: 'reexport-ns'; file: string }
  | { kind: 'ds'; component: string }
  | { kind: 'ds-namespace' }

type FileIndex = {
  filePath: string
  /** Compiled component definitions by local name (including anonymous `__default__`). */
  defs: Map<string, CompiledComponentDef>
  /** Exported name (`default` or named) -> local def name, re-export target, or DS component. */
  exports: Map<string, FileExportEntry>
  /** Local imports needed for `import { X } from './Y'; export { X }` re-export chains. */
  localImports: Map<string, { file: string; exportName: string }>
  /** Local namespace imports needed for `import * as M from './M'; export { M }` re-export chains. */
  localNamespaces: Map<string, string>
  /** DS named/default imports needed for `import { X } from 'ui'; export { X }` re-export chains. */
  dsNamed: Map<string, string>
  /** DS namespace imports needed for `import * as UI from 'ui'; export { UI }` re-export chains. */
  dsNamespaces: Set<string>
  /** `export * from './mod'` target local files. */
  starReexports: string[]
  /** `export * from 'ui'` DS specifiers. */
  dsStarReexports: string[]
  /** Remaining unvisited JSX expressions swept from outside component return statements. */
  looseJsx: IrNode[]
}

const COMPONENT_WRAPPER_CALLS = new Set(['memo', 'forwardRef', 'observer', 'styled'])

function unwrapComponentInit(init: AstNode | null | undefined): AstNode | null {
  const expr = unwrapExpression(init)

  if (!expr) {
    return null
  }

  if (expr.type === 'ArrowFunctionExpression' || expr.type === 'FunctionExpression') {
    return expr
  }

  if (expr.type === 'ClassExpression') {
    return findClassRenderMethod(expr)
  }

  if (
    expr.type === 'CallExpression' &&
    Array.isArray(expr.arguments) &&
    expr.arguments.length > 0
  ) {
    const callee = expr.callee
    const calleeName =
      callee?.type === 'Identifier'
        ? callee.name
        : callee?.type === 'MemberExpression' && callee.property?.type === 'Identifier'
          ? callee.property.name
          : undefined

    // `Object.assign(BaseComponent, { Sub })`
    if (
      callee?.type === 'MemberExpression' &&
      callee.object?.type === 'Identifier' &&
      callee.object.name === 'Object' &&
      callee.property?.type === 'Identifier' &&
      callee.property.name === 'assign'
    ) {
      return unwrapComponentInit(expr.arguments[0])
    }

    if (calleeName && COMPONENT_WRAPPER_CALLS.has(calleeName)) {
      return unwrapComponentInit(expr.arguments[0])
    }
  }

  return null
}

function findClassRenderMethod(classNode: AstNode): AstNode | null {
  const body = classNode.body?.body

  if (!Array.isArray(body)) {
    return null
  }

  for (const member of body) {
    if (
      member.type === 'MethodDefinition' &&
      member.key?.type === 'Identifier' &&
      member.key.name === 'render' &&
      member.value?.type === 'FunctionExpression'
    ) {
      return member.value
    }
  }

  return null
}

function collectPatternBindings(pattern: AstNode | null | undefined, out: Set<string>): void {
  if (!pattern || typeof pattern !== 'object') {
    return
  }

  switch (pattern.type) {
    case 'Identifier': {
      out.add(pattern.name)
      break
    }
    case 'ObjectPattern': {
      for (const prop of pattern.properties ?? []) {
        if (prop.type === 'RestElement') {
          collectPatternBindings(prop.argument, out)
        } else {
          collectPatternBindings(prop.value, out)
        }
      }

      break
    }
    case 'ArrayPattern': {
      for (const el of pattern.elements ?? []) {
        collectPatternBindings(el, out)
      }

      break
    }
    case 'AssignmentPattern': {
      collectPatternBindings(pattern.left, out)
      break
    }
    case 'RestElement': {
      collectPatternBindings(pattern.argument, out)
      break
    }
  }
}

function collectFunctionLocalBindings(fnNode: AstNode): Set<string> {
  const locals = new Set<string>()

  for (const param of fnNode.params ?? []) {
    collectPatternBindings(param, locals)
  }

  if (fnNode.body?.type === 'BlockStatement') {
    function walkStmt(stmt: AstNode | null | undefined): void {
      if (!stmt || typeof stmt !== 'object') {
        return
      }

      if (stmt.type === 'FunctionDeclaration' || stmt.type === 'ClassDeclaration') {
        if (stmt.id?.type === 'Identifier') {
          locals.add(stmt.id.name)
        }

        return
      }

      if (stmt.type === 'FunctionExpression' || stmt.type === 'ArrowFunctionExpression') {
        return
      }

      if (stmt.type === 'VariableDeclaration') {
        for (const decl of stmt.declarations ?? []) {
          collectPatternBindings(decl.id, locals)
        }

        return
      }

      if (stmt.type === 'BlockStatement' && Array.isArray(stmt.body)) {
        for (const s of stmt.body) {
          walkStmt(s)
        }
      } else if (stmt.type === 'IfStatement') {
        walkStmt(stmt.consequent)
        walkStmt(stmt.alternate)
      } else if (stmt.type === 'SwitchStatement' && Array.isArray(stmt.cases)) {
        for (const c of stmt.cases) {
          for (const s of c.consequent ?? []) {
            walkStmt(s)
          }
        }
      } else if (stmt.type === 'TryStatement') {
        walkStmt(stmt.block)

        if (stmt.handler?.param) {
          collectPatternBindings(stmt.handler.param, locals)
        }

        walkStmt(stmt.handler?.body)
        walkStmt(stmt.finalizer)
      } else if (
        stmt.type === 'ForStatement' ||
        stmt.type === 'ForInStatement' ||
        stmt.type === 'ForOfStatement'
      ) {
        if (stmt.init?.type === 'VariableDeclaration') {
          walkStmt(stmt.init)
        } else if (stmt.left?.type === 'VariableDeclaration') {
          walkStmt(stmt.left)
        }

        walkStmt(stmt.body)
      } else if (stmt.type === 'WhileStatement' || stmt.type === 'DoWhileStatement') {
        walkStmt(stmt.body)
      }
    }

    walkStmt(fnNode.body)
  }

  return locals
}

function langForFile(filePath: string): 'tsx' | 'jsx' | 'ts' | 'js' {
  const ext = filePath.split('.').pop()?.toLowerCase()

  return ext === 'tsx' ? 'tsx' : ext === 'jsx' ? 'jsx' : ext === 'ts' || ext === 'mts' ? 'ts' : 'js'
}

type DeferredAssignAlias = {
  name: string
  targetName: string
  exported: boolean
}

function collectDeclarationDefs(
  decl: AstNode,
  exported: boolean,
  defs: Map<string, RawComponentDef>,
  topLevelBindings: Set<string>,
  deferredAssignAliases?: DeferredAssignAlias[],
): string[] {
  const names: string[] = []

  if (decl.type === 'FunctionDeclaration') {
    const name = decl.id?.name ?? '__default__'
    topLevelBindings.add(name)
    defs.set(name, { name, fnNode: decl, start: decl.start ?? 0, exported })
    names.push(name)
  } else if (decl.type === 'ClassDeclaration') {
    const name = decl.id?.name ?? '__default__'
    topLevelBindings.add(name)
    const renderFn = findClassRenderMethod(decl)

    if (renderFn) {
      defs.set(name, { name, fnNode: renderFn, start: decl.start ?? 0, exported })
      names.push(name)
    }
  } else if (decl.type === 'VariableDeclaration') {
    for (const vd of decl.declarations ?? []) {
      collectPatternBindings(vd.id, topLevelBindings)

      if (vd.id?.type === 'Identifier') {
        const name = vd.id.name
        const fnNode = unwrapComponentInit(vd.init)

        if (fnNode) {
          defs.set(name, { name, fnNode, start: vd.start ?? 0, exported })
          names.push(name)
        } else {
          // Also check `const Foo = Object.assign(ExistingComp, { ... })`
          const unwrapped = unwrapExpression(vd.init)

          if (
            unwrapped?.type === 'CallExpression' &&
            unwrapped.callee?.type === 'MemberExpression' &&
            unwrapped.callee.object?.name === 'Object' &&
            unwrapped.callee.property?.name === 'assign' &&
            unwrapped.arguments?.[0]?.type === 'Identifier'
          ) {
            const targetName: string = unwrapped.arguments[0].name
            const target = defs.get(targetName)

            if (target) {
              defs.set(name, { ...target, name, exported })
              names.push(name)
            } else if (deferredAssignAliases) {
              deferredAssignAliases.push({ name, targetName, exported })
              names.push(name)
            }
          }
        }
      }
    }
  }

  return names
}

// ---------------------------------------------------------------------------
// JSX Tag & Expression Helpers
// ---------------------------------------------------------------------------

function jsxNameToString(nameNode: AstNode | null | undefined): string {
  if (!nameNode) {
    return ''
  }

  if (nameNode.type === 'JSXIdentifier') {
    return nameNode.name
  }

  if (nameNode.type === 'JSXMemberExpression') {
    return `${jsxNameToString(nameNode.object)}.${jsxNameToString(nameNode.property)}`
  }

  if (nameNode.type === 'JSXNamespacedName') {
    return `${nameNode.namespace?.name ?? ''}:${nameNode.name?.name ?? ''}`
  }

  return ''
}

function isStaticNonJsxValue(node: AstNode | null | undefined): boolean {
  const expr = unwrapExpression(node)

  if (!expr) {
    return true
  }

  if (expr.type === 'Literal' || expr.type === 'JSXEmptyExpression') {
    return true
  }

  if (expr.type === 'TemplateLiteral') {
    return true
  }

  if (expr.type === 'Identifier' && expr.name === 'undefined') {
    return true
  }

  return false
}

const TEST_OR_STORY_FILE_RE =
  /(?:^|\/)(?:__tests__|__stories__|__mocks__)\/|\.(?:test|spec|stories|story)\.[jt]sx?$/i

function isTestOrStoryFile(filePath: string): boolean {
  return TEST_OR_STORY_FILE_RE.test(filePath)
}

function withPartialRoot(nodes: readonly CompositionNode[]): CompositionNode[] {
  return nodes.map((node) => {
    if (node.kind === 'branch') {
      return {
        ...node,
        branches: node.branches.map((b) => withPartialRoot(b)),
      }
    }

    return { ...node, isPartialRoot: true }
  })
}

function withUnknownAncestor(nodes: readonly CompositionNode[]): CompositionNode[] {
  return nodes.map((node) => ({ ...node, unknownAncestor: true }))
}

// ---------------------------------------------------------------------------
// Compile-Time Slot Context (Named JSX Props, Spreads, Defaults, Render Props)
// ---------------------------------------------------------------------------

type CompileSlotContext = {
  /** Identifier -> propName for destructured params (e.g. `f` -> `'footer'`). */
  identToProp: Map<string, string>
  /** Default fallback AST expressions from destructuring (`{ header = <Modal.Title /> }`). */
  rawPropDefaults: Map<string, AstNode>
  /** Compiled default IR nodes (lazily compiled only for referenced slot props). */
  compiledPropDefaults: Map<string, IrNode[]>
  /** Parameter name when props are not destructured (`function W(props)`). */
  propsParam?: string
  /** Rest identifier (`function W({ title, ...rest })`). */
  restParam?: string
  /** Prop names explicitly destructured (excluded from `restParam`). */
  destructuredProps: Set<string>
}

function extractObjectPatternProps(
  pattern: AstNode,
  identToProp: Map<string, string>,
  propDefaults: Map<string, AstNode>,
  destructuredProps: Set<string>,
): string | undefined {
  let restParam: string | undefined

  for (const prop of pattern.properties ?? []) {
    if (prop.type === 'RestElement') {
      if (prop.argument?.type === 'Identifier') {
        restParam = prop.argument.name
      }

      continue
    }

    if (prop.type !== 'Property') {
      continue
    }

    const propName = getPropertyKeyName(prop)

    if (!propName) {
      continue
    }

    destructuredProps.add(propName)
    const val = prop.value

    if (val?.type === 'Identifier') {
      identToProp.set(val.name, propName)
    } else if (val?.type === 'AssignmentPattern') {
      if (val.left?.type === 'Identifier') {
        identToProp.set(val.left.name, propName)
      }

      if (val.right) {
        propDefaults.set(propName, val.right)
      }
    }
  }

  return restParam
}

function buildCompileSlotContext(fnNode: AstNode): CompileSlotContext {
  const identToProp = new Map<string, string>()
  const rawPropDefaults = new Map<string, AstNode>()
  const destructuredProps = new Set<string>()
  let propsParam: string | undefined
  let restParam: string | undefined

  const rawParam = fnNode.params?.[0]
  const firstParam = rawParam?.type === 'AssignmentPattern' ? rawParam.left : rawParam

  if (firstParam?.type === 'Identifier') {
    propsParam = firstParam.name

    // Also inspect top-level `const { footer, ...rest } = props` in function body
    if (fnNode.body?.type === 'BlockStatement' && Array.isArray(fnNode.body.body)) {
      for (const stmt of fnNode.body.body) {
        if (stmt.type !== 'VariableDeclaration') {
          continue
        }

        for (const vd of stmt.declarations ?? []) {
          const init = unwrapExpression(vd.init)

          if (
            vd.id?.type === 'ObjectPattern' &&
            init?.type === 'Identifier' &&
            init.name === propsParam
          ) {
            const foundRest = extractObjectPatternProps(
              vd.id,
              identToProp,
              rawPropDefaults,
              destructuredProps,
            )

            if (foundRest) {
              restParam = foundRest
            }
          }
        }
      }
    }
  } else if (firstParam?.type === 'ObjectPattern') {
    restParam = extractObjectPatternProps(
      firstParam,
      identToProp,
      rawPropDefaults,
      destructuredProps,
    )
  }

  return {
    identToProp,
    rawPropDefaults,
    compiledPropDefaults: new Map(),
    propsParam,
    restParam,
    destructuredProps,
  }
}

function resolveSlotKeyFromExpr(expr: AstNode, ctx: CompileSlotContext): string | undefined {
  if (expr.type === 'Identifier') {
    const mapped = ctx.identToProp.get(expr.name)

    if (mapped !== undefined) {
      return mapped
    }

    return undefined
  }

  if (expr.type === 'MemberExpression' && !expr.computed && expr.property?.type === 'Identifier') {
    const obj = unwrapExpression(expr.object)

    if (obj?.type === 'Identifier') {
      if (obj.name === ctx.propsParam) {
        return expr.property.name
      }

      if (obj.name === ctx.restParam && !ctx.destructuredProps.has(expr.property.name)) {
        return expr.property.name
      }
    }
  }

  return undefined
}

// ---------------------------------------------------------------------------
// Mutually Exclusive `&&` Guard Analysis (Bug 9.2)
// ---------------------------------------------------------------------------

type GuardInfo =
  | { kind: 'bool'; exprKey: string; negated: boolean }
  | { kind: 'eq'; exprKey: string; valueKey: string }
  | { kind: 'neq'; exprKey: string; valueKey: string }

function serializePureExpr(rawNode: AstNode | null | undefined): string | undefined {
  const node = unwrapExpression(rawNode)

  if (!node) {
    return undefined
  }

  switch (node.type) {
    case 'Identifier': {
      return `id:${node.name}`
    }
    case 'ThisExpression': {
      return 'this'
    }
    case 'Literal': {
      return `lit:${JSON.stringify(node.value)}`
    }
    case 'MemberExpression': {
      const obj = serializePureExpr(node.object)

      if (!obj) {
        return undefined
      }

      if (node.computed) {
        const prop = serializePureExpr(node.property)

        return prop ? `${obj}[${prop}]` : undefined
      }

      return node.property?.type === 'Identifier' ? `${obj}.${node.property.name}` : undefined
    }
    case 'ChainExpression': {
      return serializePureExpr(node.expression)
    }
    case 'UnaryExpression': {
      if (
        node.operator === '!' ||
        node.operator === '-' ||
        node.operator === '+' ||
        node.operator === 'typeof'
      ) {
        const arg = serializePureExpr(node.argument)

        return arg ? `(${node.operator}${arg})` : undefined
      }

      return undefined
    }
    case 'BinaryExpression': {
      const left = serializePureExpr(node.left)
      const right = serializePureExpr(node.right)

      return left && right ? `(${left}${node.operator}${right})` : undefined
    }
    case 'LogicalExpression': {
      const left = serializePureExpr(node.left)
      const right = serializePureExpr(node.right)

      return left && right ? `(${left}${node.operator}${right})` : undefined
    }
    default: {
      return undefined
    }
  }
}

function serializeGuardLiteral(rawNode: AstNode | null | undefined): string | undefined {
  const node = unwrapExpression(rawNode)

  if (!node) {
    return undefined
  }

  if (node.type === 'Literal') {
    return JSON.stringify(node.value)
  }

  if (node.type === 'Identifier' && node.name === 'undefined') {
    return 'undefined'
  }

  if (
    node.type === 'UnaryExpression' &&
    node.operator === '-' &&
    node.argument?.type === 'Literal' &&
    typeof node.argument.value === 'number'
  ) {
    return JSON.stringify(-node.argument.value)
  }

  return undefined
}

function classifyGuardExpr(rawNode: AstNode | null | undefined): GuardInfo | undefined {
  const expr = unwrapExpression(rawNode)

  if (!expr) {
    return undefined
  }

  if (expr.type === 'UnaryExpression' && expr.operator === '!') {
    const inner = unwrapExpression(expr.argument)

    if (inner?.type === 'UnaryExpression' && inner.operator === '!') {
      const key = serializePureExpr(inner.argument)

      return key ? { kind: 'bool', exprKey: key, negated: false } : undefined
    }

    const key = serializePureExpr(inner)

    return key ? { kind: 'bool', exprKey: key, negated: true } : undefined
  }

  if (expr.type === 'BinaryExpression' && (expr.operator === '===' || expr.operator === '!==')) {
    const isEq = expr.operator === '==='
    const rightLit = serializeGuardLiteral(expr.right)
    const leftLit = serializeGuardLiteral(expr.left)

    if (rightLit !== undefined && leftLit === undefined) {
      const exprKey = serializePureExpr(expr.left)

      if (exprKey) {
        return { kind: isEq ? 'eq' : 'neq', exprKey, valueKey: rightLit }
      }
    } else if (leftLit !== undefined && rightLit === undefined) {
      const exprKey = serializePureExpr(expr.right)

      if (exprKey) {
        return { kind: isEq ? 'eq' : 'neq', exprKey, valueKey: leftLit }
      }
    }
  }

  const key = serializePureExpr(expr)

  return key ? { kind: 'bool', exprKey: key, negated: false } : undefined
}

function classifyGuardConjuncts(rawNode: AstNode | null | undefined): GuardInfo[] {
  const expr = unwrapExpression(rawNode)

  if (!expr) {
    return []
  }

  if (expr.type === 'LogicalExpression' && expr.operator === '&&') {
    return [...classifyGuardConjuncts(expr.left), ...classifyGuardConjuncts(expr.right)]
  }

  const single = classifyGuardExpr(expr)

  return single ? [single] : []
}

type ChildItem = {
  nodes: IrNode[]
  isAndGuard?: boolean
  guards?: GuardInfo[]
  sourceLoc?: string
}

function makeBranchIr(branches: IrNode[][], sourceLoc?: string): IrNode {
  if (branches.every((b) => b.every((n) => n.kind === 'static'))) {
    return {
      kind: 'static',
      node: {
        kind: 'branch',
        branches: branches.map((b) => b.map((n) => n.node)),
        ...(sourceLoc ? { sourceLoc } : {}),
        children: [],
      },
    }
  }

  return {
    kind: 'branch',
    branches,
    ...(sourceLoc ? { sourceLoc } : {}),
  }
}

function mergeGuardBucket(
  indices: readonly number[],
  items: readonly ChildItem[],
  splitExprKey: string,
): IrNode[] {
  if (indices.length <= 1) {
    return indices.flatMap((idx) => items[idx].nodes)
  }

  const hasExtra = indices.some((idx) => (items[idx].guards?.length ?? 0) > 1)

  if (!hasExtra) {
    return indices.flatMap((idx) => items[idx].nodes)
  }

  const subItems: ChildItem[] = indices.map((idx) => {
    const item = items[idx]
    const remaining = item.guards?.filter((g) => g.exprKey !== splitExprKey)

    return remaining && remaining.length > 0
      ? { nodes: item.nodes, isAndGuard: true, guards: remaining, sourceLoc: item.sourceLoc }
      : { nodes: item.nodes, sourceLoc: item.sourceLoc }
  })

  return mergeMutuallyExclusiveGuards(subItems)
}

function mergeMutuallyExclusiveGuards(items: readonly ChildItem[]): IrNode[] {
  const byExprKey = new Map<string, { idx: number; guard: GuardInfo }[]>()

  for (let i = 0; i < items.length; i++) {
    const item = items[i]

    if (item.isAndGuard && item.guards && item.guards.length > 0) {
      const seenKeysForItem = new Set<string>()

      for (const guard of item.guards) {
        if (seenKeysForItem.has(guard.exprKey)) {
          continue
        }

        seenKeysForItem.add(guard.exprKey)
        let entries = byExprKey.get(guard.exprKey)

        if (!entries) {
          entries = []
          byExprKey.set(guard.exprKey, entries)
        }

        entries.push({ idx: i, guard })
      }
    }
  }

  const replaced = new Map<number, IrNode>()
  const omitted = new Set<number>()

  for (const [exprKey, rawEntries] of byExprKey) {
    const entries = rawEntries.filter((e) => !omitted.has(e.idx) && !replaced.has(e.idx))

    if (entries.length < 2) {
      continue
    }

    // Case A: bool(false) + bool(true)
    const posIndices: number[] = []
    const negIndices: number[] = []

    for (const { idx, guard: g } of entries) {
      if (g.kind === 'bool') {
        if (g.negated) {
          negIndices.push(idx)
        } else {
          posIndices.push(idx)
        }
      }
    }

    if (posIndices.length > 0 && negIndices.length > 0) {
      const allBool = [...posIndices, ...negIndices].toSorted((a, b) => a - b)
      const firstIdx = allBool[0]
      const posNodes = mergeGuardBucket(posIndices, items, exprKey)
      const negNodes = mergeGuardBucket(negIndices, items, exprKey)
      const hasExtraConjuncts = allBool.some((idx) => (items[idx].guards?.length ?? 0) > 1)
      replaced.set(
        firstIdx,
        makeBranchIr(
          hasExtraConjuncts ? [posNodes, negNodes, []] : [posNodes, negNodes],
          items[firstIdx].sourceLoc,
        ),
      )

      for (let k = 1; k < allBool.length; k++) {
        omitted.add(allBool[k])
      }

      continue
    }

    // Case B & C: eq / neq guards
    const eqByVal = new Map<string, number[]>()
    const neqByVal = new Map<string, number[]>()

    for (const { idx, guard: g } of entries) {
      if (g.kind === 'eq') {
        let list = eqByVal.get(g.valueKey)

        if (!list) {
          list = []
          eqByVal.set(g.valueKey, list)
        }

        list.push(idx)
      } else if (g.kind === 'neq') {
        let list = neqByVal.get(g.valueKey)

        if (!list) {
          list = []
          neqByVal.set(g.valueKey, list)
        }

        list.push(idx)
      }
    }

    // Case B: eq(v) + neq(v) for a single valueKey
    if (eqByVal.size === 1 && neqByVal.size === 1) {
      const [valKey, eqIdxList] = [...eqByVal.entries()][0]
      const neqIdxList = neqByVal.get(valKey)

      if (neqIdxList) {
        const all = [...eqIdxList, ...neqIdxList].toSorted((a, b) => a - b)
        const firstIdx = all[0]
        const eqNodes = mergeGuardBucket(eqIdxList, items, exprKey)
        const neqNodes = mergeGuardBucket(neqIdxList, items, exprKey)
        const hasExtraConjuncts = all.some((idx) => (items[idx].guards?.length ?? 0) > 1)
        replaced.set(
          firstIdx,
          makeBranchIr(
            hasExtraConjuncts ? [eqNodes, neqNodes, []] : [eqNodes, neqNodes],
            items[firstIdx].sourceLoc,
          ),
        )

        for (let k = 1; k < all.length; k++) {
          omitted.add(all[k])
        }

        continue
      }
    }

    // Case C: 2+ distinct eq valueKeys (same valueKey repeated concatenates/merges in its branch)
    if (eqByVal.size >= 2) {
      const allEq = [...eqByVal.values()].flat().toSorted((a, b) => a - b)
      const firstIdx = allEq[0]
      const branches: IrNode[][] = []

      for (const idxList of eqByVal.values()) {
        branches.push(mergeGuardBucket(idxList, items, exprKey))
      }

      branches.push([])
      replaced.set(firstIdx, makeBranchIr(branches, items[firstIdx].sourceLoc))

      for (let k = 1; k < allEq.length; k++) {
        omitted.add(allEq[k])
      }
    }
  }

  const out: IrNode[] = []

  for (let i = 0; i < items.length; i++) {
    if (omitted.has(i)) {
      continue
    }

    const rep = replaced.get(i)

    if (rep) {
      out.push(rep)
      continue
    }

    const item = items[i]

    if (item.isAndGuard) {
      out.push(makeBranchIr([item.nodes, []], item.sourceLoc))
    } else {
      out.push(...item.nodes)
    }
  }

  return out
}

const SKIP_SWEEP_TYPES = new Set([
  'ImportDeclaration',
  'ExportAllDeclaration',
  'Literal',
  'Identifier',
  'JSXText',
  'EmptyStatement',
  'DebuggerStatement',
  'BreakStatement',
  'ContinueStatement',
])

const KEEP_TS_EXPR_TYPES = new Set([
  'TSAsExpression',
  'TSSatisfiesExpression',
  'TSNonNullExpression',
  'TSTypeAssertion',
  'TSInstantiationExpression',
])

function structureHashForCustom(tag: string, children: readonly CompositionNode[]): string {
  const childSig = children
    .slice(0, 6)
    .map((c) =>
      c.kind === 'ds'
        ? c.component
        : c.kind === 'html'
          ? c.tag
          : c.kind === 'branch'
            ? 'branch'
            : (c.name ?? 'custom'),
    )
    .join(',')

  return `custom:${tag}:${childSig}`
}

// ---------------------------------------------------------------------------
// Single-Parse File Indexing & IR Compilation
// ---------------------------------------------------------------------------

function tagPropSlot(nodes: readonly CompositionNode[], propName: string): CompositionNode[] {
  if (propName === 'children' || nodes.length === 0) {
    return [...nodes]
  }

  return nodes.map((n) => (n.propSlot === propName ? n : { ...n, propSlot: propName }))
}

function compileFile(options: {
  filePath: string
  code: string
  resolver: ImportResolver
  onNonJsxLocal?: (file: string) => boolean
  importEdges: Map<string, Set<string>>
  diagnostics: ExtractionDiagnostics
  transparentComponents: ReadonlySet<string>
  transparentHtmlTags: ReadonlySet<string>
  knownDsSet: ReadonlySet<string>
  allowBareKnownComponents: boolean
  isLazyBarrel?: boolean
}): { fileIndex: FileIndex; directives: IgnoreDirective[] } | null {
  const {
    filePath,
    code,
    resolver,
    onNonJsxLocal,
    importEdges,
    diagnostics,
    transparentComponents,
    transparentHtmlTags,
    knownDsSet,
    allowBareKnownComponents,
    isLazyBarrel = false,
  } = options

  const parsed = parseSync(filePath, code, { lang: langForFile(filePath), sourceType: 'module' })

  if (parsed.errors.length > 0) {
    for (const err of parsed.errors) {
      diagnostics.parseErrors.push({ file: filePath, message: err.message })
    }
  }

  const program = parsed.program as unknown as AstNode

  if (!program || !Array.isArray(program.body)) {
    if (!isLazyBarrel) {
      diagnostics.filesSkipped += 1
    }

    return null
  }

  if (isLazyBarrel) {
    diagnostics.barrelsParsed = (diagnostics.barrelsParsed ?? 0) + 1
  } else {
    diagnostics.filesParsed += 1
  }

  const isJsxFile = /\.(?:tsx|jsx)$/i.test(filePath)
  const maybeLineStarts = isJsxFile ? buildLineStarts(code) : undefined
  const directives = parseIgnoreDirectivesFromComments(
    filePath,
    code,
    parsed.comments,
    maybeLineStarts,
  )
  const imports: FileImportInfo = {
    dsNamed: new Map(),
    dsNamespaces: new Set(),
    localImports: new Map(),
    localNamespaces: new Map(),
    nonDsImports: new Set(),
  }
  const rawDefs = new Map<string, RawComponentDef>()
  const deferredAssignAliases: DeferredAssignAlias[] = []
  const exports = new Map<string, FileExportEntry>()
  const starReexports: string[] = []
  const dsStarReexports: string[] = []
  const topLevelBindings = new Set<string>()
  let fileEdges = importEdges.get(filePath)

  function recordLocalEdge(targetFile: string): void {
    if (!fileEdges) {
      fileEdges = new Set()
      importEdges.set(filePath, fileEdges)
    }

    fileEdges.add(targetFile)
  }

  function resolveLocalModule(res: ImportResolution): string | undefined {
    if (res.kind === 'local') {
      return res.file
    }

    if (res.kind === 'local-non-jsx' && res.file && onNonJsxLocal?.(res.file)) {
      return res.file
    }

    return undefined
  }

  function indexDeclaration(decl: AstNode, exported: boolean): string[] {
    return collectDeclarationDefs(decl, exported, rawDefs, topLevelBindings, deferredAssignAliases)
  }

  for (const stmt of program.body) {
    if (stmt.type === 'ImportDeclaration') {
      if (stmt.importKind === 'type') {
        continue
      }

      const specifier: string = stmt.source?.value ?? ''

      if (!specifier) {
        continue
      }

      const res = resolver.resolveSpecifier(filePath, specifier)
      const localTarget = resolveLocalModule(res)

      if (localTarget !== undefined) {
        recordLocalEdge(localTarget)
      } else if (res.kind === 'unresolved-local') {
        diagnostics.unresolvedImports.push({ file: filePath, specifier })
      }

      for (const spec of stmt.specifiers ?? []) {
        if (spec.importKind === 'type') {
          continue
        }

        const localName: string = spec.local?.name

        if (!localName) {
          continue
        }

        if (spec.type === 'ImportNamespaceSpecifier') {
          if (res.kind === 'ds') {
            imports.dsNamespaces.add(localName)
          } else if (localTarget !== undefined) {
            imports.localNamespaces.set(localName, localTarget)
          } else {
            imports.nonDsImports.add(localName)
          }
        } else if (spec.type === 'ImportDefaultSpecifier') {
          if (res.kind === 'ds') {
            imports.dsNamed.set(
              localName,
              resolver.resolveDsDefaultName(filePath, specifier, localName),
            )
          } else if (localTarget !== undefined) {
            imports.localImports.set(localName, { file: localTarget, exportName: 'default' })
          } else {
            imports.nonDsImports.add(localName)
          }
        } else if (spec.type === 'ImportSpecifier') {
          const importedName: string =
            spec.imported?.type === 'Identifier'
              ? spec.imported.name
              : String(spec.imported?.value ?? '')

          if (res.kind === 'ds') {
            const canonical = resolver.resolveDsNamedName(filePath, specifier, importedName)

            if (canonical) {
              imports.dsNamed.set(localName, canonical)
            }
          } else if (localTarget !== undefined) {
            imports.localImports.set(localName, { file: localTarget, exportName: importedName })
          } else {
            imports.nonDsImports.add(localName)
          }
        }
      }

      continue
    }

    if (stmt.type === 'ExportNamedDeclaration') {
      if (stmt.exportKind === 'type') {
        continue
      }

      if (stmt.declaration) {
        const names = indexDeclaration(stmt.declaration, true)

        for (const name of names) {
          exports.set(name, { kind: 'local', localName: name })
        }
      } else if (stmt.source?.value) {
        const specifier: string = stmt.source.value
        const res = resolver.resolveSpecifier(filePath, specifier)
        const localTarget = resolveLocalModule(res)

        if (localTarget !== undefined) {
          recordLocalEdge(localTarget)

          for (const spec of stmt.specifiers ?? []) {
            if (spec.exportKind === 'type') {
              continue
            }

            const localName: string =
              spec.local?.type === 'Identifier' ? spec.local.name : String(spec.local?.value ?? '')
            const exportedName: string =
              spec.exported?.type === 'Identifier'
                ? spec.exported.name
                : String(spec.exported?.value ?? '')

            if (exportedName) {
              exports.set(exportedName, {
                kind: 'reexport',
                file: localTarget,
                exportName: localName,
              })
            }
          }
        } else if (res.kind === 'ds') {
          for (const spec of stmt.specifiers ?? []) {
            if (spec.exportKind === 'type') {
              continue
            }

            const localName: string =
              spec.local?.type === 'Identifier' ? spec.local.name : String(spec.local?.value ?? '')
            const exportedName: string =
              spec.exported?.type === 'Identifier'
                ? spec.exported.name
                : String(spec.exported?.value ?? '')

            if (!exportedName || !localName) {
              continue
            }

            const canonical =
              localName === 'default'
                ? resolver.resolveDsDefaultName(filePath, specifier, exportedName)
                : resolver.resolveDsNamedName(filePath, specifier, localName)

            if (canonical) {
              exports.set(exportedName, { kind: 'ds', component: canonical })
            }
          }
        }
      } else {
        for (const spec of stmt.specifiers ?? []) {
          if (spec.exportKind === 'type') {
            continue
          }

          const localName: string =
            spec.local?.type === 'Identifier' ? spec.local.name : String(spec.local?.value ?? '')
          const exportedName: string =
            spec.exported?.type === 'Identifier'
              ? spec.exported.name
              : String(spec.exported?.value ?? '')

          if (exportedName && localName) {
            exports.set(exportedName, { kind: 'local', localName })
            const existingDef = rawDefs.get(localName)

            if (existingDef) {
              existingDef.exported = true
            }
          }
        }
      }

      continue
    }

    if (stmt.type === 'ExportDefaultDeclaration') {
      const decl = stmt.declaration

      if (decl?.type === 'Identifier') {
        exports.set('default', { kind: 'local', localName: decl.name })
        const existingDef = rawDefs.get(decl.name)

        if (existingDef) {
          existingDef.exported = true
        }
      } else if (decl?.type === 'FunctionDeclaration' || decl?.type === 'ClassDeclaration') {
        const names = indexDeclaration(decl, true)

        if (names[0]) {
          exports.set('default', { kind: 'local', localName: names[0] })
        }
      } else {
        const fnNode = unwrapComponentInit(decl)

        if (fnNode) {
          rawDefs.set('__default__', {
            name: '__default__',
            fnNode,
            start: decl?.start ?? stmt.start ?? 0,
            exported: true,
          })
          exports.set('default', { kind: 'local', localName: '__default__' })
        }
      }

      continue
    }

    if (stmt.type === 'ExportAllDeclaration') {
      if (stmt.exportKind === 'type') {
        continue
      }

      if (stmt.source?.value) {
        const specifier: string = stmt.source.value
        const res = resolver.resolveSpecifier(filePath, specifier)
        const localTarget = resolveLocalModule(res)
        const exportedName: string = stmt.exported
          ? stmt.exported.type === 'Identifier'
            ? stmt.exported.name
            : String(stmt.exported.value ?? '')
          : ''

        if (localTarget !== undefined) {
          recordLocalEdge(localTarget)

          if (exportedName) {
            exports.set(exportedName, { kind: 'reexport-ns', file: localTarget })
          } else {
            starReexports.push(localTarget)
          }
        } else if (res.kind === 'ds') {
          if (exportedName) {
            exports.set(exportedName, { kind: 'ds-namespace' })
          } else {
            dsStarReexports.push(specifier)
          }
        }
      }

      continue
    }

    if (
      stmt.type === 'FunctionDeclaration' ||
      stmt.type === 'ClassDeclaration' ||
      stmt.type === 'VariableDeclaration'
    ) {
      indexDeclaration(stmt, false)
    }
  }

  // Resolve deferred `Object.assign(Base, ...)` aliases declared above `Base`
  for (const alias of deferredAssignAliases) {
    const target = rawDefs.get(alias.targetName)

    if (target) {
      rawDefs.set(alias.name, { ...target, name: alias.name, exported: alias.exported })
    }
  }

  // Mark hoisted exported functions/classes (`export default Page; function Page() {}`) as exported
  for (const exp of exports.values()) {
    if (exp.kind === 'local') {
      const def = rawDefs.get(exp.localName)

      if (def) {
        def.exported = true
      }
    }
  }

  // Non-JSX files (.ts/.js barrels) need no JSX IR compilation; discard AST immediately.
  if (!isJsxFile) {
    return {
      fileIndex: {
        filePath,
        defs: new Map(),
        exports,
        localImports: imports.localImports,
        localNamespaces: imports.localNamespaces,
        dsNamed: imports.dsNamed,
        dsNamespaces: imports.dsNamespaces,
        starReexports,
        dsStarReexports,
        looseJsx: [],
      },
      directives,
    }
  }

  const lineStarts = maybeLineStarts!
  const visitedJsxStarts = new Set<number>()

  function resolveTagIdentity(
    tagName: string,
    localBindings: ReadonlySet<string>,
  ):
    | { kind: 'html'; tag: string }
    | { kind: 'ds'; component: string }
    | { kind: 'local-call'; target: IrLocalTarget }
    | { kind: 'opaque-custom'; name: string } {
    // Lowercase HTML tag (no dot)
    if (/^[a-z]/.test(tagName) && !tagName.includes('.')) {
      return { kind: 'html', tag: tagName }
    }

    const dotIdx = tagName.indexOf('.')
    const rootIdent = dotIdx >= 0 ? tagName.slice(0, dotIdx) : tagName
    const subPath = dotIdx >= 0 ? tagName.slice(dotIdx + 1) : undefined

    // Lexical shadowing: function-local binding always shadows imports
    if (localBindings.has(rootIdent)) {
      return { kind: 'opaque-custom', name: tagName }
    }

    // Top-level local component definition shadows imports
    if (rawDefs.has(rootIdent) && !subPath) {
      return { kind: 'local-call', target: { kind: 'local-def', name: rootIdent } }
    }

    if (topLevelBindings.has(rootIdent)) {
      return { kind: 'opaque-custom', name: tagName }
    }

    // Confirmed DS namespace (`import * as DS from 'design-system'`, `<DS.Button />`)
    if (subPath && imports.dsNamespaces.has(rootIdent)) {
      return { kind: 'ds', component: subPath }
    }

    // Confirmed DS named/default import (`import { Modal } from 'design-system'`, `<Modal.Header />`)
    const dsCanonical = imports.dsNamed.get(rootIdent)

    if (dsCanonical) {
      return {
        kind: 'ds',
        component: subPath ? `${dsCanonical}.${subPath}` : dsCanonical,
      }
    }

    // Local project file import (`import { Footer } from './Footer'`, or re-exported DS compound `<Modal.Footer />`)
    const localImport = imports.localImports.get(rootIdent)

    if (localImport) {
      return {
        kind: 'local-call',
        target: {
          kind: 'local-import',
          file: localImport.file,
          exportName: localImport.exportName,
          ...(subPath ? { subPath } : {}),
        },
      }
    }

    // Local namespace import (`import * as Parts from './Parts'`, `<Parts.Footer />`)
    if (subPath && imports.localNamespaces.has(rootIdent)) {
      const targetFile = imports.localNamespaces.get(rootIdent)!

      return {
        kind: 'local-call',
        target: { kind: 'local-ns', file: targetFile, exportName: subPath },
      }
    }

    // Explicitly imported from non-DS external package or unresolved local path
    if (imports.nonDsImports.has(rootIdent)) {
      return { kind: 'opaque-custom', name: tagName }
    }

    // Opt-in bare known DS component fallback (disabled by default!)
    if (allowBareKnownComponents && knownDsSet.has(tagName)) {
      return { kind: 'ds', component: tagName }
    }

    return { kind: 'opaque-custom', name: tagName }
  }

  function ensureCompiledDefault(
    propName: string,
    slotCtx: CompileSlotContext,
    localBindings: ReadonlySet<string>,
  ): void {
    if (slotCtx.compiledPropDefaults.has(propName)) {
      return
    }

    const defaultExpr = slotCtx.rawPropDefaults.get(propName)

    if (!defaultExpr) {
      return
    }

    // Reserve entry first to prevent cycles if a default references itself
    slotCtx.compiledPropDefaults.set(propName, [])
    const compiled = compileExpression(defaultExpr, localBindings, slotCtx)
    slotCtx.compiledPropDefaults.set(propName, compiled)
  }

  type LocalJsxVarEntry = {
    exprs: AstNode[]
    hasEmptyInitOrAssign: boolean
    firstOffset: number
  }

  type LocalJsxVarContext = {
    vars: Map<string, LocalJsxVarEntry>
    compiled: Map<string, IrNode[]>
    compiling: Set<string>
    parent?: LocalJsxVarContext
  }

  function collectLocalJsxVars(body: AstNode): Map<string, LocalJsxVarEntry> {
    const vars = new Map<string, LocalJsxVarEntry>()

    function walkStmt(stmt: AstNode | null | undefined): void {
      if (!stmt || typeof stmt !== 'object') {
        return
      }

      if (
        stmt.type === 'FunctionDeclaration' ||
        stmt.type === 'FunctionExpression' ||
        stmt.type === 'ArrowFunctionExpression' ||
        stmt.type === 'ClassDeclaration' ||
        stmt.type === 'ClassExpression'
      ) {
        return
      }

      if (stmt.type === 'VariableDeclaration') {
        for (const decl of stmt.declarations ?? []) {
          if (decl.id?.type !== 'Identifier') {
            continue
          }

          const name: string = decl.id.name
          let entry = vars.get(name)

          if (!entry) {
            entry = {
              exprs: [],
              hasEmptyInitOrAssign: false,
              firstOffset: decl.start ?? stmt.start ?? 0,
            }
            vars.set(name, entry)
          }

          const init = unwrapExpression(decl.init)

          if (!init || isNullishLiteral(init)) {
            entry.hasEmptyInitOrAssign = true
          } else if (
            init.type !== 'ArrowFunctionExpression' &&
            init.type !== 'FunctionExpression'
          ) {
            entry.exprs.push(init)
          }
        }

        return
      }

      if (stmt.type === 'ExpressionStatement') {
        const expr = unwrapExpression(stmt.expression)

        if (
          expr?.type === 'AssignmentExpression' &&
          expr.operator === '=' &&
          expr.left?.type === 'Identifier'
        ) {
          const entry = vars.get(expr.left.name)

          if (entry) {
            const rhs = unwrapExpression(expr.right)

            if (!rhs || isNullishLiteral(rhs)) {
              entry.hasEmptyInitOrAssign = true
            } else if (
              rhs.type !== 'ArrowFunctionExpression' &&
              rhs.type !== 'FunctionExpression'
            ) {
              entry.exprs.push(rhs)
            }
          }
        }

        return
      }

      if (stmt.type === 'BlockStatement' && Array.isArray(stmt.body)) {
        for (const s of stmt.body) {
          walkStmt(s)
        }
      } else if (stmt.type === 'IfStatement') {
        walkStmt(stmt.consequent)
        walkStmt(stmt.alternate)
      } else if (stmt.type === 'SwitchStatement' && Array.isArray(stmt.cases)) {
        for (const c of stmt.cases) {
          for (const s of c.consequent ?? []) {
            walkStmt(s)
          }
        }
      } else if (stmt.type === 'TryStatement') {
        walkStmt(stmt.block)
        walkStmt(stmt.handler?.body)
        walkStmt(stmt.finalizer)
      } else if (
        stmt.type === 'ForStatement' ||
        stmt.type === 'ForInStatement' ||
        stmt.type === 'ForOfStatement' ||
        stmt.type === 'WhileStatement' ||
        stmt.type === 'DoWhileStatement'
      ) {
        walkStmt(stmt.body)
      }
    }

    walkStmt(body)

    return vars
  }

  function hasLocalJsxVar(name: string, ctx: LocalJsxVarContext | undefined): boolean {
    let cur = ctx

    while (cur) {
      if (cur.vars.has(name)) {
        return true
      }

      cur = cur.parent
    }

    return false
  }

  function resolveLocalJsxVar(
    name: string,
    ctx: LocalJsxVarContext | undefined,
    localBindings: ReadonlySet<string>,
    slotCtx: CompileSlotContext | undefined,
  ): IrNode[] {
    let cur = ctx

    while (cur) {
      const entry = cur.vars.get(name)

      if (entry) {
        const cached = cur.compiled.get(name)

        if (cached !== undefined) {
          return cached
        }

        if (cur.compiling.has(name)) {
          return []
        }

        cur.compiling.add(name)
        const branches: IrNode[][] = []
        let hasEmptyBranch = entry.hasEmptyInitOrAssign

        for (const rhs of entry.exprs) {
          const compiled = compileExpression(rhs, localBindings, slotCtx, cur)

          if (compiled.length > 0) {
            branches.push(compiled)
          } else {
            hasEmptyBranch = true
          }
        }

        let result: IrNode[]

        if (branches.length === 0) {
          result = []
        } else if (branches.length === 1) {
          result = hasEmptyBranch
            ? [makeBranchIr([branches[0], []], formatLoc(filePath, lineStarts, entry.firstOffset))]
            : branches[0]
        } else {
          result = [
            makeBranchIr(
              hasEmptyBranch ? [...branches, []] : branches,
              formatLoc(filePath, lineStarts, entry.firstOffset),
            ),
          ]
        }

        cur.compiling.delete(name)
        cur.compiled.set(name, result)

        return result
      }

      cur = cur.parent
    }

    return []
  }

  function shadowSlotContext(
    outer: CompileSlotContext | undefined,
    shadowed: ReadonlySet<string>,
  ): CompileSlotContext | undefined {
    if (!outer || shadowed.size === 0) {
      return outer
    }

    let changed = false
    const propsParam =
      outer.propsParam && shadowed.has(outer.propsParam) ? undefined : outer.propsParam

    if (propsParam !== outer.propsParam) {
      changed = true
    }

    const restParam = outer.restParam && shadowed.has(outer.restParam) ? undefined : outer.restParam

    if (restParam !== outer.restParam) {
      changed = true
    }

    const identToProp = new Map<string, string>()

    for (const [localName, propName] of outer.identToProp) {
      if (shadowed.has(localName)) {
        changed = true
      } else {
        identToProp.set(localName, propName)
      }
    }

    if (!changed) {
      return outer
    }

    return {
      ...outer,
      propsParam,
      restParam,
      identToProp,
    }
  }

  function shadowLocalJsxVars(
    outer: LocalJsxVarContext | undefined,
    shadowed: ReadonlySet<string>,
  ): LocalJsxVarContext | undefined {
    if (!outer || shadowed.size === 0) {
      return outer
    }

    let cur: LocalJsxVarContext | undefined = outer
    let hasCollision = false

    while (cur) {
      for (const name of shadowed) {
        if (cur.vars.has(name)) {
          hasCollision = true
          break
        }
      }

      if (hasCollision) {
        break
      }

      cur = cur.parent
    }

    if (!hasCollision) {
      return outer
    }

    // Insert a masking frame with empty entries for shadowed names so lookup stops here
    const maskVars = new Map<string, LocalJsxVarEntry>()
    const maskCompiled = new Map<string, IrNode[]>()

    for (const name of shadowed) {
      maskVars.set(name, { exprs: [], firstOffset: 0, hasEmptyInitOrAssign: false })
      maskCompiled.set(name, [])
    }

    return {
      vars: maskVars,
      compiled: maskCompiled,
      compiling: new Set(),
      parent: outer,
    }
  }

  function compileFunction(
    fnNode: AstNode,
    outerSlotCtx: CompileSlotContext | undefined,
    useOwnSlotCtx: boolean,
    outerLocalJsxVars?: LocalJsxVarContext,
    outerLocalBindings?: ReadonlySet<string>,
  ): { body: IrNode[]; slotCtx?: CompileSlotContext } {
    const ownBindings = collectFunctionLocalBindings(fnNode)
    const localBindings =
      outerLocalBindings && outerLocalBindings.size > 0
        ? new Set([...outerLocalBindings, ...ownBindings])
        : ownBindings
    const slotCtx = useOwnSlotCtx
      ? buildCompileSlotContext(fnNode)
      : shadowSlotContext(outerSlotCtx, ownBindings)
    const effectiveOuterJsxVars = useOwnSlotCtx
      ? outerLocalJsxVars
      : shadowLocalJsxVars(outerLocalJsxVars, ownBindings)
    const body = fnNode.body

    if (!body) {
      return { body: [], slotCtx }
    }

    if (body.type !== 'BlockStatement') {
      return {
        body: compileExpression(body, localBindings, slotCtx, effectiveOuterJsxVars),
        slotCtx,
      }
    }

    const ownVars = collectLocalJsxVars(body)
    const localJsxVars: LocalJsxVarContext | undefined =
      ownVars.size > 0
        ? {
            vars: ownVars,
            compiled: new Map(),
            compiling: new Set(),
            parent: effectiveOuterJsxVars,
          }
        : effectiveOuterJsxVars

    const returnBranches: IrNode[][] = []
    let branchLocOffset = fnNode.start ?? 0

    function collectReturns(stmt: AstNode | null | undefined): void {
      if (!stmt || typeof stmt !== 'object') {
        return
      }

      if (
        stmt.type === 'FunctionDeclaration' ||
        stmt.type === 'FunctionExpression' ||
        stmt.type === 'ArrowFunctionExpression' ||
        stmt.type === 'ClassDeclaration' ||
        stmt.type === 'ClassExpression'
      ) {
        return
      }

      if (stmt.type === 'ReturnStatement') {
        if (stmt.argument) {
          const extracted = compileExpression(stmt.argument, localBindings, slotCtx, localJsxVars)

          if (extracted.length > 0) {
            if (returnBranches.length === 0) {
              branchLocOffset = stmt.start ?? branchLocOffset
            }

            returnBranches.push(extracted)
          }
        }

        return
      }

      if (stmt.type === 'BlockStatement' && Array.isArray(stmt.body)) {
        for (const s of stmt.body) {
          collectReturns(s)
        }
      } else if (stmt.type === 'IfStatement') {
        collectReturns(stmt.consequent)
        collectReturns(stmt.alternate)
      } else if (stmt.type === 'SwitchStatement' && Array.isArray(stmt.cases)) {
        for (const c of stmt.cases) {
          for (const s of c.consequent ?? []) {
            collectReturns(s)
          }
        }
      } else if (stmt.type === 'TryStatement') {
        collectReturns(stmt.block)
        collectReturns(stmt.handler?.body)
        collectReturns(stmt.finalizer)
      } else if (
        stmt.type === 'ForStatement' ||
        stmt.type === 'ForInStatement' ||
        stmt.type === 'ForOfStatement' ||
        stmt.type === 'WhileStatement' ||
        stmt.type === 'DoWhileStatement'
      ) {
        collectReturns(stmt.body)
      }
    }

    collectReturns(body)

    if (returnBranches.length === 0) {
      return { body: [], slotCtx }
    }

    if (returnBranches.length === 1) {
      return { body: returnBranches[0], slotCtx }
    }

    return {
      body: [makeBranchIr(returnBranches, formatLoc(filePath, lineStarts, branchLocOffset))],
      slotCtx,
    }
  }

  function compileExpression(
    rawExpr: AstNode | null | undefined,
    localBindings: ReadonlySet<string>,
    slotCtx: CompileSlotContext | undefined,
    localJsxVars?: LocalJsxVarContext,
  ): IrNode[] {
    const expr = unwrapExpression(rawExpr)

    if (!expr) {
      return []
    }

    if (expr.type === 'ChainExpression') {
      return compileExpression(expr.expression, localBindings, slotCtx, localJsxVars)
    }

    if (expr.type === 'JSXElement') {
      return compileJsxElement(expr, localBindings, slotCtx, localJsxVars)
    }

    if (expr.type === 'JSXFragment') {
      return compileJsxFragment(expr, localBindings, slotCtx, localJsxVars)
    }

    if (expr.type === 'ConditionalExpression') {
      const left = compileExpression(expr.consequent, localBindings, slotCtx, localJsxVars)
      const right = compileExpression(expr.alternate, localBindings, slotCtx, localJsxVars)

      if (left.length === 0 && right.length === 0) {
        return []
      }

      return [makeBranchIr([left, right], formatLoc(filePath, lineStarts, expr.start ?? 0))]
    }

    if (expr.type === 'LogicalExpression') {
      if (expr.operator === '&&') {
        const right = compileExpression(expr.right, localBindings, slotCtx, localJsxVars)

        if (right.length === 0) {
          return []
        }

        return [makeBranchIr([right, []], formatLoc(filePath, lineStarts, expr.start ?? 0))]
      }

      if (expr.operator === '||' || expr.operator === '??') {
        const left = compileExpression(expr.left, localBindings, slotCtx, localJsxVars)
        const right = compileExpression(expr.right, localBindings, slotCtx, localJsxVars)

        if (left.length === 0 && right.length === 0) {
          return []
        }

        return [makeBranchIr([left, right], formatLoc(filePath, lineStarts, expr.start ?? 0))]
      }
    }

    if (expr.type === 'ArrayExpression' && Array.isArray(expr.elements)) {
      const out: IrNode[] = []

      for (const el of expr.elements) {
        if (!el) {
          continue
        }

        const unwrapped = unwrapExpression(el.type === 'SpreadElement' ? el.argument : el)

        if (
          unwrapped?.type === 'ArrowFunctionExpression' ||
          unwrapped?.type === 'FunctionExpression'
        ) {
          out.push(...compileFunction(unwrapped, slotCtx, false, localJsxVars, localBindings).body)
        } else {
          out.push(...compileExpression(unwrapped, localBindings, slotCtx, localJsxVars))
        }
      }

      return out
    }

    if (expr.type === 'ObjectExpression' && Array.isArray(expr.properties)) {
      const out: IrNode[] = []

      for (const prop of expr.properties) {
        if (!prop || typeof prop !== 'object') {
          continue
        }

        if (prop.type === 'Property') {
          const unwrapped = unwrapExpression(prop.value)

          if (
            unwrapped?.type === 'ArrowFunctionExpression' ||
            unwrapped?.type === 'FunctionExpression'
          ) {
            out.push(
              ...compileFunction(unwrapped, slotCtx, false, localJsxVars, localBindings).body,
            )
          } else {
            out.push(...compileExpression(unwrapped, localBindings, slotCtx, localJsxVars))
          }
        } else if (prop.type === 'SpreadElement') {
          out.push(...compileExpression(prop.argument, localBindings, slotCtx, localJsxVars))
        }
      }

      return out
    }

    if (expr.type === 'CallExpression') {
      const calleeExpr = unwrapExpression(expr.callee)

      if (slotCtx && calleeExpr) {
        const slotKey = resolveSlotKeyFromExpr(calleeExpr, slotCtx)

        if (slotKey !== undefined) {
          ensureCompiledDefault(slotKey, slotCtx, localBindings)

          return [{ kind: 'slot-ref', propName: slotKey }]
        }
      }

      const out: IrNode[] = []

      if (calleeExpr?.type === 'MemberExpression') {
        out.push(...compileExpression(calleeExpr.object, localBindings, slotCtx, localJsxVars))
      }

      if (Array.isArray(expr.arguments)) {
        for (const rawArg of expr.arguments) {
          const unwrapped = unwrapExpression(
            rawArg?.type === 'SpreadElement' ? rawArg.argument : rawArg,
          )

          if (
            unwrapped?.type === 'ArrowFunctionExpression' ||
            unwrapped?.type === 'FunctionExpression'
          ) {
            out.push(
              ...compileFunction(unwrapped, slotCtx, false, localJsxVars, localBindings).body,
            )
          } else {
            out.push(...compileExpression(unwrapped, localBindings, slotCtx, localJsxVars))
          }
        }
      }

      return out
    }

    if (expr.type === 'MemberExpression') {
      const objExpr = unwrapExpression(expr.object)

      if (
        objExpr &&
        (objExpr.type === 'ObjectExpression' ||
          objExpr.type === 'ArrayExpression' ||
          objExpr.type === 'CallExpression')
      ) {
        return compileExpression(objExpr, localBindings, slotCtx, localJsxVars)
      }
    }

    if (slotCtx) {
      const slotKey = resolveSlotKeyFromExpr(expr, slotCtx)

      if (slotKey !== undefined) {
        ensureCompiledDefault(slotKey, slotCtx, localBindings)

        return [{ kind: 'slot-ref', propName: slotKey }]
      }
    }

    if (expr.type === 'Identifier' && localJsxVars) {
      return resolveLocalJsxVar(expr.name, localJsxVars, localBindings, slotCtx)
    }

    return []
  }

  function compileJsxChildren(
    rawChildren: AstNode[],
    localBindings: ReadonlySet<string>,
    slotCtx: CompileSlotContext | undefined,
    localJsxVars?: LocalJsxVarContext,
  ): {
    children: IrNode[]
    hasDynamicChildren: boolean
    hasTextChildren: boolean
    textSample?: string
  } {
    const items: ChildItem[] = []
    const textChunks: string[] = []
    let hasDynamicChildren = false

    for (const child of rawChildren) {
      if (child.type === 'JSXText') {
        const raw = typeof child.value === 'string' ? child.value : ''
        const cleaned = raw.replaceAll(/\s+/g, ' ').trim()

        if (cleaned) {
          textChunks.push(cleaned)
        }

        continue
      }

      if (child.type === 'JSXElement') {
        items.push({ nodes: compileJsxElement(child, localBindings, slotCtx, localJsxVars) })
      } else if (child.type === 'JSXFragment') {
        items.push({ nodes: compileJsxFragment(child, localBindings, slotCtx, localJsxVars) })
      } else if (child.type === 'JSXExpressionContainer') {
        const inner = unwrapExpression(child.expression)

        if (!inner) {
          continue
        }

        const staticLit = getStaticLiteral(inner)

        if (typeof staticLit === 'string') {
          const cleaned = staticLit.replaceAll(/\s+/g, ' ').trim()

          if (cleaned) {
            textChunks.push(cleaned)
          }

          continue
        }

        if (typeof staticLit === 'number') {
          textChunks.push(String(staticLit))
          continue
        }

        if (isStaticNonJsxValue(inner)) {
          continue
        }

        if (inner.type === 'LogicalExpression' && inner.operator === '&&') {
          const rightNodes = compileExpression(inner.right, localBindings, slotCtx, localJsxVars)

          if (rightNodes.length > 0) {
            const normalizedRight =
              rightNodes.length === 1 && rightNodes[0].kind === 'slot-ref'
                ? [{ ...rightNodes[0], markDynamicIfEmpty: true }]
                : rightNodes

            items.push({
              nodes: normalizedRight,
              isAndGuard: true,
              guards: classifyGuardConjuncts(inner.left),
              sourceLoc: formatLoc(filePath, lineStarts, inner.start ?? 0),
            })
          } else if (!isStaticNonJsxValue(inner.right)) {
            hasDynamicChildren = true
          }

          continue
        }

        const extracted = compileExpression(inner, localBindings, slotCtx, localJsxVars)

        if (extracted.length > 0) {
          if (extracted.length === 1 && extracted[0].kind === 'slot-ref') {
            items.push({
              nodes: [{ ...extracted[0], markDynamicIfEmpty: true }],
            })
          } else {
            items.push({ nodes: extracted })
          }
        } else {
          hasDynamicChildren = true
        }
      } else if (child.type === 'JSXSpreadChild') {
        hasDynamicChildren = true
      }
    }

    const children = mergeMutuallyExclusiveGuards(items)
    const joinedText = textChunks.join(' ').trim()
    const textSample = joinedText ? joinedText.slice(0, 48) : undefined
    const hasTextChildren = textChunks.length > 0

    return { children, hasDynamicChildren, hasTextChildren, ...(textSample ? { textSample } : {}) }
  }

  function compileJsxFragment(
    node: AstNode,
    localBindings: ReadonlySet<string>,
    slotCtx: CompileSlotContext | undefined,
    localJsxVars?: LocalJsxVarContext,
  ): IrNode[] {
    if (typeof node.start === 'number') {
      visitedJsxStarts.add(node.start)
    }

    const { children, hasDynamicChildren } = compileJsxChildren(
      node.children ?? [],
      localBindings,
      slotCtx,
      localJsxVars,
    )
    const sourceLoc = formatLoc(filePath, lineStarts, node.start ?? 0)

    if (children.every((c) => c.kind === 'static')) {
      return [
        {
          kind: 'static',
          node: {
            kind: 'html',
            tag: 'fragment',
            transparent: true,
            ...(hasDynamicChildren ? { hasDynamicChildren: true } : {}),
            sourceLoc,
            children: children.map((c) => c.node),
          },
        },
      ]
    }

    return [
      {
        kind: 'fragment',
        ...(hasDynamicChildren ? { hasDynamicChildren: true } : {}),
        sourceLoc,
        children,
      },
    ]
  }

  function compileJsxElement(
    node: AstNode,
    localBindings: ReadonlySet<string>,
    slotCtx: CompileSlotContext | undefined,
    localJsxVars?: LocalJsxVarContext,
  ): IrNode[] {
    if (typeof node.start === 'number') {
      visitedJsxStarts.add(node.start)
    }

    const opening = node.openingElement
    const tagName = jsxNameToString(opening?.name)
    const sourceLoc = formatLoc(filePath, lineStarts, node.start ?? 0)

    const props: Record<string, string | boolean | number> = {}
    const presentProps: string[] = []
    const inlineStyleSet = new Set<InlineStyleProperty>()
    const inlineStyleOccurrences: InlineStyleOccurrence[] = []
    const cssVarReferences: CssVarReference[] = []
    let styleProps: Record<string, string | number> | undefined
    const jsxProps: [string, IrNode[]][] = []
    const explicitAttrNames: string[] = []
    const spreadSources: ('props' | 'rest')[] = []
    let hasSpreadProps = false

    function recordStyleOccurrences(occs: InlineStyleOccurrence[]): void {
      for (const occ of occs) {
        inlineStyleSet.add(occ.category)
        inlineStyleOccurrences.push(occ)
      }
    }

    for (const attr of opening?.attributes ?? []) {
      if (attr.type === 'JSXSpreadAttribute') {
        hasSpreadProps = true
        // Explicit attributes declared before a spread can be overridden by the spread
        explicitAttrNames.length = 0

        if (slotCtx) {
          const spreadArg = unwrapExpression(attr.argument)

          if (spreadArg?.type === 'Identifier') {
            if (spreadArg.name === slotCtx.propsParam) {
              spreadSources.push('props')
            } else if (spreadArg.name === slotCtx.restParam) {
              spreadSources.push('rest')
            }
          }
        }

        continue
      }

      if (attr.type !== 'JSXAttribute') {
        continue
      }

      const propName = jsxNameToString(attr.name)

      if (!propName) {
        continue
      }

      explicitAttrNames.push(propName)

      if (attr.value === null || attr.value === undefined) {
        props[propName] = true
        continue
      }

      if (attr.value.type === 'Literal') {
        if (typeof attr.value.value === 'string') {
          props[propName] = attr.value.value

          if (propName === 'className' || propName === 'class') {
            const rawStart = (attr.value.start ?? 0) + 1
            recordStyleOccurrences(
              detectTailwindArbitraryOccurrences(attr.value.value, rawStart, filePath, lineStarts),
            )
          }
        } else if (typeof attr.value.value === 'number' || typeof attr.value.value === 'boolean') {
          props[propName] = attr.value.value
        }

        continue
      }

      if (attr.value.type === 'JSXExpressionContainer') {
        const inner = unwrapExpression(attr.value.expression)

        if (!inner || inner.type === 'JSXEmptyExpression') {
          continue
        }

        // Explicitly passing `{undefined}` or `{null}` must NOT satisfy `{ required: true }`.
        if (isNullishLiteral(inner)) {
          continue
        }

        const lit = getStaticLiteral(inner)

        if (lit !== undefined) {
          props[propName] = lit

          if ((propName === 'className' || propName === 'class') && typeof lit === 'string') {
            const rawStart = (inner.start ?? 0) + 1
            recordStyleOccurrences(
              detectTailwindArbitraryOccurrences(lit, rawStart, filePath, lineStarts),
            )
          }

          continue
        }

        presentProps.push(propName)

        if (propName === 'style' && inner.type === 'ObjectExpression') {
          const styleMeta = detectStyleMetaFromObjectExpression(inner, filePath, lineStarts)
          recordStyleOccurrences(styleMeta.occurrences)
          cssVarReferences.push(...styleMeta.cssVarReferences)

          if (Object.keys(styleMeta.styleProps).length > 0) {
            styleProps = styleProps
              ? { ...styleProps, ...styleMeta.styleProps }
              : styleMeta.styleProps
          }
        } else if (propName === 'className' || propName === 'class') {
          const literalChunks: { text: string; offset: number }[] = []

          function collectClassLiterals(ast: AstNode | null | undefined): void {
            if (!ast || typeof ast !== 'object') {
              return
            }

            if (ast.type === 'Literal' && typeof ast.value === 'string') {
              literalChunks.push({ text: ast.value, offset: (ast.start ?? 0) + 1 })

              return
            }

            if (ast.type === 'TemplateLiteral') {
              for (const q of ast.quasis ?? []) {
                const raw = q?.value?.cooked ?? q?.value?.raw

                if (typeof raw === 'string' && raw.length > 0) {
                  literalChunks.push({ text: raw, offset: q.start ?? 0 })
                }
              }

              for (const e of ast.expressions ?? []) {
                collectClassLiterals(e)
              }

              return
            }

            for (const key in ast) {
              if (key === 'start' || key === 'end' || key === 'type' || key === 'loc') {
                continue
              }

              const child = ast[key]

              if (Array.isArray(child)) {
                for (const item of child) {
                  if (item && typeof item === 'object' && typeof item.type === 'string') {
                    collectClassLiterals(item)
                  }
                }
              } else if (child && typeof child === 'object' && typeof child.type === 'string') {
                collectClassLiterals(child)
              }
            }
          }

          collectClassLiterals(inner)

          for (const chunk of literalChunks) {
            recordStyleOccurrences(
              detectTailwindArbitraryOccurrences(chunk.text, chunk.offset, filePath, lineStarts),
            )
          }
        } else {
          if (slotCtx) {
            const slotKey = resolveSlotKeyFromExpr(inner, slotCtx)

            if (slotKey !== undefined) {
              ensureCompiledDefault(slotKey, slotCtx, localBindings)
              jsxProps.push([propName, [{ kind: 'slot-ref', propName: slotKey }]])
              continue
            }
          }

          if (
            inner.type === 'JSXElement' ||
            inner.type === 'JSXFragment' ||
            inner.type === 'ConditionalExpression' ||
            inner.type === 'LogicalExpression' ||
            inner.type === 'ChainExpression' ||
            inner.type === 'ObjectExpression' ||
            inner.type === 'ArrayExpression' ||
            inner.type === 'CallExpression' ||
            inner.type === 'MemberExpression' ||
            (inner.type === 'Identifier' && hasLocalJsxVar(inner.name, localJsxVars))
          ) {
            const extracted = compileExpression(inner, localBindings, slotCtx, localJsxVars)

            if (extracted.length > 0) {
              jsxProps.push([propName, extracted])
            }
          } else if (
            inner.type === 'ArrowFunctionExpression' ||
            inner.type === 'FunctionExpression'
          ) {
            const extracted = compileFunction(
              inner,
              slotCtx,
              false,
              localJsxVars,
              localBindings,
            ).body

            if (extracted.length > 0) {
              jsxProps.push([propName, extracted])
            }
          }
        }
      } else if (attr.value.type === 'JSXElement' || attr.value.type === 'JSXFragment') {
        const extracted = compileExpression(attr.value, localBindings, slotCtx, localJsxVars)

        if (extracted.length > 0) {
          jsxProps.push([propName, extracted])
        }
      }
    }

    const {
      children: bodyChildren,
      hasDynamicChildren,
      hasTextChildren,
      textSample,
    } = compileJsxChildren(node.children ?? [], localBindings, slotCtx, localJsxVars)

    const identity = resolveTagIdentity(tagName, localBindings)

    const inlineStyleProperties = [...inlineStyleSet]

    if (identity.kind === 'local-call') {
      const carryElementMeta = identity.target.kind !== 'local-def'

      return [
        {
          kind: 'local-call',
          tagName,
          target: identity.target,
          ...(carryElementMeta && Object.keys(props).length > 0 ? { props } : {}),
          ...(carryElementMeta && presentProps.length > 0 ? { presentProps } : {}),
          ...(carryElementMeta && styleProps ? { styleProps } : {}),
          ...(carryElementMeta && hasSpreadProps ? { hasSpreadProps: true } : {}),
          ...(hasDynamicChildren ? { hasDynamicChildren: true } : {}),
          ...(hasTextChildren ? { hasTextChildren: true } : {}),
          ...(carryElementMeta && inlineStyleProperties.length > 0
            ? { inlineStyleProperties }
            : {}),
          ...(carryElementMeta && inlineStyleOccurrences.length > 0
            ? { inlineStyleOccurrences }
            : {}),
          ...(carryElementMeta && cssVarReferences.length > 0 ? { cssVarReferences } : {}),
          ...(carryElementMeta && textSample ? { textSample } : {}),
          sourceLoc,
          ...(spreadSources.length > 0 ? { spreadSources } : {}),
          ...(explicitAttrNames.length > 0 ? { explicitAttrNames } : {}),
          ...(jsxProps.length > 0 ? { jsxProps } : {}),
          bodyChildren,
        },
      ]
    }

    if (
      spreadSources.length === 0 &&
      bodyChildren.every((c) => c.kind === 'static') &&
      jsxProps.every(([, nodes]) => nodes.every((n) => n.kind === 'static'))
    ) {
      const propJsxChildren: CompositionNode[] = []

      for (const [key, nodes] of jsxProps) {
        if (key === 'children' && bodyChildren.length > 0) {
          continue
        }

        const extractedNodes: CompositionNode[] = []

        for (const n of nodes) {
          if (n.kind === 'static') {
            extractedNodes.push(n.node)
          }
        }

        propJsxChildren.push(...tagPropSlot(extractedNodes, key))
      }

      const staticBody = bodyChildren.map((c) => c.node)
      const allChildren =
        propJsxChildren.length > 0 ? [...propJsxChildren, ...staticBody] : staticBody

      if (identity.kind === 'html') {
        return [
          {
            kind: 'static',
            node: {
              kind: 'html',
              tag: identity.tag,
              ...(transparentHtmlTags.has(identity.tag) ? { transparent: true } : {}),
              ...(Object.keys(props).length > 0 ? { props } : {}),
              ...(presentProps.length > 0 ? { presentProps } : {}),
              ...(styleProps ? { styleProps } : {}),
              ...(hasSpreadProps ? { hasSpreadProps: true } : {}),
              ...(hasDynamicChildren ? { hasDynamicChildren: true } : {}),
              ...(hasTextChildren ? { hasTextChildren: true } : {}),
              ...(inlineStyleProperties.length > 0 ? { inlineStyleProperties } : {}),
              ...(inlineStyleOccurrences.length > 0 ? { inlineStyleOccurrences } : {}),
              ...(cssVarReferences.length > 0 ? { cssVarReferences } : {}),
              ...(textSample ? { textSample } : {}),
              sourceLoc,
              children: allChildren,
            },
          },
        ]
      }

      if (identity.kind === 'ds') {
        return [
          {
            kind: 'static',
            node: {
              kind: 'ds',
              component: identity.component,
              ...(transparentComponents.has(identity.component) ? { transparent: true } : {}),
              matchMode: 'exact',
              confidence: 1,
              ...(Object.keys(props).length > 0 ? { props } : {}),
              ...(presentProps.length > 0 ? { presentProps } : {}),
              ...(styleProps ? { styleProps } : {}),
              ...(hasSpreadProps ? { hasSpreadProps: true } : {}),
              ...(hasDynamicChildren ? { hasDynamicChildren: true } : {}),
              ...(hasTextChildren ? { hasTextChildren: true } : {}),
              ...(inlineStyleProperties.length > 0 ? { inlineStyleProperties } : {}),
              ...(inlineStyleOccurrences.length > 0 ? { inlineStyleOccurrences } : {}),
              ...(cssVarReferences.length > 0 ? { cssVarReferences } : {}),
              ...(textSample ? { textSample } : {}),
              sourceLoc,
              children: allChildren,
            },
          },
        ]
      }

      return [
        {
          kind: 'static',
          node: {
            kind: 'custom',
            name: identity.name,
            structureHash: structureHashForCustom(identity.name, allChildren),
            opaque: true,
            ...(hasDynamicChildren ? { hasDynamicChildren: true } : {}),
            ...(hasTextChildren ? { hasTextChildren: true } : {}),
            sourceLoc,
            children: allChildren,
          },
        },
      ]
    }

    return [
      {
        kind: 'element',
        elementKind: identity.kind,
        tagOrComponent:
          identity.kind === 'html'
            ? identity.tag
            : identity.kind === 'ds'
              ? identity.component
              : identity.name,
        ...(Object.keys(props).length > 0 ? { props } : {}),
        ...(presentProps.length > 0 ? { presentProps } : {}),
        ...(styleProps ? { styleProps } : {}),
        ...(hasSpreadProps ? { hasSpreadProps: true } : {}),
        ...(hasDynamicChildren ? { hasDynamicChildren: true } : {}),
        ...(hasTextChildren ? { hasTextChildren: true } : {}),
        ...(inlineStyleProperties.length > 0 ? { inlineStyleProperties } : {}),
        ...(inlineStyleOccurrences.length > 0 ? { inlineStyleOccurrences } : {}),
        ...(cssVarReferences.length > 0 ? { cssVarReferences } : {}),
        ...(textSample ? { textSample } : {}),
        sourceLoc,
        ...(spreadSources.length > 0 ? { spreadSources } : {}),
        ...(explicitAttrNames.length > 0 ? { explicitAttrNames } : {}),
        ...(jsxProps.length > 0 ? { jsxProps } : {}),
        bodyChildren,
      },
    ]
  }

  // Compile all top-level component definitions while the AST is live
  const defs = new Map<string, CompiledComponentDef>()

  for (const [name, rawDef] of rawDefs) {
    const { body, slotCtx } = compileFunction(rawDef.fnNode, undefined, true)
    defs.set(name, {
      name: rawDef.name,
      exported: rawDef.exported,
      body,
      ...(slotCtx && slotCtx.compiledPropDefaults.size > 0
        ? { propDefaults: slotCtx.compiledPropDefaults }
        : {}),
      ...(slotCtx && slotCtx.destructuredProps.size > 0
        ? { destructuredProps: slotCtx.destructuredProps }
        : {}),
    })
  }

  // Sweep any remaining unvisited JSX (module-level constants, non-component callbacks, etc.)
  const looseJsx: IrNode[] = []

  function sweepUnvisitedJsx(
    node: AstNode | null | undefined,
    localBindings: ReadonlySet<string>,
  ): void {
    if (!node || typeof node !== 'object') {
      return
    }

    const nodeType: string | undefined = node.type

    if (!nodeType || SKIP_SWEEP_TYPES.has(nodeType)) {
      return
    }

    if (nodeType === 'ExportNamedDeclaration' && !node.declaration) {
      return
    }

    if (nodeType.startsWith('TS') && !KEEP_TS_EXPR_TYPES.has(nodeType)) {
      return
    }

    if (nodeType === 'JSXElement' || nodeType === 'JSXFragment') {
      if (typeof node.start === 'number' && visitedJsxStarts.has(node.start)) {
        return
      }

      looseJsx.push(...compileExpression(node, localBindings, undefined))

      return
    }

    let nextBindings = localBindings

    if (
      nodeType === 'FunctionDeclaration' ||
      nodeType === 'FunctionExpression' ||
      nodeType === 'ArrowFunctionExpression'
    ) {
      const fnLocals = collectFunctionLocalBindings(node)

      if (fnLocals.size > 0) {
        nextBindings = new Set([...localBindings, ...fnLocals])
      }
    }

    for (const key in node) {
      if (
        key === 'start' ||
        key === 'end' ||
        key === 'type' ||
        key === 'loc' ||
        key === 'typeAnnotation' ||
        key === 'typeParameters' ||
        key === 'returnType'
      ) {
        continue
      }

      const child = node[key]

      if (Array.isArray(child)) {
        for (const item of child) {
          if (item && typeof item === 'object' && typeof item.type === 'string') {
            sweepUnvisitedJsx(item, nextBindings)
          }
        }
      } else if (child && typeof child === 'object' && typeof child.type === 'string') {
        sweepUnvisitedJsx(child, nextBindings)
      }
    }
  }

  sweepUnvisitedJsx(program, new Set())

  return {
    fileIndex: {
      filePath,
      defs,
      exports,
      localImports: imports.localImports,
      localNamespaces: imports.localNamespaces,
      dsNamed: imports.dsNamed,
      dsNamespaces: imports.dsNamespaces,
      starReexports,
      dsStarReexports,
      looseJsx,
    },
    directives,
  }
}

// ---------------------------------------------------------------------------
// Main Extraction Entrypoint
// ---------------------------------------------------------------------------

type EvalSlotContext = {
  slots: ReadonlyMap<string, CompositionNode[]>
  consumed: Set<string>
  propDefaults?: ReadonlyMap<string, IrNode[]>
  destructuredProps?: ReadonlySet<string>
  resolvingDefaults?: Set<string>
}

export function extractCompositionFromFiles(
  options: ExtractCompositionTreeOptions,
): ExtractionResult {
  const {
    files,
    filePaths,
    readFile,
    cwd,
    existingLocalFiles,
    dsSpecifiers = ['design-system'],
    dsEntryFiles = [],
    dsComponentImports = [],
    dsImportRoots = [],
    knownDsComponents = [],
    patternConfig,
    maxInlineDepth = patternConfig?.maxInlineDepth ?? DEFAULT_MAX_INLINE_DEPTH,
    maxInlinedNodes = patternConfig?.maxInlinedNodes ?? DEFAULT_MAX_INLINED_NODES,
    allowBareKnownComponents = false,
    affectedSeeds,
    getFileImportScan,
  } = options

  const transparentComponents = new Set(patternConfig?.transparentComponents ?? [])
  const transparentHtmlTags = new Set(
    patternConfig?.transparentHtmlTags ?? DEFAULT_TRANSPARENT_HTML_TAGS,
  )
  const knownDsSet = new Set(knownDsComponents)

  const orderedPaths = filePaths ?? (files ? Object.keys(files) : [])
  const allFiles = new Set(orderedPaths)
  const resolver = createImportResolver({
    cwd,
    allFiles,
    existingLocalFiles,
    dsSpecifiers,
    dsEntryFiles,
    dsComponentImports,
    dsImportRoots,
    knownDsComponents,
  })

  const importEdges = new Map<string, Set<string>>()
  const diagnostics: ExtractionDiagnostics = {
    parseErrors: [],
    unresolvedImports: [],
    filesParsed: 0,
    filesSkipped: 0,
  }
  const directives: IgnoreDirective[] = []
  const roots: CompositionNode[] = []
  const fileIndices = new Map<string, FileIndex>()
  const scanCache = new Map<string, { specifiers: readonly string[]; isBarrel: boolean } | null>()

  function readModuleSource(relPosix: string): string | undefined {
    if (files) {
      return files[relPosix]
    }

    if (readFile) {
      try {
        return readFile(relPosix)
      } catch {
        return undefined
      }
    }

    return undefined
  }

  function getImportScan(
    filePath: string,
  ): { specifiers: readonly string[]; isBarrel: boolean } | undefined {
    const cached = scanCache.get(filePath)

    if (cached !== undefined) {
      return cached ?? undefined
    }

    let scan: { specifiers: readonly string[]; isBarrel: boolean } | undefined

    if (getFileImportScan) {
      scan = getFileImportScan(filePath)
    } else {
      const code = readModuleSource(filePath)

      if (code !== undefined) {
        const isNonJsx = isLazyNonJsxModule(filePath)
        const isBarrel = isNonJsx ? isBarrelModuleSource(code) : false
        scan =
          isNonJsx && !isBarrel
            ? { specifiers: [], isBarrel: false }
            : { specifiers: scanStaticImportSpecifiers(code), isBarrel }
      }
    }

    scanCache.set(filePath, scan ?? null)

    return scan
  }

  function checkIsLazyBarrel(relPosix: string): boolean {
    if (!isLazyNonJsxModule(relPosix)) {
      return false
    }

    return getImportScan(relPosix)?.isBarrel ?? false
  }

  // 0. When `affectedSeeds` is set, compute the candidate reverse+forward import closure via a
  // lightweight static-import scan (skipping unaffected `.css` / `.css.ts` files without reading
  // and following referenced `.ts`/`.js` barrel re-exports lazily).
  let pathsToCompile: readonly string[] = orderedPaths

  if (affectedSeeds !== undefined) {
    const candidateEdges = new Map<string, Set<string>>()
    const scannedCandidateFiles = new Set<string>()
    const candidateScanQueue: string[] = []

    function enqueueCandidateBarrel(relPosix: string): boolean {
      if (allFiles.has(relPosix)) {
        return true
      }

      if (!checkIsLazyBarrel(relPosix)) {
        return false
      }

      if (!scannedCandidateFiles.has(relPosix)) {
        scannedCandidateFiles.add(relPosix)
        candidateScanQueue.push(relPosix)
      }

      return true
    }

    for (const filePath of orderedPaths) {
      if (
        /\.css$/i.test(filePath) ||
        /\.css\.ts$/i.test(filePath) ||
        /\.d\.[cm]?ts$/i.test(filePath)
      ) {
        continue
      }

      if (!/\.(?:tsx|jsx|ts|js|mts|mjs)$/i.test(filePath)) {
        continue
      }

      scannedCandidateFiles.add(filePath)
      candidateScanQueue.push(filePath)
    }

    for (let i = 0; i < candidateScanQueue.length; i++) {
      const filePath = candidateScanQueue[i]
      const scan = getImportScan(filePath)

      if (!scan || scan.specifiers.length === 0) {
        continue
      }

      let fileEdges = candidateEdges.get(filePath)

      for (const specifier of scan.specifiers) {
        const res = resolver.resolveSpecifier(filePath, specifier)
        let target: string | undefined

        if (res.kind === 'local') {
          target = res.file
        } else if (
          res.kind === 'local-non-jsx' &&
          res.file &&
          (enqueueCandidateBarrel(res.file) || affectedSeeds.has(res.file))
        ) {
          target = res.file
        }

        if (target !== undefined) {
          if (!fileEdges) {
            fileEdges = new Set()
            candidateEdges.set(filePath, fileEdges)
          }

          fileEdges.add(target)
        }
      }
    }

    const candidateAffected = computeReverseClosure(affectedSeeds, allFiles, candidateEdges)
    const candidateClosure = computeForwardClosure(candidateAffected, candidateEdges)
    pathsToCompile = orderedPaths.filter((p) => candidateClosure.has(p))
  }

  // 1. Parse, index, and compile every selected file ONCE (source strings and ASTs are immediately
  // eligible for GC), lazily compiling referenced non-JSX `.ts`/`.js` barrels on demand.
  const compiledOrQueued = new Set<string>(pathsToCompile)
  const lazyBarrelQueue: string[] = []

  function onNonJsxLocal(relPosix: string): boolean {
    if (!checkIsLazyBarrel(relPosix)) {
      return false
    }

    if (!compiledOrQueued.has(relPosix)) {
      compiledOrQueued.add(relPosix)
      lazyBarrelQueue.push(relPosix)
    }

    return true
  }

  for (const filePath of pathsToCompile) {
    if (/\.d\.[cm]?ts$/i.test(filePath)) {
      continue
    }

    const code = readModuleSource(filePath)

    if (code === undefined) {
      continue
    }

    if (/\.css$/i.test(filePath)) {
      diagnostics.filesParsed += 1
      directives.push(
        ...parseIgnoreDirectivesFromComments(filePath, code, extractCssComments(code)),
      )
      roots.push(...extractCssNodes(filePath, code))
      continue
    }

    if (/\.css\.ts$/i.test(filePath)) {
      const parsed = parseSync(filePath, code, { lang: 'ts', sourceType: 'module' })

      if (parsed.errors.length > 0) {
        for (const err of parsed.errors) {
          diagnostics.parseErrors.push({ file: filePath, message: err.message })
        }
      }

      diagnostics.filesParsed += 1
      directives.push(...parseIgnoreDirectivesFromComments(filePath, code, parsed.comments))
      roots.push(...extractVanillaExtractNodes(filePath, code, parsed.program))
      continue
    }

    if (/\.(?:tsx|jsx|ts|js|mts|mjs)$/i.test(filePath)) {
      const compiled = compileFile({
        filePath,
        code,
        resolver,
        onNonJsxLocal,
        importEdges,
        diagnostics,
        transparentComponents,
        transparentHtmlTags,
        knownDsSet,
        allowBareKnownComponents,
      })

      if (compiled) {
        fileIndices.set(filePath, compiled.fileIndex)
        directives.push(...compiled.directives)
      }
    }
  }

  for (let i = 0; i < lazyBarrelQueue.length; i++) {
    const barrelPath = lazyBarrelQueue[i]
    const code = readModuleSource(barrelPath)

    if (code === undefined) {
      continue
    }

    const compiled = compileFile({
      filePath: barrelPath,
      code,
      resolver,
      onNonJsxLocal,
      importEdges,
      diagnostics,
      transparentComponents,
      transparentHtmlTags,
      knownDsSet,
      allowBareKnownComponents,
      isLazyBarrel: true,
    })

    if (compiled) {
      fileIndices.set(barrelPath, compiled.fileIndex)
      directives.push(...compiled.directives)
    }
  }

  // Track which `(file, defName)` definitions were evaluated (inlined or root-evaluated)
  const evaluatedDefs = new Set<string>()
  const cutOffDefs = new Set<string>()
  let depthCutOffEvents = 0
  let cycleCutOffEvents = 0
  let budgetCutOffEvents = 0
  let inlinedNodeCount = 0
  let inlineBudgetExceeded = false
  // Memoized shared DAG subtrees for pure empty-slot inlined definitions (zero cloning)
  const pureDefCache = new Map<string, CompositionNode[]>()
  const depthBoundedPureCache = new Map<string, CompositionNode[]>()
  const unconsumedRoots: CompositionNode[] = []

  const EMPTY_SLOTS: ReadonlyMap<string, CompositionNode[]> = new Map()

  type ResolvedExportTarget =
    | { kind: 'def'; fileIndex: FileIndex; def: CompiledComponentDef }
    | { kind: 'ds'; component: string }
    | { kind: 'ds-namespace' }

  function resolveExportTarget(
    filePath: string,
    exportName: string,
    subPath?: string,
    seen = new Set<string>(),
  ): ResolvedExportTarget | undefined {
    const visitKey = `${filePath}#${exportName}#${subPath ?? ''}`

    if (seen.has(visitKey)) {
      return undefined
    }

    seen.add(visitKey)
    const fileIndex = fileIndices.get(filePath)

    if (!fileIndex) {
      return undefined
    }

    const exp = fileIndex.exports.get(exportName)

    if (exp) {
      if (exp.kind === 'ds') {
        return {
          kind: 'ds',
          component: subPath ? `${exp.component}.${subPath}` : exp.component,
        }
      }

      if (exp.kind === 'ds-namespace') {
        return subPath ? { kind: 'ds', component: subPath } : { kind: 'ds-namespace' }
      }

      if (exp.kind === 'reexport-ns') {
        if (!subPath) {
          return undefined
        }

        const dotIdx = subPath.indexOf('.')
        const nextExport = dotIdx >= 0 ? subPath.slice(0, dotIdx) : subPath
        const nextSub = dotIdx >= 0 ? subPath.slice(dotIdx + 1) : undefined

        return resolveExportTarget(exp.file, nextExport, nextSub, seen)
      }

      if (exp.kind === 'local') {
        if (!subPath) {
          const def = fileIndex.defs.get(exp.localName)

          if (def) {
            return { kind: 'def', fileIndex, def }
          }
        }

        const dsCanonical = fileIndex.dsNamed.get(exp.localName)

        if (dsCanonical) {
          return {
            kind: 'ds',
            component: subPath ? `${dsCanonical}.${subPath}` : dsCanonical,
          }
        }

        if (subPath && fileIndex.dsNamespaces.has(exp.localName)) {
          return { kind: 'ds', component: subPath }
        }

        const imp = fileIndex.localImports.get(exp.localName)

        if (imp) {
          return resolveExportTarget(imp.file, imp.exportName, subPath, seen)
        }

        const localNsFile = fileIndex.localNamespaces.get(exp.localName)

        if (localNsFile && subPath) {
          const dotIdx = subPath.indexOf('.')
          const nextExport = dotIdx >= 0 ? subPath.slice(0, dotIdx) : subPath
          const nextSub = dotIdx >= 0 ? subPath.slice(dotIdx + 1) : undefined

          return resolveExportTarget(localNsFile, nextExport, nextSub, seen)
        }

        return undefined
      }

      return resolveExportTarget(exp.file, exp.exportName, subPath, seen)
    }

    for (const starFile of fileIndex.starReexports) {
      const found = resolveExportTarget(starFile, exportName, subPath, seen)

      if (found) {
        return found
      }
    }

    for (const dsSpecifier of fileIndex.dsStarReexports) {
      const canonical = resolver.resolveDsNamedName(filePath, dsSpecifier, exportName)

      if (canonical) {
        return {
          kind: 'ds',
          component: subPath ? `${canonical}.${subPath}` : canonical,
        }
      }
    }

    return undefined
  }

  function resolveLocalTarget(
    fileIndex: FileIndex,
    target: IrLocalTarget,
  ): ResolvedExportTarget | undefined {
    if (target.kind === 'local-def') {
      const def = fileIndex.defs.get(target.name)

      return def ? { kind: 'def', fileIndex, def } : undefined
    }

    if (target.kind === 'local-ns') {
      const dotIdx = target.exportName.indexOf('.')
      const exportName = dotIdx >= 0 ? target.exportName.slice(0, dotIdx) : target.exportName
      const subPath = dotIdx >= 0 ? target.exportName.slice(dotIdx + 1) : undefined

      return resolveExportTarget(target.file, exportName, subPath)
    }

    return resolveExportTarget(target.file, target.exportName, target.subPath)
  }

  function consumeSlot(
    propName: string,
    evalCtx: EvalSlotContext | undefined,
    fileIndex: FileIndex,
    depth: number,
    activeStack: Set<string>,
  ): CompositionNode[] {
    if (!evalCtx) {
      return []
    }

    if (evalCtx.slots.has(propName)) {
      evalCtx.consumed.add(propName)
      const slotNodes = evalCtx.slots.get(propName)!
      const wrapped = slotNodes.map((n) => ({
        ...n,
        slotSkipCallSites: (n.slotSkipCallSites ?? 0) + 1,
      }))

      if (depth > 0) {
        inlinedNodeCount += wrapped.length
      }

      return wrapped
    }

    const defaultIr = evalCtx.propDefaults?.get(propName)

    if (defaultIr && defaultIr.length > 0) {
      if (evalCtx.resolvingDefaults?.has(propName)) {
        return []
      }

      evalCtx.resolvingDefaults ??= new Set()
      evalCtx.resolvingDefaults.add(propName)
      const resolved = instantiateIrList(fileIndex, defaultIr, depth, activeStack, evalCtx)
      evalCtx.resolvingDefaults.delete(propName)

      return resolved
    }

    return []
  }

  function collectForwardedSlots(
    spreadSources: readonly ('props' | 'rest')[] | undefined,
    explicitAttrNames: readonly string[] | undefined,
    hasBodyChildren: boolean,
    evalCtx: EvalSlotContext | undefined,
    fileIndex: FileIndex,
    depth: number,
    activeStack: Set<string>,
  ): Map<string, CompositionNode[]> {
    const forwarded = new Map<string, CompositionNode[]>()

    if (!evalCtx || !spreadSources || spreadSources.length === 0) {
      return forwarded
    }

    const explicitSet = explicitAttrNames ? new Set(explicitAttrNames) : undefined
    const candidateKeys = new Set<string>()

    for (const source of spreadSources) {
      if (source === 'props') {
        for (const key of evalCtx.slots.keys()) {
          candidateKeys.add(key)
        }
      } else {
        for (const key of evalCtx.slots.keys()) {
          if (!evalCtx.destructuredProps?.has(key)) {
            candidateKeys.add(key)
          }
        }
      }
    }

    for (const key of candidateKeys) {
      if (explicitSet?.has(key)) {
        continue
      }

      if (key === 'children' && hasBodyChildren) {
        continue
      }

      const resolved = consumeSlot(key, evalCtx, fileIndex, depth, activeStack)

      if (resolved.length > 0) {
        forwarded.set(key, resolved)
      }
    }

    return forwarded
  }

  function instantiateIrChildren(
    fileIndex: FileIndex,
    nodes: readonly IrNode[],
    depth: number,
    activeStack: Set<string>,
    evalCtx: EvalSlotContext | undefined,
  ): { children: CompositionNode[]; dynamicFromEmptySlot: boolean } {
    const children: CompositionNode[] = []
    let dynamicFromEmptySlot = false

    for (let i = 0; i < nodes.length; i++) {
      const ir = nodes[i]

      if (ir.kind === 'slot-ref') {
        const resolved = consumeSlot(ir.propName, evalCtx, fileIndex, depth, activeStack)

        if (resolved.length > 0) {
          children.push(...resolved)
        } else if (ir.markDynamicIfEmpty) {
          dynamicFromEmptySlot = true
        }

        continue
      }

      children.push(...instantiateIrNode(fileIndex, ir, depth, activeStack, evalCtx))
    }

    return { children, dynamicFromEmptySlot }
  }

  function instantiateIrList(
    fileIndex: FileIndex,
    nodes: readonly IrNode[],
    depth: number,
    activeStack: Set<string>,
    evalCtx: EvalSlotContext | undefined,
  ): CompositionNode[] {
    const out: CompositionNode[] = []

    for (let i = 0; i < nodes.length; i++) {
      out.push(...instantiateIrNode(fileIndex, nodes[i], depth, activeStack, evalCtx))
    }

    return out
  }

  function instantiateIrNode(
    fileIndex: FileIndex,
    ir: IrNode,
    depth: number,
    activeStack: Set<string>,
    evalCtx: EvalSlotContext | undefined,
  ): CompositionNode[] {
    switch (ir.kind) {
      case 'static': {
        if (depth > 0) {
          inlinedNodeCount += 1
        }

        return [ir.node]
      }
      case 'slot-ref': {
        return consumeSlot(ir.propName, evalCtx, fileIndex, depth, activeStack)
      }
      case 'branch': {
        const instantiated = ir.branches.map((b) =>
          instantiateIrList(fileIndex, b, depth, activeStack, evalCtx),
        )

        if (instantiated.every((b) => b.length === 0)) {
          return []
        }

        if (depth > 0) {
          inlinedNodeCount += 1
        }

        return [
          {
            kind: 'branch',
            branches: instantiated,
            ...(ir.sourceLoc ? { sourceLoc: ir.sourceLoc } : {}),
            children: [],
          },
        ]
      }
      case 'fragment': {
        const { children, dynamicFromEmptySlot } = instantiateIrChildren(
          fileIndex,
          ir.children,
          depth,
          activeStack,
          evalCtx,
        )
        const hasDynamicChildren = Boolean(ir.hasDynamicChildren) || dynamicFromEmptySlot

        if (depth > 0) {
          inlinedNodeCount += 1
        }

        return [
          {
            kind: 'html',
            tag: 'fragment',
            transparent: true,
            ...(hasDynamicChildren ? { hasDynamicChildren: true } : {}),
            sourceLoc: ir.sourceLoc,
            children,
          },
        ]
      }
      case 'element': {
        const { children: bodyChildren, dynamicFromEmptySlot } = instantiateIrChildren(
          fileIndex,
          ir.bodyChildren,
          depth,
          activeStack,
          evalCtx,
        )
        const hasDynamicChildren = Boolean(ir.hasDynamicChildren) || dynamicFromEmptySlot
        const forwardedSlots = collectForwardedSlots(
          ir.spreadSources,
          ir.explicitAttrNames,
          bodyChildren.length > 0,
          evalCtx,
          fileIndex,
          depth,
          activeStack,
        )

        const propJsxChildren: CompositionNode[] = []

        for (const [key, nodes] of forwardedSlots) {
          if (key === 'children' && bodyChildren.length > 0) {
            continue
          }

          propJsxChildren.push(...tagPropSlot(nodes, key))
        }

        if (ir.jsxProps) {
          for (const [key, propIr] of ir.jsxProps) {
            if (key === 'children' && bodyChildren.length > 0) {
              continue
            }

            propJsxChildren.push(
              ...tagPropSlot(
                instantiateIrList(fileIndex, propIr, depth, activeStack, evalCtx),
                key,
              ),
            )
          }
        }

        const allChildren =
          propJsxChildren.length > 0 ? [...propJsxChildren, ...bodyChildren] : bodyChildren

        if (depth > 0) {
          inlinedNodeCount += 1
        }

        if (ir.elementKind === 'html') {
          return [
            {
              kind: 'html',
              tag: ir.tagOrComponent,
              ...(transparentHtmlTags.has(ir.tagOrComponent) ? { transparent: true } : {}),
              ...(ir.props ? { props: ir.props } : {}),
              ...(ir.presentProps ? { presentProps: ir.presentProps } : {}),
              ...(ir.styleProps ? { styleProps: ir.styleProps } : {}),
              ...(ir.hasSpreadProps ? { hasSpreadProps: true } : {}),
              ...(hasDynamicChildren ? { hasDynamicChildren: true } : {}),
              ...(ir.hasTextChildren ? { hasTextChildren: true } : {}),
              ...(ir.inlineStyleProperties
                ? { inlineStyleProperties: ir.inlineStyleProperties }
                : {}),
              ...(ir.inlineStyleOccurrences
                ? { inlineStyleOccurrences: ir.inlineStyleOccurrences }
                : {}),
              ...(ir.cssVarReferences ? { cssVarReferences: ir.cssVarReferences } : {}),
              ...(ir.textSample ? { textSample: ir.textSample } : {}),
              sourceLoc: ir.sourceLoc,
              children: allChildren,
            },
          ]
        }

        if (ir.elementKind === 'ds') {
          return [
            {
              kind: 'ds',
              component: ir.tagOrComponent,
              ...(transparentComponents.has(ir.tagOrComponent) ? { transparent: true } : {}),
              matchMode: 'exact',
              confidence: 1,
              ...(ir.props ? { props: ir.props } : {}),
              ...(ir.presentProps ? { presentProps: ir.presentProps } : {}),
              ...(ir.styleProps ? { styleProps: ir.styleProps } : {}),
              ...(ir.hasSpreadProps ? { hasSpreadProps: true } : {}),
              ...(hasDynamicChildren ? { hasDynamicChildren: true } : {}),
              ...(ir.hasTextChildren ? { hasTextChildren: true } : {}),
              ...(ir.inlineStyleProperties
                ? { inlineStyleProperties: ir.inlineStyleProperties }
                : {}),
              ...(ir.inlineStyleOccurrences
                ? { inlineStyleOccurrences: ir.inlineStyleOccurrences }
                : {}),
              ...(ir.cssVarReferences ? { cssVarReferences: ir.cssVarReferences } : {}),
              ...(ir.textSample ? { textSample: ir.textSample } : {}),
              sourceLoc: ir.sourceLoc,
              children: allChildren,
            },
          ]
        }

        return [
          {
            kind: 'custom',
            name: ir.tagOrComponent,
            structureHash: structureHashForCustom(ir.tagOrComponent, allChildren),
            opaque: true,
            ...(hasDynamicChildren ? { hasDynamicChildren: true } : {}),
            ...(ir.hasTextChildren ? { hasTextChildren: true } : {}),
            sourceLoc: ir.sourceLoc,
            children: allChildren,
          },
        ]
      }
      case 'local-call': {
        const { children: bodyChildren, dynamicFromEmptySlot } = instantiateIrChildren(
          fileIndex,
          ir.bodyChildren,
          depth,
          activeStack,
          evalCtx,
        )
        const hasDynamicChildren = Boolean(ir.hasDynamicChildren) || dynamicFromEmptySlot
        const forwardedSlots = collectForwardedSlots(
          ir.spreadSources,
          ir.explicitAttrNames,
          bodyChildren.length > 0,
          evalCtx,
          fileIndex,
          depth,
          activeStack,
        )

        const jsxPropMap = new Map<string, CompositionNode[]>()

        if (ir.jsxProps) {
          for (const [key, propIr] of ir.jsxProps) {
            const resolved = instantiateIrList(fileIndex, propIr, depth, activeStack, evalCtx)

            if (resolved.length > 0) {
              jsxPropMap.set(key, resolved)
            }
          }
        }

        const resolvedTarget = resolveLocalTarget(fileIndex, ir.target)

        if (resolvedTarget?.kind === 'ds') {
          const propJsxChildren: CompositionNode[] = []

          for (const [key, nodes] of forwardedSlots) {
            if (key === 'children' && bodyChildren.length > 0) {
              continue
            }

            propJsxChildren.push(...tagPropSlot(nodes, key))
          }

          for (const [key, nodes] of jsxPropMap) {
            if (key === 'children' && bodyChildren.length > 0) {
              continue
            }

            propJsxChildren.push(...tagPropSlot(nodes, key))
          }

          const allChildren =
            propJsxChildren.length > 0 ? [...propJsxChildren, ...bodyChildren] : bodyChildren

          if (depth > 0) {
            inlinedNodeCount += 1
          }

          return [
            {
              kind: 'ds',
              component: resolvedTarget.component,
              ...(transparentComponents.has(resolvedTarget.component) ? { transparent: true } : {}),
              matchMode: 'exact',
              confidence: 1,
              ...(ir.props ? { props: ir.props } : {}),
              ...(ir.presentProps ? { presentProps: ir.presentProps } : {}),
              ...(ir.styleProps ? { styleProps: ir.styleProps } : {}),
              ...(ir.hasSpreadProps ? { hasSpreadProps: true } : {}),
              ...(hasDynamicChildren ? { hasDynamicChildren: true } : {}),
              ...(ir.hasTextChildren ? { hasTextChildren: true } : {}),
              ...(ir.inlineStyleProperties
                ? { inlineStyleProperties: ir.inlineStyleProperties }
                : {}),
              ...(ir.inlineStyleOccurrences
                ? { inlineStyleOccurrences: ir.inlineStyleOccurrences }
                : {}),
              ...(ir.cssVarReferences ? { cssVarReferences: ir.cssVarReferences } : {}),
              ...(ir.textSample ? { textSample: ir.textSample } : {}),
              sourceLoc: ir.sourceLoc,
              children: allChildren,
            },
          ]
        }

        if (resolvedTarget?.kind === 'def') {
          const isTestCallingProd =
            isTestOrStoryFile(fileIndex.filePath) &&
            !isTestOrStoryFile(resolvedTarget.fileIndex.filePath)

          if (!isTestCallingProd) {
            const defKey = `${resolvedTarget.fileIndex.filePath}#${resolvedTarget.def.name}`

            if (inlinedNodeCount >= maxInlinedNodes) {
              inlineBudgetExceeded = true
              cutOffDefs.add(defKey)
              budgetCutOffEvents += 1
            } else if (depth < maxInlineDepth && !activeStack.has(defKey)) {
              const childSlots = new Map<string, CompositionNode[]>()

              for (const [key, nodes] of forwardedSlots) {
                childSlots.set(key, nodes)
              }

              for (const [key, nodes] of jsxPropMap) {
                childSlots.set(key, nodes)
              }

              if (bodyChildren.length > 0) {
                childSlots.set('children', bodyChildren)
              }

              const remainingDepth = maxInlineDepth - depth
              const depthCacheKey = `${defKey}@${remainingDepth}`
              const cachedPure =
                childSlots.size === 0
                  ? (pureDefCache.get(defKey) ?? depthBoundedPureCache.get(depthCacheKey))
                  : undefined

              if (cachedPure !== undefined) {
                if (cachedPure.length > 0) {
                  if (depth > 0) {
                    inlinedNodeCount += 1
                  }

                  return [
                    {
                      kind: 'custom',
                      name: ir.tagName,
                      structureHash: structureHashForCustom(ir.tagName, cachedPure),
                      inlined: true,
                      shared: true,
                      ...(hasDynamicChildren ? { hasDynamicChildren: true } : {}),
                      sourceLoc: ir.sourceLoc,
                      children: cachedPure,
                    },
                  ]
                }
              } else {
                evaluatedDefs.add(defKey)
                activeStack.add(defKey)
                const consumedSlots = new Set<string>()
                const prevDepthCutOff = depthCutOffEvents
                const prevCycleCutOff = cycleCutOffEvents
                const prevBudgetCutOff = budgetCutOffEvents
                const targetCtx: EvalSlotContext = {
                  slots: childSlots,
                  consumed: consumedSlots,
                  propDefaults: resolvedTarget.def.propDefaults,
                  destructuredProps: resolvedTarget.def.destructuredProps,
                }
                const inlined = instantiateIrList(
                  resolvedTarget.fileIndex,
                  resolvedTarget.def.body,
                  depth + 1,
                  activeStack,
                  targetCtx,
                )
                activeStack.delete(defKey)

                let isShared = false

                if (childSlots.size === 0) {
                  if (
                    depthCutOffEvents === prevDepthCutOff &&
                    cycleCutOffEvents === prevCycleCutOff &&
                    budgetCutOffEvents === prevBudgetCutOff
                  ) {
                    pureDefCache.set(defKey, inlined)
                    isShared = true
                  } else if (
                    cycleCutOffEvents === prevCycleCutOff &&
                    budgetCutOffEvents === prevBudgetCutOff
                  ) {
                    depthBoundedPureCache.set(depthCacheKey, inlined)
                    isShared = true
                  }
                }

                if (inlined.length > 0) {
                  for (const [slotKey, slotNodes] of childSlots) {
                    if (!consumedSlots.has(slotKey) && slotNodes.length > 0) {
                      unconsumedRoots.push(...withUnknownAncestor(slotNodes))
                    }
                  }

                  if (depth > 0) {
                    inlinedNodeCount += 1
                  }

                  return [
                    {
                      kind: 'custom',
                      name: ir.tagName,
                      structureHash: structureHashForCustom(ir.tagName, inlined),
                      inlined: true,
                      ...(isShared ? { shared: true } : {}),
                      ...(hasDynamicChildren ? { hasDynamicChildren: true } : {}),
                      sourceLoc: ir.sourceLoc,
                      children: inlined,
                    },
                  ]
                }
              }
            } else {
              cutOffDefs.add(defKey)

              if (activeStack.has(defKey)) {
                cycleCutOffEvents += 1
              } else {
                depthCutOffEvents += 1
              }
            }
          }
        }

        const propJsxChildren: CompositionNode[] = []

        for (const [key, nodes] of forwardedSlots) {
          if (key === 'children' && bodyChildren.length > 0) {
            continue
          }

          propJsxChildren.push(...tagPropSlot(nodes, key))
        }

        for (const [key, nodes] of jsxPropMap) {
          if (key === 'children' && bodyChildren.length > 0) {
            continue
          }

          propJsxChildren.push(...tagPropSlot(nodes, key))
        }

        const allChildren =
          propJsxChildren.length > 0 ? [...propJsxChildren, ...bodyChildren] : bodyChildren

        if (depth > 0) {
          inlinedNodeCount += 1
        }

        return [
          {
            kind: 'custom',
            name: ir.tagName,
            structureHash: structureHashForCustom(ir.tagName, allChildren),
            opaque: true,
            ...(hasDynamicChildren ? { hasDynamicChildren: true } : {}),
            sourceLoc: ir.sourceLoc,
            children: allChildren,
          },
        ]
      }
    }
  }

  function evalDefAsRoot(fileIndex: FileIndex, def: CompiledComponentDef): CompositionNode[] {
    const defKey = `${fileIndex.filePath}#${def.name}`
    const activeStack = new Set<string>([defKey])
    const evalCtx: EvalSlotContext = {
      slots: EMPTY_SLOTS,
      consumed: new Set(),
      propDefaults: def.propDefaults,
      destructuredProps: def.destructuredProps,
    }

    return instantiateIrList(fileIndex, def.body, 0, activeStack, evalCtx)
  }

  // -------------------------------------------------------------------------
  // Pass 1: Evaluate root files (files not imported by any production file in `files`)
  // -------------------------------------------------------------------------

  const prodImportedFiles = new Set<string>()
  const prodBarrelQueue: string[] = []

  for (const [importer, targets] of importEdges) {
    if (isTestOrStoryFile(importer) || !/\.(?:tsx|jsx)$/i.test(importer)) {
      continue
    }

    for (const t of targets) {
      if (!prodImportedFiles.has(t)) {
        prodImportedFiles.add(t)

        if (!/\.(?:tsx|jsx)$/i.test(t)) {
          prodBarrelQueue.push(t)
        }
      }
    }
  }

  for (let i = 0; i < prodBarrelQueue.length; i++) {
    const targets = importEdges.get(prodBarrelQueue[i])

    if (!targets) {
      continue
    }

    for (const t of targets) {
      if (!prodImportedFiles.has(t)) {
        prodImportedFiles.add(t)

        if (!/\.(?:tsx|jsx)$/i.test(t)) {
          prodBarrelQueue.push(t)
        }
      }
    }
  }

  const exactAffectedFiles =
    affectedSeeds !== undefined
      ? computeReverseClosure(affectedSeeds, allFiles, importEdges)
      : undefined

  const jsxFiles = [...fileIndices.values()].filter(
    (idx) =>
      /\.(?:tsx|jsx)$/i.test(idx.filePath) &&
      (exactAffectedFiles === undefined || exactAffectedFiles.has(idx.filePath)),
  )

  // Detect top-level SCCs (mutually importing production JSX files with no external production
  // importers) so they are treated as rootFiles rather than stamped with `unknownAncestor`.
  const topLevelCycleRoots = new Set<string>()
  const importedJsxCandidates = jsxFiles.filter(
    (idx) => prodImportedFiles.has(idx.filePath) && !isTestOrStoryFile(idx.filePath),
  )

  if (importedJsxCandidates.length >= 2) {
    const prodNodes = new Set<string>()

    for (const [importer, targets] of importEdges) {
      if (isTestOrStoryFile(importer)) {
        continue
      }

      prodNodes.add(importer)

      for (const t of targets) {
        prodNodes.add(t)
      }
    }

    // Tarjan's SCC on the production import graph
    let nextIndex = 0
    const indices = new Map<string, number>()
    const lowlink = new Map<string, number>()
    const onStack = new Set<string>()
    const stack: string[] = []
    const sccIdByNode = new Map<string, number>()
    const sccs: string[][] = []

    function strongConnect(v: string): void {
      indices.set(v, nextIndex)
      lowlink.set(v, nextIndex)
      nextIndex += 1
      stack.push(v)
      onStack.add(v)

      const edges = importEdges.get(v)

      if (edges) {
        for (const w of edges) {
          if (!prodNodes.has(w)) {
            continue
          }

          if (!indices.has(w)) {
            strongConnect(w)
            lowlink.set(v, Math.min(lowlink.get(v)!, lowlink.get(w)!))
          } else if (onStack.has(w)) {
            lowlink.set(v, Math.min(lowlink.get(v)!, indices.get(w)!))
          }
        }
      }

      if (lowlink.get(v) === indices.get(v)) {
        const sccId = sccs.length
        const comp: string[] = []

        while (true) {
          const w = stack.pop()!
          onStack.delete(w)
          sccIdByNode.set(w, sccId)
          comp.push(w)

          if (w === v) {
            break
          }
        }

        sccs.push(comp)
      }
    }

    for (const node of prodNodes) {
      if (!indices.has(node)) {
        strongConnect(node)
      }
    }

    const hasExternalImporter = new Uint8Array(sccs.length)

    for (const [importer, targets] of importEdges) {
      if (isTestOrStoryFile(importer)) {
        continue
      }

      const srcScc = sccIdByNode.get(importer)

      for (const t of targets) {
        const dstScc = sccIdByNode.get(t)

        if (dstScc !== undefined && dstScc !== srcScc) {
          hasExternalImporter[dstScc] = 1
        }
      }
    }

    for (let id = 0; id < sccs.length; id++) {
      if (hasExternalImporter[id] === 0 && sccs[id].length >= 2) {
        for (const member of sccs[id]) {
          topLevelCycleRoots.add(member)
        }
      }
    }
  }

  const rootFiles = jsxFiles.filter(
    (idx) => !prodImportedFiles.has(idx.filePath) || topLevelCycleRoots.has(idx.filePath),
  )
  const evaluatedLooseJsx = new Set<string>()

  for (const fileIndex of rootFiles) {
    const exportedDefs = [...fileIndex.defs.values()].filter((d) => d.exported)
    const toEval = exportedDefs.length > 0 ? exportedDefs : [...fileIndex.defs.values()]
    const isTestOrStory = isTestOrStoryFile(fileIndex.filePath)

    for (const def of toEval) {
      const defKey = `${fileIndex.filePath}#${def.name}`

      if (evaluatedDefs.has(defKey)) {
        continue
      }

      evaluatedDefs.add(defKey)
      let nodes = evalDefAsRoot(fileIndex, def)

      if (def.exported && nodes.length > 0) {
        nodes = withPartialRoot(nodes)
      }

      if (isTestOrStory && nodes.length > 0) {
        nodes = withUnknownAncestor(nodes)
      }

      roots.push(...nodes)
    }

    if (fileIndex.looseJsx.length > 0) {
      evaluatedLooseJsx.add(fileIndex.filePath)
      let nodes = instantiateIrList(fileIndex, fileIndex.looseJsx, 0, new Set(), undefined)

      if (isTestOrStory && nodes.length > 0) {
        nodes = withUnknownAncestor(nodes)
      }

      roots.push(...nodes)
    }
  }

  // -------------------------------------------------------------------------
  // Pass 2: 100% file & JSX coverage sweep (zero re-parsing!)
  // -------------------------------------------------------------------------

  for (const fileIndex of jsxFiles) {
    const isTestOrStory = isTestOrStoryFile(fileIndex.filePath)

    for (const def of fileIndex.defs.values()) {
      const defKey = `${fileIndex.filePath}#${def.name}`

      if (evaluatedDefs.has(defKey)) {
        continue
      }

      evaluatedDefs.add(defKey)
      let nodes = evalDefAsRoot(fileIndex, def)

      if (def.exported && nodes.length > 0) {
        nodes = withPartialRoot(nodes)
      }

      if (
        (isTestOrStory ||
          cutOffDefs.has(defKey) ||
          prodImportedFiles.has(fileIndex.filePath) ||
          !def.exported) &&
        nodes.length > 0
      ) {
        nodes = withUnknownAncestor(nodes)
      }

      roots.push(...nodes)
    }

    if (fileIndex.looseJsx.length > 0 && !evaluatedLooseJsx.has(fileIndex.filePath)) {
      let nodes = instantiateIrList(fileIndex, fileIndex.looseJsx, 0, new Set(), undefined)

      if (isTestOrStory && nodes.length > 0) {
        nodes = withUnknownAncestor(nodes)
      }

      roots.push(...nodes)
    }
  }

  if (unconsumedRoots.length > 0) {
    roots.push(...unconsumedRoots)
  }

  if (inlinedNodeCount > 0) {
    diagnostics.inlinedNodes = inlinedNodeCount
  }

  if (inlineBudgetExceeded) {
    diagnostics.inlineBudgetExceeded = true
  }

  return {
    tree: roots,
    directives,
    importEdges,
    ...(exactAffectedFiles !== undefined ? { affectedFiles: exactAffectedFiles } : {}),
    diagnostics,
  }
}

/**
 * Extracts a `CompositionNode[]` tree from TSX/JSX/CSS/CSS.TS source files using `oxc-parser`.
 */
export function extractCompositionTreeFromTsx(
  options: ExtractCompositionTreeOptions,
): CompositionNode[] {
  return extractCompositionFromFiles(options).tree
}
