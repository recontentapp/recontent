import { DocToken } from '../snapshot/doc-token.js'
import { compileGlob, matchesGlobList } from './glob.js'
import {
  ChildMatchDepth,
  CompositionNode,
  ConformanceFinding,
  ConformanceReport,
  CoverageBreakdown,
  CssVarReference,
  DEFAULT_INTERACTIVE_HTML_TAGS,
  DEFAULT_NON_VISUAL_COMPONENTS,
  DEFAULT_TRANSPARENT_HTML_TAGS,
  FindingFix,
  InlineStyleOccurrence,
  NodeSelector,
  PatternConfig,
  PatternNode,
  PatternRule,
  PatternSeverityOverride,
  PatternSpec,
  PropConstraint,
  RuleCondition,
  compareCodepoints,
} from './model.js'
import { TokenMatcher } from './token-matcher.js'

// Pure-JS synchronous SHA-256 (edge/browser-safe, zero node:crypto dependency).
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
])

const TEXT_ENCODER = new TextEncoder()

function sha256Hex(input: string): string {
  const utf8 = TEXT_ENCODER.encode(input)
  const bitLen = utf8.length * 8
  const paddedLen = Math.ceil((utf8.length + 9) / 64) * 64
  const buf = new Uint8Array(paddedLen)
  buf.set(utf8)
  buf[utf8.length] = 0x80
  const view = new DataView(buf.buffer)
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false)
  view.setUint32(paddedLen - 4, bitLen >>> 0, false)

  let h0 = 0x6a09e667
  let h1 = 0xbb67ae85
  let h2 = 0x3c6ef372
  let h3 = 0xa54ff53a
  let h4 = 0x510e527f
  let h5 = 0x9b05688c
  let h6 = 0x1f83d9ab
  let h7 = 0x5be0cd19

  const w = new Uint32Array(64)

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false)
    }

    for (let i = 16; i < 64; i++) {
      const s0 =
        ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^
        ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^
        (w[i - 15] >>> 3)
      const s1 =
        ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^
        ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^
        (w[i - 2] >>> 10)
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0
    }

    let a = h0
    let b = h1
    let c = h2
    let d = h3
    let e = h4
    let f = h5
    let g = h6
    let h = h7

    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))
      const ch = (e & f) ^ (~e & g)
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))
      const maj = (a & b) ^ (a & c) ^ (b & c)
      const temp2 = (S0 + maj) >>> 0

      h = g
      g = f
      f = e
      e = (d + temp1) >>> 0
      d = c
      c = b
      b = a
      a = (temp1 + temp2) >>> 0
    }

    h0 = (h0 + a) >>> 0
    h1 = (h1 + b) >>> 0
    h2 = (h2 + c) >>> 0
    h3 = (h3 + d) >>> 0
    h4 = (h4 + e) >>> 0
    h5 = (h5 + f) >>> 0
    h6 = (h6 + g) >>> 0
    h7 = (h7 + h) >>> 0
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7].map((n) => n.toString(16).padStart(8, '0')).join('')
}

type CompiledSelector = {
  singleComponent?: string
  exactComponents?: Set<string>
  wildcardPrefixes?: string[]
  hasComponentFilter: boolean
  singleHtmlTag?: string
  htmlTags?: Set<string>
  hasHtmlFilter: boolean
  singlePropKey?: string
  singlePropConstraint?: PropConstraint
  propEntries?: [string, PropConstraint][]
  anyOf?: CompiledSelector[]
  hasChildren?: boolean
  hasTextChildren?: boolean
  styleEntries?: [string, PropConstraint][]
}

function compileSelector(selector: NodeSelector): CompiledSelector {
  let singleComponent: string | undefined
  let exactComponents: Set<string> | undefined
  let wildcardPrefixes: string[] | undefined

  if (selector.component !== undefined) {
    const targets = Array.isArray(selector.component) ? selector.component : [selector.component]

    for (const target of targets) {
      if (target.endsWith('.*')) {
        wildcardPrefixes ??= []
        wildcardPrefixes.push(target.slice(0, -2))
      } else {
        exactComponents ??= new Set()
        exactComponents.add(target)
      }
    }

    if (exactComponents?.size === 1 && !wildcardPrefixes) {
      ;[singleComponent] = exactComponents
    }
  }

  let singleHtmlTag: string | undefined
  const htmlTags =
    selector.htmlTag !== undefined
      ? new Set(Array.isArray(selector.htmlTag) ? selector.htmlTag : [selector.htmlTag])
      : undefined

  if (htmlTags?.size === 1) {
    ;[singleHtmlTag] = htmlTags
  }

  const propEntries = selector.props ? Object.entries(selector.props) : undefined
  const singlePropKey = propEntries?.length === 1 ? propEntries[0][0] : undefined
  const singlePropConstraint = propEntries?.length === 1 ? propEntries[0][1] : undefined
  const styleEntries = selector.style ? Object.entries(selector.style) : undefined
  const anyOf =
    selector.anyOf && selector.anyOf.length > 0 ? selector.anyOf.map(compileSelector) : undefined

  return {
    singleComponent,
    exactComponents,
    wildcardPrefixes,
    hasComponentFilter: selector.component !== undefined,
    singleHtmlTag,
    htmlTags,
    hasHtmlFilter: selector.htmlTag !== undefined,
    singlePropKey,
    singlePropConstraint,
    propEntries: propEntries && propEntries.length > 0 ? propEntries : undefined,
    ...(anyOf ? { anyOf } : {}),
    ...(selector.hasChildren !== undefined ? { hasChildren: selector.hasChildren } : {}),
    ...(selector.hasTextChildren !== undefined
      ? { hasTextChildren: selector.hasTextChildren }
      : {}),
    ...(styleEntries && styleEntries.length > 0 ? { styleEntries } : {}),
  }
}

function matchesPropConstraint(
  value: string | boolean | number | undefined,
  isPresentDynamic: boolean,
  constraint: PropConstraint,
): boolean {
  if ('required' in constraint) {
    return (
      (value !== undefined && (typeof value !== 'string' || value.trim() !== '')) ||
      isPresentDynamic
    )
  }

  if ('present' in constraint) {
    return value !== undefined || isPresentDynamic
  }

  if ('absent' in constraint) {
    return value === undefined && !isPresentDynamic
  }

  if ('not' in constraint) {
    return value === undefined || value !== constraint.not
  }

  if ('forbidden' in constraint) {
    return value === undefined || !constraint.forbidden.includes(value)
  }

  if (value === undefined) {
    return false
  }

  if ('eq' in constraint) {
    return value === constraint.eq
  }

  if ('oneOf' in constraint) {
    return constraint.oneOf.includes(value)
  }

  return false
}

function matchesCompiledSelector(node: CompositionNode, selector: CompiledSelector): boolean {
  if (node.kind === 'branch') {
    return false
  }

  if (selector.anyOf) {
    let anyMatched = false

    for (let i = 0; i < selector.anyOf.length; i++) {
      if (matchesCompiledSelector(node, selector.anyOf[i])) {
        anyMatched = true
        break
      }
    }

    if (!anyMatched) {
      return false
    }
  }

  if (selector.singleComponent !== undefined) {
    if (node.kind !== 'ds' || node.component !== selector.singleComponent) {
      return false
    }
  } else if (selector.hasComponentFilter) {
    if (node.kind !== 'ds') {
      return false
    }

    let matched = selector.exactComponents?.has(node.component) ?? false

    if (!matched && selector.wildcardPrefixes) {
      for (const prefix of selector.wildcardPrefixes) {
        if (node.component === prefix || node.component.startsWith(`${prefix}.`)) {
          matched = true
          break
        }
      }
    }

    if (!matched) {
      return false
    }
  }

  if (selector.singleHtmlTag !== undefined) {
    if (node.kind !== 'html' || node.tag !== selector.singleHtmlTag) {
      return false
    }
  } else if (selector.hasHtmlFilter) {
    if (node.kind !== 'html' || !selector.htmlTags!.has(node.tag)) {
      return false
    }
  }

  if (selector.hasChildren !== undefined) {
    const has =
      node.children.length > 0 || node.hasDynamicChildren === true || node.hasTextChildren === true

    if (has !== selector.hasChildren) {
      return false
    }
  }

  if (selector.hasTextChildren !== undefined) {
    if (Boolean(node.hasTextChildren) !== selector.hasTextChildren) {
      return false
    }
  }

  if (selector.singlePropKey !== undefined) {
    if (node.kind === 'custom') {
      return false
    }

    const val = node.props?.[selector.singlePropKey]
    const isDynamic = node.presentProps?.includes(selector.singlePropKey) ?? false

    if (!matchesPropConstraint(val, isDynamic, selector.singlePropConstraint!)) {
      return false
    }
  } else if (selector.propEntries) {
    if (node.kind === 'custom') {
      return false
    }

    const nodeProps = node.props
    const present = node.presentProps

    for (let i = 0; i < selector.propEntries.length; i++) {
      const [propName, constraint] = selector.propEntries[i]
      const val = nodeProps ? nodeProps[propName] : undefined
      const isDynamic = present?.includes(propName) ?? false

      if (!matchesPropConstraint(val, isDynamic, constraint)) {
        return false
      }
    }
  }

  if (selector.styleEntries) {
    if (node.kind === 'custom') {
      return false
    }

    const styleProps = node.styleProps

    for (let i = 0; i < selector.styleEntries.length; i++) {
      const [styleKey, constraint] = selector.styleEntries[i]
      const val = styleProps ? styleProps[styleKey] : undefined

      if (!matchesPropConstraint(val, false, constraint)) {
        return false
      }
    }
  }

  return true
}

export function matchesSelector(node: CompositionNode, selector: NodeSelector): boolean {
  return matchesCompiledSelector(node, compileSelector(selector))
}

function isTransparentNode(
  node: CompositionNode,
  transparentComponents: ReadonlySet<string>,
  transparentHtmlTags: ReadonlySet<string>,
): boolean {
  if (node.kind === 'ds') {
    return node.transparent === true || transparentComponents.has(node.component)
  }

  if (node.kind === 'html') {
    return node.transparent === true || transparentHtmlTags.has(node.tag)
  }

  if (node.kind === 'custom') {
    return node.inlined === true
  }

  return false
}

function isStopped(
  child: CompositionNode,
  stopAt?: CompiledSelector,
  boundarySelector?: CompiledSelector,
): boolean {
  return Boolean(
    (stopAt && matchesCompiledSelector(child, stopAt)) ||
    (boundarySelector && matchesCompiledSelector(child, boundarySelector)),
  )
}

/**
 * Projects semantic children in DFS document order by flattening transparent wrappers
 * (`transparentHtmlTags` + explicitly configured `patterns.transparentComponents`).
 * Branch nodes are preserved as-is so callers can handle exclusive alternatives.
 */
function getProjectedSemanticChildren(
  node: CompositionNode,
  transparentComponents: ReadonlySet<string>,
  transparentHtmlTags: ReadonlySet<string>,
  cache: WeakMap<CompositionNode, CompositionNode[]>,
): CompositionNode[] {
  const cached = cache.get(node)

  if (cached) {
    return cached
  }

  const projected: CompositionNode[] = []

  function collect(children: readonly CompositionNode[]): void {
    for (let i = 0; i < children.length; i++) {
      const child = children[i]

      if (
        child.kind !== 'branch' &&
        isTransparentNode(child, transparentComponents, transparentHtmlTags)
      ) {
        collect(child.children)
      } else {
        projected.push(child)
      }
    }
  }

  collect(node.children)
  cache.set(node, projected)

  return projected
}

function filterChildrenByInProp(
  children: readonly CompositionNode[],
  inProp?: ReadonlySet<string>,
): readonly CompositionNode[] {
  if (!inProp) {
    return children
  }

  return children.filter((c) => c.propSlot !== undefined && inProp.has(c.propSlot))
}

/**
 * Counts matching descendants up to `limit` (early-exits once `count >= limit`).
 * Branch nodes take the maximum count across mutually exclusive branches.
 * When `memoCache` is provided (keyed per rule with a fixed `limit`), each DAG node
 * is evaluated at most once in O(|V| + |E|).
 */
function countScopedDescendantsUpTo(options: {
  root: CompositionNode
  match: CompiledSelector
  limit: number
  whenSelector?: CompiledSelector
  stopAt?: CompiledSelector
  boundarySelector?: CompiledSelector
  includeNestedScopes?: boolean
  includeRoot?: boolean
  inProp?: ReadonlySet<string>
  memoCache?: WeakMap<CompositionNode, number>
}): number {
  const {
    root,
    match,
    limit,
    whenSelector,
    stopAt,
    boundarySelector,
    includeNestedScopes,
    includeRoot = false,
    inProp,
    memoCache,
  } = options

  if (limit <= 0) {
    return 0
  }

  const cache = memoCache ?? new WeakMap<CompositionNode, number>()
  const hasStop = stopAt !== undefined || boundarySelector !== undefined

  function evalChild(child: CompositionNode): number {
    const cached = cache.get(child)

    if (cached !== undefined) {
      return cached
    }

    let result = 0

    if (child.kind === 'branch') {
      let maxBranch = 0

      for (const branch of child.branches) {
        const branchCount = evalList(branch, limit)

        if (branchCount > maxBranch) {
          maxBranch = branchCount
        }

        if (maxBranch >= limit) {
          maxBranch = limit
          break
        }
      }

      result = maxBranch
    } else if (hasStop && isStopped(child, stopAt, boundarySelector)) {
      result = 0
    } else if (
      !includeNestedScopes &&
      whenSelector &&
      matchesCompiledSelector(child, whenSelector)
    ) {
      // Still check if the nested scope itself matches (e.g. forbids_descendant Dialog inside Dialog),
      // then stop descending into it.
      result = matchesCompiledSelector(child, match) ? 1 : 0
    } else {
      if (matchesCompiledSelector(child, match)) {
        result = 1
      }

      if (result < limit && child.children.length > 0) {
        result += evalList(child.children, limit - result)

        if (result > limit) {
          result = limit
        }
      }
    }

    cache.set(child, result)

    return result
  }

  function evalList(children: readonly CompositionNode[], remaining: number): number {
    let count = 0

    for (let i = 0; i < children.length; i++) {
      const child = children[i]

      if (child.kind !== 'branch' && child.children.length === 0) {
        if (
          (!hasStop || !isStopped(child, stopAt, boundarySelector)) &&
          matchesCompiledSelector(child, match)
        ) {
          count += 1
        }
      } else {
        count += evalChild(child)
      }

      if (count >= remaining) {
        return remaining
      }
    }

    return count
  }

  if (includeRoot) {
    return evalList([root], limit)
  }

  return evalList(filterChildrenByInProp(root.children, inProp), limit)
}

/**
 * Returns true if a component name (exact or `Foo.*` wildcard) can overlap with `selector`.
 */
function selectorCanMatchComponentName(selector: CompiledSelector, name: string): boolean {
  if (!selector.hasComponentFilter) {
    return !selector.hasHtmlFilter
  }

  if (name.endsWith('.*')) {
    const prefix = name.slice(0, -2)

    if (selector.exactComponents) {
      for (const comp of selector.exactComponents) {
        if (comp === prefix || comp.startsWith(`${prefix}.`)) {
          return true
        }
      }
    }

    if (selector.wildcardPrefixes) {
      for (const wp of selector.wildcardPrefixes) {
        if (wp === prefix || wp.startsWith(`${prefix}.`) || prefix.startsWith(`${wp}.`)) {
          return true
        }
      }
    }

    return false
  }

  if (selector.exactComponents?.has(name)) {
    return true
  }

  if (selector.wildcardPrefixes) {
    for (const wp of selector.wildcardPrefixes) {
      if (name === wp || name.startsWith(`${wp}.`)) {
        return true
      }
    }
  }

  return false
}

/**
 * Collects non-root DS component names in `anatomy` that are declared as ancestors of a slot
 * matching `match` (e.g. `Modal.Header` when `Modal > Modal.Header > Modal.Title` and `match` is
 * `Modal.Title`). Used to keep `hasUnknownSubtree` checking inside expected container slots while
 * preventing sibling DS slots (like `Modal.Body` or `Tooltip.Trigger`) from poisoning the parent.
 */
