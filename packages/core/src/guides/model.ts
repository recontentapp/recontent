export type GuidesConfigInput =
  | string
  | readonly string[]
  | {
      /** Directories, markdown file paths, or glob patterns relative to recontent.config.ts. */
      include: string | readonly string[]
      /** Optional glob patterns or paths to exclude. */
      exclude?: string | readonly string[]
    }

export type NormalizedGuidesConfig = {
  include: string[]
  exclude?: string[]
}

export type GuideInfo = {
  /** Stable identifier used in CLI (`inspect guides <id>`), MCP (`get_guides`), URLs/anchors, and snapshots. Unique. */
  id: string
  /** Human-readable title. From frontmatter `title`, else first `# Heading`, else humanized filename. */
  title: string
  /** Short summary for listings, overview, search, and DESIGN.md. From frontmatter `description`, else first paragraph. */
  description?: string
  /** Optional grouping in sidebar (`design.html`), `inspect guides`, and `DESIGN.md`. From frontmatter `category`. */
  category?: string
  /** Optional numeric sort priority (lower first). From frontmatter `order`. */
  order?: number
  /** Optional searchable keywords. From frontmatter `tags`. */
  tags?: string[]
  /** Optional deprecation flag or reason. From frontmatter `deprecated`. */
  deprecated?: true | string
  /** Posix path relative to the config root. */
  sourceFilePath: string
  /** Markdown body with frontmatter (and duplicate leading H1 if matching title) stripped. */
  content: string
}

export type GuideWarning = {
  message: string
  guide?: string
}

type FrontmatterValue = string | string[]

const FRONTMATTER_RE = /^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/
const EMPTY_FRONTMATTER_RE = /^---[ \t]*\n---[ \t]*(?:\n|$)/
const LEADING_H1_RE = /^#[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/

function stripInlineComment(raw: string): string {
  let quote: '"' | "'" | undefined
  let canStartQuote = true
  let inArray = false

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]

    if (quote) {
      if (quote === '"' && ch === '\\' && i + 1 < raw.length) {
        i++
        continue
      }

      if (quote === "'" && ch === "'" && raw[i + 1] === "'") {
        i++
        continue
      }

      if (ch === quote) {
        quote = undefined
      }

      continue
    }

    if (ch === '#' && (i === 0 || /\s/.test(raw[i - 1]))) {
      return raw.slice(0, i).trimEnd()
    }

    if (/\s/.test(ch)) {
      continue
    }

    if (canStartQuote && (ch === '"' || ch === "'")) {
      quote = ch
      canStartQuote = false
      continue
    }

    if (canStartQuote && !inArray && ch === '[') {
      inArray = true
      continue
    }

    if (inArray && ch === ',') {
      canStartQuote = true
      continue
    }

    if (inArray && ch === ']') {
      inArray = false
      canStartQuote = false
      continue
    }

    canStartQuote = false
  }

  return raw
}

function unquoteScalar(raw: string): string {
  const trimmed = stripInlineComment(raw).trim()

  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    try {
      const parsed: unknown = JSON.parse(trimmed)

      if (typeof parsed === 'string') {
        return parsed
      }
    } catch {
      return trimmed.slice(1, -1)
    }
  }

  if (trimmed.length >= 2 && trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1).replaceAll("''", "'")
  }

  return trimmed
}

function parseInlineArray(raw: string): string[] | undefined {
  const trimmed = raw.trim()

  if (!trimmed.startsWith('[') || !trimmed.endsWith(']')) {
    return undefined
  }

  const inner = trimmed.slice(1, -1).trim()

  if (inner === '') {
    return []
  }

  const items: string[] = []
  let current = ''
  let quote: '"' | "'" | undefined

  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i]

    if (quote) {
      if (quote === '"' && ch === '\\' && i + 1 < inner.length) {
        current += ch + inner[i + 1]
        i++
        continue
      }

      if (quote === "'" && ch === "'" && inner[i + 1] === "'") {
        current += "''"
        i++
        continue
      }

      current += ch

      if (ch === quote) {
        quote = undefined
      }

      continue
    }

    if (current.trim() === '' && (ch === '"' || ch === "'")) {
      quote = ch
      current += ch
      continue
    }

    if (ch === ',') {
      const item = unquoteScalar(current)

      if (item !== '') {
        items.push(item)
      }

      current = ''
      continue
    }

    current += ch
  }

  const last = unquoteScalar(current)

  if (last !== '') {
    items.push(last)
  }

  return items
}

