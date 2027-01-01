import fs from 'node:fs'
import path from 'node:path'

import type TS from 'typescript'

import { ts } from '../ts-lazy.js'
import { Analysis } from './analysis.js'
import { Documentation, ExampleInfo, ExternalLink } from './model.js'

/** Link names found in the comment, resolved against the known components and types once all are described. */
export type PendingLinks = {
  linkTargets?: string[]
  /** Those of the `@deprecated` text only. */
  replacementTargets?: string[]
}

type JsDoc = Documentation &
  PendingLinks & {
    defaultValue?: string
    /** Absolute paths of the existing files of the `@stories` tags. Only components keep them. */
    storiesFiles?: string[]
  }

type Rendered = { text: string; targets: string[] }

/**
 * Display parts as text, with `{@link X}` as `` `X` `` (or its label) and the
 * names it points to on the side. The checker only resolves links to symbols
 * in scope of the comment (`linkName`); the others come back as the raw
 * `linkText`, whose first word is the name.
 */
function render(parts: TS.SymbolDisplayPart[] | undefined): Rendered {
  let text = ''
  const targets: string[] = []
  let link: { name?: string; label: string } | undefined

  for (const part of parts ?? []) {
    if (part.kind === 'link' && part.text.startsWith('{@link')) {
      link = { label: '' }
    } else if (!link) {
      text += part.text
    } else if (part.kind === 'linkName') {
      link.name = part.text.trim()
    } else if (part.kind === 'linkText') {
      link.label += part.text
    } else if (part.kind === 'link') {
      let { name, label } = link
      label = label.trim()

      if (label.startsWith('|')) {
        label = label.slice(1).trim()
      }

      if (!name) {
        const pipeIndex = label.indexOf('|')

        if (pipeIndex !== -1) {
          name = label.slice(0, pipeIndex).trim()
          label = label.slice(pipeIndex + 1).trim()
        } else {
          ;[name = '', label = ''] = label.split(/\s+(.*)/s, 2)
        }
      }

      if (name && /^https?:\/\//i.test(name)) {
        text += label ? `${label} (${name})` : name
      } else {
        if (name) {
          targets.push(name)
        }

        text += label || (name ? `\`${name}\`` : '')
      }

      link = undefined
    }
  }

  return { text: text.trim(), targets }
}

function dedent(text: string): string {
  const lines = text
    .replaceAll('\r\n', '\n')
    .replace(/\s+$/, '')
    .replace(/^\s*\n/, '')
    .split('\n')
  const indent = Math.min(
    ...lines.filter((line) => line.trim()).map((line) => /^\s*/.exec(line)![0].length),
  )

  return lines.map((line) => line.slice(indent)).join('\n')
}

function relativePath(text: string): string | undefined {
  return /^\s*(\.\.?\/\S*)\s*$/.exec(text)?.[1]
}

/** `<caption>Title</caption>` then the code, optionally fenced, or a `./relative` path to a file holding it. */
function parseExample(text: string): { title?: string; code?: string; file?: string } | undefined {
  let body = text
  const caption = /^\s*<caption>([\s\S]*?)<\/caption>\s*/.exec(body)

  if (caption) {
    body = body.slice(caption[0].length)
  }

  const title = caption?.[1]?.trim()
  const named = title ? { title } : {}
  const file = relativePath(body)

  if (file) {
    return { ...named, file }
  }

  const fenced = /^\s*```[^\n]*\n([\s\S]*?)\n?\s*```\s*$/.exec(body)
  const code = dedent(fenced ? fenced[1] : body)

  return code ? { ...named, code } : undefined
}

/** `<caption>Title</caption> https://…`, the caption being optional. Only absolute http(s) URLs: they end up in `href`s. */
function parseLink(text: string): ExternalLink | undefined {
  const caption = /^\s*<caption>([\s\S]*?)<\/caption>\s*/.exec(text)
  const title = caption?.[1]?.trim()
  const url = text.slice(caption?.[0].length ?? 0).trim()

  if (!URL.canParse(url) || !/^https?:$/.test(new URL(url).protocol)) {
    return undefined
  }

  return { ...(title ? { title } : {}), url }
}

/** A tag's `./relative` path, resolved against the directory of the declaration. */
function resolveFile(symbol: TS.Symbol, file: string): string {
  const declaration = symbol.declarations?.[0]

  return path.resolve(declaration ? path.dirname(declaration.getSourceFile().fileName) : '.', file)
}

/** The file an `@example` or `@usage` tag points to, read verbatim, or a warning and nothing when it can't be. */
function readFile(
  analysis: Analysis,
  symbol: TS.Symbol,
  tag: string,
  file: string,
  component: string | undefined,
): string | undefined {
  const absolute = resolveFile(symbol, file)

  try {
    const code = fs.readFileSync(absolute, 'utf8').trimEnd()
    analysis.docFiles.add(absolute)

    return code || undefined
  } catch {
    analysis.missingDocFiles?.add(absolute)
    analysis.warnings.push({
      message: `${symbol.getName()}: @${tag} file ${file} not found.`,
      component,
    })

    return undefined
  }
}

function rawExampleTagTexts(symbol: TS.Symbol): string[] | undefined {
  const results: string[] = []

  for (const decl of symbol.declarations ?? []) {
    const sf = decl.getSourceFile()
    const astTags = ts.getJSDocTags(decl)

    for (const astTag of astTags) {
      if (astTag.tagName.text !== 'example') {
        continue
      }

      const raw = sf.text
        .slice(astTag.tagName.end, astTag.end)
        .replace(/\s*\*\/\s*$/, '')
        .split(/\r?\n/)
        .map((line, index) => (index === 0 ? line : line.replace(/^\s*\*\s?/, '')))
        .join('\n')

      results.push(raw)
    }
  }

  return results.length > 0 ? results : undefined
}

