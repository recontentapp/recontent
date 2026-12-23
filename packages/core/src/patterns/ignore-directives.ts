import { buildLineStarts, offsetToLine } from './line-index.js'
import { ConformanceFinding } from './model.js'

export type IgnoreDirectiveKind = 'next-line' | 'line' | 'file'

export type IgnoreDirective = {
  file: string
  kind: IgnoreDirectiveKind
  /** 1-based line number where the directive comment appears. */
  line: number
  /** 1-based column where the directive comment appears. */
  column?: number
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

const DIRECTIVE_RE =
  /(?:^|\r?\n)[ \t]*(?:\*[ \t]*)?recontent-ignore-(next-line|line|file)(?=$|[\s,])([^\r\n]*)/

function parseDirectivePayload(rawTail: string): { rules: string[]; reason?: string } {
  const firstLine = rawTail.split(/\r?\n/, 1)[0] ?? ''
  const dashIdx = firstLine.indexOf('--')
  const rulesPart = (dashIdx >= 0 ? firstLine.slice(0, dashIdx) : firstLine).trim()
  const reasonPart = dashIdx >= 0 ? firstLine.slice(dashIdx + 2).trim() : ''

  const rules = rulesPart
    ? rulesPart
        .split(/[\s,]+/)
        .map((r) => r.trim())
        .filter((r) => r.length > 0)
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
  precomputedLineStarts?: readonly number[],
): IgnoreDirective[] {
  if (comments.length === 0) {
    return []
  }

  let lineStarts: readonly number[] | undefined = precomputedLineStarts
  let lines: string[] | undefined
  const directives: IgnoreDirective[] = []

  for (const comment of comments) {
    const match = DIRECTIVE_RE.exec(comment.value)

    if (!match) {
      continue
    }

    lineStarts ??= buildLineStarts(code)
    const kind = match[1] as IgnoreDirectiveKind
    const startLine = offsetToLine(lineStarts, comment.start)
    const column = comment.start - (lineStarts[startLine - 1] ?? 0) + 1
    const endLine = offsetToLine(lineStarts, Math.max(comment.start, comment.end - 1))
    const { rules, reason } = parseDirectivePayload(match[2] ?? '')

    if (kind === 'file') {
      directives.push({
        file,
        kind,
        line: startLine,
        column,
        rules,
        ...(reason ? { reason } : {}),
      })
    } else if (kind === 'line') {
      directives.push({
        file,
        kind,
        line: startLine,
        column,
        targetLine: startLine,
        rules,
        ...(reason ? { reason } : {}),
      })
    } else {
      // `next-line`: targets the immediately following line; a blank line breaks `next-line`.
      lines ??= code.split(/\r?\n/)
      const nextLine = endLine + 1
      const nextLineText = lines[nextLine - 1]
      const targetLine =
        nextLineText !== undefined && nextLineText.trim() !== '' ? nextLine : undefined

      directives.push({
        file,
        kind,
        line: startLine,
        column,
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
    const ch = css[i]

    if (ch === '"' || ch === "'") {
      const quote = ch
      i++

      while (i < css.length) {
        if (css[i] === '\\') {
          i += 2
          continue
        }

        if (css[i] === quote) {
          i++
          break
        }

        i++
      }

      continue
    }

    if (ch === '/' && css[i + 1] === '*') {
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

  const m = /:(\d+)(?::\d+)?$/.exec(sourceLoc)

  if (m) {
    const line = Number(m[1])

    return Number.isFinite(line) ? line : undefined
  }

  return undefined
}

function directiveMatchesRule(directive: IgnoreDirective, finding: ConformanceFinding): boolean {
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

  type FileDirectiveIndex = {
    fileWide: IgnoreDirective[]
    byTargetLine: Map<number, IgnoreDirective[]>
  }

  const indexByFile = new Map<string, FileDirectiveIndex>()

  for (const d of directives) {
    let entry = indexByFile.get(d.file)

    if (!entry) {
      entry = { fileWide: [], byTargetLine: new Map() }
      indexByFile.set(d.file, entry)
    }

    if (d.kind === 'file') {
      entry.fileWide.push(d)
    } else if (d.targetLine !== undefined) {
      let bucket = entry.byTargetLine.get(d.targetLine)

      if (!bucket) {
        bucket = []
        entry.byTargetLine.set(d.targetLine, bucket)
      }

      bucket.push(d)
    }
  }

  const usedDirectives = new Set<IgnoreDirective>()
  const activeFindings: ConformanceFinding[] = []
  let suppressedCount = 0

  for (const finding of findings) {
    const fileIndex = finding.file ? indexByFile.get(finding.file) : undefined

    if (!fileIndex) {
      activeFindings.push(finding)
      continue
    }

    let matched: IgnoreDirective | undefined

    for (const d of fileIndex.fileWide) {
      if (directiveMatchesRule(d, finding)) {
        matched = d
        break
      }
    }

    if (!matched) {
      const findingLine = parseLineFromSourceLoc(finding.sourceLoc)

      if (findingLine !== undefined) {
        const lineDirectives = fileIndex.byTargetLine.get(findingLine)

        if (lineDirectives) {
          for (const d of lineDirectives) {
            if (directiveMatchesRule(d, finding)) {
              matched = d
              break
            }
          }
        }
      }
    }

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
    const lineCounts = new Map<string, number>()

    for (const directive of directives) {
      const key = `${directive.file}:${directive.line}`
      lineCounts.set(key, (lineCounts.get(key) ?? 0) + 1)
    }

    const lineSeen = new Map<string, number>()

    for (const directive of directives) {
      const lineKey = `${directive.file}:${directive.line}`
      const occ = (lineSeen.get(lineKey) ?? 0) + 1
      lineSeen.set(lineKey, occ)
      const needsDisambig = (lineCounts.get(lineKey) ?? 0) > 1
      const idDisambig = needsDisambig ? `#${occ}` : ''
      const keyDisambig = needsDisambig ? `-c${directive.column ?? occ}` : ''
      const col = directive.column ?? 1

      // Check for unknown rule IDs if knownRuleIds is provided
      if (knownRuleIds && directive.rules.length > 0) {
        const unknownRules = directive.rules.filter((r) => !knownRuleIds.has(r))

        if (unknownRules.length > 0) {
          unusedDirectiveFindings.push({
            id: `unused-directive:${directive.file}:${directive.line}${idDisambig}:unknown`,
            baselineKey: `recontent/unused-disable-directive:${directive.file}:line-${directive.line}${keyDisambig}-unknown`,
            patternId: 'recontent',
            patternName: 'Recontent',
            ruleId: 'unused-disable-directive',
            severity,
            message: `Unknown rule(s) in recontent-ignore-${directive.kind} directive: ${unknownRules.join(', ')}.`,
            sourceLoc: `${directive.file}:${directive.line}:${col}`,
            file: directive.file,
          })
          continue
        }
      }

      if (!usedDirectives.has(directive)) {
        const rulesSuffix = directive.rules.length > 0 ? ` (${directive.rules.join(', ')})` : ''
        unusedDirectiveFindings.push({
          id: `unused-directive:${directive.file}:${directive.line}${idDisambig}`,
          baselineKey: `recontent/unused-disable-directive:${directive.file}:line-${directive.line}${keyDisambig}`,
          patternId: 'recontent',
          patternName: 'Recontent',
          ruleId: 'unused-disable-directive',
          severity,
          message: `Unused recontent-ignore-${directive.kind} directive${rulesSuffix}.`,
          suggestion: 'Remove the unused ignore directive.',
          sourceLoc: `${directive.file}:${directive.line}:${col}`,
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
