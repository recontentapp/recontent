import {
  CompositionNode,
  ConformanceFinding,
  ExtractedPropValue,
  PatternRule,
  RelatedLocation,
  compareCodepoints,
} from '../spec/model.js'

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

export function sha256Hex(input: string): string {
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

export function nodeLabel(node: CompositionNode): string {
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

/**
 * Segment label for `structuralPath` / `--explain` paths: prefixes non-DS custom
 * components with `~` so local aliases sharing a DS name remain visually distinct
 * from true DS components.
 */
export function pathSegmentLabel(node: CompositionNode): string {
  if (node.kind === 'custom') {
    return `~${node.name ?? 'custom'}`
  }

  return nodeLabel(node)
}

export function extractFileFromSourceLoc(sourceLoc: string | undefined): string | undefined {
  if (!sourceLoc) {
    return undefined
  }

  const m = /:\d+(?::\d+)?$/.exec(sourceLoc)

  return m ? sourceLoc.slice(0, m.index) : sourceLoc
}

export type PlaceholderValues = {
  tag?: string
  component?: string
  prop?: string
  value?: string | number | boolean
  useInstead?: string
  count?: number
  max?: number
  min?: number
}

export function interpolateTemplate(template: string, values: PlaceholderValues): string {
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

export const COMPONENT_NAME_RE = /^[A-Z][A-Za-z0-9_]*(?:\.[A-Z][A-Za-z0-9_]*)*$/

export function formatUseInsteadSuggestion(useInstead: string | undefined): string | undefined {
  if (!useInstead) {
    return undefined
  }

  const formatted = COMPONENT_NAME_RE.test(useInstead) ? `<${useInstead}>` : useInstead

  return `Use ${formatted} instead.`
}

export function isElementLevelRule(rule: PatternRule): boolean {
  if (
    rule.condition?.ancestor !== undefined ||
    rule.condition?.notAncestor !== undefined ||
    rule.condition?.siblings !== undefined ||
    rule.condition?.descendants !== undefined
  ) {
    return false
  }

  const kind = rule.assert.kind

  return (
    kind === 'noRawHtml' ||
    kind === 'propConstraints' ||
    kind === 'tokenOnlyStyles' ||
    kind === 'validTokens' ||
    kind === 'forbidsComponent'
  )
}

function serializeStructuredProp(val: ExtractedPropValue | null): string {
  if (val === null) {
    return 'null'
  }

  if (typeof val !== 'object') {
    return JSON.stringify(val)
  }

  if (val.kind === 'array') {
    const items = val.items.map(serializeStructuredProp).join(',')

    return `[${items}${val.hasSpread ? ',...' : ''}]`
  }

  const entries: string[] = []

  if (val.props) {
    const keys = Object.keys(val.props).toSorted()

    for (const k of keys) {
      entries.push(`${JSON.stringify(k)}:${serializeStructuredProp(val.props[k])}`)
    }
  }

  if (val.presentProps && val.presentProps.length > 0) {
    const sorted = [...val.presentProps].toSorted()

    for (const p of sorted) {
      entries.push(`dp:${JSON.stringify(p)}`)
    }
  }

  if (val.hasSpread) {
    entries.push('...')
  }

  return `{${entries.join(',')}}`
}

export function computeNodeContentHash(node: CompositionNode): string {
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

    if (node.structuredProps) {
      const keys = Object.keys(node.structuredProps).toSorted()

      for (const k of keys) {
        parts.push(`sp:${k}=${serializeStructuredProp(node.structuredProps[k])}`)
      }
    }

    if (node.styleProps) {
      const keys = Object.keys(node.styleProps).toSorted()

      for (const k of keys) {
        parts.push(`sty:${k}=${JSON.stringify(node.styleProps[k])}`)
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

export const MAX_CALL_SITE_LOCS = 20
export const MAX_RELATED_LOCS = 10

export function attachRelatedLocation(finding: ConformanceFinding, related: RelatedLocation): void {
  if (!related.sourceLoc || related.sourceLoc === finding.sourceLoc) {
    return
  }

  finding.relatedLocations ??= []

  if (
    finding.relatedLocations.length >= MAX_RELATED_LOCS ||
    finding.relatedLocations.some((existing) => existing.sourceLoc === related.sourceLoc)
  ) {
    return
  }

  finding.relatedLocations.push(related)
}

export function attachCallSiteChain(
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

export function parseSourceLoc(sourceLoc?: string): {
  file?: string
  line?: number
  column?: number
} {
  if (!sourceLoc) {
    return {}
  }

  const lineColMatch = /:(\d+):(\d+)$/.exec(sourceLoc)

  if (lineColMatch) {
    return {
      file: sourceLoc.slice(0, lineColMatch.index),
      line: Number(lineColMatch[1]),
      column: Number(lineColMatch[2]),
    }
  }

  const lineMatch = /:(\d+)$/.exec(sourceLoc)

  if (lineMatch) {
    return {
      file: sourceLoc.slice(0, lineMatch.index),
      line: Number(lineMatch[1]),
    }
  }

  return { file: sourceLoc }
}

/**
 * Sorts conformance findings deterministically in ascending `(file, line, col, ruleId)` order.
 */
export function sortFindings(findings: readonly ConformanceFinding[]): ConformanceFinding[] {
  if (findings.length <= 1) {
    return [...findings]
  }

  const keyed = findings.map((finding) => {
    const loc = parseSourceLoc(finding.sourceLoc)

    return {
      finding,
      file: finding.file ?? loc.file ?? '',
      line: finding.line ?? loc.line ?? Number.POSITIVE_INFINITY,
      col: finding.column ?? loc.column ?? Number.POSITIVE_INFINITY,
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

    if (a.rule !== b.rule) {
      return compareCodepoints(a.rule, b.rule)
    }

    const bkA = a.finding.baselineKey ?? ''
    const bkB = b.finding.baselineKey ?? ''

    if (bkA !== bkB) {
      return compareCodepoints(bkA, bkB)
    }

    return compareCodepoints(a.finding.message, b.finding.message)
  })

  return keyed.map((k) => k.finding)
}
