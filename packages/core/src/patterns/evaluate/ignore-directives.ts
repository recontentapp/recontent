import { ConformanceFinding } from '../spec/model.js'
import { encodeBaselineFile } from './baseline-key.js'
import { parseSourceLoc } from './findings.js'
import { buildLineStarts, offsetToLine, offsetToLineCol } from './line-index.js'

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

export type UnusedDirectiveLevel = 'off' | 'warning' | 'error'

const DIRECTIVE_RE =
  /(?:^|\r?\n)[ \t]*(?:\*[ \t]*)?recontent-ignore-(next-line|line|file)(?=$|[\s,])([^\r\n]*)/g

function parseDirectivePayload(rawTail: string): { rules: string[]; reason?: string } {
  const dashMatch = /(?:^|\s)--(?:\s|$)/.exec(rawTail)
  const rulesPart = (dashMatch ? rawTail.slice(0, dashMatch.index) : rawTail).trim()
  const reasonPart = dashMatch ? rawTail.slice(dashMatch.index + dashMatch[0].length).trim() : ''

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
  const directives: IgnoreDirective[] = []

  for (let i = 0; i < comments.length; i++) {
    const comment = comments[i]

    if (!comment.value.includes('recontent-ignore-')) {
      continue
    }

    DIRECTIVE_RE.lastIndex = 0
    let match: RegExpExecArray | null

    while ((match = DIRECTIVE_RE.exec(comment.value)) !== null) {
      lineStarts ??= buildLineStarts(code)
      const kind = match[1] as IgnoreDirectiveKind
      const commentStartPos = offsetToLineCol(lineStarts, comment.start)
      const keywordRelIdx = match[0].indexOf('recontent-ignore-')
      const directiveOffset = comment.start + 2 + match.index + Math.max(0, keywordRelIdx)
      const directivePos = offsetToLineCol(lineStarts, directiveOffset)
      const line = directivePos.line
      const column = line === commentStartPos.line ? commentStartPos.col : directivePos.col
      const endLine = offsetToLine(lineStarts, Math.max(comment.start, comment.end - 1))
      const { rules, reason } = parseDirectivePayload(match[2] ?? '')

      if (kind === 'file') {
        directives.push({
          file,
          kind,
          line,
          column,
          rules,
          ...(reason ? { reason } : {}),
        })
      } else if (kind === 'line') {
        directives.push({
          file,
          kind,
          line,
          column,
          targetLine: line,
          rules,
          ...(reason ? { reason } : {}),
        })
      } else {
        // `next-line`: targets the immediately following line; a blank line breaks `next-line`.
        const nextLine = endLine + 1
        const start = lineStarts[nextLine - 1]
        const end = lineStarts[nextLine] ?? code.length
        const targetLine =
          start !== undefined && code.slice(start, end).trim() !== '' ? nextLine : undefined

        directives.push({
          file,
          kind,
          line,
          column,
          ...(targetLine !== undefined ? { targetLine } : {}),
          rules,
          ...(reason ? { reason } : {}),
        })
      }
    }
  }

  return directives
}