function collectAnatomyAncestorsForMatch(
  anatomy: PatternNode | undefined,
  match: CompiledSelector,
): CompiledSelector | undefined {
  if (!anatomy?.children || anatomy.children.length === 0) {
    return undefined
  }

  const ancestorNames = new Set<string>()

  function walk(node: PatternNode, isRoot: boolean): boolean {
    const names = Array.isArray(node.component) ? node.component : [node.component]
    const selfMatches = names.some((n) => selectorCanMatchComponentName(match, n))
    let descendantMatches = false

    if (node.children) {
      for (const child of node.children) {
        if (walk(child, false)) {
          descendantMatches = true
        }
      }
    }

    if (!isRoot && descendantMatches) {
      for (const n of names) {
        ancestorNames.add(n)
      }
    }

    return selfMatches || descendantMatches
  }

  walk(anatomy, true)

  return ancestorNames.size > 0 ? compileSelector({ component: [...ancestorNames] }) : undefined
}

/**
 * Returns true if the scoped subtree (matching `depth`) contains an opaque custom component or
 * dynamic non-JSX children that could supply a missing required node, meaning absence checks
 * (`requires_child`, `min_descendants`, anatomy missing slots) cannot be proven statically.
 */
function hasUnknownSubtree(options: {
  root: CompositionNode
  depth: ChildMatchDepth | 'descendant'
  whenSelector?: CompiledSelector
  stopAt?: CompiledSelector
  boundarySelector?: CompiledSelector
  includeNestedScopes?: boolean
  inProp?: ReadonlySet<string>
  transparentComponents: ReadonlySet<string>
  transparentHtmlTags: ReadonlySet<string>
  descendIntoDs?: CompiledSelector
  memoCache?: WeakMap<CompositionNode, boolean>
}): boolean {
  const {
    root,
    depth,
    whenSelector,
    stopAt,
    boundarySelector,
    includeNestedScopes,
    inProp,
    transparentComponents,
    transparentHtmlTags,
    descendIntoDs,
    memoCache,
  } = options

  if (!inProp && root.kind !== 'branch' && root.hasDynamicChildren) {
    return true
  }

  if (inProp && root.kind !== 'branch' && root.kind !== 'custom') {
    for (const p of inProp) {
      if (root.presentProps?.includes(p) && !root.children.some((c) => c.propSlot === p)) {
        return true
      }
    }
  }

  const startChildren = filterChildrenByInProp(root.children, inProp)

  if (depth === 'immediate') {
    function walkImmediate(children: readonly CompositionNode[]): boolean {
      for (let i = 0; i < children.length; i++) {
        const child = children[i]

        if (child.kind === 'branch') {
          if (child.branches.some((branch) => walkImmediate(branch))) {
            return true
          }

          continue
        }

        if (isStopped(child, stopAt, boundarySelector)) {
          continue
        }

        if (child.kind === 'custom' && child.opaque === true) {
          return true
        }
      }

      return false
    }

    return walkImmediate(startChildren)
  }

  if (depth === 'semantic') {
    function walkSemantic(children: readonly CompositionNode[]): boolean {
      for (let i = 0; i < children.length; i++) {
        const child = children[i]

        if (child.kind === 'branch') {
          if (child.branches.some((branch) => walkSemantic(branch))) {
            return true
          }

          continue
        }

        if (isStopped(child, stopAt, boundarySelector)) {
          continue
        }

        if (isTransparentNode(child, transparentComponents, transparentHtmlTags)) {
          if (child.hasDynamicChildren === true || walkSemantic(child.children)) {
            return true
          }

          continue
        }

        if (child.kind === 'custom' && child.opaque === true) {
          return true
        }
      }

      return false
    }

    return walkSemantic(startChildren)
  }

  function evalChild(child: CompositionNode): boolean {
    const isLeaf = child.kind !== 'branch' && child.children.length === 0

    if (isLeaf) {
      if (isStopped(child, stopAt, boundarySelector)) {
        return false
      }

      if (child.kind === 'custom' && child.opaque === true) {
        return true
      }

      const isNestedScope =
        !includeNestedScopes &&
        whenSelector !== undefined &&
        matchesCompiledSelector(child, whenSelector)

      if (isNestedScope) {
        return false
      }

      const isSiblingDsSlot =
        child.kind === 'ds' &&
        !isTransparentNode(child, transparentComponents, transparentHtmlTags) &&
        !(descendIntoDs && matchesCompiledSelector(child, descendIntoDs))

      return !isSiblingDsSlot && child.hasDynamicChildren === true
    }

    if (memoCache) {
      const cached = memoCache.get(child)

      if (cached !== undefined) {
        return cached
      }
    }

    let result = false

    if (child.kind === 'branch') {
      for (const branch of child.branches) {
        if (walk(branch)) {
          result = true
          break
        }
      }
    } else if (!isStopped(child, stopAt, boundarySelector)) {
      const isNestedScope =
        !includeNestedScopes &&
        whenSelector !== undefined &&
        matchesCompiledSelector(child, whenSelector)

      if (child.kind === 'custom' && child.opaque === true) {
        result = true
      } else if (!isNestedScope) {
        const isSiblingDsSlot =
          child.kind === 'ds' &&
          !isTransparentNode(child, transparentComponents, transparentHtmlTags) &&
          !(descendIntoDs && matchesCompiledSelector(child, descendIntoDs))

        if (!isSiblingDsSlot) {
          if (child.hasDynamicChildren === true) {
            result = true
          } else if (child.children.length > 0) {
            result = walk(child.children)
          }
        }
      }
    }

    memoCache?.set(child, result)

    return result
  }

  function walk(children: readonly CompositionNode[]): boolean {
    for (let i = 0; i < children.length; i++) {
      if (evalChild(children[i])) {
        return true
      }
    }

    return false
  }

  return walk(startChildren)
}

function hasRequiredChild(options: {
  root: CompositionNode
  match: CompiledSelector
  depth: ChildMatchDepth
  stopAt?: CompiledSelector
  boundarySelector?: CompiledSelector
  inProp?: ReadonlySet<string>
  transparentComponents: ReadonlySet<string>
  transparentHtmlTags: ReadonlySet<string>
  semanticCache: WeakMap<CompositionNode, CompositionNode[]>
}): boolean {
  const {
    root,
    match,
    depth,
    stopAt,
    boundarySelector,
    inProp,
    transparentComponents,
    transparentHtmlTags,
  } = options

  const startChildren = filterChildrenByInProp(root.children, inProp)

  function checkImmediate(list: readonly CompositionNode[]): boolean {
    for (let i = 0; i < list.length; i++) {
      const child = list[i]

      if (child.kind === 'branch') {
        if (child.branches.some((branch) => checkImmediate(branch))) {
          return true
        }

        continue
      }

      if (!isStopped(child, stopAt, boundarySelector) && matchesCompiledSelector(child, match)) {
        return true
      }
    }

    return false
  }

  if (depth === 'immediate') {
    return checkImmediate(startChildren)
  }

  function checkSemanticList(list: readonly CompositionNode[]): boolean {
    for (let i = 0; i < list.length; i++) {
      const child = list[i]

      if (child.kind === 'branch') {
        if (child.branches.some((branch) => checkSemanticList(branch))) {
          return true
        }

        continue
      }

      if (isStopped(child, stopAt, boundarySelector)) {
        continue
      }

      if (matchesCompiledSelector(child, match)) {
        return true
      }

      if (isTransparentNode(child, transparentComponents, transparentHtmlTags)) {
        if (checkSemanticList(child.children)) {
          return true
        }
      }
    }

    return false
  }

  return checkSemanticList(startChildren)
}

function countSemanticMatchesInList(
  list: readonly CompositionNode[],
  match: CompiledSelector,
  transparentComponents: ReadonlySet<string>,
  transparentHtmlTags: ReadonlySet<string>,
  limit = Number.POSITIVE_INFINITY,
): number {
  if (limit <= 0) {
    return 0
  }

  let count = 0

  for (let i = 0; i < list.length; i++) {
    const child = list[i]

    if (child.kind === 'branch') {
      let maxBranch = 0

      for (const branch of child.branches) {
        const c = countSemanticMatchesInList(
          branch,
          match,
          transparentComponents,
          transparentHtmlTags,
          limit - count,
        )

        if (c > maxBranch) {
          maxBranch = c
        }

        if (count + maxBranch >= limit) {
          return limit
        }
      }

      count += maxBranch
      continue
    }

    if (isTransparentNode(child, transparentComponents, transparentHtmlTags)) {
      count += countSemanticMatchesInList(
        child.children,
        match,
        transparentComponents,
        transparentHtmlTags,
        limit - count,
      )

      if (count >= limit) {
        return limit
      }

      continue
    }

    if (matchesCompiledSelector(child, match)) {
      count += 1

      if (count >= limit) {
        return limit
      }
    }
  }

  return count
}

function cardinalityBounds(cardinality: PatternNode['cardinality']): {
  min: number
  max: number
} {
  if (cardinality === '1') {
    return { min: 1, max: 1 }
  }

  if (cardinality === '0..1') {
    return { min: 0, max: 1 }
  }

  if (cardinality === '1..*') {
    return { min: 1, max: Number.POSITIVE_INFINITY }
  }

  if (cardinality === '0..*' || cardinality === undefined) {
    return { min: 0, max: Number.POSITIVE_INFINITY }
  }

  return {
    min: cardinality.min ?? 0,
    max: cardinality.max ?? Number.POSITIVE_INFINITY,
  }
}

type CompiledAnatomyNode = {
  raw: PatternNode
  selector: CompiledSelector
  when?: CompiledCondition
  min: number
  max: number
  order: 'strict' | 'any'
  strictSlots: boolean
  prop?: string
  depth: ChildMatchDepth
  message?: string
  suggestion?: string
  enforceSeverity?: 'info' | 'warning' | 'error'
  children?: CompiledAnatomyNode[]
}

function compileAnatomyNode(
  node: PatternNode,
  registerAncestorSelector?: (sel: CompiledSelector) => number,
): CompiledAnatomyNode {
  const { min, max } = cardinalityBounds(node.cardinality)
  const enforceSeverity =
    node.enforce === true
      ? 'warning'
      : node.enforce === 'info' || node.enforce === 'warning' || node.enforce === 'error'
        ? node.enforce
        : undefined
  const when =
    node.when && registerAncestorSelector
      ? compileCondition(node.when, registerAncestorSelector)
      : undefined

  return {
    raw: node,
    selector: compileSelector({
      component: node.component,
      ...(node.props ? { props: node.props } : {}),
    }),
    ...(when ? { when } : {}),
    min,
    max,
    order: node.order ?? 'any',
    strictSlots: node.strictSlots ?? false,
    ...(node.prop !== undefined ? { prop: node.prop } : {}),
    depth: node.depth ?? 'semantic',
    ...(node.message !== undefined ? { message: node.message } : {}),
    ...(node.suggestion !== undefined ? { suggestion: node.suggestion } : {}),
    ...(enforceSeverity ? { enforceSeverity } : {}),
    ...(node.children && node.children.length > 0
      ? { children: node.children.map((c) => compileAnatomyNode(c, registerAncestorSelector)) }
      : {}),
  }
}

function flattenListForAnatomy(
  list: readonly CompositionNode[],
  depth: ChildMatchDepth,
  transparentComponents: ReadonlySet<string>,
  transparentHtmlTags: ReadonlySet<string>,
): CompositionNode[] {
  const flat: CompositionNode[] = []

  function expand(items: readonly CompositionNode[], out: CompositionNode[]): void {
    for (const item of items) {
      if (item.kind === 'branch') {
        let picked = false

        for (const branch of item.branches) {
          const branchFlat: CompositionNode[] = []
          expand(branch, branchFlat)

          if (branchFlat.length > 0) {
            out.push(...branchFlat)
            picked = true
            break
          }
        }

        if (!picked && item.branches.length > 0) {
          expand(item.branches[0], out)
        }
      } else if (
        depth === 'semantic' &&
        isTransparentNode(item, transparentComponents, transparentHtmlTags)
      ) {
        expand(item.children, out)
      } else {
        out.push(item)
      }
    }
  }

  expand(list, flat)

  return flat
}

function flattenSemanticForAnatomy(
  node: CompositionNode,
  transparentComponents: ReadonlySet<string>,
  transparentHtmlTags: ReadonlySet<string>,
  semanticCache: WeakMap<CompositionNode, CompositionNode[]>,
  anatomyFlatCache: WeakMap<CompositionNode, CompositionNode[]>,
): CompositionNode[] {
  const cached = anatomyFlatCache.get(node)

  if (cached) {
    return cached
  }

  const projected = getProjectedSemanticChildren(
    node,
    transparentComponents,
    transparentHtmlTags,
    semanticCache,
  )
  const flat = flattenListForAnatomy(
    projected,
    'semantic',
    transparentComponents,
    transparentHtmlTags,
  )
  anatomyFlatCache.set(node, flat)

  return flat
}

function getAnatomyCandidatesForSlot(
  node: CompositionNode,
  childSpec: CompiledAnatomyNode,
  defaultProjected: CompositionNode[],
  transparentComponents: ReadonlySet<string>,
  transparentHtmlTags: ReadonlySet<string>,
): CompositionNode[] {
  if (childSpec.prop !== undefined) {
    const propChildren = node.children.filter((c) => c.propSlot === childSpec.prop)

    return flattenListForAnatomy(
      propChildren,
      childSpec.depth,
      transparentComponents,
      transparentHtmlTags,
    )
  }

  if (childSpec.depth === 'immediate') {
    return flattenListForAnatomy(
      node.children,
      'immediate',
      transparentComponents,
      transparentHtmlTags,
    )
  }

  return defaultProjected
}

function matchesCompiledAnatomy(
  node: CompositionNode,
  anatomy: CompiledAnatomyNode,
  transparentComponents: ReadonlySet<string>,
  transparentHtmlTags: ReadonlySet<string>,
  semanticCache: WeakMap<CompositionNode, CompositionNode[]>,
  anatomyFlatCache: WeakMap<CompositionNode, CompositionNode[]>,
): boolean {
  if (!matchesCompiledSelector(node, anatomy.selector)) {
    return false
  }

  if (!anatomy.children || anatomy.children.length === 0) {
    return true
  }

  const projected = flattenSemanticForAnatomy(
    node,
    transparentComponents,
    transparentHtmlTags,
    semanticCache,
    anatomyFlatCache,
  )

  const matchedChildIndices = anatomy.strictSlots ? new Set<number>() : undefined
  let lastOrderPos = -1

  for (let s = 0; s < anatomy.children.length; s++) {
    const childSpec = anatomy.children[s]
    const candidates = getAnatomyCandidatesForSlot(
      node,
      childSpec,
      projected,
      transparentComponents,
      transparentHtmlTags,
    )
    const trackDefaultOrder = childSpec.prop === undefined && childSpec.depth === 'semantic'
    let matchedCount = 0
    let firstMatchIdx = -1
    let lastMatchIdx = -1
    const matchedNodes: CompositionNode[] = []

    for (let i = 0; i < candidates.length; i++) {
      if (matchesCompiledSelector(candidates[i], childSpec.selector)) {
        matchedCount += 1

        if (firstMatchIdx === -1) {
          firstMatchIdx = i
        }

        lastMatchIdx = i

        if (trackDefaultOrder) {
          matchedChildIndices?.add(i)
        }

        if (childSpec.children && childSpec.children.length > 0) {
          matchedNodes.push(candidates[i])
        }
      }
    }

    if (matchedCount < childSpec.min || matchedCount > childSpec.max) {
      return false
    }

    if (trackDefaultOrder && anatomy.order === 'strict' && matchedCount > 0) {
      if (firstMatchIdx < lastOrderPos) {
        return false
      }

      lastOrderPos = lastMatchIdx
    }

    for (let m = 0; m < matchedNodes.length; m++) {
      if (
        !matchesCompiledAnatomy(
          matchedNodes[m],
          childSpec,
          transparentComponents,
          transparentHtmlTags,
          semanticCache,
          anatomyFlatCache,
        )
      ) {
        return false
      }
    }
  }

  if (anatomy.strictSlots && matchedChildIndices && matchedChildIndices.size < projected.length) {
    return false
  }

  return true
}

function formatSlotLabel(spec: CompiledAnatomyNode): string {
  const comp = Array.isArray(spec.raw.component) ? spec.raw.component.join('|') : spec.raw.component
  const base = spec.raw.slot ? `"${spec.raw.slot}" (${comp})` : comp

  return spec.prop ? `${base} in prop "${spec.prop}"` : base
}

type AnatomyViolation = {
  message: string
  suggestion?: string
}

