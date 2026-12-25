import { PluginContext } from '@recontentapp/core'

import { posixRelative, posixResolve } from '../shared/posix-path.js'

export type StorybookOptions = {
  /**
   * Storybook's build output (`storybook build`), relative to the config file. Its `index.json` is read to
   * find the stories of each component's `@stories` files, so Storybook must be built before the docs.
   */
  buildDir: string
  /** Where that build is served, e.g. `https://ds.acme.com/storybook`. Stories are embedded from there. */
  url: string
  /** The directory Storybook runs from, relative to the config file, which its `importPath`s are relative to. Defaults to the config's. */
  root?: string
}

export type Story = { id: string; name: string }

type IndexEntry = { type?: string; id?: string; name?: string; importPath?: string }

type FsReader = (file: string) => string

function defaultReadFile(): FsReader | undefined {
  const proc = globalThis.process as
    | { getBuiltinModule?: (id: string) => { readFileSync?: (p: string, enc: string) => string } }
    | undefined
  const fsMod = proc?.getBuiltinModule?.('node:fs')

  if (typeof fsMod?.readFileSync === 'function') {
    const readFileSync = fsMod.readFileSync

    return (file: string) => readFileSync(file, 'utf8')
  }

  return undefined
}

function readIndex(
  ctx: PluginContext,
  file: string,
  readFile: FsReader | undefined,
): IndexEntry[] | undefined {
  if (!readFile) {
    ctx.logger.warn(
      `docs: ${posixRelative(ctx.root, file)} cannot be read in this environment, components are documented without stories.`,
    )

    return undefined
  }

  try {
    const { entries } = JSON.parse(readFile(file)) as { entries?: unknown }

    if (entries && typeof entries === 'object') {
      return Object.values(entries)
    }
  } catch {
    // Reported below.
  }

  ctx.logger.warn(
    `docs: ${posixRelative(ctx.root, file)} is missing or not a Storybook index, components are documented without stories. Build Storybook first.`,
  )

  return undefined
}

/** The stories of each component, by component name, in the order of Storybook's index. */
export function loadStories(
  ctx: PluginContext,
  storybook: StorybookOptions | undefined,
  readFile: FsReader | undefined = defaultReadFile(),
): Map<string, Story[]> {
  const stories = new Map<string, Story[]>()
  const components = ctx.components?.filter((component) => component.stories?.length)

  if (!storybook || !components?.length) {
    return stories
  }

  const indexPath = posixResolve(ctx.root, storybook.buildDir, 'index.json')
  ctx.addWatchFile(indexPath)
  const entries = readIndex(ctx, indexPath, readFile)

  if (!entries) {
    return stories
  }

  const storybookRoot = posixResolve(ctx.root, storybook.root ?? '.')
  const byFile = new Map<string, Story[]>()

  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') {
      continue
    }

    const { type, id, name, importPath } = entry

    if (type !== 'story' || !id || !name || !importPath) {
      continue
    }

    const file = posixRelative(ctx.root, posixResolve(storybookRoot, importPath))
    let list = byFile.get(file)

    if (!list) {
      list = []
      byFile.set(file, list)
    }

    list.push({ id, name })
  }

  for (const component of components) {
    const found = component.stories!.flatMap((file) => {
      const inFile = byFile.get(file)

      if (!inFile) {
        ctx.logger.warn(
          `docs: ${component.name}: no story of ${file} in Storybook's index. Is \`storybook.root\` right?`,
        )
      }

      return inFile ?? []
    })

    if (found.length > 0) {
      stories.set(component.name, found)
    }
  }

  return stories
}