function parseFrontmatterBlock(
  block: string,
  sourceFilePath: string,
  warnings: GuideWarning[],
): Record<string, FrontmatterValue> {
  const fields: Record<string, FrontmatterValue> = {}
  const lines = block.split('\n')

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]
    const trimmed = line.trim()

    if (trimmed === '' || trimmed.startsWith('#')) {
      continue
    }

    const colon = line.indexOf(':')

    if (colon <= 0) {
      warnings.push({
        message: `${sourceFilePath}: ignoring malformed frontmatter line "${trimmed}".`,
      })
      continue
    }

    const key = line.slice(0, colon).trim()
    const rawValue = stripInlineComment(line.slice(colon + 1)).trim()

    if (rawValue === '') {
      // Collect indented block list items (`- item`), or skip nested YAML mappings.
      const items: string[] = []
      const keyIndent = /^[ \t]*/.exec(line)![0].length
      let next = index + 1
      let isNestedMapping = false

      while (next < lines.length) {
        const nextLine = lines[next]

        if (nextLine.trim() === '' || nextLine.trim().startsWith('#')) {
          next++
          continue
        }

        const nextIndent = /^[ \t]*/.exec(nextLine)![0].length
        const listMatch = /^[ \t]*-[ \t]+(.+)$/.exec(nextLine)

        if (!isNestedMapping && listMatch) {
          const item = unquoteScalar(listMatch[1])

          if (item !== '') {
            items.push(item)
          }

          next++
          continue
        }

        if (items.length === 0 && nextIndent > keyIndent) {
          isNestedMapping = true
          next++
          continue
        }

        break
      }

      if (items.length > 0) {
        fields[key] = items
        index = next - 1
      } else if (isNestedMapping) {
        // Ignore nested YAML objects rather than letting their indented keys overwrite top-level fields.
        index = next - 1
      } else {
        fields[key] = ''
      }

      continue
    }

    if (
      rawValue === '|' ||
      rawValue === '>' ||
      rawValue === '|-' ||
      rawValue === '>-' ||
      rawValue === '|+' ||
      rawValue === '>+'
    ) {
      const folded = rawValue.startsWith('>')
      const keyIndent = /^[ \t]*/.exec(line)![0].length
      const blockLines: string[] = []
      let next = index + 1
      let indent: number | undefined

      while (next < lines.length) {
        const nextLine = lines[next]

        if (nextLine.trim() === '') {
          blockLines.push('')
          next++
          continue
        }

        const leading = /^[ \t]*/.exec(nextLine)![0].length

        if (leading <= keyIndent) {
          break
        }

        indent ??= leading
        blockLines.push(nextLine.slice(Math.min(indent, leading)))
        next++
      }

      while (blockLines.at(-1) === '') {
        blockLines.pop()
      }

      fields[key] = folded ? foldBlockLines(blockLines) : blockLines.join('\n').trim()
      index = next - 1
      continue
    }

    const inlineArray = parseInlineArray(rawValue)

    if (inlineArray !== undefined) {
      fields[key] = inlineArray
      continue
    }

    fields[key] = unquoteScalar(rawValue)
  }

  return fields
}

function foldBlockLines(blockLines: string[]): string {
  const paragraphs: string[] = []
  let current: string[] = []

  for (const blockLine of blockLines) {
    if (blockLine === '') {
      if (current.length > 0) {
        paragraphs.push(current.join(' '))
        current = []
      }
    } else {
      current.push(blockLine)
    }
  }

  if (current.length > 0) {
    paragraphs.push(current.join(' '))
  }

  return paragraphs.join('\n').trim()
}

export function isValidGuideId(id: string): boolean {
  if (id === '' || /\s/.test(id)) {
    return false
  }

  const segments = id.split('/')

  return segments.every((segment) => segment !== '' && segment !== '.' && segment !== '..')
}

function humanizeId(id: string): string {
  const segment = id.split('/').at(-1) ?? id
  const words = segment.replaceAll(/[-_]+/g, ' ').trim().split(/\s+/).filter(Boolean)

  if (words.length === 0) {
    return id
  }

  return words.map((word) => word[0].toUpperCase() + word.slice(1)).join(' ')
}

