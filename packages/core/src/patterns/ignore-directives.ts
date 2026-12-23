import { ConformanceFinding } from './model.js'

export type IgnoreDirectiveKind = 'next-line' | 'line' | 'file'

export type IgnoreDirective = {
  file: string
  kind: IgnoreDirectiveKind
  /** 1-based line number where the directive comment appears. */
  line: number
  /** 1-based target line number for `next-line` and `line` directives. */
  targetLine?: number
  /** Rule IDs (`patternId/ruleId` or bare `ruleId`). Empty array means all rules. */
  rules: string[]
  reason?: string
}

export type CommentLike = {
  type: 'Line' | 'Block'
  value: string
  start: number
  end: number
}

export type UnusedDirectiveLevel = 'off' | 'warn' | 'warning' | 'error'

const DIRECTIVE_RE = /\brecontent-ignore-(next-line|line|file)\b([\s\S]*)/

function buildLineStarts(code: string): number[] {
  const starts = [0]

  for (let i = 0; i < code.length; i++) {
    if (code.charCodeAt(i) === 10) {
      starts.push(i + 1)
    }
  }

  return starts
}

function offsetToLine(starts: readonly number[], offset: number): number {
  let lo = 0
  let hi = starts.length - 1

  while (lo <= hi) {
    const mid = (lo + hi) >>> 1

    if (starts[mid] <= offset) {
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }

  return Math.max(1, lo)
}

function parseDirectivePayload(rawTail: string): { rules: string[]; reason?: string } {
  const firstLine = rawTail.split(/\r?\n/, 1)[0] ?? ''
  const dashIdx = firstLine.indexOf('--')
  const rulesPart = (dashIdx >= 0 ? firstLine.slice(0, dashIdx) : firstLine).trim()
  const reasonPart = dashIdx >= 0 ? firstLine.slice(dashIdx + 2).trim() : ''

  const rules = rulesPart
    ? rulesPart
        .split(/[\s,]+/)
        .map((r) => r.trim())
        .filter((r) => r.length > 0 && /^[a-z0-9-]+(?:\/[a-z0-9-]+)?$/i.test(r))
    : []

  return {
    rules,
    ...(reasonPart ? { reason: reasonPart } : {}),
  }
}

/**
 * Extracts `recontent-ignore-next-line`, `recontent-ignore-line`, and `recontent-ignore-file`
 * directives from parsed comments (JS/TS/JSX or CSS).
 */
export function parseIgnoreDirectivesFromComments(
  file: string,
  code: string,
  comments: readonly CommentLike[],
): IgnoreDirective[] {
  if (comments.length === 0) {
    return []
  }

  const lineStarts = buildLineStarts(code)
  const lines = code.split(/\r?\n/)
  const directives: IgnoreDirective[] = []

  for (const comment of comments) {
    const match = DIRECTIVE_RE.exec(comment.value)

    if (!match) {
      continue
    }

    const kind = match[1] as IgnoreDirectiveKind
    const startLine = offsetToLine(lineStarts, comment.start)
    const endLine = offsetToLine(lineStarts, Math.max(comment.start, comment.end - 1))
    const { rules, reason } = parseDirectivePayload(match[2] ?? '')

    if (kind === 'file') {
      directives.push({ file, kind, line: startLine, rules, ...(reason ? { reason } : {}) })
    } else if (kind === 'line') {
      directives.push({
        file,
        kind,
        line: startLine,
        targetLine: startLine,
        rules,
        ...(reason ? { reason } : {}),
      })
    } else {
      // `next-line`: targets the immediately following line; a blank line breaks `next-line`.
      const nextLine = endLine + 1
      const nextLineText = lines[nextLine - 1]
      const targetLine =
        nextLineText !== undefined && nextLineText.trim() !== '' ? nextLine : undefined

      directives.push({
        file,
        kind,
        line: startLine,
        ...(targetLine !== undefined ? { targetLine } : {}),
        rules,
        ...(reason ? { reason } : {}),
      })
    }
  }

  return directives
}

/**
 * Extracts `/* ... *\/` comments from CSS source for inline ignore directive parsing.
 */
export function extractCssComments(css: string): CommentLike[] {
  const comments: CommentLike[] = []
  let i = 0

  while (i < css.length) {
    if (css[i] === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2)
      const closePos = end === -1 ? css.length : end + 2
      comments.push({
        type: 'Block',
        value: css.slice(i + 2, end === -1 ? css.length : end),
        start: i,
        end: closePos,
      })
      i = closePos
    } else {
      i++
    }
  }

  return comments
}

