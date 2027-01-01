import { buildLineStarts } from '../evaluate/line-index.js'
import {
  CompositionNode,
  CssVarReference,
  InlineStyleOccurrence,
  InlineStyleProperty,
} from '../spec/model.js'
import {
  AstNode,
  formatLoc,
  getPropertyKeyName,
  getStaticLiteral,
  isNullishLiteral,
  unwrapExpression,
  walkAstChildren,
  walkStatements,
} from './ast-helpers.js'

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
  /\b(?:p|px|py|pt|pr|pb|pl|ps|pe|m|mx|my|mt|mr|mb|ml|ms|me|gap|gap-x|gap-y|space-x|space-y)-\[-?(?:[1-9]\d*(?:\.\d+)?|0?\.\d+)(?:px|rem|em)\]/gi
const TW_RADIUS_RE = /\brounded(?:-[a-z]+)?-\[(?:[1-9]\d*(?:\.\d+)?|0?\.\d+)(?:px|rem|em)\]/gi
const TW_TYPOGRAPHY_RE =
  /\b(?:text|leading|tracking)-\[(?:[1-9]\d*(?:\.\d+)?|0?\.\d+)(?:px|rem|em)\]/gi
const TW_SHADOW_RE = /\bshadow-\[[^\]]+\]/gi
const TW_BORDER_RE = /\bborder(?:-[trblxyse])?-\[(?:[1-9]\d*(?:\.\d+)?|0?\.\d+)(?:px|rem|em)\]/gi

const TW_PATTERNS: readonly [InlineStyleProperty, RegExp][] = [
  ['color', TW_COLOR_RE],
  ['background', TW_BG_RE],
  ['spacing', TW_SPACING_RE],
  ['radius', TW_RADIUS_RE],
  ['typography', TW_TYPOGRAPHY_RE],
  ['shadow', TW_SHADOW_RE],
  ['border', TW_BORDER_RE],
]