function collectAnatomyViolations(options: {
  node: CompositionNode
  anatomy: CompiledAnatomyNode
  boundarySelector?: CompiledSelector
  transparentComponents: ReadonlySet<string>
  transparentHtmlTags: ReadonlySet<string>
  semanticCache: WeakMap<CompositionNode, CompositionNode[]>
  anatomyFlatCache: WeakMap<CompositionNode, CompositionNode[]>
}): { violations: AnatomyViolation[]; skippedMissing: number } {
  const {
    node,
    anatomy,
    boundarySelector,
    transparentComponents,
    transparentHtmlTags,
    semanticCache,
    anatomyFlatCache,
  } = options
  const violations: AnatomyViolation[] = []
  let skippedMissing = 0

  if (!anatomy.children || anatomy.children.length === 0) {
    return { violations, skippedMissing }
  }

  const rootLabel = nodeLabel(node)
  const projected = flattenSemanticForAnatomy(
    node,
    transparentComponents,
    transparentHtmlTags,
    semanticCache,
    anatomyFlatCache,
  )
  const matchedChildIndices = anatomy.strictSlots ? new Set<number>() : undefined
  let lastOrderPos = -1
  const unknownCache = new Map<string, boolean>()

  function isUnknownSubtreeFor(childSpec: CompiledAnatomyNode): boolean {
    const key = `${childSpec.depth}|${childSpec.prop ?? ''}`
    const cached = unknownCache.get(key)

    if (cached !== undefined) {
      return cached
    }

    const res = hasUnknownSubtree({
      root: node,
      depth: childSpec.depth,
      whenSelector: anatomy.selector,
      boundarySelector,
      includeNestedScopes: false,
      ...(childSpec.prop !== undefined ? { inProp: new Set([childSpec.prop]) } : {}),
      transparentComponents,
      transparentHtmlTags,
    })
    unknownCache.set(key, res)

    return res
  }

  for (const childSpec of anatomy.children) {
    const candidates = getAnatomyCandidatesForSlot(
      node,
      childSpec,
      projected,
      transparentComponents,
      transparentHtmlTags,
    )
    const trackDefaultOrder = childSpec.prop === undefined && childSpec.depth === 'semantic'
    let matchedCount = 0
    let firstMatchIdx = -1
    let lastMatchIdx = -1
    const matchedNodes: CompositionNode[] = []

    for (let i = 0; i < candidates.length; i++) {
      if (matchesCompiledSelector(candidates[i], childSpec.selector)) {
        matchedCount += 1

        if (firstMatchIdx === -1) {
          firstMatchIdx = i
        }

        lastMatchIdx = i

        if (trackDefaultOrder) {
          matchedChildIndices?.add(i)
        }

        if (childSpec.children && childSpec.children.length > 0) {
          matchedNodes.push(candidates[i])
        }
      }
    }

    if (matchedCount < childSpec.min) {
      if (isUnknownSubtreeFor(childSpec)) {
        skippedMissing += 1
      } else {
        violations.push({
          message:
            childSpec.message ??
            `${rootLabel} is missing required slot ${formatSlotLabel(childSpec)} (expected at least ${childSpec.min}, found ${matchedCount}).`,
          ...(childSpec.suggestion !== undefined ? { suggestion: childSpec.suggestion } : {}),
        })
      }
    } else if (matchedCount > childSpec.max) {
      violations.push({
        message:
          childSpec.message ??
          `${rootLabel} has too many ${formatSlotLabel(childSpec)} slots (expected at most ${childSpec.max}, found ${matchedCount}).`,
        ...(childSpec.suggestion !== undefined ? { suggestion: childSpec.suggestion } : {}),
      })
    }

    if (trackDefaultOrder && anatomy.order === 'strict' && matchedCount > 0) {
      if (firstMatchIdx < lastOrderPos) {
        violations.push({
          message:
            childSpec.message ?? `${rootLabel} slot ${formatSlotLabel(childSpec)} is out of order.`,
          ...(childSpec.suggestion !== undefined ? { suggestion: childSpec.suggestion } : {}),
        })
      }

      lastOrderPos = lastMatchIdx
    }

    // Recursively enforce nested anatomy on matched child nodes
    for (let m = 0; m < matchedNodes.length; m++) {
      const nested = collectAnatomyViolations({
        node: matchedNodes[m],
        anatomy: childSpec,
        boundarySelector,
        transparentComponents,
        transparentHtmlTags,
        semanticCache,
        anatomyFlatCache,
      })
      violations.push(...nested.violations)
      skippedMissing += nested.skippedMissing
    }
  }

  if (anatomy.strictSlots && matchedChildIndices && matchedChildIndices.size < projected.length) {
    const unexpected = projected
      .filter((_, idx) => !matchedChildIndices.has(idx))
      .map((n) => nodeLabel(n))
    violations.push({
      message: `${rootLabel} contains unexpected slot(s): ${unexpected.join(', ')}.`,
    })
  }

  return { violations, skippedMissing }
}

// ---------------------------------------------------------------------------
// Compiled Condition & Rule Index
// ---------------------------------------------------------------------------

type CompiledCondition = {
  siblings?: { match: CompiledSelector; min?: number; max?: number }
  descendants?: {
    match: CompiledSelector
    min?: number
    max?: number
    stopAt?: CompiledSelector
    descendantCountCache: WeakMap<CompositionNode, number>
  }
  ancestor?: CompiledSelector
  ancestorIdx?: number
  notAncestor?: CompiledSelector
  notAncestorIdx?: number
}

function compileCondition(
  condition: RuleCondition | undefined,
  registerAncestorSelector: (sel: CompiledSelector) => number,
): CompiledCondition | undefined {
  if (!condition) {
    return undefined
  }

  const ancestor = condition.ancestor ? compileSelector(condition.ancestor) : undefined
  const notAncestor = condition.notAncestor ? compileSelector(condition.notAncestor) : undefined

  return {
    ...(condition.siblings
      ? {
          siblings: {
            match: compileSelector(condition.siblings.match),
            min: condition.siblings.min,
            max: condition.siblings.max,
          },
        }
      : {}),
    ...(condition.descendants
      ? {
          descendants: {
            match: compileSelector(condition.descendants.match),
            min: condition.descendants.min,
            max: condition.descendants.max,
            stopAt: condition.descendants.stopAt
              ? compileSelector(condition.descendants.stopAt)
              : undefined,
            descendantCountCache: new WeakMap(),
          },
        }
      : {}),
    ...(ancestor ? { ancestor, ancestorIdx: registerAncestorSelector(ancestor) } : {}),
    ...(notAncestor ? { notAncestor, notAncestorIdx: registerAncestorSelector(notAncestor) } : {}),
  }
}

type CompiledRule = {
  pattern: PatternSpec
  rule: PatternRule
  severity: 'info' | 'warning' | 'error'
  include?: RegExp[]
  exclude?: RegExp[]
  when?: CompiledSelector
  condition?: CompiledCondition
  match?: CompiledSelector
  matchAncestorIdx?: number
  stopAt?: CompiledSelector
  inProp?: Set<string>
  orderSelectors?: CompiledSelector[]
  descendIntoDs?: CompiledSelector
  allowedPropEntries?: [string, PropConstraint][]
  descendantCountCache?: WeakMap<CompositionNode, number>
  unknownSubtreeCache?: WeakMap<CompositionNode, boolean>
}

function resolveOverrideSeverity(
  overrides: Readonly<Record<string, PatternSeverityOverride>> | undefined,
  patternId: string,
  ruleId: string,
  fallback: 'info' | 'warning' | 'error',
): PatternSeverityOverride {
  if (!overrides) {
    return fallback
  }

  const ruleKey = `${patternId}/${ruleId}`

  if (Object.hasOwn(overrides, ruleKey)) {
    return overrides[ruleKey]
  }

  if (Object.hasOwn(overrides, patternId)) {
    return overrides[patternId]
  }

  return fallback
}

function compileRulesIndex(
  patterns: readonly PatternSpec[],
  overrides?: Readonly<Record<string, PatternSeverityOverride>>,
): {
  totalRules: number
  rulesByComponent: Map<string, CompiledRule[]>
  wildcardComponentRules: CompiledRule[]
  rulesByHtmlTag: Map<string, CompiledRule[]>
  globalDsRules: CompiledRule[]
  globalHtmlRules: CompiledRule[]
  globalStyleRules: CompiledRule[]
  globalCssVarRules: CompiledRule[]
  rootOnlyRules: CompiledRule[]
  rootSiblingOrderRules: CompiledRule[]
  rootUniquePropRules: CompiledRule[]
  anatomyByComponent: Map<string, { pattern: PatternSpec; compiled: CompiledAnatomyNode }[]>
  wildcardAnatomy: { pattern: PatternSpec; compiled: CompiledAnatomyNode }[]
  ancestorSelectors: CompiledSelector[]
  ancestorByComponent: Map<string, number[]>
  ancestorByHtmlTag: Map<string, number[]>
  ancestorFallbackIndices: number[]
  parentSelectors: CompiledSelector[]
  hasSiblingConditions: boolean
} {
  let totalRules = 0
  const rulesByComponent = new Map<string, CompiledRule[]>()
  const wildcardComponentRules: CompiledRule[] = []
  const rulesByHtmlTag = new Map<string, CompiledRule[]>()
  const globalDsRules: CompiledRule[] = []
  const globalHtmlRules: CompiledRule[] = []
  const globalStyleRules: CompiledRule[] = []
  const globalCssVarRules: CompiledRule[] = []
  const rootOnlyRules: CompiledRule[] = []
  const rootSiblingOrderRules: CompiledRule[] = []
  const rootUniquePropRules: CompiledRule[] = []
  const anatomyByComponent = new Map<
    string,
    { pattern: PatternSpec; compiled: CompiledAnatomyNode }[]
  >()
  const wildcardAnatomy: { pattern: PatternSpec; compiled: CompiledAnatomyNode }[] = []
  const ancestorSelectors: CompiledSelector[] = []
  const ancestorByComponent = new Map<string, number[]>()
  const ancestorByHtmlTag = new Map<string, number[]>()
  const ancestorFallbackIndices: number[] = []
  const parentSelectors: CompiledSelector[] = []
  let hasSiblingConditions = false

  function addIndexToBucket(map: Map<string, number[]>, key: string, idx: number): void {
    let bucket = map.get(key)

    if (!bucket) {
      bucket = []
      map.set(key, bucket)
    }

    bucket.push(idx)
  }

  function registerAncestorSelector(sel: CompiledSelector): number {
    const idx = ancestorSelectors.length
    ancestorSelectors.push(sel)

    if (!sel.anyOf && sel.hasComponentFilter && !sel.wildcardPrefixes && sel.exactComponents) {
      for (const comp of sel.exactComponents) {
        addIndexToBucket(ancestorByComponent, comp, idx)
      }
    } else if (!sel.anyOf && !sel.hasComponentFilter && sel.hasHtmlFilter && sel.htmlTags) {
      for (const tag of sel.htmlTags) {
        addIndexToBucket(ancestorByHtmlTag, tag, idx)
      }
    } else {
      ancestorFallbackIndices.push(idx)
    }

    return idx
  }

  function addToBucket(map: Map<string, CompiledRule[]>, key: string, item: CompiledRule): void {
    let bucket = map.get(key)

    if (!bucket) {
      bucket = []
      map.set(key, bucket)
    }

    bucket.push(item)
  }

  function indexBySelector(sel: CompiledSelector, compiled: CompiledRule): void {
    if (!sel.anyOf && sel.hasComponentFilter) {
      if (sel.wildcardPrefixes) {
        wildcardComponentRules.push(compiled)
      } else if (sel.exactComponents) {
        for (const comp of sel.exactComponents) {
          addToBucket(rulesByComponent, comp, compiled)
        }
      }
    } else if (!sel.anyOf && sel.hasHtmlFilter && sel.htmlTags) {
      for (const tag of sel.htmlTags) {
        addToBucket(rulesByHtmlTag, tag, compiled)
      }
    } else {
      globalDsRules.push(compiled)
      globalHtmlRules.push(compiled)
    }
  }

  function toInPropSet(inProp: string | string[] | undefined): Set<string> | undefined {
    if (inProp === undefined) {
      return undefined
    }

    return new Set(Array.isArray(inProp) ? inProp : [inProp])
  }

  for (const pattern of patterns) {
    if (overrides && Object.hasOwn(overrides, pattern.id) && overrides[pattern.id] === 'off') {
      continue
    }

    if (pattern.anatomy) {
      const compiled = compileAnatomyNode(pattern.anatomy, registerAncestorSelector)
      const anatomyRuleKey = `${pattern.id}/anatomy`

      if (overrides && Object.hasOwn(overrides, anatomyRuleKey)) {
        const ov = overrides[anatomyRuleKey]
        compiled.enforceSeverity = ov === 'off' ? undefined : ov
      } else if (compiled.enforceSeverity && overrides && Object.hasOwn(overrides, pattern.id)) {
        const ov = overrides[pattern.id]
        compiled.enforceSeverity = ov === 'off' ? undefined : ov
      }

      if (compiled.when?.siblings) {
        hasSiblingConditions = true
      }

      const entry = { pattern, compiled }

      if (compiled.selector.wildcardPrefixes) {
        wildcardAnatomy.push(entry)
      } else if (compiled.selector.exactComponents) {
        for (const comp of compiled.selector.exactComponents) {
          let bucket = anatomyByComponent.get(comp)

          if (!bucket) {
            bucket = []
            anatomyByComponent.set(comp, bucket)
          }

          bucket.push(entry)
        }
      }

      // Register synthetic upward containment checks for any anatomy child with `ownedByParent: true`
      const ownedBaseSeverity = compiled.enforceSeverity ?? 'warning'
      const ownedSeverity = resolveOverrideSeverity(
        overrides,
        pattern.id,
        'anatomy-owned',
        ownedBaseSeverity,
      )

      if (ownedSeverity !== 'off') {
        const effectiveOwnedSeverity = ownedSeverity

        function registerOwned(parentNode: PatternNode): void {
          if (!parentNode.children) {
            return
          }

          const parentLabel = Array.isArray(parentNode.component)
            ? parentNode.component.join(' | ')
            : parentNode.component

          for (const childNode of parentNode.children) {
            if (childNode.ownedByParent) {
              const childLabel = Array.isArray(childNode.component)
                ? childNode.component.join(' | ')
                : childNode.component
              const childWhen = compileSelector({
                component: childNode.component,
                ...(childNode.props ? { props: childNode.props } : {}),
              })
              const parentMatch = compileSelector({ component: parentNode.component })
              const matchAncestorIdx = registerAncestorSelector(parentMatch)
              const syntheticRule: PatternRule = {
                id: 'anatomy-owned',
                severity: effectiveOwnedSeverity,
                message:
                  childNode.message ?? `${childLabel} must be rendered inside ${parentLabel}.`,
                ...(childNode.suggestion !== undefined ? { suggestion: childNode.suggestion } : {}),
                when: {
                  component: childNode.component,
                  ...(childNode.props ? { props: childNode.props } : {}),
                },
                assert: { kind: 'requiresAncestor', match: { component: parentNode.component } },
              }
              indexBySelector(childWhen, {
                pattern,
                rule: syntheticRule,
                severity: effectiveOwnedSeverity,
                when: childWhen,
                match: parentMatch,
                matchAncestorIdx,
              })
            }

            registerOwned(childNode)
          }
        }

        registerOwned(pattern.anatomy)
      }
    }

    for (const rule of pattern.rules) {
      const effectiveSeverity = resolveOverrideSeverity(
        overrides,
        pattern.id,
        rule.id,
        rule.severity,
      )

      if (effectiveSeverity === 'off') {
        continue
      }

      totalRules += 1
      const when = rule.when ? compileSelector(rule.when) : undefined
      const condition = compileCondition(rule.condition, registerAncestorSelector)

      if (condition?.siblings) {
        hasSiblingConditions = true
      }

      const assertion = rule.assert

      let match: CompiledSelector | undefined
      let matchAncestorIdx: number | undefined
      let stopAt: CompiledSelector | undefined
      let inProp: Set<string> | undefined
      let orderSelectors: CompiledSelector[] | undefined
      let descendIntoDs: CompiledSelector | undefined
      let allowedPropEntries: [string, PropConstraint][] | undefined
      let descendantCountCache: WeakMap<CompositionNode, number> | undefined
      let unknownSubtreeCache: WeakMap<CompositionNode, boolean> | undefined

      switch (assertion.kind) {
        case 'maxDescendants':
        case 'forbidsDescendant': {
          match = compileSelector(assertion.match)
          stopAt = assertion.stopAt ? compileSelector(assertion.stopAt) : undefined
          inProp = toInPropSet(assertion.inProp)
          descendantCountCache = new WeakMap()
          break
        }
        case 'minDescendants':
        case 'requiresDescendant': {
          match = compileSelector(assertion.match)
          stopAt = assertion.stopAt ? compileSelector(assertion.stopAt) : undefined
          inProp = toInPropSet(assertion.inProp)
          descendIntoDs = collectAnatomyAncestorsForMatch(pattern.anatomy, match)
          descendantCountCache = new WeakMap()
          unknownSubtreeCache = new WeakMap()
          break
        }
        case 'requiresChild':
        case 'forbidsChild': {
          match = compileSelector(assertion.match)
          stopAt = assertion.stopAt ? compileSelector(assertion.stopAt) : undefined
          inProp = toInPropSet(assertion.inProp)
          break
        }
        case 'requiresAncestor':
        case 'forbidsAncestor': {
          match = compileSelector(assertion.match)
          matchAncestorIdx = registerAncestorSelector(match)
          break
        }
        case 'requiresParent':
        case 'forbidsParent': {
          match = compileSelector(assertion.match)
          parentSelectors.push(match)
          break
        }
        case 'requiresSibling':
        case 'forbidsSibling': {
          match = compileSelector(assertion.match)
          hasSiblingConditions = true
          break
        }
        case 'siblingOrder': {
          orderSelectors = assertion.order.map(compileSelector)
          hasSiblingConditions = true
          break
        }
        case 'uniqueProp': {
          match = compileSelector(assertion.match)
          stopAt = assertion.stopAt ? compileSelector(assertion.stopAt) : undefined
          break
        }
        case 'forbidsComponent': {
          if (assertion.match) {
            match = compileSelector(assertion.match)
          } else if (assertion.component) {
            match = compileSelector({ component: assertion.component })
          }

          break
        }
        case 'propConstraints': {
          allowedPropEntries = Object.entries(assertion.props)
          break
        }
        case 'noRawHtml':
        case 'tokenOnlyStyles':
        case 'validTokens': {
          break
        }
      }

      const compiled: CompiledRule = {
        pattern,
        rule,
        severity: effectiveSeverity,
        ...(rule.include && rule.include.length > 0
          ? { include: rule.include.map((p) => compileGlob(p)) }
          : {}),
        ...(rule.exclude && rule.exclude.length > 0
          ? { exclude: rule.exclude.map((p) => compileGlob(p)) }
          : {}),
        when,
        condition,
        match,
        matchAncestorIdx,
        stopAt,
        ...(inProp ? { inProp } : {}),
        ...(orderSelectors ? { orderSelectors } : {}),
        descendIntoDs,
        allowedPropEntries,
        descendantCountCache,
        unknownSubtreeCache,
      }

      if (when) {
        indexBySelector(when, compiled)
      } else if (assertion.kind === 'noRawHtml') {
        const tagList = Array.isArray(assertion.tags) ? assertion.tags : Object.keys(assertion.tags)

        for (const tag of tagList) {
          addToBucket(rulesByHtmlTag, tag, compiled)
        }
      } else if (assertion.kind === 'forbidsComponent' && match) {
        indexBySelector(match, compiled)
      } else if (assertion.kind === 'siblingOrder') {
        rootSiblingOrderRules.push(compiled)
      } else if (assertion.kind === 'uniqueProp') {
        rootUniquePropRules.push(compiled)
      } else if (
        assertion.kind === 'maxDescendants' ||
        assertion.kind === 'minDescendants' ||
        assertion.kind === 'requiresChild' ||
        assertion.kind === 'forbidsChild' ||
        assertion.kind === 'requiresDescendant' ||
        assertion.kind === 'forbidsDescendant'
      ) {
        rootOnlyRules.push(compiled)
      } else if (assertion.kind === 'tokenOnlyStyles') {
        globalStyleRules.push(compiled)
      } else if (assertion.kind === 'validTokens') {
        globalCssVarRules.push(compiled)
      }
    }
  }

  return {
    totalRules,
    rulesByComponent,
    wildcardComponentRules,
    rulesByHtmlTag,
    globalDsRules,
    globalHtmlRules,
    globalStyleRules,
    globalCssVarRules,
    rootOnlyRules,
    rootSiblingOrderRules,
    rootUniquePropRules,
    anatomyByComponent,
    wildcardAnatomy,
    ancestorSelectors,
    ancestorByComponent,
    ancestorByHtmlTag,
    ancestorFallbackIndices,
    parentSelectors,
    hasSiblingConditions,
  }
}

