import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { afterAll, describe, expect, test } from '@jest/globals'

import {
  groupGuidesByCategory,
  parseGuideMarkdown,
  renderGuideMarkdown,
  sortGuides,
  type GuideInfo,
} from '../src/index.js'
import { GuideLoadError, loadGuides } from '../src/node.js'

const tempDirs: string[] = []

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'recontent-guides-'))
  tempDirs.push(dir)

  return dir
}

function writeFiles(root: string, files: Record<string, string>): void {
  for (const [rel, content] of Object.entries(files)) {
    const target = path.join(root, rel)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, content, 'utf8')
  }
}

afterAll(() => {
  for (const dir of tempDirs) {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('parseGuideMarkdown', () => {
  test('parses frontmatter fields and strips duplicate leading H1', () => {
    const raw = [
      '---',
      'id: toast-api',
      'title: "Toast: notifications"',
      'description: Imperative toast API for transient feedback.',
      'category: Patterns',
      'order: 2',
      'tags: [notifications, "snackbar", feedback]',
      '---',
      '',
      '# Toast: notifications',
      '',
      'Call `toast.success("Saved")` after mutations.',
    ].join('\n')

    const { guide, warnings } = parseGuideMarkdown(raw, {
      id: 'toast',
      sourceFilePath: 'docs/guides/toast.md',
    })

    expect(warnings).toEqual([])
    expect(guide).toEqual({
      id: 'toast-api',
      title: 'Toast: notifications',
      description: 'Imperative toast API for transient feedback.',
      category: 'Patterns',
      order: 2,
      tags: ['notifications', 'snackbar', 'feedback'],
      sourceFilePath: 'docs/guides/toast.md',
      content: 'Call `toast.success("Saved")` after mutations.',
    })
  })

  test('infers title from H1 or id and description from first paragraph when frontmatter is absent', () => {
    const withH1 = parseGuideMarkdown(
      '# Form conventions\n\nAlways validate on submit and preserve user input.\n\n## Fields\n\nUse Field.',
      { id: 'forms', sourceFilePath: 'docs/forms.md' },
    )
    expect(withH1.guide.title).toBe('Form conventions')
    expect(withH1.guide.description).toBe('Always validate on submit and preserve user input.')
    expect(withH1.guide.content).not.toContain('# Form conventions')

    const withoutH1 = parseGuideMarkdown(
      '````md\n```ts\ntoast.info("Hi")\n```\n````\n\n| Key | Value |\n| --- | --- |\n| a | b |\n\nUse `useGrid` for server-side sorting.',
      { id: 'patterns/data-grid', sourceFilePath: 'docs/patterns/data-grid.md' },
    )
    expect(withoutH1.guide.title).toBe('Data Grid')
    expect(withoutH1.guide.description).toBe('Use `useGrid` for server-side sorting.')
  })

  test('supports multiline tags, deprecation strings/booleans, and warns on bad values', () => {
    const raw = [
      '---',
      'title: Legacy Forms',
      'order: nope',
      'deprecated: Use the Form guide instead.',
      'tags:',
      '  - forms',
      '  - legacy',
      '---',
      '',
      'Old guidance.',
    ].join('\r\n')

    const { guide, warnings } = parseGuideMarkdown(raw, {
      id: 'legacy-forms',
      sourceFilePath: 'docs/legacy-forms.md',
    })

    expect(guide.deprecated).toBe('Use the Form guide instead.')
    expect(guide.tags).toEqual(['forms', 'legacy'])
    expect(guide.order).toBeUndefined()
    expect(warnings).toHaveLength(1)
    expect(warnings[0].message).toContain('"order" must be a finite number')
  })

  test('handles UTF-8 BOM, inline comments, and ignores nested YAML mappings', () => {
    const raw = [
      '\uFEFF---',
      'id: toast # primary id',
      'order: 3 # sort order',
      'deprecated: true # use v2',
      'tags: [notifications, "feedback #1"] # keywords',
      'meta:',
      '  id: should-not-overwrite',
      '  order: 99',
      '---',
      '',
      'Body text.',
    ].join('\n')

    const { guide, warnings } = parseGuideMarkdown(raw, {
      id: 'fallback',
      sourceFilePath: 'docs/toast.md',
    })

    expect(warnings).toEqual([])
    expect(guide.id).toBe('toast')
    expect(guide.order).toBe(3)
    expect(guide.deprecated).toBe(true)
    expect(guide.tags).toEqual(['notifications', 'feedback #1'])

    const foldedAndBadId = parseGuideMarkdown(
      [
        '---',
        'id: /bad//id',
        'description: >',
        '  First line',
        '  continued.',
        '',
        '  Second paragraph.',
        '---',
        'Body.',
      ].join('\n'),
      { id: 'fallback', sourceFilePath: 'docs/folded.md' },
    )
    expect(foldedAndBadId.guide.id).toBe('fallback')
    expect(foldedAndBadId.guide.description).toBe('First line continued.\nSecond paragraph.')
    expect(foldedAndBadId.warnings).toHaveLength(1)
  })

  test('handles apostrophes before comments, indented block scalars, Setext headings, empty frontmatter, and indented code blocks', () => {
    const apostrophe = parseGuideMarkdown(
      [
        '---',
        "title: What's new # internal note",
        "tags: [what's-new, 'keep # hash'] # tag note",
        '  description: |',
        '    First line',
        '  deprecated: true',
        '---',
        '',
        'Body.',
      ].join('\n'),
      { id: 'whats-new', sourceFilePath: 'docs/whats-new.md' },
    )
    expect(apostrophe.guide.title).toBe("What's new")
    expect(apostrophe.guide.tags).toEqual(["what's-new", 'keep # hash'])
    expect(apostrophe.guide.description).toBe('First line')
    expect(apostrophe.guide.deprecated).toBe(true)

    const setext = parseGuideMarkdown('Keyboard shortcuts\n===\n\nPress Cmd+K to search.\n', {
      id: 'shortcuts',
      sourceFilePath: 'docs/shortcuts.md',
    })
    expect(setext.guide.description).toBe('Press Cmd+K to search.')

    const emptyFm = parseGuideMarkdown('---\n---\nIntro paragraph.\n\n---\n\nAfter break.\n', {
      id: 'empty',
      sourceFilePath: 'docs/empty.md',
    })
    expect(emptyFm.guide.content).toBe('Intro paragraph.\n\n---\n\nAfter break.')

    const indentedCode = parseGuideMarkdown('# Indented\n\n    const x = 1\n    const y = 2\n', {
      id: 'indented',
      sourceFilePath: 'docs/indented.md',
    })
    expect(indentedCode.guide.content).toBe('    const x = 1\n    const y = 2')

    const leadingIndentedCode = parseGuideMarkdown('\n    const a = 1\n    const b = 2\n', {
      id: 'code',
      sourceFilePath: 'docs/code.md',
    })
    expect(leadingIndentedCode.guide.content).toBe('    const a = 1\n    const b = 2')
  })
})

describe('loadGuides', () => {
  test('discovers directories, files, globs, exclusions, and derives clean IDs', () => {
    const root = makeTempDir()
    writeFiles(root, {
      'docs/guides/toast.md':
        '---\ntitle: Toast API\ncategory: Patterns\norder: 1\n---\nUse `toast.success()`.',
      'docs/guides/forms/index.md':
        '---\ncategory: Patterns\norder: 2\n---\n# Forms\n\nForm rules.',
      'docs/guides/drafts/wip.md': '# Draft',
      'src/grid/README.md': '# Data Grid\n\nServer pagination.',
    })

    const loaded = loadGuides({
      root,
      config: {
        include: ['docs/guides', 'src/**/README.md'],
        exclude: ['**/drafts/**'],
      },
    })

    expect(loaded.warnings).toEqual([])
    expect(loaded.guides.map((g) => [g.id, g.title, g.sourceFilePath])).toEqual([
      ['toast', 'Toast API', 'docs/guides/toast.md'],
      ['forms', 'Forms', 'docs/guides/forms/index.md'],
      ['grid', 'Data Grid', 'src/grid/README.md'],
    ])
    expect(loaded.watch).toHaveLength(3)
    expect(loaded.watchDirs.length).toBeGreaterThanOrEqual(2)
  })

  test('throws on missing literal path and duplicate guide IDs', () => {
    const root = makeTempDir()
    let missingError: unknown

    try {
      loadGuides({ root, config: { include: ['does-not-exist/guides'] } })
    } catch (error) {
      missingError = error
    }

    expect(missingError).toBeInstanceOf(GuideLoadError)
    expect((missingError as GuideLoadError).message).toMatch(/not found/)
    expect((missingError as GuideLoadError).watchDirs).toContain(root)

    writeFiles(root, {
      'a/toast.md': '# Toast A',
      'b/toast.md': '# Toast B',
    })
    let duplicateError: unknown

    try {
      loadGuides({ root, config: { include: ['a/toast.md', 'b/toast.md'] } })
    } catch (error) {
      duplicateError = error
    }

    expect(duplicateError).toBeInstanceOf(GuideLoadError)
    expect((duplicateError as GuideLoadError).message).toMatch(/Duplicate guide id "toast"/)
    expect((duplicateError as GuideLoadError).watch).toHaveLength(2)
    expect((duplicateError as GuideLoadError).watchDirs).toHaveLength(2)

    writeFiles(root, { 'src/index.ts': 'export const x = 1' })
    expect(() => loadGuides({ root, config: { include: ['src/index.ts'] } })).toThrow(
      /not a markdown file/,
    )

    const outside = makeTempDir()
    writeFiles(outside, { 'secret.md': '# Secret' })
    expect(() =>
      loadGuides({
        root,
        config: { include: [path.relative(root, path.join(outside, 'secret.md'))] },
      }),
    ).toThrow(/escapes the project root/)
    expect(() => loadGuides({ root, config: { include: ['../*.md'] } })).toThrow(
      /escapes the project root/,
    )
  })

  test('handles trailing-slash excludes, symlinks, hidden roots, and single-level glob watch dirs', () => {
    const root = makeTempDir()
    const outside = makeTempDir()
    writeFiles(outside, { 'escaped.md': '# Escaped' })
    writeFiles(root, {
      'docs/guides/toast.md': '# Toast',
      'docs/guides/drafts/wip.md': '# WIP',
      'shared/linked.md': '# Linked Guide',
      '.docs/hidden.md': '# Hidden Root',
      'src/forms/button.ts': 'export const Button = () => null',
      'src/toast/GUIDE.md': '# Toast Guide',
    })
    fs.symlinkSync(path.join(root, 'shared/linked.md'), path.join(root, 'docs/guides/linked.md'))
    fs.symlinkSync(path.join(outside, 'escaped.md'), path.join(root, 'docs/guides/escaped-link.md'))

    const loaded = loadGuides({
      root,
      config: {
        include: ['docs/guides', 'src/*/GUIDE.md', '.docs/**/*.md'],
        exclude: ['docs/guides/drafts/'],
      },
    })

    expect(loaded.guides.map((g) => g.id)).toEqual(['hidden', 'linked', 'toast', 'toast/guide'])
    expect(loaded.watchDirs).toContain(path.join(root, 'src/forms'))
  })

  test('supports ..-prefixed directories, symlink aliases before matching glob paths, and missing glob ancestors', () => {
    const root = makeTempDir()
    writeFiles(root, {
      '..guides/intro.md': '# Intro',
      'src/z-real/guide.md': '# Real Guide',
    })
    fs.symlinkSync(path.join(root, 'src/z-real'), path.join(root, 'src/a-link'))

    const loaded = loadGuides({
      root,
      config: {
        include: ['..guides', 'src/z*/guide.md', 'missing/nested/*.md'],
      },
    })

    expect(loaded.guides.map((g) => g.id)).toEqual(['intro', 'z-real/guide'])
    expect(loaded.watchDirs).toContain(root)
  })

  test('groups categories by lowest member order then alphabetically, uncategorized last', () => {
    const guides: GuideInfo[] = [
      { id: 'misc', title: 'Misc', sourceFilePath: 'misc.md', content: '' },
      {
        id: 'forms',
        title: 'Forms',
        category: 'Patterns',
        order: 2,
        sourceFilePath: 'forms.md',
        content: '',
      },
      {
        id: 'intro',
        title: 'Intro',
        category: 'Getting Started',
        order: 1,
        sourceFilePath: 'intro.md',
        content: '',
      },
      {
        id: 'toast',
        title: 'Toast',
        category: 'Patterns',
        order: 1,
        sourceFilePath: 'toast.md',
        content: '',
      },
    ]

    expect(sortGuides(guides).map((g) => g.id)).toEqual(['intro', 'toast', 'forms', 'misc'])
    expect(
      groupGuidesByCategory(guides).map((g) => [g.category, g.guides.map((x) => x.id)]),
    ).toEqual([
      ['Getting Started', ['intro']],
      ['Patterns', ['toast', 'forms']],
      [undefined, ['misc']],
    ])

    // Categories with no explicit `order` sort alphabetically (not left in title insertion order).
    const unordered: GuideInfo[] = [
      { id: 'a', title: 'Alpha', category: 'Zebra', sourceFilePath: 'a.md', content: '' },
      { id: 'b', title: 'Beta', category: 'Apple', sourceFilePath: 'b.md', content: '' },
    ]
    expect(groupGuidesByCategory(unordered).map((g) => g.category)).toEqual(['Apple', 'Zebra'])
  })

  test('renderGuideMarkdown fences body content and renders deprecation notice', () => {
    const md = renderGuideMarkdown(
      {
        id: 'toast',
        title: 'Toast API',
        description: 'Transient feedback.',
        category: 'Patterns',
        tags: ['notifications'],
        deprecated: 'Use Banner instead.',
        sourceFilePath: 'docs/toast.md',
        content: '## Usage\n\n```ts\ntoast.success("ok")\n```',
      },
      2,
    )

    expect(md).toContain('## Toast API')
    expect(md).toContain('> **Deprecated, do not use.** Use Banner instead.')
    expect(md).toContain(
      'ID: `toast` · Category: Patterns · Tags: `notifications` · Source: `docs/toast.md`',
    )
    expect(md).toContain('````md\n## Usage')

    const blockDesc = renderGuideMarkdown(
      {
        id: 'setup',
        title: 'Setup',
        description: '# Setup heading',
        sourceFilePath: 'docs/setup.md',
        content: 'Body.',
      },
      2,
    )
    expect(blockDesc).toContain('\n\\# Setup heading\n')
  })
})