const CSS_VAR_CALL_RE = /var\(\s*(--[a-zA-Z0-9_-]+)/gi
const TW_VAR_RE =
  /(?:^|[\s:])[a-z][a-z0-9-]*(?:-\[var\(\s*(--[a-zA-Z0-9_-]+)|-\(\s*(--[a-zA-Z0-9_-]+)\s*\))/gi
const TW_DEFAULT_COLOR_RE =
  /(?:^|[\s:])((?:bg|text|border|ring|outline|fill|stroke|accent|caret|decoration|divide)-(?:(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-(?:50|100|200|300|400|500|600|700|800|900|950)|white|black))(?=$|[\s/])/g
const TW_DEFAULT_TEXT_RE =
  /(?:^|[\s:])(text-(?:xs|sm|base|lg|xl|2xl|3xl|4xl|5xl|6xl|7xl|8xl|9xl))(?=$|[\s/])/g
const TW_DEFAULT_RADIUS_RE =
  /(?:^|[\s:])(rounded(?:-(?:tl|tr|bl|br|ss|se|es|ee|[trblse]))?(?:-(?:xs|sm|md|lg|xl|2xl|3xl|4xl))?)(?=$|\s)/g
const TW_DEFAULT_SHADOW_RE = /(?:^|[\s:])(shadow(?:-(?:2xs|xs|sm|md|lg|xl|2xl))?)(?=$|[\s/])/g
const TW_DEFAULT_FONT_RE = /(?:^|[\s:])(font-(?:sans|serif|mono))(?=$|\s)/g
const TW_DEFAULT_PATTERNS: readonly ['color' | 'text' | 'radius' | 'shadow' | 'font', RegExp][] = [
  ['color', TW_DEFAULT_COLOR_RE],
  ['text', TW_DEFAULT_TEXT_RE],
  ['radius', TW_DEFAULT_RADIUS_RE],
  ['shadow', TW_DEFAULT_SHADOW_RE],
  ['font', TW_DEFAULT_FONT_RE],
]
const VANILLA_EXTRACT_CALLEES = new Set(['style', 'styleVariants', 'globalStyle', 'recipe'])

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

function isCssPropStartCode(code: number): boolean {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 45 // A-Z, a-z, -
}

function isCssIdentCode(code: number): boolean {
  return isCssPropStartCode(code) || (code >= 48 && code <= 57) || code === 95 // 0-9, _
}

const STYLE_MASK_COLOR = 1
const STYLE_MASK_BG = 2
const STYLE_MASK_SPACING = 4
const STYLE_MASK_RADIUS = 8
const STYLE_MASK_SHADOW = 16
const STYLE_MASK_TYPOGRAPHY = 32
const STYLE_MASK_TYPOGRAPHY_FONT = 64
const STYLE_MASK_BORDER = 128

const STYLE_PROP_MASK_CACHE = new Map<string, number>()

function getStylePropMask(key: string): number {
  const cached = STYLE_PROP_MASK_CACHE.get(key)

  if (cached !== undefined) {
    return cached
  }

  let mask = 0

  if (COLOR_PROP_KEY_RE.test(key)) {
    mask |= STYLE_MASK_COLOR
  }

  if (BG_PROP_KEY_RE.test(key)) {
    mask |= STYLE_MASK_BG
  }

  if (SPACING_PROP_KEY_RE.test(key)) {
    mask |= STYLE_MASK_SPACING
  }

  if (RADIUS_PROP_KEY_RE.test(key)) {
    mask |= STYLE_MASK_RADIUS
  }

  if (SHADOW_PROP_KEY_RE.test(key)) {
    mask |= STYLE_MASK_SHADOW
  }

  if (TYPOGRAPHY_PROP_KEY_RE.test(key)) {
    mask |= STYLE_MASK_TYPOGRAPHY

    if (/^(?:fontFamily|font-family|font)$/i.test(key)) {
      mask |= STYLE_MASK_TYPOGRAPHY_FONT
    }
  }

  if (BORDER_PROP_KEY_RE.test(key)) {
    mask |= STYLE_MASK_BORDER
  }

  if (STYLE_PROP_MASK_CACHE.size < 2048) {
    STYLE_PROP_MASK_CACHE.set(key, mask)
  }

  return mask
}

function stripCssVarCalls(val: string): string {
  if (!val.includes('(') || !/var\s*\(/i.test(val)) {
    return val
  }

  let out = ''
  let chunkStart = 0
  let i = 0

  while (i < val.length) {
    if (
      (i === 0 || !isCssIdentCode(val.charCodeAt(i - 1))) &&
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

        out += val.slice(chunkStart, i)
        out += ' '
        i = j
        chunkStart = i
        continue
      }
    }

    i++
  }

  if (chunkStart === 0) {
    return val
  }

  if (chunkStart < val.length) {
    out += val.slice(chunkStart)
  }

  return out
}

function stripCssUrlCalls(val: string): string {
  if (!/url\s*\(/i.test(val)) {
    return val
  }

  let out = ''
  let chunkStart = 0
  let i = 0

  while (i < val.length) {
    if (
      (i === 0 || !isCssIdentCode(val.charCodeAt(i - 1))) &&
      val.slice(i, i + 3).toLowerCase() === 'url'
    ) {
      let j = i + 3

      while (j < val.length && /\s/.test(val[j])) {
        j++
      }

      if (val[j] === '(') {
        let depth = 1
        j++

        while (j < val.length && depth > 0) {
          const ch = val[j]

          if (ch === '\\') {
            j += 2
            continue
          }

          if (ch === '"' || ch === "'") {
            const quote = ch
            j++

            while (j < val.length) {
              if (val[j] === '\\') {
                j += 2
                continue
              }

              if (val[j] === quote) {
                j++
                break
              }

              j++
            }

            continue
          }

          if (ch === '(') {
            depth++
          } else if (ch === ')') {
            depth--
          }

          j++
        }

        out += val.slice(chunkStart, i)
        out += ' '
        i = j
        chunkStart = i
        continue
      }
    }

    i++
  }

  if (chunkStart === 0) {
    return val
  }

  if (chunkStart < val.length) {
    out += val.slice(chunkStart)
  }

  return out
}

function hasHardcodedColor(stripped: string): boolean {
  if (!stripped) {
    return false
  }

  // Strip `url(...)` contents (including nested parens/quoted strings) so file paths like
  // `url(/images/photo(1)/red.png)` aren't tokenized as named colors.
  const withoutUrls = stripped.includes('(') ? stripCssUrlCalls(stripped) : stripped

  if (COLOR_FUNC_OR_HEX_RE.test(withoutUrls)) {
    return true
  }

  CSS_WORD_TOKEN_RE.lastIndex = 0
  let match: RegExpExecArray | null

  while ((match = CSS_WORD_TOKEN_RE.exec(withoutUrls)) !== null) {
    if (CSS_NAMED_COLORS.has(match[0].toLowerCase())) {
      return true
    }
  }

  return false
}

export function detectTailwindArbitraryOccurrences(
  className: string,
  baseOffset: number,
  filePath: string,
  lineStarts: readonly number[],
): InlineStyleOccurrence[] {
  if (!className.includes('-[')) {
    return []
  }

  const occurrences: InlineStyleOccurrence[] = []

  for (const [category, re] of TW_PATTERNS) {
    re.lastIndex = 0
    let match: RegExpExecArray | null

    while ((match = re.exec(className)) !== null) {
      occurrences.push({
        category,
        property: match[0],
        source: 'tailwind',
        sourceLoc: formatLoc(filePath, lineStarts, baseOffset + match.index),
      })
    }
  }

  return occurrences
}

/**
 * Extracts CSS custom property references from Tailwind v3/v4 arbitrary or shorthand classes:
 * `bg-[var(--system-colors-bad)]`, `text-(--color-bad)`, `h-(--my-height)`.
 */
export function extractTailwindCssVarRefs(
  className: string,
  baseOffset: number,
  filePath: string,
  lineStarts: readonly number[],
): CssVarReference[] {
  if (!className.includes('--')) {
    return []
  }

  const refs: CssVarReference[] = []
  TW_VAR_RE.lastIndex = 0
  let match: RegExpExecArray | null

  while ((match = TW_VAR_RE.exec(className)) !== null) {
    const varName = match[1] ?? match[2]

    if (!varName) {
      continue
    }

    const tokenOffset =
      match[0].startsWith(' ') ||
      match[0].startsWith('\t') ||
      match[0].startsWith('\n') ||
      match[0].startsWith(':')
        ? match.index + 1
        : match.index
    refs.push({
      name: varName,
      kind: 'css-var',
      property: 'className',
      sourceLoc: formatLoc(filePath, lineStarts, baseOffset + tokenOffset),
    })
  }

  return refs
}

/**
 * Extracts Tailwind default-scale utility candidates (e.g. `bg-blue-500`, `text-sm`) so
 * `validTokens` can flag them when the corresponding namespace is disabled via `resetDefaults`.
 */
export function detectTailwindDefaultUtilityRefs(
  className: string,
  baseOffset: number,
  filePath: string,
  lineStarts: readonly number[],
): CssVarReference[] {
  if (!className.includes('-')) {
    return []
  }

  const refs: CssVarReference[] = []

  for (const [namespace, re] of TW_DEFAULT_PATTERNS) {
    re.lastIndex = 0
    let match: RegExpExecArray | null

    while ((match = re.exec(className)) !== null) {
      const utility = match[1]
      const relOffset = match.index + (match[0].length - utility.length)
      refs.push({
        name: utility,
        kind: 'tailwind-default',
        tailwindNamespace: namespace,
        property: 'className',
        sourceLoc: formatLoc(filePath, lineStarts, baseOffset + relOffset),
      })
    }
  }

  return refs
}

function classifyStylePropValues(key: string, val: string | number): InlineStyleProperty[] {
  const mask = getStylePropMask(key)

  if (mask === 0) {
    return []
  }

  const categories: InlineStyleProperty[] = []

  if (typeof val === 'string') {
    const withoutVar = stripCssVarCalls(val)
    const stripped = (
      withoutVar.includes('!') ? withoutVar.replace(/\s*!important\s*$/i, '') : withoutVar
    ).trim()

    if (!stripped) {
      return categories
    }

    if ((mask & (STYLE_MASK_COLOR | STYLE_MASK_BG)) !== 0 && hasHardcodedColor(stripped)) {
      if ((mask & STYLE_MASK_COLOR) !== 0) {
        categories.push('color')
      }

      if ((mask & STYLE_MASK_BG) !== 0) {
        categories.push('background')
      }
    }

    if (
      (mask &
        (STYLE_MASK_SPACING | STYLE_MASK_RADIUS | STYLE_MASK_TYPOGRAPHY | STYLE_MASK_BORDER)) !==
      0
    ) {
      const isNonZero = NON_ZERO_LEN_RE.test(stripped) || NON_ZERO_NUM_RE.test(stripped)

      if ((mask & STYLE_MASK_SPACING) !== 0 && isNonZero) {
        categories.push('spacing')
      }

      if ((mask & STYLE_MASK_RADIUS) !== 0 && isNonZero) {
        categories.push('radius')
      }

      if (
        (mask & STYLE_MASK_SHADOW) !== 0 &&
        !/^(?:none|inherit|initial|unset|revert)$/i.test(stripped)
      ) {
        categories.push('shadow')
      }

      if ((mask & STYLE_MASK_TYPOGRAPHY) !== 0) {
        if (
          (mask & STYLE_MASK_TYPOGRAPHY_FONT) !== 0 &&
          !/^(?:inherit|initial|unset|revert)$/i.test(stripped)
        ) {
          categories.push('typography')
        } else if (isNonZero) {
          categories.push('typography')
        }
      }

      if ((mask & STYLE_MASK_BORDER) !== 0 && isNonZero) {
        categories.push('border')
      }
    } else if (
      (mask & STYLE_MASK_SHADOW) !== 0 &&
      !/^(?:none|inherit|initial|unset|revert)$/i.test(stripped)
    ) {
      categories.push('shadow')
    }

    return categories
  }

  // Numeric literal (React / vanilla-extract treats non-zero numbers as px)
  if (val === 0) {
    return categories
  }

  if ((mask & STYLE_MASK_SPACING) !== 0) {
    categories.push('spacing')
  }

  if ((mask & STYLE_MASK_RADIUS) !== 0) {
    categories.push('radius')
  }

  if ((mask & STYLE_MASK_TYPOGRAPHY) !== 0) {
    categories.push('typography')
  }

  if ((mask & STYLE_MASK_BORDER) !== 0) {
    categories.push('border')
  }

  return categories
}

/**
 * Extracts static string/number literals from a style property value expression,
 * including `ConditionalExpression` and `LogicalExpression` (`&&`, `||`, `??`).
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
    const leftLits = isNullishLiteral(expr.consequent)
      ? []
      : extractStaticStyleLiterals(expr.consequent)
    const rightLits = isNullishLiteral(expr.alternate)
      ? []
      : extractStaticStyleLiterals(expr.alternate)

    return [...leftLits, ...rightLits]
  }

  if (expr.type === 'LogicalExpression') {
    if (expr.operator === '&&') {
      return extractStaticStyleLiterals(expr.right)
    }

    if (expr.operator === '||' || expr.operator === '??') {
      return [...extractStaticStyleLiterals(expr.left), ...extractStaticStyleLiterals(expr.right)]
    }
  }

  return []
}

function classifyStylePropertyEntry(
  key: string,
  lits: readonly (string | number)[],
  sourceLoc: string,
): {
  matchedByCategory: Map<InlineStyleProperty, string[]>
  cssVarReferences: CssVarReference[]
} {
  const matchedByCategory = new Map<InlineStyleProperty, string[]>()
  const cssVarReferences: CssVarReference[] = []

  for (const lit of lits) {
    if (typeof lit === 'string') {
      cssVarReferences.push(...extractCssVarRefs(lit, key, sourceLoc))
    }

    const categories = classifyStylePropValues(key, lit)

    if (categories.length > 0) {
      const str = String(lit)

      for (const cat of categories) {
        let values = matchedByCategory.get(cat)

        if (!values) {
          values = []
          matchedByCategory.set(cat, values)
        }

        if (!values.includes(str)) {
          values.push(str)
        }
      }
    }
  }

  return { matchedByCategory, cssVarReferences }
}

export function detectStyleMetaFromStyleExpr(
  rawExpr: AstNode | null | undefined,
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

  function collectFromExpr(node: AstNode | null | undefined, isConditionalBranch: boolean): void {
    const expr = unwrapExpression(node)

    if (!expr) {
      return
    }

    if (expr.type === 'ConditionalExpression') {
      collectFromExpr(expr.consequent, true)
      collectFromExpr(expr.alternate, true)

      return
    }

    if (expr.type === 'LogicalExpression') {
      if (expr.operator === '&&') {
        collectFromExpr(expr.right, true)
      } else if (expr.operator === '||' || expr.operator === '??') {
        collectFromExpr(expr.left, true)
        collectFromExpr(expr.right, true)
      }

      return
    }

    if (expr.type !== 'ObjectExpression' || !Array.isArray(expr.properties)) {
      return
    }

    for (const prop of expr.properties) {
      if (prop.type === 'SpreadElement') {
        collectFromExpr(prop.argument, true)
        continue
      }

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

      if (!isConditionalBranch) {
        const directLit = getStaticLiteral(prop.value)

        if (typeof directLit === 'string' || typeof directLit === 'number') {
          styleProps[key] = directLit
        }
      }

      const sourceLoc = formatLoc(filePath, lineStarts, prop.start ?? prop.value?.start ?? 0)
      const classified = classifyStylePropertyEntry(key, lits, sourceLoc)
      cssVarReferences.push(...classified.cssVarReferences)

      for (const [category, values] of classified.matchedByCategory) {
        occurrences.push({
          category,
          property: key,
          value: values.join(' | '),
          sourceLoc,
        })
      }
    }
  }

  collectFromExpr(rawExpr, false)

  return { occurrences, cssVarReferences, styleProps }
}

export function extractCssNodes(filePath: string, css: string): CompositionNode[] {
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

    // Skip `@font-face { ... }` blocks so font-family / font-weight declarations aren't flagged.
    if (css[i] === '@') {
      const atStart = i + 1
      let atEnd = atStart

      while (atEnd < len && isCssIdentCode(css.charCodeAt(atEnd))) {
        atEnd++
      }

      if (css.slice(atStart, atEnd).toLowerCase() === 'font-face') {
        let j = atEnd

        while (j < len && css[j] !== '{' && css[j] !== ';') {
          if (css[j] === '/' && css[j + 1] === '*') {
            const end = css.indexOf('*/', j + 2)
            j = end === -1 ? len : end + 2
            continue
          }

          j++
        }

        if (j < len && css[j] === '{') {
          let braceDepth = 1
          j++

          while (j < len && braceDepth > 0) {
            if (css[j] === '/' && css[j + 1] === '*') {
              const end = css.indexOf('*/', j + 2)
              j = end === -1 ? len : end + 2
              continue
            }

            if (css[j] === '"' || css[j] === "'") {
              const q = css[j++]

              while (j < len && css[j] !== q) {
                if (css[j] === '\\') {
                  j++
                }

                j++
              }

              j++
              continue
            }

            if (css[j] === '{') {
              braceDepth++
            } else if (css[j] === '}') {
              braceDepth--
            }

            j++
          }

          i = j
          continue
        }
      }

      i = atEnd
      continue
    }

    // Look for property declaration `prop: value;` inside blocks
    if (isCssPropStartCode(css.charCodeAt(i))) {
      const propStart = i

      while (i < len && isCssIdentCode(css.charCodeAt(i))) {
        i++
      }

      const propName = css.slice(propStart, i).toLowerCase()
      let ws = i

      while (ws < len && (css[ws] === ' ' || css[ws] === '\t')) {
        ws++
      }

      if (css[ws] === ':' && !propName.startsWith('--')) {
        let valPos = ws + 1
        let hasOpenBrace = false
        let parenDepth = 0

        while (valPos < len && (parenDepth > 0 || (css[valPos] !== ';' && css[valPos] !== '}'))) {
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

          if (ch === '(') {
            parenDepth++
            valPos++
            continue
          }

          if (ch === ')' && parenDepth > 0) {
            parenDepth--
            valPos++
            continue
          }

          if (ch === '{' && parenDepth === 0) {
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
          const sliceVal = css.slice(ws + 1, valPos)
          const rawVal = (
            sliceVal.includes('/*') ? sliceVal.replaceAll(/\/\*[\s\S]*?\*\//g, '') : sliceVal
          ).trim()
          const categories = classifyStylePropValues(propName, rawVal)
          const hasPossibleVar = rawVal.includes('--')

          if (categories.length > 0 || hasPossibleVar) {
            const sourceLoc = formatLoc(filePath, lineStarts, propStart)
            const cssVarReferences = hasPossibleVar
              ? extractCssVarRefs(rawVal, propName, sourceLoc)
              : []

            if (categories.length > 0 || cssVarReferences.length > 0) {
              nodes.push({
                kind: 'html',
                tag: 'style',
                ...(categories.length > 0
                  ? {
                      inlineStyleProperties: categories,
                      inlineStyleOccurrences: categories.map((category) => ({
                        category,
                        property: propName,
                        value: rawVal,
                        sourceLoc,
                      })),
                    }
                  : {}),
                ...(cssVarReferences.length > 0 ? { cssVarReferences } : {}),
                styleSignature: `${propName}:${rawVal}`,
                sourceLoc,
                children: [],
              })
            }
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

const VE_TOKEN_ROOTS = new Set(['systemVars', 'refVars', 'componentVars', 'vars'])
const VE_VARS_LAYERS = new Set(['ref', 'system', 'components'])
const JS_IDENT_RE = /^[A-Za-z_$][\w$]*$/
const NON_NEG_INT_RE = /^(?:0|[1-9]\d*)$/

function formatMemberSegment(seg: string): string {
  if (JS_IDENT_RE.test(seg)) {
    return `.${seg}`
  }

  if (NON_NEG_INT_RE.test(seg)) {
    return `[${seg}]`
  }

  return `[${JSON.stringify(seg)}]`
}

function extractVeMemberChain(
  rawNode: AstNode,
  importedRoots: ReadonlyMap<string, string>,
): string | undefined {
  const node = unwrapExpression(rawNode)

  if (node?.type !== 'MemberExpression') {
    return undefined
  }

  const segments: string[] = []
  let cur: AstNode | null | undefined = node

  while (cur?.type === 'MemberExpression') {
    if (cur.computed) {
      const prop = unwrapExpression(cur.property)

      if (
        prop?.type === 'Literal' &&
        (typeof prop.value === 'string' || typeof prop.value === 'number')
      ) {
        segments.push(String(prop.value))
      } else {
        return undefined
      }
    } else if (cur.property?.type === 'Identifier' && cur.property.name) {
      segments.push(cur.property.name)
    } else {
      return undefined
    }

    cur = unwrapExpression(cur.object)
  }

  if (cur?.type !== 'Identifier' || !cur.name || segments.length === 0) {
    return undefined
  }

  segments.reverse()
  const canonicalRoot =
    importedRoots.get(cur.name) ?? (VE_TOKEN_ROOTS.has(cur.name) ? cur.name : undefined)

  if (!canonicalRoot) {
    return undefined
  }

  if (canonicalRoot === 'vars' && (!VE_VARS_LAYERS.has(segments[0]) || segments.length < 2)) {
    return undefined
  }

  return `${canonicalRoot}${segments.map(formatMemberSegment).join('')}`
}

export function extractVanillaExtractNodes(
  filePath: string,
  code: string,
  program: AstNode,
): CompositionNode[] {
  const importedVeRoots = new Map<string, string>()

  for (const stmt of program.body ?? []) {
    if (stmt?.type !== 'ImportDeclaration') {
      continue
    }

    for (const s of stmt.specifiers ?? []) {
      if (s.type === 'ImportSpecifier') {
        const importedName = s.imported?.name ?? s.imported?.value

        if (typeof importedName === 'string' && VE_TOKEN_ROOTS.has(importedName) && s.local?.name) {
          importedVeRoots.set(s.local.name, importedName)
        }
      }
    }
  }

  const lineStarts = buildLineStarts(code)
  const nodes: CompositionNode[] = []

  function recordVeMemberRef(
    val: AstNode,
    cssPropKey: string | undefined,
    sourceLoc: string,
    outRefs: CssVarReference[],
  ): void {
    const unwrapped = unwrapExpression(val)

    if (!unwrapped) {
      return
    }

    if (unwrapped.type === 'ConditionalExpression') {
      recordVeMemberRef(unwrapped.consequent, cssPropKey, sourceLoc, outRefs)
      recordVeMemberRef(unwrapped.alternate, cssPropKey, sourceLoc, outRefs)

      return
    }

    if (unwrapped.type === 'LogicalExpression') {
      if (unwrapped.operator === '&&') {
        recordVeMemberRef(unwrapped.right, cssPropKey, sourceLoc, outRefs)
      } else {
        recordVeMemberRef(unwrapped.left, cssPropKey, sourceLoc, outRefs)
        recordVeMemberRef(unwrapped.right, cssPropKey, sourceLoc, outRefs)
      }

      return
    }

    const chain = extractVeMemberChain(unwrapped, importedVeRoots)

    if (chain) {
      outRefs.push({
        name: chain,
        kind: 'vanilla-extract-var',
        ...(cssPropKey ? { property: cssPropKey } : {}),
        sourceLoc,
      })
    }
  }

  function walkStyleObject(rawObj: AstNode | null | undefined): void {
    const obj = unwrapExpression(rawObj)

    if (!obj || typeof obj !== 'object') {
      return
    }

    if (obj.type === 'ArrayExpression' && Array.isArray(obj.elements)) {
      for (const el of obj.elements) {
        walkStyleObject(el)
      }

      return
    }

    if (obj.type === 'CallExpression' && Array.isArray(obj.arguments)) {
      for (const arg of obj.arguments) {
        walkStyleObject(arg)
      }

      return
    }

    if (obj.type === 'ConditionalExpression') {
      walkStyleObject(obj.consequent)
      walkStyleObject(obj.alternate)

      return
    }

    if (obj.type === 'LogicalExpression') {
      if (obj.operator === '&&') {
        walkStyleObject(obj.right)
      } else if (obj.operator === '||' || obj.operator === '??') {
        walkStyleObject(obj.left)
        walkStyleObject(obj.right)
      }

      return
    }

    // Descend into `styleVariants(map, (val) => ({ ... }))` callback bodies
    if (obj.type === 'ArrowFunctionExpression' || obj.type === 'FunctionExpression') {
      if (obj.body?.type === 'BlockStatement') {
        walkStatements(obj.body, (stmt) => {
          if (stmt.type === 'FunctionDeclaration' || stmt.type === 'ClassDeclaration') {
            return false
          }

          if (stmt.type === 'ReturnStatement') {
            walkStyleObject(stmt.argument)

            return false
          }

          return undefined
        })
      } else {
        walkStyleObject(obj.body)
      }

      return
    }

    if (obj.type !== 'ObjectExpression' || !Array.isArray(obj.properties)) {
      return
    }

    for (const prop of obj.properties) {
      if (prop.type === 'SpreadElement') {
        const spreadLoc = formatLoc(filePath, lineStarts, prop.start ?? prop.argument?.start ?? 0)
        const spreadRefs: CssVarReference[] = []
        recordVeMemberRef(prop.argument, undefined, spreadLoc, spreadRefs)

        if (spreadRefs.length > 0) {
          nodes.push({
            kind: 'html',
            tag: 'style',
            cssVarReferences: spreadRefs,
            styleSignature: `spread:${spreadRefs[0].name}`,
            sourceLoc: spreadLoc,
            children: [],
          })
        } else {
          walkStyleObject(prop.argument)
        }

        continue
      }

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

      const sourceLoc = formatLoc(filePath, lineStarts, prop.start ?? val.start ?? 0)
      const veRefs: CssVarReference[] = []
      recordVeMemberRef(val, key, sourceLoc, veRefs)

      const lits = extractStaticStyleLiterals(val)

      if (lits.length === 0 && veRefs.length === 0) {
        if (val.type === 'ConditionalExpression' || val.type === 'LogicalExpression') {
          walkStyleObject(val)
        }

        continue
      }

      const classified =
        lits.length > 0
          ? classifyStylePropertyEntry(key, lits, sourceLoc)
          : { matchedByCategory: new Map<InlineStyleProperty, string[]>(), cssVarReferences: [] }
      const cssVarReferences = [...veRefs, ...classified.cssVarReferences]

      if (classified.matchedByCategory.size > 0 || cssVarReferences.length > 0) {
        const categories = [...classified.matchedByCategory.keys()]
        const firstValues =
          categories.length > 0 ? classified.matchedByCategory.get(categories[0])! : []
        const displayVal =
          firstValues.length > 0
            ? firstValues.join(' | ')
            : cssVarReferences.length > 0
              ? cssVarReferences[0].name
              : lits.map(String).join(' | ')
        nodes.push({
          kind: 'html',
          tag: 'style',
          ...(categories.length > 0
            ? {
                inlineStyleProperties: categories,
                inlineStyleOccurrences: categories.map((category) => ({
                  category,
                  property: key,
                  value: classified.matchedByCategory.get(category)!.join(' | '),
                  sourceLoc,
                })),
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
          walkStyleObject(arg)
        }

        return
      }
    }

    walkAstChildren(node, visitAst)
  }

  visitAst(program)

  return nodes
}

function isStylexConditionKey(key: string): boolean {
  return key === 'default' || key.startsWith(':') || key.startsWith('@')
}

function isKnownStylePropertyKey(key: string): boolean {
  return (
    COLOR_PROP_KEY_RE.test(key) ||
    BG_PROP_KEY_RE.test(key) ||
    SPACING_PROP_KEY_RE.test(key) ||
    RADIUS_PROP_KEY_RE.test(key) ||
    TYPOGRAPHY_PROP_KEY_RE.test(key) ||
    SHADOW_PROP_KEY_RE.test(key) ||
    BORDER_PROP_KEY_RE.test(key)
  )
}

/**
 * Extracts style declarations and StyleX `vars.*` token references from `stylex.create(...)`
 * calls in `.tsx`/`.jsx`/`.ts`/`.js` files.
 */
export function extractStylexNodes(
  filePath: string,
  code: string,
  program: AstNode,
): CompositionNode[] {
  const stylexNamespaces = new Set<string>()
  const stylexCreateAliases = new Set<string>()
  const stylexVarObjects = new Set<string>()

  // Collect `@stylexjs/stylex` bindings and `.stylex` token variable imports
  for (const stmt of program.body ?? []) {
    if (stmt?.type !== 'ImportDeclaration') {
      continue
    }

    const spec = typeof stmt.source?.value === 'string' ? stmt.source.value : ''

    if (spec === '@stylexjs/stylex') {
      for (const s of stmt.specifiers ?? []) {
        if (s.type === 'ImportNamespaceSpecifier' || s.type === 'ImportDefaultSpecifier') {
          if (s.local?.name) {
            stylexNamespaces.add(s.local.name)
          }
        } else if (s.type === 'ImportSpecifier') {
          const importedName = s.imported?.name ?? s.imported?.value

          if (importedName === 'create' && s.local?.name) {
            stylexCreateAliases.add(s.local.name)
          }
        }
      }
    } else if (/\.stylex(?:\.[cm]?[jt]s)?$/i.test(spec) || /\/stylex\/tokens\b/i.test(spec)) {
      for (const s of stmt.specifiers ?? []) {
        if (s.local?.name) {
          stylexVarObjects.add(s.local.name)
        }
      }
    }
  }

  if (stylexNamespaces.size === 0 && stylexCreateAliases.size === 0) {
    return []
  }

  const lineStarts = buildLineStarts(code)
  const nodes: CompositionNode[] = []

  function recordStylexMemberRef(
    val: AstNode,
    cssPropKey: string,
    sourceLoc: string,
    outRefs: CssVarReference[],
  ): void {
    const unwrapped = unwrapExpression(val)

    if (!unwrapped) {
      return
    }

    if (unwrapped.type === 'ConditionalExpression') {
      recordStylexMemberRef(unwrapped.consequent, cssPropKey, sourceLoc, outRefs)
      recordStylexMemberRef(unwrapped.alternate, cssPropKey, sourceLoc, outRefs)

      return
    }

    if (unwrapped.type === 'LogicalExpression') {
      if (unwrapped.operator === '&&') {
        recordStylexMemberRef(unwrapped.right, cssPropKey, sourceLoc, outRefs)
      } else {
        recordStylexMemberRef(unwrapped.left, cssPropKey, sourceLoc, outRefs)
        recordStylexMemberRef(unwrapped.right, cssPropKey, sourceLoc, outRefs)
      }

      return
    }

    if (
      unwrapped.type === 'MemberExpression' &&
      !unwrapped.computed &&
      unwrapped.object?.type === 'Identifier' &&
      unwrapped.property?.type === 'Identifier'
    ) {
      const objName = unwrapped.object.name

      if (stylexVarObjects.has(objName) || objName === 'vars') {
        outRefs.push({
          name: `vars.${unwrapped.property.name}`,
          kind: 'stylex-var',
          property: cssPropKey,
          sourceLoc,
        })
      }
    }
  }

  function recordDeclaration(cssPropKey: string, val: AstNode, propNode: AstNode): void {
    const sourceLoc = formatLoc(filePath, lineStarts, propNode.start ?? val.start ?? 0)
    const lits = extractStaticStyleLiterals(val)
    const cssVarReferences: CssVarReference[] = []
    recordStylexMemberRef(val, cssPropKey, sourceLoc, cssVarReferences)

    const classified =
      lits.length > 0
        ? classifyStylePropertyEntry(cssPropKey, lits, sourceLoc)
        : { matchedByCategory: new Map<InlineStyleProperty, string[]>(), cssVarReferences: [] }

    cssVarReferences.push(...classified.cssVarReferences)

    if (classified.matchedByCategory.size > 0 || cssVarReferences.length > 0) {
      const categories = [...classified.matchedByCategory.keys()]
      const firstValues =
        categories.length > 0 ? classified.matchedByCategory.get(categories[0])! : []
      const displayVal =
        firstValues.length > 0
          ? firstValues.join(' | ')
          : cssVarReferences.length > 0
            ? cssVarReferences[0].name
            : lits.map(String).join(' | ')

      nodes.push({
        kind: 'html',
        tag: 'style',
        ...(categories.length > 0
          ? {
              inlineStyleProperties: categories,
              inlineStyleOccurrences: categories.map((category) => ({
                category,
                property: cssPropKey,
                value: classified.matchedByCategory.get(category)!.join(' | '),
                sourceLoc,
              })),
            }
          : {}),
        ...(cssVarReferences.length > 0 ? { cssVarReferences } : {}),
        styleSignature: `${cssPropKey}:${displayVal}`,
        sourceLoc,
        children: [],
      })
    }
  }

  function walkStyleBlock(rawNode: AstNode | null | undefined, inheritedCssProp?: string): void {
    const obj = unwrapExpression(rawNode)

    if (!obj || typeof obj !== 'object') {
      return
    }

    if (obj.type === 'ArrowFunctionExpression' || obj.type === 'FunctionExpression') {
      if (obj.body?.type === 'BlockStatement') {
        walkStatements(obj.body, (stmt) => {
          if (stmt.type === 'FunctionDeclaration' || stmt.type === 'ClassDeclaration') {
            return false
          }

          if (stmt.type === 'ReturnStatement') {
            walkStyleBlock(stmt.argument, inheritedCssProp)

            return false
          }

          return undefined
        })
      } else {
        walkStyleBlock(obj.body, inheritedCssProp)
      }

      return
    }

    if (obj.type === 'ConditionalExpression') {
      walkStyleBlock(obj.consequent, inheritedCssProp)
      walkStyleBlock(obj.alternate, inheritedCssProp)

      return
    }

    if (obj.type === 'LogicalExpression') {
      if (obj.operator === '&&') {
        walkStyleBlock(obj.right, inheritedCssProp)
      } else {
        walkStyleBlock(obj.left, inheritedCssProp)
        walkStyleBlock(obj.right, inheritedCssProp)
      }

      return
    }

    if (obj.type !== 'ObjectExpression' || !Array.isArray(obj.properties)) {
      return
    }

    for (const prop of obj.properties) {
      if (prop.type === 'SpreadElement') {
        walkStyleBlock(prop.argument, inheritedCssProp)
        continue
      }

      if (prop.type !== 'Property') {
        continue
      }

      const key = getPropertyKeyName(prop)
      const val = unwrapExpression(prop.value)

      if (!key || !val) {
        continue
      }

      if (val.type === 'ObjectExpression') {
        // StyleX supports both selector blocks (`':hover': { color: '#fff' }`) and
        // property-level condition maps (`color: { default: '#fff', ':hover': '#000' }`).
        const nextInherited =
          inheritedCssProp ??
          (isKnownStylePropertyKey(key) && !isStylexConditionKey(key) ? key : undefined)
        walkStyleBlock(val, nextInherited)
        continue
      }

      if (val.type === 'ArrowFunctionExpression' || val.type === 'FunctionExpression') {
        walkStyleBlock(val, inheritedCssProp)
        continue
      }

      const effectiveProp = inheritedCssProp ?? key
      recordDeclaration(effectiveProp, val, prop)
    }
  }

  function isStylexCreateCall(node: AstNode): boolean {
    const callee = node.callee

    if (callee?.type === 'Identifier') {
      return stylexCreateAliases.has(callee.name)
    }

    return (
      callee?.type === 'MemberExpression' &&
      !callee.computed &&
      callee.object?.type === 'Identifier' &&
      stylexNamespaces.has(callee.object.name) &&
      callee.property?.type === 'Identifier' &&
      callee.property.name === 'create'
    )
  }

  function visitAst(node: AstNode | null | undefined): void {
    if (!node || typeof node !== 'object') {
      return
    }

    if (
      node.type === 'CallExpression' &&
      isStylexCreateCall(node) &&
      Array.isArray(node.arguments)
    ) {
      const arg0 = unwrapExpression(node.arguments[0])

      if (arg0?.type === 'ObjectExpression' && Array.isArray(arg0.properties)) {
        for (const prop of arg0.properties) {
          if (prop.type === 'Property') {
            walkStyleBlock(prop.value)
          } else if (prop.type === 'SpreadElement') {
            walkStyleBlock(prop.argument)
          }
        }
      }

      return
    }

    walkAstChildren(node, visitAst)
  }

  visitAst(program)

  return nodes
}