function nodeLabel(node: CompositionNode): string {
  if (node.kind === 'ds') {
    return node.component
  }

  if (node.kind === 'html') {
    return node.tag
  }

  if (node.kind === 'branch') {
    return 'branch'
  }

  return node.name ?? 'custom'
}

function extractFileFromSourceLoc(sourceLoc: string | undefined): string | undefined {
  if (!sourceLoc) {
    return undefined
  }

  const m = /:\d+(?::\d+)?$/.exec(sourceLoc)

  return m ? sourceLoc.slice(0, m.index) : sourceLoc
}

type PlaceholderValues = {
  tag?: string
  component?: string
  prop?: string
  value?: string | number | boolean
  useInstead?: string
  count?: number
  max?: number
  min?: number
}

function interpolateTemplate(template: string, values: PlaceholderValues): string {
  if (!template.includes('{')) {
    return template
  }

  return template.replaceAll(
    /\{(tag|component|prop|value|useInstead|count|max|min)\}/g,
    (full, key: keyof PlaceholderValues) => {
      const val = values[key]

      return val !== undefined ? String(val) : full
    },
  )
}

const COMPONENT_NAME_RE = /^[A-Z][A-Za-z0-9_]*(?:\.[A-Z][A-Za-z0-9_]*)*$/

function formatUseInsteadSuggestion(useInstead: string | undefined): string | undefined {
  if (!useInstead) {
    return undefined
  }

  const formatted = COMPONENT_NAME_RE.test(useInstead) ? `<${useInstead}>` : useInstead

  return `Use ${formatted} instead.`
}

function isElementLevelAssertion(kind: PatternRule['assert']['kind']): boolean {
  return (
    kind === 'noRawHtml' ||
    kind === 'propConstraints' ||
    kind === 'tokenOnlyStyles' ||
    kind === 'validTokens' ||
    kind === 'forbidsComponent'
  )
}

function computeNodeContentHash(node: CompositionNode): string {
  if (node.kind === 'branch') {
    return ''
  }

  const parts: string[] = []

  if (node.kind !== 'custom') {
    if (node.props) {
      const keys = Object.keys(node.props).toSorted()

      for (const k of keys) {
        parts.push(`p:${k}=${JSON.stringify(node.props[k])}`)
      }
    }

    if (node.presentProps && node.presentProps.length > 0) {
      const sorted = [...node.presentProps].toSorted()

      for (const p of sorted) {
        parts.push(`dp:${p}`)
      }
    }

    if (node.hasSpreadProps) {
      parts.push('spread')
    }

    if (node.inlineStyleProperties && node.inlineStyleProperties.length > 0) {
      const sorted = [...node.inlineStyleProperties].toSorted()

      for (const s of sorted) {
        parts.push(`st:${s}`)
      }
    }
  }

  if (node.kind === 'html' && node.styleSignature) {
    parts.push(`css:${node.styleSignature}`)
  }

  if (node.textSample) {
    parts.push(`txt:${node.textSample}`)
  }

  if (parts.length === 0) {
    return ''
  }

  return sha256Hex(parts.join('|')).slice(0, 8)
}

export function computeFindingFingerprint(params: {
  patternId: string
  ruleId: string
  file?: string
  structuralPath: string
  siblingOrdinal: number
}): string {
  const payload = `${params.patternId}|${params.ruleId}|${params.file ?? ''}|${params.structuralPath}|${params.siblingOrdinal}`

  return `conf_${sha256Hex(payload).slice(0, 16)}`
}

const MAX_CALL_SITE_LOCS = 20

type ContextualFindingRef = {
  finding: ConformanceFinding
  innerChain: string[]
  innerPath: string[]
  upwardCallerDependent: boolean
  elementLevel: boolean
}

type MemoBucket = {
  firstKey: string
  firstRefs: ContextualFindingRef[]
  extra?: Map<string, ContextualFindingRef[]>
}

type MemoFrame = {
  callSiteBaseDepth: number
  pathBaseDepth: number
  refs: ContextualFindingRef[]
  countsByFinding: Map<ConformanceFinding, number>
}

export type EvaluatePatternsOptions = {
  tree: CompositionNode | CompositionNode[]
  patterns: readonly PatternSpec[]
  patternConfig?: PatternConfig
  /** Optional DS tokens enabling `validTokens` validation and token-aware `tokenOnlyStyles` suggestions/fixes. */
  tokens?: readonly DocToken[]
  suppressedFingerprints?: ReadonlySet<string>
  /**
   * True when evaluating a partial subset of project files (e.g. a single-file or subdirectory
   * check) where callers of exported components may live outside the scanned scope. In partial
   * scope, `requires_ancestor` skips exported partial roots unless an explicit boundary component
   * is crossed.
   */
  partialScope?: boolean
  /**
   * Optional set of project-relative file paths that own report metrics (`dsCoveragePct`,
   * `coverageBreakdown`, `matchedPatterns`, `unenforcedAnatomiesEncountered`, and
   * `skippedUnknownChecks`). Used in `--affected` mode so helper files pulled into the inlining
   * closure do not skew coverage or pattern telemetry for the affected files.
   */
  metricsScope?: ReadonlySet<string>
  /**
   * Optional map populated with `finding.id -> Set<callerFile>` for files whose caller context
   * (ancestor/parent/sibling context or caller-supplied slot children) can affect that finding.
   * Used by `--affected` / `--affected-files` so unchanged child components' self-contained bugs
   * are not blamed on unrelated parent edits.
   */
  callerContextFilesOut?: Map<string, Set<string>>
}

function compileNameMatcher(patterns: readonly string[]): (name: string | undefined) => boolean {
  const exact = new Set<string>()
  const dotPrefixes: string[] = []
  const suffixes: string[] = []

  for (const raw of patterns) {
    const pattern = raw.trim()

    if (!pattern) {
      continue
    }

    if (pattern.endsWith('.*') && pattern.length > 2) {
      dotPrefixes.push(pattern.slice(0, -2))
    } else if (pattern.startsWith('*') && pattern.length > 1) {
      suffixes.push(pattern.slice(1))
    } else {
      exact.add(pattern)
    }
  }

  return (name: string | undefined): boolean => {
    if (!name) {
      return false
    }

    if (exact.has(name)) {
      return true
    }

    for (let i = 0; i < dotPrefixes.length; i++) {
      const prefix = dotPrefixes[i]

      if (name === prefix || name.startsWith(`${prefix}.`)) {
        return true
      }
    }

    for (let i = 0; i < suffixes.length; i++) {
      if (name.endsWith(suffixes[i])) {
        return true
      }
    }

    return false
  }
}

const DEFAULT_NON_VISUAL_MATCHER = compileNameMatcher(DEFAULT_NON_VISUAL_COMPONENTS)

function parseLocForSort(sourceLoc?: string): { file?: string; line: number; col: number } {
  if (!sourceLoc) {
    return { line: Number.POSITIVE_INFINITY, col: Number.POSITIVE_INFINITY }
  }

  const lineColMatch = /:(\d+):(\d+)$/.exec(sourceLoc)

  if (lineColMatch) {
    return {
      file: sourceLoc.slice(0, lineColMatch.index),
      line: Number(lineColMatch[1]),
      col: Number(lineColMatch[2]),
    }
  }

  const lineMatch = /:(\d+)$/.exec(sourceLoc)

  if (lineMatch) {
    return {
      file: sourceLoc.slice(0, lineMatch.index),
      line: Number(lineMatch[1]),
      col: Number.POSITIVE_INFINITY,
    }
  }

  return { file: sourceLoc, line: Number.POSITIVE_INFINITY, col: Number.POSITIVE_INFINITY }
}

/**
 * Sorts conformance findings deterministically in ascending `(file, line, col, ruleId)` order.
 */
export function sortFindings(findings: readonly ConformanceFinding[]): ConformanceFinding[] {
  if (findings.length <= 1) {
    return [...findings]
  }

  const keyed = findings.map((finding) => {
    const loc = parseLocForSort(finding.sourceLoc)

    return {
      finding,
      file: finding.file ?? loc.file ?? '',
      line: loc.line,
      col: loc.col,
      rule: finding.patternId ? `${finding.patternId}/${finding.ruleId}` : finding.ruleId,
    }
  })

  keyed.sort((a, b) => {
    if (a.file !== b.file) {
      return compareCodepoints(a.file, b.file)
    }

    if (a.line !== b.line) {
      return a.line - b.line
    }

    if (a.col !== b.col) {
      return a.col - b.col
    }

    return compareCodepoints(a.rule, b.rule)
  })

  return keyed.map((k) => k.finding)
}

function collectSlotSuppliedCallerFiles(
  root: CompositionNode,
  callSiteStack: readonly string[],
  out: Set<string>,
): void {
  const maxHops = callSiteStack.length

  if (maxHops === 0) {
    return
  }

  let maxCallerHops = 0

  function walk(
    children: readonly CompositionNode[],
    skipDepth: number,
    inCallerSlot: boolean,
  ): void {
    for (let i = 0; i < children.length; i++) {
      const child = children[i]
      const nextDepth = skipDepth + (child.slotSkipCallSites ?? 0)
      const childInCallerSlot = inCallerSlot || nextDepth > 0

      if (nextDepth > maxCallerHops) {
        maxCallerHops = nextDepth > maxHops ? maxHops : nextDepth
      }

      if (childInCallerSlot) {
        const childFile = extractFileFromSourceLoc(child.sourceLoc)

        if (childFile) {
          out.add(childFile)
        }
      }

      if (child.kind === 'branch') {
        for (let b = 0; b < child.branches.length; b++) {
          walk(child.branches[b], nextDepth, childInCallerSlot)
        }
      } else if (child.children.length > 0) {
        const innerDepth =
          child.kind === 'custom' && child.inlined === true ? nextDepth - 1 : nextDepth
        walk(child.children, innerDepth, childInCallerSlot)
      }
    }
  }

  walk(root.children, 0, false)

  if (maxCallerHops > 0) {
    const start = Math.max(0, maxHops - maxCallerHops)

    for (let i = start; i < maxHops; i++) {
      const hopFile = extractFileFromSourceLoc(callSiteStack[i])

      if (hopFile) {
        out.add(hopFile)
      }
    }
  }
}