/**
 * Lightweight doc-file collector for `checkOnly` introspection: records existing
 * `@usage`, `@example`, and `@stories` file paths into `analysis.docFiles` without
 * reading file contents or expanding full JSDoc metadata, so `recontent check`
 * consistently excludes DS stories and examples whether using the full or `-check` cache.
 */
export function collectDocFiles(analysis: Analysis, symbol: TS.Symbol): void {
  const { checker } = analysis
  const tags = symbol.getJsDocTags(checker)

  function recordIfFile(file: string | undefined) {
    if (!file) {
      return
    }

    const absolute = resolveFile(symbol, file)

    if (fs.statSync(absolute, { throwIfNoEntry: false })?.isFile()) {
      analysis.docFiles.add(absolute)
    }
  }

  for (const tag of tags) {
    if (tag.name === 'usage' || tag.name === 'stories') {
      recordIfFile(relativePath(ts.displayPartsToString(tag.text)))
    }
  }

  const rawExamples = rawExampleTagTexts(symbol)
  const exampleTexts =
    rawExamples ??
    tags
      .filter((candidate) => candidate.name === 'example')
      .map((candidate) => ts.displayPartsToString(candidate.text))

  for (const text of exampleTexts) {
    const parsed = parseExample(text)

    if (parsed?.file) {
      recordIfFile(parsed.file)
    }
  }
}

/** `component` is the component the symbol is, or belongs to, so that warnings about its documentation can be tied to it. */
export function jsDoc(analysis: Analysis, symbol: TS.Symbol, component?: string): JsDoc {
  const { checker } = analysis
  const tags = symbol.getJsDocTags(checker)
  function tag(name: string) {
    return tags.find((candidate) => candidate.name === name)
  }

  function plain(name: string) {
    const found = tag(name)

    return found && ts.displayPartsToString(found.text).trim()
  }

  const description = render(symbol.getDocumentationComment(checker))
  const renderedUsage = render(tag('usage')?.text)
  const usageFile = relativePath(renderedUsage.text)
  // The file is markdown, where `{@link}` is plain text: no link targets to resolve.
  const usage: Rendered = usageFile
    ? { text: readFile(analysis, symbol, 'usage', usageFile, component) ?? '', targets: [] }
    : renderedUsage
  const deprecatedTag = tag('deprecated')
  const deprecated = deprecatedTag && render(deprecatedTag.text)
  const experimentalTag = tag('experimental')
  const experimental = experimentalTag && render(experimentalTag.text)
  const defaultValue = plain('default') || plain('defaultValue')
  const rawExamples = rawExampleTagTexts(symbol)
  const exampleTexts =
    rawExamples ??
    tags
      .filter((candidate) => candidate.name === 'example')
      .map((candidate) => ts.displayPartsToString(candidate.text))
  const examples = exampleTexts
    .map((text) => parseExample(text))
    .flatMap((example): ExampleInfo[] => {
      if (!example) {
        return []
      }

      const { file, title } = example
      const code = file ? readFile(analysis, symbol, 'example', file, component) : example.code

      return code ? [{ ...(title ? { title } : {}), code }] : []
    })
  const externalLinks = tags
    .filter((candidate) => candidate.name === 'link')
    .flatMap((candidate): ExternalLink[] => {
      const text = ts.displayPartsToString(candidate.text)
      const link = parseLink(text)

      if (!link) {
        analysis.warnings.push({
          message: `${symbol.getName()}: @link ${text} is not an http(s) URL.`,
          component,
        })
      }

      return link ? [link] : []
    })
  const storiesFiles = tags
    .filter((candidate) => candidate.name === 'stories')
    .flatMap((candidate): string[] => {
      const text = ts.displayPartsToString(candidate.text)
      const file = relativePath(text)
      const absolute = file && resolveFile(symbol, file)

      if (absolute && fs.statSync(absolute, { throwIfNoEntry: false })?.isFile()) {
        analysis.docFiles.add(absolute)

        return [absolute]
      }

      if (absolute) {
        analysis.missingDocFiles?.add(absolute)
      }

      analysis.warnings.push({
        message: file
          ? `${symbol.getName()}: @stories file ${file} not found.`
          : `${symbol.getName()}: @stories ${text} is not a ./relative path.`,
        component,
      })

      return []
    })
  const targets = [description, usage, deprecated, experimental].flatMap(
    (part) => part?.targets ?? [],
  )

  return {
    ...(description.text ? { description: description.text } : {}),
    ...(deprecated ? { deprecated: deprecated.text || true } : {}),
    ...(experimental ? { experimental: experimental.text || true } : {}),
    ...(examples.length > 0 ? { examples } : {}),
    ...(externalLinks.length > 0 ? { externalLinks } : {}),
    ...(usage.text ? { usage: usage.text } : {}),
    ...(defaultValue ? { defaultValue } : {}),
    ...(storiesFiles.length > 0 ? { storiesFiles } : {}),
    ...(targets.length > 0 ? { linkTargets: targets } : {}),
    ...(deprecated?.targets.length ? { replacementTargets: deprecated.targets } : {}),
  }
}

export function categoryOf(checker: TS.TypeChecker, symbol: TS.Symbol): string | undefined {
  const tag = symbol.getJsDocTags(checker).find((candidate) => candidate.name === 'category')

  return ts.displayPartsToString(tag?.text).trim() || undefined
}