/**
 * Extracts `/* ... *\/` and `// ...` (SCSS/Sass/Less) comments from CSS source for inline ignore directive parsing.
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

    // Skip unquoted url(...) values so `url(https://...)` or `url(//cdn...)` isn't parsed as a `//` comment.
    if (
      (ch === 'u' || ch === 'U') &&
      (i === 0 || !/[a-zA-Z0-9_-]/.test(css[i - 1])) &&
      (css[i + 1] === 'r' || css[i + 1] === 'R') &&
      (css[i + 2] === 'l' || css[i + 2] === 'L') &&
      css[i + 3] === '('
    ) {
      let j = i + 4

      while (
        j < css.length &&
        (css[j] === ' ' || css[j] === '\t' || css[j] === '\n' || css[j] === '\r')
      ) {
        j++
      }

      if (j < css.length && css[j] !== '"' && css[j] !== "'") {
        while (j < css.length && css[j] !== ')') {
          if (css[j] === '\\') {
            j += 2
            continue
          }

          j++
        }

        i = j < css.length ? j + 1 : j
        continue
      }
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
    } else if (ch === '/' && css[i + 1] === '/' && (i === 0 || css[i - 1] !== ':')) {
      let end = i + 2

      while (end < css.length && css[end] !== '\n' && css[end] !== '\r') {
        end++
      }

      comments.push({
        type: 'Line',
        value: css.slice(i + 2, end),
        start: i,
        end,
      })
      i = end
    } else {
      i++
    }
  }

  return comments
}

function matchedRulesForDirective(
  directive: IgnoreDirective,
  finding: ConformanceFinding,
): string[] | 'wildcard' | undefined {
  if (directive.rules.length === 0) {
    return 'wildcard'
  }

  const qualified = finding.patternId ? `${finding.patternId}/${finding.ruleId}` : finding.ruleId
  const matched: string[] = []

  for (const r of directive.rules) {
    if (r === qualified || r === finding.ruleId) {
      matched.push(r)
    }
  }

  return matched.length > 0 ? matched : undefined
}

export function applyInlineIgnores(options: {
  findings: readonly ConformanceFinding[]
  directives: readonly IgnoreDirective[]
  knownRuleIds?: ReadonlySet<string>
  /**
   * Optional set of rule IDs (`patternId/ruleId` and bare `ruleId`) active in the current run.
   * When provided (e.g. under `--pattern`/`--rule`), directives targeting inactive rules and
   * wildcard directives are not reported as unused.
   */
  activeRuleIds?: ReadonlySet<string>
  reportUnused?: UnusedDirectiveLevel
}): {
  activeFindings: ConformanceFinding[]
  suppressedCount: number
  unusedDirectiveFindings: ConformanceFinding[]
} {
  const { findings, directives, knownRuleIds, activeRuleIds, reportUnused = 'off' } = options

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

  const usedWildcardDirectives = new Set<IgnoreDirective>()
  const usedRulesByDirective = new Map<IgnoreDirective, Set<string>>()
  const activeFindings: ConformanceFinding[] = []
  let suppressedCount = 0

  for (const finding of findings) {
    const parsedLoc =
      finding.file === undefined || finding.line === undefined
        ? parseSourceLoc(finding.sourceLoc)
        : undefined
    const findingFile = finding.file ?? parsedLoc?.file
    const fileIndex = findingFile ? indexByFile.get(findingFile) : undefined

    if (!fileIndex) {
      activeFindings.push(finding)
      continue
    }

    let matchedDirective: IgnoreDirective | undefined
    let matchedRules: string[] | 'wildcard' | undefined

    for (const d of fileIndex.fileWide) {
      const m = matchedRulesForDirective(d, finding)

      if (m) {
        matchedDirective = d
        matchedRules = m
        break
      }
    }

    if (!matchedDirective) {
      const findingLine = finding.line ?? parsedLoc?.line

      if (findingLine !== undefined) {
        const lineDirectives = fileIndex.byTargetLine.get(findingLine)

        if (lineDirectives) {
          for (const d of lineDirectives) {
            const m = matchedRulesForDirective(d, finding)

            if (m) {
              matchedDirective = d
              matchedRules = m
              break
            }
          }
        }
      }
    }

    if (matchedDirective && matchedRules) {
      if (matchedRules === 'wildcard') {
        usedWildcardDirectives.add(matchedDirective)
      } else {
        let usedSet = usedRulesByDirective.get(matchedDirective)

        if (!usedSet) {
          usedSet = new Set()
          usedRulesByDirective.set(matchedDirective, usedSet)
        }

        for (const r of matchedRules) {
          usedSet.add(r)
        }
      }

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
    const sigSeen = new Map<string, number>()

    for (const directive of directives) {
      const lineKey = `${directive.file}:${directive.line}`
      const occ = (lineSeen.get(lineKey) ?? 0) + 1
      lineSeen.set(lineKey, occ)
      const needsDisambig = (lineCounts.get(lineKey) ?? 0) > 1
      const idDisambig = needsDisambig ? `#${occ}` : ''
      const col = directive.column ?? 1

      const encodedFile = encodeBaselineFile(directive.file)
      const ruleListKey = directive.rules.join(',')
      const sigKey = `${directive.file}\0${directive.kind}\0${ruleListKey}`
      const sigOcc = (sigSeen.get(sigKey) ?? 0) + 1
      sigSeen.set(sigKey, sigOcc)
      const baseKeyBody = `${directive.kind}:${ruleListKey}#${sigOcc}`

      // Check for unknown rule IDs if knownRuleIds is provided
      let unknownRuleSet: Set<string> | undefined

      if (knownRuleIds && directive.rules.length > 0) {
        const unknownRules = directive.rules.filter((r) => !knownRuleIds.has(r))

        if (unknownRules.length > 0) {
          unknownRuleSet = new Set(unknownRules)
          unusedDirectiveFindings.push({
            id: `unused-directive:${directive.file}:${directive.line}${idDisambig}:unknown`,
            baselineKey: `recontent/unused-ignore-directive:${encodedFile}:${baseKeyBody}-unknown`,
            patternId: 'recontent',
            patternName: 'Recontent',
            ruleId: 'unused-ignore-directive',
            severity,
            message: `Unknown rule(s) in recontent-ignore-${directive.kind} directive: ${unknownRules.join(', ')}.`,
            sourceLoc: `${directive.file}:${directive.line}:${col}`,
            line: directive.line,
            column: col,
            file: directive.file,
          })
        }
      }

      if (directive.rules.length === 0) {
        if (!activeRuleIds && !usedWildcardDirectives.has(directive)) {
          unusedDirectiveFindings.push({
            id: `unused-directive:${directive.file}:${directive.line}${idDisambig}`,
            baselineKey: `recontent/unused-ignore-directive:${encodedFile}:${baseKeyBody}`,
            patternId: 'recontent',
            patternName: 'Recontent',
            ruleId: 'unused-ignore-directive',
            severity,
            message: `Unused recontent-ignore-${directive.kind} directive.`,
            suggestion: 'Remove the unused ignore directive.',
            sourceLoc: `${directive.file}:${directive.line}:${col}`,
            line: directive.line,
            column: col,
            file: directive.file,
          })
        }
      } else {
        const usedRules = usedRulesByDirective.get(directive)
        const unusedRules = directive.rules.filter(
          (r) =>
            !unknownRuleSet?.has(r) &&
            (!activeRuleIds || activeRuleIds.has(r)) &&
            !usedRules?.has(r),
        )

        if (unusedRules.length > 0) {
          const rulesSuffix = ` (${unusedRules.join(', ')})`
          unusedDirectiveFindings.push({
            id: `unused-directive:${directive.file}:${directive.line}${idDisambig}`,
            baselineKey: `recontent/unused-ignore-directive:${encodedFile}:${baseKeyBody}`,
            patternId: 'recontent',
            patternName: 'Recontent',
            ruleId: 'unused-ignore-directive',
            severity,
            message: `Unused recontent-ignore-${directive.kind} directive${rulesSuffix}.`,
            suggestion: 'Remove the unused ignore directive.',
            sourceLoc: `${directive.file}:${directive.line}:${col}`,
            line: directive.line,
            column: col,
            file: directive.file,
          })
        }
      }
    }
  }

  return {
    activeFindings,
    suppressedCount,
    unusedDirectiveFindings,
  }
}