export function evaluatePatterns(options: EvaluatePatternsOptions): ConformanceReport {
  const {
    tree,
    patterns,
    patternConfig,
    tokens,
    suppressedFingerprints,
    partialScope = false,
    metricsScope,
    callerContextFilesOut,
  } = options
  const roots = Array.isArray(tree) ? tree : [tree]
  const tokenMatcher = tokens && tokens.length > 0 ? new TokenMatcher(tokens) : undefined

  const transparentComponents = new Set(patternConfig?.transparentComponents ?? [])
  const transparentHtmlTags = new Set(
    patternConfig?.transparentHtmlTags ?? DEFAULT_TRANSPARENT_HTML_TAGS,
  )
  const interactiveHtmlTags = new Set(
    patternConfig?.interactiveHtmlTags ?? DEFAULT_INTERACTIVE_HTML_TAGS,
  )
  const isNonVisualComponent =
    patternConfig?.nonVisualComponents && patternConfig.nonVisualComponents.length > 0
      ? compileNameMatcher([...DEFAULT_NON_VISUAL_COMPONENTS, ...patternConfig.nonVisualComponents])
      : DEFAULT_NON_VISUAL_MATCHER
  const boundarySelector =
    patternConfig?.boundaryComponents && patternConfig.boundaryComponents.length > 0
      ? compileSelector({ component: patternConfig.boundaryComponents })
      : undefined

  const semanticCache = new WeakMap<CompositionNode, CompositionNode[]>()
  const anatomyFlatCache = new WeakMap<CompositionNode, CompositionNode[]>()
  const siblingCountCache = new WeakMap<readonly CompositionNode[], Map<CompiledSelector, number>>()
  const countedNodes = new WeakSet<CompositionNode>()
  const inlinedChildrenMemo = new WeakMap<readonly CompositionNode[], MemoBucket>()
  const breakdown: CoverageBreakdown = {
    ds: 0,
    dsTransparent: 0,
    rawInteractiveHtml: 0,
    rawLayoutHtml: 0,
    custom: 0,
  }
  const skippedUnknownChecks = { unknownSubtree: 0, unknownAncestor: 0 }

  const matchedPatternCounts = new Map<string, { name: string; instances: number }>()
  const encounteredUnenforcedAnatomies = new Set<string>()
  const findings: ConformanceFinding[] = []
  const seenFingerprints = new Set<string>()
  const seenElementFindings = new Map<string, ConformanceFinding>()
  const contextualFindingsByKey = new Map<string, ConformanceFinding>()
  const elementBaselineOrdinals = new Map<string, number>()
  const contextualBaselineOrdinals = new Map<string, number>()

  const ruleIndex = compileRulesIndex(patterns, patternConfig?.overrides)
  const {
    anatomyByComponent,
    wildcardAnatomy,
    ancestorSelectors,
    ancestorByComponent,
    ancestorByHtmlTag,
    ancestorFallbackIndices,
    parentSelectors,
  } = ruleIndex
  const ancestorMatchCounts = new Int32Array(ancestorSelectors.length)

  const ancestors: CompositionNode[] = []
  const callSiteStack: string[] = []
  const frameStack: MemoFrame[] = []
  const pathSegments: string[] = []
  const pathSegmentFiles: (string | undefined)[] = []
  let unknownAncestorDepth = 0

  function isStackPartialRootTopLevel(): boolean {
    if (ancestors.length === 0) {
      return false
    }

    const top = ancestors[0]

    if (top.kind === 'branch' || top.isPartialRoot !== true) {
      return false
    }

    for (let i = 0; i < ancestors.length; i++) {
      const anc = ancestors[i]

      if (anc.kind === 'branch' || anc.children.length !== 1) {
        return false
      }

      const isSingleChildInlinedWrapper = anc.kind === 'custom' && !anc.opaque

      if (
        !isSingleChildInlinedWrapper &&
        !isTransparentNode(anc, transparentComponents, transparentHtmlTags)
      ) {
        return false
      }
    }

    return true
  }

  function isPartialRootTopLevel(node: CompositionNode): boolean {
    if (node.kind === 'branch') {
      return false
    }

    if (ancestors.length === 0) {
      return node.isPartialRoot === true
    }

    return isStackPartialRootTopLevel()
  }

  function isStackPartialRootAncestor(): boolean {
    if (ancestors.length === 0) {
      return false
    }

    const top = ancestors[0]

    if (top.kind === 'branch' || top.isPartialRoot !== true) {
      return false
    }

    if (boundarySelector) {
      for (let i = 0; i < ancestors.length; i++) {
        if (matchesCompiledSelector(ancestors[i], boundarySelector)) {
          return false
        }
      }
    }

    return true
  }

  function isPartialRootAncestor(node: CompositionNode): boolean {
    if (node.kind === 'branch') {
      return false
    }

    if (ancestors.length === 0) {
      return node.isPartialRoot === true
    }

    return isStackPartialRootAncestor()
  }

  function computeCtxKey(): string {
    let key = unknownAncestorDepth > 0 ? '1' : '0'
    key += isStackPartialRootTopLevel() ? '1' : '0'

    if (partialScope) {
      key += isStackPartialRootAncestor() ? '1' : '0'
    }

    if (ancestorMatchCounts.length > 0) {
      let bits = ''

      for (let i = 0; i < ancestorMatchCounts.length; i++) {
        bits += ancestorMatchCounts[i] > 0 ? '1' : '0'
      }

      key += `|${bits}`
    }

    if (parentSelectors.length > 0) {
      const immParent = ancestors.at(-1)
      let semParent: CompositionNode | undefined

      for (let i = ancestors.length - 1; i >= 0; i--) {
        if (!isTransparentNode(ancestors[i], transparentComponents, transparentHtmlTags)) {
          semParent = ancestors[i]
          break
        }
      }

      let pBits = ''

      for (let i = 0; i < parentSelectors.length; i++) {
        const sel = parentSelectors[i]
        pBits += immParent && matchesCompiledSelector(immParent, sel) ? '1' : '0'
        pBits += semParent && matchesCompiledSelector(semParent, sel) ? '1' : '0'
      }

      key += `|${pBits}`
    }

    return key
  }

  function attachCallSiteChain(
    finding: ConformanceFinding,
    callChain: string,
    callSiteLoc?: string,
    structuralPath?: string,
  ): void {
    const hadNoCallSites =
      !finding.callSiteLoc && (!finding.callSiteLocs || finding.callSiteLocs.length === 0)
    finding.callSiteLocs ??= finding.callSiteLoc ? [finding.callSiteLoc] : []

    const suffixNeedle = ` -> ${callChain}`

    if (
      finding.callSiteLocs.includes(callChain) ||
      finding.callSiteLocs.some((existing) => existing.endsWith(suffixNeedle))
    ) {
      return
    }

    let droppedSuffix = false

    for (let i = finding.callSiteLocs.length - 1; i >= 0; i--) {
      if (callChain.endsWith(` -> ${finding.callSiteLocs[i]}`)) {
        finding.callSiteLocs.splice(i, 1)
        droppedSuffix = true
      }
    }

    if ((droppedSuffix || hadNoCallSites) && structuralPath) {
      finding.structuralPath = structuralPath
    }

    if (finding.callSiteLocs.length < MAX_CALL_SITE_LOCS) {
      finding.callSiteLocs.push(callChain)
    }

    if (!finding.callSiteLoc) {
      finding.callSiteLoc = callSiteLoc ?? callChain
    }
  }

  function recordFrameRef(
    frame: MemoFrame,
    finding: ConformanceFinding,
    innerChain: string[],
    innerPath: string[],
    upwardCallerDependent: boolean,
    elementLevel: boolean,
  ): void {
    const count = frame.countsByFinding.get(finding) ?? 0

    if (count >= MAX_CALL_SITE_LOCS) {
      return
    }

    frame.countsByFinding.set(finding, count + 1)
    frame.refs.push({ finding, innerChain, innerPath, upwardCallerDependent, elementLevel })
  }

  function recordCallerContext(
    findingId: string,
    node: CompositionNode,
    upwardCallerDependent: boolean,
    downwardCallerDependent: boolean,
  ): void {
    if (!callerContextFilesOut || callSiteStack.length === 0) {
      return
    }

    if (!upwardCallerDependent && !downwardCallerDependent) {
      return
    }

    let set = callerContextFilesOut.get(findingId)

    if (upwardCallerDependent) {
      for (let i = 0; i < callSiteStack.length; i++) {
        const hopFile = extractFileFromSourceLoc(callSiteStack[i])

        if (hopFile) {
          if (!set) {
            set = new Set()
            callerContextFilesOut.set(findingId, set)
          }

          set.add(hopFile)
        }
      }
    }

    if (downwardCallerDependent) {
      const tmp = set ?? new Set<string>()
      collectSlotSuppliedCallerFiles(node, callSiteStack, tmp)

      if (!set && tmp.size > 0) {
        callerContextFilesOut.set(findingId, tmp)
      }
    }
  }

  function getMemoRefs(
    children: readonly CompositionNode[],
    ctxKey: string,
  ): ContextualFindingRef[] | undefined {
    const bucket = inlinedChildrenMemo.get(children)

    if (!bucket) {
      return undefined
    }

    if (bucket.firstKey === ctxKey) {
      return bucket.firstRefs
    }

    return bucket.extra?.get(ctxKey)
  }

  function setMemoRefs(
    children: readonly CompositionNode[],
    ctxKey: string,
    refs: ContextualFindingRef[],
  ): void {
    const bucket = inlinedChildrenMemo.get(children)

    if (!bucket) {
      inlinedChildrenMemo.set(children, { firstKey: ctxKey, firstRefs: refs })

      return
    }

    if (bucket.firstKey === ctxKey) {
      bucket.firstRefs = refs

      return
    }

    bucket.extra ??= new Map()
    bucket.extra.set(ctxKey, refs)
  }

  function matchesCondition(condition: CompiledCondition, node: CompositionNode): boolean {
    if (condition.ancestorIdx !== undefined) {
      if (ancestorMatchCounts[condition.ancestorIdx] === 0) {
        return false
      }
    }

    if (condition.notAncestorIdx !== undefined) {
      if (ancestorMatchCounts[condition.notAncestorIdx] > 0) {
        return false
      }
    }

    if (condition.descendants) {
      const { match, min, max, stopAt, descendantCountCache } = condition.descendants
      const limit = max !== undefined ? max + 1 : Math.max(min ?? 1, 1)
      const count = countScopedDescendantsUpTo({
        root: node,
        match,
        limit,
        stopAt,
        boundarySelector,
        memoCache: descendantCountCache,
      })

      if (min !== undefined && count < min) {
        return false
      }

      if (max !== undefined && count > max) {
        return false
      }
    }

    if (condition.siblings) {
      const { match, min, max } = condition.siblings
      // Find immediate non-transparent parent (or roots if none)
      let parentChildren: readonly CompositionNode[] = roots

      for (let i = ancestors.length - 1; i >= 0; i--) {
        const anc = ancestors[i]

        if (!isTransparentNode(anc, transparentComponents, transparentHtmlTags)) {
          parentChildren = anc.children
          break
        }
      }

      let bySelector = siblingCountCache.get(parentChildren)

      if (!bySelector) {
        bySelector = new Map()
        siblingCountCache.set(parentChildren, bySelector)
      }

      let count = bySelector.get(match)

      if (count === undefined) {
        count = countSemanticMatchesInList(
          parentChildren,
          match,
          transparentComponents,
          transparentHtmlTags,
        )
        bySelector.set(match, count)
      }

      if (min !== undefined && count < min) {
        return false
      }

      if (max !== undefined && count > max) {
        return false
      }
    }

    return true
  }

  function pushFinding(params: {
    pattern: PatternSpec
    ruleId: string
    severity: 'info' | 'warning' | 'error'
    message: string
    suggestion?: string
    fix?: FindingFix
    node: CompositionNode
    siblingOrdinal: number
    elementLevel: boolean
    upwardCallerDependent?: boolean
    downwardCallerDependent?: boolean
    placeholders?: PlaceholderValues
    styleOccurrence?: InlineStyleOccurrence
    cssVarRef?: CssVarReference
    propViolation?: {
      prop: string
      value?: string | number | boolean
      annotateMessage?: boolean
    }
  }): void {
    const {
      pattern,
      ruleId,
      severity,
      node,
      siblingOrdinal,
      elementLevel,
      upwardCallerDependent = false,
      downwardCallerDependent = false,
      placeholders = {},
      styleOccurrence,
      cssVarRef,
      propViolation,
    } = params
    const structuralPath = pathSegments.join('>')
    const sourceLoc = styleOccurrence?.sourceLoc ?? cssVarRef?.sourceLoc ?? node.sourceLoc
    const file = extractFileFromSourceLoc(sourceLoc)
    const callSiteLoc = node.callSiteLoc ?? callSiteStack.at(-1)
    const callChain =
      node.callSiteChain && node.callSiteChain.length > 0
        ? node.callSiteChain.join(' -> ')
        : callSiteStack.length > 0
          ? callSiteStack.join(' -> ')
          : node.callSiteLoc

    const subKey = styleOccurrence
      ? `${styleOccurrence.property}${styleOccurrence.value !== undefined ? `=${styleOccurrence.value}` : ''}`
      : cssVarRef
        ? `${cssVarRef.property ?? ''}=${cssVarRef.name}`
        : propViolation
          ? `prop:${propViolation.prop}`
          : undefined

    // Bug #14: Element-level assertions deduplicate by (patternId, ruleId, sourceLoc)
    let elementLocKey: string | undefined

    if (elementLevel && sourceLoc) {
      elementLocKey = subKey
        ? `${pattern.id}|${ruleId}|${sourceLoc}|${subKey}`
        : `${pattern.id}|${ruleId}|${sourceLoc}`
      const existingElement = seenElementFindings.get(elementLocKey)

      if (existingElement) {
        recordCallerContext(
          existingElement.id,
          node,
          upwardCallerDependent,
          downwardCallerDependent,
        )

        if (upwardCallerDependent) {
          const topFrame = frameStack.at(-1)

          if (topFrame) {
            recordFrameRef(
              topFrame,
              existingElement,
              callSiteStack.slice(topFrame.callSiteBaseDepth),
              pathSegments.slice(topFrame.pathBaseDepth),
              true,
              true,
            )
          }
        }

        return
      }
    }

    // Bug 5: Group contextual findings by (patternId, ruleId, sourceLoc) (+ message for anatomy)
    let contextualGroupKey: string | undefined

    if (!elementLevel && sourceLoc) {
      contextualGroupKey =
        ruleId === 'anatomy'
          ? `${pattern.id}|${ruleId}|${sourceLoc}|${params.message}`
          : `${pattern.id}|${ruleId}|${sourceLoc}`
      const existing = contextualFindingsByKey.get(contextualGroupKey)

      if (existing) {
        if (callChain) {
          attachCallSiteChain(existing, callChain, callSiteLoc, structuralPath)
        }

        recordCallerContext(existing.id, node, upwardCallerDependent, downwardCallerDependent)

        const topFrame = frameStack.at(-1)

        if (topFrame) {
          recordFrameRef(
            topFrame,
            existing,
            callSiteStack.slice(topFrame.callSiteBaseDepth),
            pathSegments.slice(topFrame.pathBaseDepth),
            upwardCallerDependent,
            false,
          )
        }

        return
      }
    }

    // Anchor structural fingerprints and contextual baseline keys to the node's own file
    // (strip caller-file prefix segments) so `finding.id` stays stable across scan scopes
    // and caller visitation order.
    let startIdx = 0

    if (file) {
      while (
        startIdx < pathSegments.length - 1 &&
        pathSegmentFiles[startIdx] !== undefined &&
        pathSegmentFiles[startIdx] !== file
      ) {
        startIdx += 1
      }
    }

    const localPath = pathSegments.slice(startIdx).join('>')
    const fingerprintRuleId =
      ruleId === 'anatomy' ? `${ruleId}|${params.message}` : subKey ? `${ruleId}|${subKey}` : ruleId

    let id = computeFindingFingerprint({
      patternId: pattern.id,
      ruleId: fingerprintRuleId,
      file,
      structuralPath: localPath,
      siblingOrdinal,
    })

    if (seenFingerprints.has(id)) {
      if (!sourceLoc) {
        return
      }

      // Distinct source locations in the same file can share a file-local path when two
      // structurally identical components are inlined; disambiguate instead of dropping.
      let collision = 1

      while (seenFingerprints.has(id)) {
        id = computeFindingFingerprint({
          patternId: pattern.id,
          ruleId: `${fingerprintRuleId}#${collision}`,
          file,
          structuralPath: localPath,
          siblingOrdinal,
        })
        collision += 1
      }
    }

    seenFingerprints.add(id)
    const dismissed = suppressedFingerprints?.has(id) ?? false
    const contentHash = computeNodeContentHash(node)

    let baselineKey: string

    if (elementLevel) {
      const label = nodeLabel(node)
      const isCssStyleNode = node.kind === 'html' && node.tag === 'style'
      const baseTagKey = contentHash ? `${label}[${contentHash}]` : label
      const tagKey = !isCssStyleNode && subKey ? `${baseTagKey}[${subKey}]` : baseTagKey
      const ordinalKey = `${pattern.id}/${ruleId}:${file ?? ''}:${tagKey}`
      const ordinal = elementBaselineOrdinals.get(ordinalKey) ?? 0
      elementBaselineOrdinals.set(ordinalKey, ordinal + 1)
      baselineKey = `${ordinalKey}#${ordinal}`
    } else {
      const basePathKey = contentHash ? `${localPath}[${contentHash}]` : localPath
      const pathKey =
        ruleId === 'anatomy'
          ? `${basePathKey}[${sha256Hex(params.message).slice(0, 8)}]`
          : basePathKey
      const ordinalKey = `${pattern.id}/${ruleId}:${file ?? ''}:${pathKey}`
      const ordinal = contextualBaselineOrdinals.get(ordinalKey) ?? 0
      contextualBaselineOrdinals.set(ordinalKey, ordinal + 1)
      baselineKey = ordinal === 0 ? ordinalKey : `${ordinalKey}#${ordinal}`
    }

    const mergedPlaceholders: PlaceholderValues = {
      ...(node.kind === 'html' ? { tag: node.tag } : {}),
      ...(node.kind === 'ds' ? { component: node.component } : {}),
      ...placeholders,
    }
    let message = interpolateTemplate(params.message, mergedPlaceholders)

    if (
      styleOccurrence &&
      !params.message.includes('{prop}') &&
      !params.message.includes('{value}')
    ) {
      const detail =
        styleOccurrence.value !== undefined
          ? `${styleOccurrence.property}: ${styleOccurrence.value}`
          : styleOccurrence.property
      message = `${message} (${detail})`
    } else if (
      propViolation?.annotateMessage &&
      !params.message.includes('{prop}') &&
      !params.message.includes('{value}')
    ) {
      const detail =
        propViolation.value !== undefined
          ? `${propViolation.prop}=${JSON.stringify(propViolation.value)}`
          : propViolation.prop
      message = `${message} (${detail})`
    }

    const suggestion =
      params.suggestion !== undefined
        ? interpolateTemplate(params.suggestion, mergedPlaceholders)
        : undefined

    const finding: ConformanceFinding = {
      id,
      baselineKey,
      patternId: pattern.id,
      patternName: pattern.name,
      ruleId,
      severity,
      message,
      ...(suggestion !== undefined ? { suggestion } : {}),
      ...(params.fix !== undefined ? { fix: params.fix } : {}),
      ...(node.kind === 'ds' ? { componentName: node.component } : {}),
      ...(styleOccurrence
        ? { styleProperty: styleOccurrence.property }
        : cssVarRef?.property !== undefined
          ? { styleProperty: cssVarRef.property }
          : {}),
      ...(styleOccurrence?.value !== undefined
        ? { styleValue: styleOccurrence.value }
        : cssVarRef
          ? { styleValue: cssVarRef.name }
          : {}),
      structuralPath,
      ...(sourceLoc !== undefined ? { sourceLoc } : {}),
      ...(!elementLevel && callSiteLoc ? { callSiteLoc } : {}),
      ...(!elementLevel && callChain ? { callSiteLocs: [callChain] } : {}),
      ...(node.kind !== 'custom' && node.kind !== 'branch' && node.selector !== undefined
        ? { selector: node.selector }
        : {}),
      ...(file !== undefined ? { file } : {}),
      ...(dismissed ? { dismissed: true } : {}),
    }

    findings.push(finding)
    recordCallerContext(finding.id, node, upwardCallerDependent, downwardCallerDependent)

    if (elementLocKey) {
      seenElementFindings.set(elementLocKey, finding)
    }

    if (contextualGroupKey) {
      contextualFindingsByKey.set(contextualGroupKey, finding)
    }

    if (!elementLevel || upwardCallerDependent) {
      const topFrame = frameStack.at(-1)

      if (topFrame) {
        recordFrameRef(
          topFrame,
          finding,
          callSiteStack.slice(topFrame.callSiteBaseDepth),
          pathSegments.slice(topFrame.pathBaseDepth),
          upwardCallerDependent,
          elementLevel,
        )
      }
    }
  }

  function isNodeInMetricsScope(node: CompositionNode): boolean {
    if (!metricsScope) {
      return true
    }

    const file = extractFileFromSourceLoc(node.sourceLoc)

    return file !== undefined && metricsScope.has(file)
  }

  function projectSemanticListFlat(list: readonly CompositionNode[]): CompositionNode[] {
    const out: CompositionNode[] = []

    function walk(items: readonly CompositionNode[]): void {
      for (let i = 0; i < items.length; i++) {
        const item = items[i]

        if (
          item.kind !== 'branch' &&
          isTransparentNode(item, transparentComponents, transparentHtmlTags)
        ) {
          walk(item.children)
        } else {
          out.push(item)
        }
      }
    }

    walk(list)

    return out
  }

  function findSemanticSiblingsContext(target: CompositionNode): {
    siblings: CompositionNode[]
    targetIndex: number
    hasDynamicSiblingContainer: boolean
  } {
    let parentChildren: readonly CompositionNode[] = roots
    let hasDynamicSiblingContainer = false

    for (let i = ancestors.length - 1; i >= 0; i--) {
      const anc = ancestors[i]

      if (anc.kind !== 'branch' && anc.hasDynamicChildren) {
        hasDynamicSiblingContainer = true
      }

      if (!isTransparentNode(anc, transparentComponents, transparentHtmlTags)) {
        parentChildren = anc.children
        break
      }
    }

    function containsTarget(items: readonly CompositionNode[]): boolean {
      for (let i = 0; i < items.length; i++) {
        const item = items[i]

        if (item === target) {
          return true
        }

        if (item.kind === 'branch') {
          if (item.branches.some((b) => containsTarget(b))) {
            return true
          }
        } else if (isTransparentNode(item, transparentComponents, transparentHtmlTags)) {
          if (containsTarget(item.children)) {
            return true
          }
        }
      }

      return false
    }

    const siblings: CompositionNode[] = []

    function expand(items: readonly CompositionNode[]): void {
      for (let i = 0; i < items.length; i++) {
        const item = items[i]

        if (item === target) {
          siblings.push(item)
          continue
        }

        if (item.kind === 'branch') {
          let expandedBranch = false

          for (const branch of item.branches) {
            if (containsTarget(branch)) {
              expand(branch)
              expandedBranch = true
              break
            }
          }

          if (!expandedBranch) {
            siblings.push(item)
          }
        } else if (isTransparentNode(item, transparentComponents, transparentHtmlTags)) {
          if (item.hasDynamicChildren) {
            hasDynamicSiblingContainer = true
          }

          expand(item.children)
        } else {
          siblings.push(item)
        }
      }
    }

    expand(parentChildren)

    return {
      siblings,
      targetIndex: siblings.indexOf(target),
      hasDynamicSiblingContainer,
    }
  }

  function matchesSiblingEntry(
    entry: CompositionNode,
    match: CompiledSelector,
    edge?: 'first' | 'last',
  ): boolean {
    if (entry.kind !== 'branch') {
      return matchesCompiledSelector(entry, match)
    }

    for (const branch of entry.branches) {
      const flat = projectSemanticListFlat(branch)

      if (flat.length === 0) {
        continue
      }

      if (edge === 'first') {
        if (matchesSiblingEntry(flat[0], match, 'first')) {
          return true
        }
      } else if (edge === 'last') {
        if (matchesSiblingEntry(flat.at(-1)!, match, 'last')) {
          return true
        }
      } else if (flat.some((item) => matchesSiblingEntry(item, match))) {
        return true
      }
    }

    return false
  }

  function checkSiblingOrderList(
    list: readonly CompositionNode[],
    compiled: CompiledRule,
    reportNode: CompositionNode | undefined,
    siblingOrdinal: number,
    upwardCallerDependent: boolean,
    downwardCallerDependent: boolean,
  ): void {
    const order = compiled.orderSelectors!
    const projected = flattenListForAnatomy(
      list,
      'semantic',
      transparentComponents,
      transparentHtmlTags,
    )
    let maxSeenIdx = -1

    for (let i = 0; i < projected.length; i++) {
      const child = projected[i]
      let matchedOrderIdx = -1

      for (let o = 0; o < order.length; o++) {
        if (matchesCompiledSelector(child, order[o])) {
          matchedOrderIdx = o
          break
        }
      }

      if (matchedOrderIdx === -1) {
        continue
      }

      if (matchedOrderIdx < maxSeenIdx) {
        pushFinding({
          pattern: compiled.pattern,
          ruleId: compiled.rule.id,
          severity: compiled.severity,
          message: compiled.rule.message,
          suggestion: compiled.rule.suggestion,
          node: reportNode ?? child,
          siblingOrdinal,
          elementLevel: false,
          upwardCallerDependent,
          downwardCallerDependent,
        })

        return
      }

      maxSeenIdx = matchedOrderIdx
    }
  }

  function checkUniquePropInList(
    startNodes: readonly CompositionNode[],
    compiled: CompiledRule,
    propName: string,
    siblingOrdinal: number,
    upwardCallerDependent: boolean,
    downwardCallerDependent: boolean,
  ): void {
    const match = compiled.match!
    const stopAt = compiled.stopAt
    const whenSelector = compiled.when
    const includeNestedScopes =
      compiled.rule.assert.kind === 'uniqueProp' ? compiled.rule.assert.includeNestedScopes : false
    const hasStop = stopAt !== undefined || boundarySelector !== undefined

    function walk(
      nodes: readonly CompositionNode[],
      seen: Map<string | number | boolean, CompositionNode>,
    ): void {
      for (let i = 0; i < nodes.length; i++) {
        const child = nodes[i]

        if (child.kind === 'branch') {
          for (const branch of child.branches) {
            walk(branch, new Map(seen))
          }

          continue
        }

        if (hasStop && isStopped(child, stopAt, boundarySelector)) {
          continue
        }

        const isNestedScope =
          !includeNestedScopes &&
          whenSelector !== undefined &&
          matchesCompiledSelector(child, whenSelector)

        if (matchesCompiledSelector(child, match) && child.kind !== 'custom') {
          const val = child.props?.[propName]

          if (val !== undefined) {
            if (seen.has(val)) {
              pushFinding({
                pattern: compiled.pattern,
                ruleId: compiled.rule.id,
                severity: compiled.severity,
                message: compiled.rule.message,
                suggestion: compiled.rule.suggestion,
                node: child,
                siblingOrdinal,
                elementLevel: false,
                upwardCallerDependent,
                downwardCallerDependent,
                placeholders: { prop: propName, value: val },
                propViolation: { prop: propName, value: val, annotateMessage: false },
              })
            } else {
              seen.set(val, child)
            }
          }
        }

        if (!isNestedScope && child.children.length > 0) {
          walk(child.children, seen)
        }
      }
    }

    walk(startNodes, new Map())
  }

  function evaluateRuleOnNode(
    compiled: CompiledRule,
    node: CompositionNode,
    siblingOrdinal: number,
  ): void {
    if (compiled.include || compiled.exclude) {
      const file = extractFileFromSourceLoc(node.sourceLoc)

      if (compiled.include && (!file || !matchesGlobList(file, compiled.include))) {
        return
      }

      if (compiled.exclude && file && matchesGlobList(file, compiled.exclude)) {
        return
      }
    }

    const { pattern, rule, severity, when, condition } = compiled

    if (when && !matchesCompiledSelector(node, when)) {
      return
    }

    if (condition && !matchesCondition(condition, node)) {
      return
    }

    const assertion = rule.assert
    const elementLevel = isElementLevelAssertion(assertion.kind)
    const upwardCallerDependent =
      assertion.kind === 'requiresAncestor' ||
      assertion.kind === 'requiresParent' ||
      assertion.kind === 'forbidsAncestor' ||
      assertion.kind === 'forbidsParent' ||
      assertion.kind === 'requiresSibling' ||
      assertion.kind === 'forbidsSibling' ||
      rule.condition?.ancestor !== undefined ||
      rule.condition?.notAncestor !== undefined ||
      rule.condition?.siblings !== undefined
    const downwardCallerDependent =
      assertion.kind === 'maxDescendants' ||
      assertion.kind === 'minDescendants' ||
      assertion.kind === 'requiresChild' ||
      assertion.kind === 'forbidsChild' ||
      assertion.kind === 'requiresDescendant' ||
      assertion.kind === 'forbidsDescendant' ||
      assertion.kind === 'siblingOrder' ||
      assertion.kind === 'uniqueProp' ||
      rule.condition?.descendants !== undefined

    const includeRoot = when === undefined

    switch (assertion.kind) {
      case 'maxDescendants': {
        const count = countScopedDescendantsUpTo({
          root: node,
          match: compiled.match!,
          limit: assertion.max + 1,
          whenSelector: when,
          stopAt: compiled.stopAt,
          boundarySelector,
          includeNestedScopes: assertion.includeNestedScopes,
          includeRoot,
          inProp: compiled.inProp,
          memoCache: compiled.inProp ? undefined : compiled.descendantCountCache,
        })

        if (count > assertion.max) {
          pushFinding({
            pattern,
            ruleId: rule.id,
            severity,
            message: rule.message,
            suggestion: rule.suggestion,
            node,
            siblingOrdinal,
            elementLevel,
            upwardCallerDependent,
            downwardCallerDependent,
            placeholders: { count, max: assertion.max },
          })
        }

        break
      }
      case 'minDescendants': {
        const count = countScopedDescendantsUpTo({
          root: node,
          match: compiled.match!,
          limit: assertion.min,
          whenSelector: when,
          stopAt: compiled.stopAt,
          boundarySelector,
          includeNestedScopes: assertion.includeNestedScopes,
          includeRoot,
          inProp: compiled.inProp,
          memoCache: compiled.inProp ? undefined : compiled.descendantCountCache,
        })

        if (count < assertion.min) {
          if (
            hasUnknownSubtree({
              root: node,
              depth: 'descendant',
              whenSelector: when,
              stopAt: compiled.stopAt,
              boundarySelector,
              includeNestedScopes: assertion.includeNestedScopes,
              inProp: compiled.inProp,
              transparentComponents,
              transparentHtmlTags,
              descendIntoDs: compiled.descendIntoDs,
              memoCache: compiled.inProp ? undefined : compiled.unknownSubtreeCache,
            })
          ) {
            if (isNodeInMetricsScope(node)) {
              skippedUnknownChecks.unknownSubtree += 1
            }
          } else {
            pushFinding({
              pattern,
              ruleId: rule.id,
              severity,
              message: rule.message,
              suggestion: rule.suggestion,
              node,
              siblingOrdinal,
              elementLevel,
              upwardCallerDependent,
              downwardCallerDependent,
              placeholders: { count, min: assertion.min },
            })
          }
        }

        break
      }
      case 'requiresChild': {
        const depth = assertion.depth ?? 'semantic'
        const ok = hasRequiredChild({
          root: node,
          match: compiled.match!,
          depth,
          stopAt: compiled.stopAt,
          boundarySelector,
          inProp: compiled.inProp,
          transparentComponents,
          transparentHtmlTags,
          semanticCache,
        })

        if (!ok) {
          if (
            hasUnknownSubtree({
              root: node,
              depth,
              whenSelector: when,
              stopAt: compiled.stopAt,
              boundarySelector,
              includeNestedScopes: false,
              inProp: compiled.inProp,
              transparentComponents,
              transparentHtmlTags,
            })
          ) {
            if (isNodeInMetricsScope(node)) {
              skippedUnknownChecks.unknownSubtree += 1
            }
          } else {
            pushFinding({
              pattern,
              ruleId: rule.id,
              severity,
              message: rule.message,
              suggestion: rule.suggestion,
              node,
              siblingOrdinal,
              elementLevel,
              upwardCallerDependent,
              downwardCallerDependent,
            })
          }
        }

        break
      }
      case 'forbidsChild': {
        const depth = assertion.depth ?? 'semantic'
        const found = hasRequiredChild({
          root: node,
          match: compiled.match!,
          depth,
          stopAt: compiled.stopAt,
          boundarySelector,
          inProp: compiled.inProp,
          transparentComponents,
          transparentHtmlTags,
          semanticCache,
        })

        if (found) {
          pushFinding({
            pattern,
            ruleId: rule.id,
            severity,
            message: rule.message,
            suggestion: rule.suggestion,
            node,
            siblingOrdinal,
            elementLevel,
            upwardCallerDependent,
            downwardCallerDependent,
          })
        }

        break
      }
      case 'requiresDescendant': {
        const count = countScopedDescendantsUpTo({
          root: node,
          match: compiled.match!,
          limit: 1,
          whenSelector: when,
          stopAt: compiled.stopAt,
          boundarySelector,
          includeNestedScopes: assertion.includeNestedScopes,
          includeRoot,
          inProp: compiled.inProp,
          memoCache: compiled.inProp ? undefined : compiled.descendantCountCache,
        })

        if (count === 0) {
          if (
            hasUnknownSubtree({
              root: node,
              depth: 'descendant',
              whenSelector: when,
              stopAt: compiled.stopAt,
              boundarySelector,
              includeNestedScopes: assertion.includeNestedScopes,
              inProp: compiled.inProp,
              transparentComponents,
              transparentHtmlTags,
              descendIntoDs: compiled.descendIntoDs,
              memoCache: compiled.inProp ? undefined : compiled.unknownSubtreeCache,
            })
          ) {
            if (isNodeInMetricsScope(node)) {
              skippedUnknownChecks.unknownSubtree += 1
            }
          } else {
            pushFinding({
              pattern,
              ruleId: rule.id,
              severity,
              message: rule.message,
              suggestion: rule.suggestion,
              node,
              siblingOrdinal,
              elementLevel,
              upwardCallerDependent,
              downwardCallerDependent,
            })
          }
        }

        break
      }
      case 'forbidsDescendant': {
        const count = countScopedDescendantsUpTo({
          root: node,
          match: compiled.match!,
          limit: 1,
          whenSelector: when,
          stopAt: compiled.stopAt,
          boundarySelector,
          includeNestedScopes: assertion.includeNestedScopes,
          includeRoot,
          inProp: compiled.inProp,
          memoCache: compiled.inProp ? undefined : compiled.descendantCountCache,
        })

        if (count > 0) {
          pushFinding({
            pattern,
            ruleId: rule.id,
            severity,
            message: rule.message,
            suggestion: rule.suggestion,
            node,
            siblingOrdinal,
            elementLevel,
            upwardCallerDependent,
            downwardCallerDependent,
          })
        }

        break
      }
      case 'requiresAncestor': {
        if (!when) {
          break
        }

        const hasAncestor =
          compiled.matchAncestorIdx !== undefined &&
          ancestorMatchCounts[compiled.matchAncestorIdx] > 0

        if (!hasAncestor) {
          if (
            unknownAncestorDepth > 0 ||
            (partialScope ? isPartialRootAncestor(node) : isPartialRootTopLevel(node))
          ) {
            if (isNodeInMetricsScope(node)) {
              skippedUnknownChecks.unknownAncestor += 1
            }
          } else {
            pushFinding({
              pattern,
              ruleId: rule.id,
              severity,
              message: rule.message,
              suggestion: rule.suggestion,
              node,
              siblingOrdinal,
              elementLevel,
              upwardCallerDependent,
              downwardCallerDependent,
            })
          }
        }

        break
      }
      case 'forbidsAncestor': {
        if (!when) {
          break
        }

        const hasAncestor =
          compiled.matchAncestorIdx !== undefined &&
          ancestorMatchCounts[compiled.matchAncestorIdx] > 0

        if (hasAncestor) {
          pushFinding({
            pattern,
            ruleId: rule.id,
            severity,
            message: rule.message,
            suggestion: rule.suggestion,
            node,
            siblingOrdinal,
            elementLevel,
            upwardCallerDependent,
            downwardCallerDependent,
          })
        }

        break
      }
      case 'requiresParent': {
        if (!when) {
          break
        }

        const depth = assertion.depth ?? 'semantic'
        let parentNode: CompositionNode | undefined

        if (depth === 'immediate') {
          parentNode = ancestors.at(-1)
        } else {
          for (let i = ancestors.length - 1; i >= 0; i--) {
            if (!isTransparentNode(ancestors[i], transparentComponents, transparentHtmlTags)) {
              parentNode = ancestors[i]
              break
            }
          }
        }

        const ok = parentNode !== undefined && matchesCompiledSelector(parentNode, compiled.match!)

        if (!ok) {
          if (unknownAncestorDepth > 0 || isPartialRootTopLevel(node)) {
            if (isNodeInMetricsScope(node)) {
              skippedUnknownChecks.unknownAncestor += 1
            }
          } else {
            pushFinding({
              pattern,
              ruleId: rule.id,
              severity,
              message: rule.message,
              suggestion: rule.suggestion,
              node,
              siblingOrdinal,
              elementLevel,
              upwardCallerDependent,
              downwardCallerDependent,
            })
          }
        }

        break
      }
      case 'forbidsParent': {
        if (!when) {
          break
        }

        const depth = assertion.depth ?? 'semantic'
        let parentNode: CompositionNode | undefined

        if (depth === 'immediate') {
          parentNode = ancestors.at(-1)
        } else {
          for (let i = ancestors.length - 1; i >= 0; i--) {
            if (!isTransparentNode(ancestors[i], transparentComponents, transparentHtmlTags)) {
              parentNode = ancestors[i]
              break
            }
          }
        }

        if (parentNode !== undefined && matchesCompiledSelector(parentNode, compiled.match!)) {
          pushFinding({
            pattern,
            ruleId: rule.id,
            severity,
            message: rule.message,
            suggestion: rule.suggestion,
            node,
            siblingOrdinal,
            elementLevel,
            upwardCallerDependent,
            downwardCallerDependent,
          })
        }

        break
      }
      case 'requiresSibling':
      case 'forbidsSibling': {
        if (!when) {
          break
        }

        const { siblings, targetIndex, hasDynamicSiblingContainer } =
          findSemanticSiblingsContext(node)

        if (targetIndex === -1) {
          break
        }

        let foundMatch = false

        if (assertion.adjacent) {
          const prev = targetIndex > 0 ? siblings[targetIndex - 1] : undefined
          const next = targetIndex + 1 < siblings.length ? siblings[targetIndex + 1] : undefined
          foundMatch = Boolean(
            (prev && matchesSiblingEntry(prev, compiled.match!, 'last')) ||
            (next && matchesSiblingEntry(next, compiled.match!, 'first')),
          )
        } else {
          for (let i = 0; i < siblings.length; i++) {
            if (i === targetIndex) {
              continue
            }

            if (matchesSiblingEntry(siblings[i], compiled.match!)) {
              foundMatch = true
              break
            }
          }
        }

        if (assertion.kind === 'requiresSibling' && !foundMatch) {
          if (
            hasDynamicSiblingContainer ||
            unknownAncestorDepth > 0 ||
            isPartialRootTopLevel(node)
          ) {
            if (isNodeInMetricsScope(node)) {
              skippedUnknownChecks.unknownAncestor += 1
            }
          } else {
            pushFinding({
              pattern,
              ruleId: rule.id,
              severity,
              message: rule.message,
              suggestion: rule.suggestion,
              node,
              siblingOrdinal,
              elementLevel,
              upwardCallerDependent,
              downwardCallerDependent,
            })
          }
        } else if (assertion.kind === 'forbidsSibling' && foundMatch) {
          pushFinding({
            pattern,
            ruleId: rule.id,
            severity,
            message: rule.message,
            suggestion: rule.suggestion,
            node,
            siblingOrdinal,
            elementLevel,
            upwardCallerDependent,
            downwardCallerDependent,
          })
        }

        break
      }
      case 'siblingOrder': {
        checkSiblingOrderList(
          node.children,
          compiled,
          node,
          siblingOrdinal,
          upwardCallerDependent,
          downwardCallerDependent,
        )
        break
      }
      case 'uniqueProp': {
        checkUniquePropInList(
          node.children,
          compiled,
          assertion.prop,
          siblingOrdinal,
          upwardCallerDependent,
          downwardCallerDependent,
        )
        break
      }
      case 'forbidsComponent': {
        const matched = compiled.match
          ? matchesCompiledSelector(node, compiled.match)
          : Boolean(when)

        if (matched) {
          const defaultSuggestion =
            rule.suggestion === undefined
              ? formatUseInsteadSuggestion(assertion.useInstead)
              : rule.suggestion
          const fix: FindingFix | undefined =
            assertion.useInstead && COMPONENT_NAME_RE.test(assertion.useInstead)
              ? {
                  kind: 'replaceComponent',
                  replacement: assertion.useInstead,
                  description: `Replace ${nodeLabel(node)} with ${assertion.useInstead}`,
                }
              : undefined

          pushFinding({
            pattern,
            ruleId: rule.id,
            severity,
            message: rule.message,
            suggestion: defaultSuggestion,
            ...(fix ? { fix } : {}),
            node,
            siblingOrdinal,
            elementLevel,
            upwardCallerDependent,
            downwardCallerDependent,
            placeholders: { useInstead: assertion.useInstead },
          })
        }

        break
      }
      case 'propConstraints': {
        if (
          !when ||
          node.kind === 'custom' ||
          node.kind === 'branch' ||
          !compiled.allowedPropEntries
        ) {
          break
        }

        const nodeProps = node.props
        const present = node.presentProps
        const multiProp = compiled.allowedPropEntries.length > 1

        for (let i = 0; i < compiled.allowedPropEntries.length; i++) {
          const [propName, constraint] = compiled.allowedPropEntries[i]
          const val = nodeProps ? nodeProps[propName] : undefined
          const isDynamic = present?.includes(propName) ?? false
          let violated = false

          if ('required' in constraint) {
            const isEmptyString = typeof val === 'string' && val.trim() === ''

            if (isEmptyString || (val === undefined && !isDynamic && !node.hasSpreadProps)) {
              violated = true
            }
          } else if ('present' in constraint) {
            if (val === undefined && !isDynamic && !node.hasSpreadProps) {
              violated = true
            }
          } else if ('absent' in constraint) {
            if (val !== undefined || isDynamic) {
              violated = true
            }
          } else if (val !== undefined) {
            if (!matchesPropConstraint(val, false, constraint)) {
              violated = true
            }
          }

          if (violated) {
            pushFinding({
              pattern,
              ruleId: rule.id,
              severity,
              message: rule.message,
              suggestion: rule.suggestion,
              node,
              siblingOrdinal,
              elementLevel,
              upwardCallerDependent,
              downwardCallerDependent,
              placeholders: { prop: propName, value: val },
              propViolation: { prop: propName, value: val, annotateMessage: multiProp },
            })
          }
        }

        break
      }
      case 'noRawHtml': {
        if (node.kind === 'html') {
          const isMatch = Array.isArray(assertion.tags)
            ? assertion.tags.includes(node.tag)
            : Object.hasOwn(assertion.tags, node.tag)

          if (isMatch) {
            const mappedReplacement = Array.isArray(assertion.tags)
              ? assertion.useInstead
              : (assertion.tags[node.tag] ?? assertion.useInstead)
            const defaultSuggestion =
              rule.suggestion === undefined
                ? formatUseInsteadSuggestion(mappedReplacement)
                : rule.suggestion
            const fix: FindingFix | undefined =
              mappedReplacement && COMPONENT_NAME_RE.test(mappedReplacement)
                ? {
                    kind: 'replaceTag',
                    replacement: mappedReplacement,
                    description: `Replace <${node.tag}> with <${mappedReplacement}>`,
                  }
                : undefined

            pushFinding({
              pattern,
              ruleId: rule.id,
              severity,
              message: rule.message,
              suggestion: defaultSuggestion,
              ...(fix ? { fix } : {}),
              node,
              siblingOrdinal,
              elementLevel,
              upwardCallerDependent,
              downwardCallerDependent,
              placeholders: { tag: node.tag, useInstead: mappedReplacement },
            })
          }
        }

        break
      }
      case 'tokenOnlyStyles': {
        if (node.kind !== 'custom' && node.kind !== 'branch') {
          if (node.inlineStyleOccurrences?.length) {
            for (let i = 0; i < node.inlineStyleOccurrences.length; i++) {
              const occ = node.inlineStyleOccurrences[i]

              if (assertion.properties.includes(occ.category)) {
                const occFile = extractFileFromSourceLoc(occ.sourceLoc ?? node.sourceLoc)
                const styleContext = occFile?.endsWith('.css') ? 'css' : 'js'
                const tokenMatch = tokenMatcher?.matchStyleValue(
                  occ.category,
                  occ.value,
                  styleContext,
                )

                let suggestion = rule.suggestion
                let fix: FindingFix | undefined

                if (tokenMatch) {
                  const tokenHint = tokenMatch.exact
                    ? `Use ${tokenMatch.syntax} (${tokenMatch.token.path}) instead of ${occ.value}.`
                    : `Nearest token: ${tokenMatch.syntax} (${tokenMatch.token.path}, ${tokenMatch.token.values.default}).`
                  suggestion = suggestion ? `${tokenHint} ${suggestion}` : tokenHint

                  if (tokenMatch.exact) {
                    fix = {
                      kind: 'replaceValue',
                      replacement: tokenMatch.syntax,
                      description: `Replace ${occ.value} with ${tokenMatch.syntax} (${tokenMatch.token.path})`,
                    }
                  }
                }

                pushFinding({
                  pattern,
                  ruleId: rule.id,
                  severity,
                  message: rule.message,
                  suggestion,
                  ...(fix ? { fix } : {}),
                  node,
                  siblingOrdinal,
                  elementLevel,
                  upwardCallerDependent,
                  downwardCallerDependent,
                  placeholders: {
                    prop: occ.property,
                    ...(occ.value !== undefined ? { value: occ.value } : {}),
                  },
                  styleOccurrence: occ,
                })
              }
            }
          } else if (node.inlineStyleProperties?.length) {
            for (let i = 0; i < node.inlineStyleProperties.length; i++) {
              if (assertion.properties.includes(node.inlineStyleProperties[i])) {
                pushFinding({
                  pattern,
                  ruleId: rule.id,
                  severity,
                  message: rule.message,
                  suggestion: rule.suggestion,
                  node,
                  siblingOrdinal,
                  elementLevel,
                  upwardCallerDependent,
                  downwardCallerDependent,
                })
                break
              }
            }
          }
        }

        break
      }
      case 'validTokens': {
        if (
          !tokenMatcher ||
          node.kind === 'custom' ||
          node.kind === 'branch' ||
          !node.cssVarReferences?.length
        ) {
          break
        }

        for (let i = 0; i < node.cssVarReferences.length; i++) {
          const ref = node.cssVarReferences[i]
          const refFile = extractFileFromSourceLoc(ref.sourceLoc ?? node.sourceLoc)
          const styleContext = refFile?.endsWith('.css') ? 'css' : 'js'
          const result = tokenMatcher.checkCssVar(ref.name, {
            prefixes: assertion.prefixes,
            checkDeprecated: assertion.checkDeprecated,
            context: styleContext,
          })

          if (result.status === 'unknown') {
            const didYouMean =
              result.suggestions.length > 0
                ? ` Did you mean ${result.suggestions.map((s) => `"${s}"`).join(', ')}?`
                : ''
            const message = `Unknown design system token "${ref.name}".${didYouMean}`
            const suggestion =
              result.suggestions.length > 0
                ? `Replace with ${result.suggestions[0]}.`
                : rule.suggestion
            const fix: FindingFix | undefined =
              result.suggestions.length === 1
                ? {
                    kind: 'replaceValue',
                    replacement: result.suggestions[0],
                    description: `Replace unknown token ${ref.name} with ${result.suggestions[0]}`,
                  }
                : undefined

            pushFinding({
              pattern,
              ruleId: rule.id,
              severity,
              message,
              suggestion,
              ...(fix ? { fix } : {}),
              node,
              siblingOrdinal,
              elementLevel,
              upwardCallerDependent,
              downwardCallerDependent,
              placeholders: {
                ...(ref.property !== undefined ? { prop: ref.property } : {}),
                value: ref.name,
              },
              cssVarRef: ref,
            })
          } else if (result.status === 'deprecated') {
            const reasonSuffix = result.reason ? `: ${result.reason}` : '.'
            const message = `Deprecated design system token "${ref.name}" (${result.token.path})${reasonSuffix}`
            const suggestion = result.replacement
              ? `Use ${result.replacement.syntax} (${result.replacement.token.path}) instead.`
              : rule.suggestion
            const fix: FindingFix | undefined = result.replacement
              ? {
                  kind: 'replaceValue',
                  replacement: result.replacement.token.cssVar,
                  description: `Replace deprecated token ${ref.name} with ${result.replacement.token.cssVar} (${result.replacement.token.path})`,
                }
              : undefined

            pushFinding({
              pattern,
              ruleId: rule.id,
              severity,
              message,
              suggestion,
              ...(fix ? { fix } : {}),
              node,
              siblingOrdinal,
              elementLevel,
              upwardCallerDependent,
              downwardCallerDependent,
              placeholders: {
                ...(ref.property !== undefined ? { prop: ref.property } : {}),
                value: ref.name,
              },
              cssVarRef: ref,
            })
          }
        }

        break
      }
    }
  }

  function checkAnatomyOnNode(
    node: CompositionNode,
    siblingOrdinal: number,
    entries: readonly { pattern: PatternSpec; compiled: CompiledAnatomyNode }[],
    isFirstVisit: boolean,
    inMetricsScope: boolean,
  ): void {
    for (let i = 0; i < entries.length; i++) {
      const { pattern, compiled } = entries[i]

      if (!matchesCompiledSelector(node, compiled.selector)) {
        continue
      }

      if (compiled.when && !matchesCondition(compiled.when, node)) {
        continue
      }

      if (!compiled.enforceSeverity) {
        if (inMetricsScope) {
          encounteredUnenforcedAnatomies.add(pattern.id)
        }

        if (
          matchesCompiledAnatomy(
            node,
            compiled,
            transparentComponents,
            transparentHtmlTags,
            semanticCache,
            anatomyFlatCache,
          ) &&
          isFirstVisit &&
          inMetricsScope
        ) {
          const current = matchedPatternCounts.get(pattern.id)

          if (current) {
            current.instances += 1
          } else {
            matchedPatternCounts.set(pattern.id, { name: pattern.name, instances: 1 })
          }
        }

        continue
      }

      const { violations, skippedMissing } = collectAnatomyViolations({
        node,
        anatomy: compiled,
        boundarySelector,
        transparentComponents,
        transparentHtmlTags,
        semanticCache,
        anatomyFlatCache,
      })

      if (violations.length === 0 && skippedMissing === 0) {
        if (isFirstVisit && inMetricsScope) {
          const current = matchedPatternCounts.get(pattern.id)

          if (current) {
            current.instances += 1
          } else {
            matchedPatternCounts.set(pattern.id, { name: pattern.name, instances: 1 })
          }
        }
      } else {
        if (inMetricsScope) {
          skippedUnknownChecks.unknownSubtree += skippedMissing
        }

        for (const violation of violations) {
          pushFinding({
            pattern,
            ruleId: 'anatomy',
            severity: compiled.enforceSeverity,
            message: violation.message,
            ...(violation.suggestion !== undefined ? { suggestion: violation.suggestion } : {}),
            node,
            siblingOrdinal,
            elementLevel: false,
            downwardCallerDependent: true,
          })
        }
      }
    }
  }

  function visit(node: CompositionNode, siblingOrdinal: number): void {
    const enteredUnknownAncestor = node.unknownAncestor === true

    if (enteredUnknownAncestor) {
      unknownAncestorDepth += 1
    }

    const skipCount = node.slotSkipCallSites
      ? Math.min(node.slotSkipCallSites, callSiteStack.length)
      : 0
    const skippedCallSites =
      skipCount > 0 ? callSiteStack.splice(callSiteStack.length - skipCount, skipCount) : undefined

    // Transparently traverse mutually exclusive branches without polluting coverage or ancestors
    if (node.kind === 'branch') {
      const branchFile = extractFileFromSourceLoc(node.sourceLoc) ?? pathSegmentFiles.at(-1)

      for (let bIdx = 0; bIdx < node.branches.length; bIdx++) {
        const branch = node.branches[bIdx]
        pathSegments.push(`branch[${siblingOrdinal}:${bIdx}]`)
        pathSegmentFiles.push(branchFile)
        const branchOrdinals = new Map<string, number>()

        for (let i = 0; i < branch.length; i++) {
          const child = branch[i]
          const label = nodeLabel(child)
          const ordinal = branchOrdinals.get(label) ?? 0
          branchOrdinals.set(label, ordinal + 1)
          visit(child, ordinal)
        }

        pathSegments.pop()
        pathSegmentFiles.pop()
      }

      if (skippedCallSites) {
        callSiteStack.push(...skippedCallSites)
      }

      if (enteredUnknownAncestor) {
        unknownAncestorDepth -= 1
      }

      return
    }

    const isFirstVisit = !countedNodes.has(node)
    const nodeFile = extractFileFromSourceLoc(node.sourceLoc)
    const inMetricsScope = !metricsScope || (nodeFile !== undefined && metricsScope.has(nodeFile))

    if (isFirstVisit) {
      countedNodes.add(node)

      // 1. Coverage breakdown accounting (deduplicated per unique DAG node)
      if (inMetricsScope) {
        if (node.kind === 'ds') {
          if (isTransparentNode(node, transparentComponents, transparentHtmlTags)) {
            breakdown.dsTransparent += 1
          } else {
            breakdown.ds += 1
          }
        } else if (node.kind === 'html') {
          if (interactiveHtmlTags.has(node.tag)) {
            breakdown.rawInteractiveHtml += 1
          } else {
            breakdown.rawLayoutHtml += 1
          }
        } else if (isNonVisualComponent(node.name)) {
          breakdown.nonVisual = (breakdown.nonVisual ?? 0) + 1
        } else {
          breakdown.custom += 1
        }
      }
    }

    pathSegments.push(`${nodeLabel(node)}[${siblingOrdinal}]`)
    pathSegmentFiles.push(nodeFile)

    // 2. Anatomy matching telemetry + opt-in enforcement (O(1) component lookup)
    if (node.kind === 'ds') {
      const exactAnatomies = anatomyByComponent.get(node.component)

      if (exactAnatomies) {
        checkAnatomyOnNode(node, siblingOrdinal, exactAnatomies, isFirstVisit, inMetricsScope)
      }

      if (wildcardAnatomy.length > 0) {
        checkAnatomyOnNode(node, siblingOrdinal, wildcardAnatomy, isFirstVisit, inMetricsScope)
      }
    }

    // 3. Indexed rule evaluation (only runs rules that can match this node!)
    if (ancestors.length === 0 && ruleIndex.rootOnlyRules.length > 0) {
      for (let i = 0; i < ruleIndex.rootOnlyRules.length; i++) {
        evaluateRuleOnNode(ruleIndex.rootOnlyRules[i], node, siblingOrdinal)
      }
    }

    if (node.kind === 'ds') {
      const exactRules = ruleIndex.rulesByComponent.get(node.component)

      if (exactRules) {
        for (let i = 0; i < exactRules.length; i++) {
          evaluateRuleOnNode(exactRules[i], node, siblingOrdinal)
        }
      }

      for (let i = 0; i < ruleIndex.wildcardComponentRules.length; i++) {
        evaluateRuleOnNode(ruleIndex.wildcardComponentRules[i], node, siblingOrdinal)
      }

      for (let i = 0; i < ruleIndex.globalDsRules.length; i++) {
        evaluateRuleOnNode(ruleIndex.globalDsRules[i], node, siblingOrdinal)
      }

      if (
        ruleIndex.globalStyleRules.length > 0 &&
        (node.inlineStyleOccurrences?.length || node.inlineStyleProperties?.length)
      ) {
        for (let i = 0; i < ruleIndex.globalStyleRules.length; i++) {
          evaluateRuleOnNode(ruleIndex.globalStyleRules[i], node, siblingOrdinal)
        }
      }

      if (ruleIndex.globalCssVarRules.length > 0 && node.cssVarReferences?.length) {
        for (let i = 0; i < ruleIndex.globalCssVarRules.length; i++) {
          evaluateRuleOnNode(ruleIndex.globalCssVarRules[i], node, siblingOrdinal)
        }
      }
    } else if (node.kind === 'html') {
      const tagRules = ruleIndex.rulesByHtmlTag.get(node.tag)

      if (tagRules) {
        for (let i = 0; i < tagRules.length; i++) {
          evaluateRuleOnNode(tagRules[i], node, siblingOrdinal)
        }
      }

      for (let i = 0; i < ruleIndex.globalHtmlRules.length; i++) {
        evaluateRuleOnNode(ruleIndex.globalHtmlRules[i], node, siblingOrdinal)
      }

      if (
        ruleIndex.globalStyleRules.length > 0 &&
        (node.inlineStyleOccurrences?.length || node.inlineStyleProperties?.length)
      ) {
        for (let i = 0; i < ruleIndex.globalStyleRules.length; i++) {
          evaluateRuleOnNode(ruleIndex.globalStyleRules[i], node, siblingOrdinal)
        }
      }

      if (ruleIndex.globalCssVarRules.length > 0 && node.cssVarReferences?.length) {
        for (let i = 0; i < ruleIndex.globalCssVarRules.length; i++) {
          evaluateRuleOnNode(ruleIndex.globalCssVarRules[i], node, siblingOrdinal)
        }
      }
    }

    // 4. Descend into children with per-label sibling ordinals for edit-resilient paths
    if (node.children.length > 0) {
      const pushedCallSite =
        node.kind === 'custom' && node.inlined === true && Boolean(node.sourceLoc)

      if (pushedCallSite) {
        callSiteStack.push(node.sourceLoc!)
      }

      ancestors.push(node)
      let matchedAncIndices: number[] | undefined

      if (ancestorSelectors.length > 0 && node.kind !== 'custom') {
        const candidateBuckets =
          node.kind === 'ds'
            ? ancestorByComponent.get(node.component)
            : ancestorByHtmlTag.get(node.tag)

        if (candidateBuckets) {
          for (let j = 0; j < candidateBuckets.length; j++) {
            const idx = candidateBuckets[j]

            if (matchesCompiledSelector(node, ancestorSelectors[idx])) {
              ancestorMatchCounts[idx] += 1
              matchedAncIndices ??= []
              matchedAncIndices.push(idx)
            }
          }
        }

        for (let j = 0; j < ancestorFallbackIndices.length; j++) {
          const idx = ancestorFallbackIndices[j]

          if (matchesCompiledSelector(node, ancestorSelectors[idx])) {
            ancestorMatchCounts[idx] += 1
            matchedAncIndices ??= []
            matchedAncIndices.push(idx)
          }
        }
      }

      if (node.kind === 'custom' && node.shared === true && !ruleIndex.hasSiblingConditions) {
        const ctxKey = computeCtxKey()
        const cachedRefs = getMemoRefs(node.children, ctxKey)

        if (cachedRefs !== undefined) {
          const parentFrame = frameStack.at(-1)
          const parentPrefix =
            parentFrame !== undefined
              ? callSiteStack.slice(parentFrame.callSiteBaseDepth)
              : undefined
          const parentPathPrefix =
            parentFrame !== undefined ? pathSegments.slice(parentFrame.pathBaseDepth) : undefined

          for (let r = 0; r < cachedRefs.length; r++) {
            const ref = cachedRefs[r]
            const fullChain =
              callSiteStack.length > 0 && ref.innerChain.length > 0
                ? `${callSiteStack.join(' -> ')} -> ${ref.innerChain.join(' -> ')}`
                : callSiteStack.length > 0
                  ? callSiteStack.join(' -> ')
                  : ref.innerChain.join(' -> ')
            const fullStructuralPath =
              ref.innerPath.length > 0
                ? `${pathSegments.join('>')}>${ref.innerPath.join('>')}`
                : undefined

            if (!ref.elementLevel && fullChain) {
              attachCallSiteChain(
                ref.finding,
                fullChain,
                ref.innerChain.at(-1) ?? callSiteStack.at(-1),
                fullStructuralPath,
              )
            }

            if (callerContextFilesOut && ref.upwardCallerDependent && callSiteStack.length > 0) {
              let set = callerContextFilesOut.get(ref.finding.id)

              for (let c = 0; c < callSiteStack.length; c++) {
                const hopFile = extractFileFromSourceLoc(callSiteStack[c])

                if (hopFile) {
                  if (!set) {
                    set = new Set()
                    callerContextFilesOut.set(ref.finding.id, set)
                  }

                  set.add(hopFile)
                }
              }
            }

            if (parentFrame && parentPrefix && parentPathPrefix) {
              recordFrameRef(
                parentFrame,
                ref.finding,
                [...parentPrefix, ...ref.innerChain],
                [...parentPathPrefix, ...ref.innerPath],
                ref.upwardCallerDependent,
                ref.elementLevel,
              )
            }
          }
        } else {
          const frame: MemoFrame = {
            callSiteBaseDepth: callSiteStack.length,
            pathBaseDepth: pathSegments.length,
            refs: [],
            countsByFinding: new Map(),
          }
          frameStack.push(frame)

          const labelOrdinals = new Map<string, number>()

          for (let i = 0; i < node.children.length; i++) {
            const child = node.children[i]
            const label = nodeLabel(child)
            const ordinal = labelOrdinals.get(label) ?? 0
            labelOrdinals.set(label, ordinal + 1)
            visit(child, ordinal)
          }

          frameStack.pop()
          setMemoRefs(node.children, ctxKey, frame.refs)

          const parentFrame = frameStack.at(-1)

          if (parentFrame && frame.refs.length > 0) {
            const parentPrefix = callSiteStack.slice(parentFrame.callSiteBaseDepth)
            const parentPathPrefix = pathSegments.slice(parentFrame.pathBaseDepth)

            for (let r = 0; r < frame.refs.length; r++) {
              const ref = frame.refs[r]
              recordFrameRef(
                parentFrame,
                ref.finding,
                [...parentPrefix, ...ref.innerChain],
                [...parentPathPrefix, ...ref.innerPath],
                ref.upwardCallerDependent,
                ref.elementLevel,
              )
            }
          }
        }
      } else {
        const labelOrdinals = new Map<string, number>()

        for (let i = 0; i < node.children.length; i++) {
          const child = node.children[i]
          const label = nodeLabel(child)
          const ordinal = labelOrdinals.get(label) ?? 0
          labelOrdinals.set(label, ordinal + 1)
          visit(child, ordinal)
        }
      }

      if (matchedAncIndices) {
        for (let i = 0; i < matchedAncIndices.length; i++) {
          ancestorMatchCounts[matchedAncIndices[i]] -= 1
        }
      }

      ancestors.pop()

      if (pushedCallSite) {
        callSiteStack.pop()
      }
    }

    pathSegments.pop()
    pathSegmentFiles.pop()

    if (skippedCallSites) {
      callSiteStack.push(...skippedCallSites)
    }

    if (enteredUnknownAncestor) {
      unknownAncestorDepth -= 1
    }
  }

  const rootOrdinals = new Map<string, number>()

  for (let i = 0; i < roots.length; i++) {
    const root = roots[i]
    const label = nodeLabel(root)
    const rootFile = extractFileFromSourceLoc(root.sourceLoc) ?? ''
    const ordinalKey = `${rootFile}:${label}`
    const ordinal = rootOrdinals.get(ordinalKey) ?? 0
    rootOrdinals.set(ordinalKey, ordinal + 1)
    visit(root, ordinal)
  }

  // Evaluate root-level (unscoped) siblingOrder and uniqueProp rules grouped per file.
  if (ruleIndex.rootSiblingOrderRules.length > 0 || ruleIndex.rootUniquePropRules.length > 0) {
    const rootsByFile = new Map<string, CompositionNode[]>()

    for (let i = 0; i < roots.length; i++) {
      const rootFile = extractFileFromSourceLoc(roots[i].sourceLoc) ?? ''
      let group = rootsByFile.get(rootFile)

      if (!group) {
        group = []
        rootsByFile.set(rootFile, group)
      }

      group.push(roots[i])
    }

    for (const [fileKey, fileRoots] of rootsByFile) {
      for (const compiled of ruleIndex.rootSiblingOrderRules) {
        if (compiled.include && (!fileKey || !matchesGlobList(fileKey, compiled.include))) {
          continue
        }

        if (compiled.exclude && fileKey && matchesGlobList(fileKey, compiled.exclude)) {
          continue
        }

        checkSiblingOrderList(fileRoots, compiled, undefined, 0, false, false)
      }

      for (const compiled of ruleIndex.rootUniquePropRules) {
        if (compiled.include && (!fileKey || !matchesGlobList(fileKey, compiled.include))) {
          continue
        }

        if (compiled.exclude && fileKey && matchesGlobList(fileKey, compiled.exclude)) {
          continue
        }

        if (compiled.rule.assert.kind === 'uniqueProp') {
          checkUniquePropInList(fileRoots, compiled, compiled.rule.assert.prop, 0, false, false)
        }
      }
    }
  }

  // Layout wrappers (`dsTransparent` and `rawLayoutHtml`) are intentionally excluded from both
  // numerator and denominator so wrapping raw HTML in `<Box>` or DS components in `<div>` does not
  // skew non-layout DS component coverage.
  const denominator = breakdown.ds + breakdown.rawInteractiveHtml + breakdown.custom
  const dsCoveragePct = denominator === 0 ? null : Math.round((breakdown.ds / denominator) * 100)

  const counts = { error: 0, warning: 0, info: 0, dismissed: 0 }

  for (let i = 0; i < findings.length; i++) {
    const finding = findings[i]

    if (finding.dismissed) {
      counts.dismissed += 1
    } else {
      counts[finding.severity] += 1
    }
  }

  const hasSkippedUnknown =
    skippedUnknownChecks.unknownSubtree > 0 || skippedUnknownChecks.unknownAncestor > 0

  return {
    evaluatedAt: new Date().toISOString(),
    patternCount: patterns.length,
    ruleCount: ruleIndex.totalRules,
    dsCoveragePct,
    coverageBreakdown: breakdown,
    counts,
    matchedPatterns: [...matchedPatternCounts.entries()]
      .map(([patternId, info]) => ({ patternId, name: info.name, instances: info.instances }))
      .toSorted((a, b) => b.instances - a.instances || compareCodepoints(a.patternId, b.patternId)),
    findings: sortFindings(findings),
    ...(hasSkippedUnknown ? { skippedUnknownChecks } : {}),
    ...(encounteredUnenforcedAnatomies.size > 0
      ? { unenforcedAnatomiesEncountered: encounteredUnenforcedAnatomies.size }
      : {}),
  }
}