function parseLineFromSourceLoc(sourceLoc?: string): number | undefined {
  if (!sourceLoc) {
    return undefined
  }

  const parts = sourceLoc.split(':')

  if (parts.length >= 3) {
    const line = Number(parts.at(-2))

    return Number.isFinite(line) ? line : undefined
  }

  return undefined
}

function directiveMatchesFinding(directive: IgnoreDirective, finding: ConformanceFinding): boolean {
  if (directive.file !== finding.file) {
    return false
  }

  if (directive.kind !== 'file') {
    const findingLine = parseLineFromSourceLoc(finding.sourceLoc)

    if (findingLine === undefined || directive.targetLine !== findingLine) {
      return false
    }
  }

  if (directive.rules.length === 0) {
    return true
  }

  const qualified = finding.patternId ? `${finding.patternId}/${finding.ruleId}` : finding.ruleId

  return directive.rules.includes(qualified) || directive.rules.includes(finding.ruleId)
}

export function applyInlineIgnores(options: {
  findings: readonly ConformanceFinding[]
  directives: readonly IgnoreDirective[]
  knownRuleIds?: ReadonlySet<string>
  reportUnused?: UnusedDirectiveLevel
}): {
  activeFindings: ConformanceFinding[]
  suppressedCount: number
  unusedDirectiveFindings: ConformanceFinding[]
} {
  const { findings, directives, knownRuleIds, reportUnused = 'off' } = options

  if (directives.length === 0) {
    return {
      activeFindings: [...findings],
      suppressedCount: 0,
      unusedDirectiveFindings: [],
    }
  }

  const directivesByFile = new Map<string, IgnoreDirective[]>()

  for (const d of directives) {
    let list = directivesByFile.get(d.file)

    if (!list) {
      list = []
      directivesByFile.set(d.file, list)
    }

    list.push(d)
  }

  const usedDirectives = new Set<IgnoreDirective>()
  const activeFindings: ConformanceFinding[] = []
  let suppressedCount = 0

  for (const finding of findings) {
    const fileDirectives = finding.file ? directivesByFile.get(finding.file) : undefined

    if (!fileDirectives) {
      activeFindings.push(finding)
      continue
    }

    const matched = fileDirectives.find((d) => directiveMatchesFinding(d, finding))

    if (matched) {
      usedDirectives.add(matched)
      suppressedCount += 1
    } else {
      activeFindings.push(finding)
    }
  }

  const unusedDirectiveFindings: ConformanceFinding[] = []

  if (reportUnused !== 'off') {
    const severity = reportUnused === 'error' ? 'error' : 'warning'

    for (const directive of directives) {
      // Check for unknown rule IDs if knownRuleIds is provided
      if (knownRuleIds && directive.rules.length > 0) {
        const unknownRules = directive.rules.filter((r) => !knownRuleIds.has(r))

        if (unknownRules.length > 0) {
          unusedDirectiveFindings.push({
            id: `unused-directive:${directive.file}:${directive.line}:unknown`,
            baselineKey: `recontent/unused-disable-directive:${directive.file}:line-${directive.line}-unknown`,
            patternId: 'recontent',
            patternName: 'Recontent',
            ruleId: 'unused-disable-directive',
            severity,
            message: `Unknown rule(s) in recontent-ignore-${directive.kind} directive: ${unknownRules.join(', ')}.`,
            sourceLoc: `${directive.file}:${directive.line}:1`,
            file: directive.file,
          })
          continue
        }
      }

      if (!usedDirectives.has(directive)) {
        const rulesSuffix = directive.rules.length > 0 ? ` (${directive.rules.join(', ')})` : ''
        unusedDirectiveFindings.push({
          id: `unused-directive:${directive.file}:${directive.line}`,
          baselineKey: `recontent/unused-disable-directive:${directive.file}:line-${directive.line}`,
          patternId: 'recontent',
          patternName: 'Recontent',
          ruleId: 'unused-disable-directive',
          severity,
          message: `Unused recontent-ignore-${directive.kind} directive${rulesSuffix}.`,
          suggestion: 'Remove the unused ignore directive.',
          sourceLoc: `${directive.file}:${directive.line}:1`,
          file: directive.file,
        })
      }
    }
  }

  return {
    activeFindings,
    suppressedCount,
    unusedDirectiveFindings,
  }
}