function extractFirstParagraph(body: string): string | undefined {
  const lines = body.split('\n')
  const paragraph: string[] = []
  let inFence = false
  let fenceChar = ''
  let fenceLength = 0

  for (const line of lines) {
    const trimmed = line.trim()

    const fenceMatch = /^(`{3,}|~{3,})(.*)$/.exec(trimmed)

    if (fenceMatch) {
      const marker = fenceMatch[1]
      const rest = fenceMatch[2].trim()

      if (!inFence) {
        if (paragraph.length > 0) {
          break
        }

        inFence = true
        fenceChar = marker[0]
        fenceLength = marker.length
      } else if (marker[0] === fenceChar && marker.length >= fenceLength && rest === '') {
        inFence = false
        fenceChar = ''
        fenceLength = 0
      }

      continue
    }

    if (inFence) {
      continue
    }

    if (trimmed === '') {
      if (paragraph.length > 0) {
        break
      }

      continue
    }

    if (paragraph.length > 0 && /^(?:=+|-+)$/.test(trimmed)) {
      paragraph.length = 0
      continue
    }

    const isBlockSyntax =
      /^#{1,6}[ \t]/.test(trimmed) ||
      trimmed.startsWith('>') ||
      trimmed.startsWith('|') ||
      /^([-*_])(?:\s*\1){2,}$/.test(trimmed) ||
      /^[-*+][ \t]/.test(trimmed) ||
      /^\d+\.[ \t]/.test(trimmed)

    if (isBlockSyntax) {
      if (paragraph.length > 0) {
        break
      }

      continue
    }

    paragraph.push(trimmed)
  }

  return paragraph.length > 0 ? paragraph.join(' ') : undefined
}

function trimBlankLines(text: string): string {
  const lines = text.split('\n')
  let start = 0
  let end = lines.length

  while (start < end && lines[start].trim() === '') {
    start++
  }

  while (end > start && lines[end - 1].trim() === '') {
    end--
  }

  return lines.slice(start, end).join('\n')
}

/**
 * Parses a Markdown guide file (with optional YAML frontmatter) into a `GuideInfo`.
 * Pure and edge/browser-safe: filesystem reading happens in `@recontentapp/core/node`.
 */
export function parseGuideMarkdown(
  raw: string,
  fallback: { id: string; sourceFilePath: string },
): { guide: GuideInfo; warnings: GuideWarning[] } {
  const withoutBom = raw.startsWith('\uFEFF') ? raw.slice(1) : raw
  const normalized = withoutBom.replaceAll('\r\n', '\n').replaceAll('\r', '\n')
  const warnings: GuideWarning[] = []
  let fields: Record<string, FrontmatterValue> = {}
  let body = normalized

  const emptyFmMatch = EMPTY_FRONTMATTER_RE.exec(normalized)

  if (emptyFmMatch) {
    body = normalized.slice(emptyFmMatch[0].length)
  } else {
    const fmMatch = FRONTMATTER_RE.exec(normalized)

    if (fmMatch) {
      fields = parseFrontmatterBlock(fmMatch[1], fallback.sourceFilePath, warnings)
      body = normalized.slice(fmMatch[0].length)
    }
  }

  let id = fallback.id

  if (fields.id !== undefined) {
    const candidate = typeof fields.id === 'string' ? fields.id.trim() : ''

    if (isValidGuideId(candidate)) {
      id = candidate
    } else {
      warnings.push({
        message: `${fallback.sourceFilePath}: frontmatter "id" must be a non-empty path without whitespace, empty segments, or relative segments; falling back to "${fallback.id}".`,
        guide: fallback.id,
      })
    }
  }

  const trimmedBody = trimBlankLines(body)
  const bodyLines = trimmedBody.split('\n')
  const h1Match = bodyLines[0] ? LEADING_H1_RE.exec(bodyLines[0]) : undefined
  const h1Title = h1Match?.[1]?.trim()

  let title: string | undefined

  if (fields.title !== undefined) {
    if (typeof fields.title === 'string' && fields.title.trim() !== '') {
      title = fields.title.trim()
    } else {
      warnings.push({
        message: `${fallback.sourceFilePath}: frontmatter "title" must be a non-empty string.`,
        guide: id,
      })
    }
  }

  title ??= h1Title || humanizeId(id)

  // Strip a duplicate leading H1 when it matches the resolved title so headings aren't repeated.
  let content = trimmedBody

  if (h1Title && h1Title.toLowerCase() === title.toLowerCase()) {
    content = trimBlankLines(bodyLines.slice(1).join('\n'))
  }

  let description: string | undefined

  if (fields.description !== undefined) {
    if (typeof fields.description === 'string' && fields.description.trim() !== '') {
      description = fields.description.trim()
    } else {
      warnings.push({
        message: `${fallback.sourceFilePath}: frontmatter "description" must be a non-empty string.`,
        guide: id,
      })
    }
  }

  description ??= extractFirstParagraph(content)

  let category: string | undefined

  if (fields.category !== undefined) {
    if (typeof fields.category === 'string' && fields.category.trim() !== '') {
      category = fields.category.trim()
    } else {
      warnings.push({
        message: `${fallback.sourceFilePath}: frontmatter "category" must be a non-empty string.`,
        guide: id,
      })
    }
  }

  let order: number | undefined

  if (fields.order !== undefined) {
    const parsed =
      typeof fields.order === 'string' && fields.order.trim() !== ''
        ? Number(fields.order.trim())
        : Number.NaN

    if (Number.isFinite(parsed)) {
      order = parsed
    } else {
      warnings.push({
        message: `${fallback.sourceFilePath}: frontmatter "order" must be a finite number.`,
        guide: id,
      })
    }
  }

  let tags: string[] | undefined

  if (fields.tags !== undefined) {
    if (Array.isArray(fields.tags)) {
      const cleaned = [...new Set(fields.tags.map((tag) => tag.trim()).filter(Boolean))]

      if (cleaned.length > 0) {
        tags = cleaned
      }
    } else if (typeof fields.tags === 'string' && fields.tags.trim() !== '') {
      tags = [fields.tags.trim()]
    } else {
      warnings.push({
        message: `${fallback.sourceFilePath}: frontmatter "tags" must be a list of strings.`,
        guide: id,
      })
    }
  }

  let deprecated: true | string | undefined

  if (fields.deprecated !== undefined) {
    if (typeof fields.deprecated === 'string') {
      const lower = fields.deprecated.trim().toLowerCase()

      if (lower === 'true') {
        deprecated = true
      } else if (lower === 'false' || lower === '') {
        deprecated = undefined
      } else {
        deprecated = fields.deprecated.trim()
      }
    } else {
      warnings.push({
        message: `${fallback.sourceFilePath}: frontmatter "deprecated" must be a boolean or string.`,
        guide: id,
      })
    }
  }

  const guide: GuideInfo = {
    id,
    title,
    ...(description !== undefined ? { description } : {}),
    ...(category !== undefined ? { category } : {}),
    ...(order !== undefined ? { order } : {}),
    ...(tags !== undefined ? { tags } : {}),
    ...(deprecated !== undefined ? { deprecated } : {}),
    sourceFilePath: fallback.sourceFilePath,
    content,
  }

  return { guide, warnings }
}

/** Sorts guides by frontmatter `order` (ascending), then `title`, then `id`. */
export function sortGuides(guides: readonly GuideInfo[]): GuideInfo[] {
  return [...guides].toSorted((a, b) => {
    const orderA = a.order ?? Number.POSITIVE_INFINITY
    const orderB = b.order ?? Number.POSITIVE_INFINITY

    if (orderA !== orderB) {
      return orderA - orderB
    }

    return a.title.localeCompare(b.title) || a.id.localeCompare(b.id)
  })
}

/**
 * Guides grouped by `category`. Categories are ordered by the lowest `order`
 * among their guides, then alphabetically, with uncategorised guides last.
 * A single group without a category when none of them has one.
 */
export function groupGuidesByCategory(
  guides: readonly GuideInfo[],
): { category?: string; guides: GuideInfo[] }[] {
  const groups = new Map<string | undefined, GuideInfo[]>()

  for (const guide of sortGuides(guides)) {
    const group = groups.get(guide.category)

    if (group) {
      group.push(guide)
    } else {
      groups.set(guide.category, [guide])
    }
  }

  function minOrder(members: GuideInfo[]): number {
    let min = Number.POSITIVE_INFINITY

    for (const member of members) {
      if (member.order !== undefined && member.order < min) {
        min = member.order
      }
    }

    return min
  }

  return [...groups]
    .toSorted(([catA, listA], [catB, listB]) => {
      if (catA === undefined) {
        return 1
      }

      if (catB === undefined) {
        return -1
      }

      const minA = minOrder(listA)
      const minB = minOrder(listB)

      if (minA !== minB) {
        return minA - minB
      }

      return catA.localeCompare(catB)
    })
    .map(([category, inGroup]) => Object.assign(category ? { category } : {}, { guides: inGroup }))
}
