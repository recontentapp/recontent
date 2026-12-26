import { existsSync, rmSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { generateDesignSystem } from './generate.mjs'
import {
  BIN_PATH,
  PLAYGROUND_DIR,
  assertSanity,
  ensureBuilt,
  formatMs,
  formatRss,
  formatTable,
  getEnvironment,
  handleSaveAndCompare,
  makeTempDir,
  matchesFilter,
  measureProcess,
  parseArgs,
  printEnvHeader,
  removeDir,
  runTimedOnce,
} from './lib.mjs'

const PRESETS = {
  small: { tokens: 250, components: 30, seed: 0x3001 },
  medium: { tokens: 1000, components: 100, seed: 0x3002 },
  large: { tokens: 2500, components: 250, seed: 0x3003 },
}

function parseJsonStdout(stdout, label) {
  try {
    return JSON.parse(stdout)
  } catch (error) {
    throw new Error(`Invalid JSON from "${label}": ${error.message}\n${stdout.slice(0, 400)}`, {
      cause: error,
    })
  }
}

function parseBuildFileCount(stderr, mode, label) {
  if (mode === 'build') {
    const match = /Wrote (\d+) files?(?: \((\d+) skipped\))?/.exec(stderr)

    if (!match) {
      throw new Error(`Could not parse emitted file count from "${label}":\n${stderr.slice(-400)}`)
    }

    return Number.parseInt(match[1], 10) + (match[2] ? Number.parseInt(match[2], 10) : 0)
  }

  const match = /(\d+) files? up to date/.exec(stderr)

  if (!match) {
    throw new Error(`Could not parse checked file count from "${label}":\n${stderr.slice(-400)}`)
  }

  return Number.parseInt(match[1], 10)
}

export async function runBuildSuite(opts) {
  ensureBuilt()
  const env = getEnvironment()
  const presetNames = opts.presets ?? ['small', 'medium', 'large']
  const runs = opts.runs ?? 3
  const timeoutSec = opts.timeout ?? 300

  if (!opts.json && !opts.silent) {
    printEnvHeader('Macro CLI: `recontent build` & `inspect`', env, `runs=${runs}`)
  }

  const results = {}
  const rows = []

  function recordBench(id, measured, sanity, note) {
    results[id] = {
      medianMs: measured.medianMs,
      minMs: measured.minMs,
      rssMb: measured.rssMb,
      sanity,
    }
    rows.push([
      id,
      formatMs(measured.medianMs),
      formatMs(measured.minMs),
      formatRss(measured.rssMb),
      note,
    ])
  }

  for (const presetName of presetNames) {
    const preset = PRESETS[presetName]

    if (!preset) {
      throw new Error(
        `Unknown preset "${presetName}". Available presets: ${Object.keys(PRESETS).join(', ')}`,
      )
    }

    const prefix = `build/${presetName}`
    const ids = {
      cold: `${prefix}/build-cold`,
      warm: `${prefix}/build-warm`,
      check: `${prefix}/build-check`,
      inspectWarm: `${prefix}/inspect-warm`,
      inspectSnapshot: `${prefix}/inspect-snapshot`,
      inspectSearch: `${prefix}/inspect-search`,
    }

    if (!Object.values(ids).some((id) => matchesFilter(id, opts.filter))) {
      continue
    }

    const dir = makeTempDir(`build-${presetName}`)

    try {
      generateDesignSystem(dir, preset)

      const needsBuiltSnapshot =
        matchesFilter(ids.warm, opts.filter) ||
        matchesFilter(ids.check, opts.filter) ||
        matchesFilter(ids.inspectWarm, opts.filter) ||
        matchesFilter(ids.inspectSnapshot, opts.filter) ||
        matchesFilter(ids.inspectSearch, opts.filter)

      if (matchesFilter(ids.cold, opts.filter)) {
        const measured = await measureProcess(process.execPath, [BIN_PATH, 'build', '--no-cache'], {
          cwd: dir,
          runs,
          timeoutSec,
          beforeEach() {
            rmSync(path.join(dir, '.recontent'), { recursive: true, force: true })
            rmSync(path.join(dir, 'dist'), { recursive: true, force: true })
          },
        })
        const emittedFiles = parseBuildFileCount(measured.lastResult.stderr, 'build', ids.cold)
        assertSanity(
          `${ids.cold}.snapshotExists`,
          existsSync(path.join(dir, 'dist/recontent.json')),
          true,
        )
        assertSanity(`${ids.cold}.files`, emittedFiles, (n) => n > 0)
        recordBench(
          ids.cold,
          measured,
          { files: emittedFiles },
          `${emittedFiles} files (${preset.tokens}t / ${preset.components}c)`,
        )
      }

      if (needsBuiltSnapshot) {
        // Seed build output & introspection cache
        await runTimedOnce(process.execPath, [BIN_PATH, 'build'], {
          cwd: dir,
          timeoutSec,
          measureRss: false,
        })
      }

      if (matchesFilter(ids.warm, opts.filter)) {
        const measured = await measureProcess(process.execPath, [BIN_PATH, 'build'], {
          cwd: dir,
          runs,
          timeoutSec,
        })
        const emittedFiles = parseBuildFileCount(measured.lastResult.stderr, 'build', ids.warm)
        assertSanity(`${ids.warm}.files`, emittedFiles, (n) => n > 0)
        recordBench(ids.warm, measured, { files: emittedFiles }, `${emittedFiles} files (warm)`)
      }

      if (matchesFilter(ids.check, opts.filter)) {
        const measured = await measureProcess(process.execPath, [BIN_PATH, 'build', '--check'], {
          cwd: dir,
          runs,
          timeoutSec,
        })
        const checkedFiles = parseBuildFileCount(measured.lastResult.stderr, 'check', ids.check)
        assertSanity(`${ids.check}.files`, checkedFiles, (n) => n > 0)
        recordBench(
          ids.check,
          measured,
          { files: checkedFiles },
          `${checkedFiles} files (CI --check)`,
        )
      }

      if (matchesFilter(ids.inspectWarm, opts.filter)) {
        const measured = await measureProcess(
          process.execPath,
          [BIN_PATH, 'inspect', '--format', 'json'],
          {
            cwd: dir,
            runs,
            timeoutSec,
          },
        )
        const payload = parseJsonStdout(measured.lastResult.stdout, ids.inspectWarm)
        const tokenCount = payload.tokens?.total ?? 0
        const compCount = payload.components?.total ?? 0
        assertSanity(`${ids.inspectWarm}.tokens`, tokenCount, (n) => n >= preset.tokens * 0.5)
        assertSanity(`${ids.inspectWarm}.components`, compCount, (n) => n >= preset.components)
        recordBench(
          ids.inspectWarm,
          measured,
          { tokens: tokenCount, components: compCount },
          `${tokenCount} tokens, ${compCount} components`,
        )
      }

      if (matchesFilter(ids.inspectSnapshot, opts.filter)) {
        const measured = await measureProcess(
          process.execPath,
          [BIN_PATH, 'inspect', '--from', 'dist/recontent.json', '--format', 'json'],
          { cwd: dir, runs, timeoutSec },
        )
        const payload = parseJsonStdout(measured.lastResult.stdout, ids.inspectSnapshot)
        const tokenCount = payload.tokens?.total ?? 0
        const compCount = payload.components?.total ?? 0
        assertSanity(`${ids.inspectSnapshot}.tokens`, tokenCount, (n) => n >= preset.tokens * 0.5)
        recordBench(
          ids.inspectSnapshot,
          measured,
          { tokens: tokenCount, components: compCount },
          `snapshot (${tokenCount}t / ${compCount}c)`,
        )
      }

      if (matchesFilter(ids.inspectSearch, opts.filter)) {
        const measured = await measureProcess(
          process.execPath,
          [
            BIN_PATH,
            'inspect',
            'search',
            'primary',
            '--from',
            'dist/recontent.json',
            '--format',
            'json',
          ],
          { cwd: dir, runs, timeoutSec },
        )
        const payload = parseJsonStdout(measured.lastResult.stdout, ids.inspectSearch)
        const hitCount =
          (payload.tokens?.length ?? 0) +
          (payload.components?.length ?? 0) +
          (payload.types?.length ?? 0) +
          (payload.guides?.length ?? 0) +
          (payload.patterns?.length ?? 0)
        assertSanity(`${ids.inspectSearch}.hits`, hitCount, (n) => n > 0)
        recordBench(ids.inspectSearch, measured, { hits: hitCount }, `${hitCount} hits`)
      }
    } finally {
      removeDir(dir)
    }
  }

  // In-repo real fixture: apps/tailwind-playground (uses --check so tracked files are never dirtied)
  if (!opts.skipPlayground) {
    const pgIds = {
      checkCold: 'build/tailwind-playground/build-check-cold',
      checkWarm: 'build/tailwind-playground/build-check-warm',
      inspectWarm: 'build/tailwind-playground/inspect-warm',
      inspectSnapshot: 'build/tailwind-playground/inspect-snapshot',
      inspectComponent: 'build/tailwind-playground/inspect-component-button',
    }

    if (matchesFilter(pgIds.checkCold, opts.filter)) {
      const measured = await measureProcess(
        process.execPath,
        [BIN_PATH, 'build', '--check', '--no-cache'],
        {
          cwd: PLAYGROUND_DIR,
          runs,
          timeoutSec,
        },
      )
      const checkedFiles = parseBuildFileCount(measured.lastResult.stderr, 'check', pgIds.checkCold)
      assertSanity(`${pgIds.checkCold}.files`, checkedFiles, (n) => n > 0)
      recordBench(
        pgIds.checkCold,
        measured,
        { files: checkedFiles },
        `${checkedFiles} files (cold --check)`,
      )
    }

    if (matchesFilter(pgIds.checkWarm, opts.filter)) {
      // Seed cache (read-only --check still populates introspection cache)
      await runTimedOnce(process.execPath, [BIN_PATH, 'build', '--check'], {
        cwd: PLAYGROUND_DIR,
        timeoutSec,
        measureRss: false,
      })
      const measured = await measureProcess(process.execPath, [BIN_PATH, 'build', '--check'], {
        cwd: PLAYGROUND_DIR,
        runs,
        timeoutSec,
      })
      const checkedFiles = parseBuildFileCount(measured.lastResult.stderr, 'check', pgIds.checkWarm)
      assertSanity(`${pgIds.checkWarm}.files`, checkedFiles, (n) => n > 0)
      recordBench(
        pgIds.checkWarm,
        measured,
        { files: checkedFiles },
        `${checkedFiles} files (warm --check)`,
      )
    }

    if (matchesFilter(pgIds.inspectWarm, opts.filter)) {
      await runTimedOnce(process.execPath, [BIN_PATH, 'inspect', '--format', 'json'], {
        cwd: PLAYGROUND_DIR,
        timeoutSec,
        measureRss: false,
      })
      const measured = await measureProcess(
        process.execPath,
        [BIN_PATH, 'inspect', '--format', 'json'],
        {
          cwd: PLAYGROUND_DIR,
          runs,
          timeoutSec,
        },
      )
      const payload = parseJsonStdout(measured.lastResult.stdout, pgIds.inspectWarm)
      const tokenCount = payload.tokens?.total ?? 0
      const compCount = payload.components?.total ?? 0
      assertSanity(`${pgIds.inspectWarm}.tokens`, tokenCount, (n) => n > 0)
      assertSanity(`${pgIds.inspectWarm}.components`, compCount, (n) => n > 0)
      recordBench(
        pgIds.inspectWarm,
        measured,
        { tokens: tokenCount, components: compCount },
        `${tokenCount} tokens, ${compCount} components`,
      )
    }

    if (matchesFilter(pgIds.inspectSnapshot, opts.filter)) {
      const measured = await measureProcess(
        process.execPath,
        [BIN_PATH, 'inspect', '--from', 'docs/recontent.json', '--format', 'json'],
        { cwd: PLAYGROUND_DIR, runs, timeoutSec },
      )
      const payload = parseJsonStdout(measured.lastResult.stdout, pgIds.inspectSnapshot)
      const tokenCount = payload.tokens?.total ?? 0
      const compCount = payload.components?.total ?? 0
      assertSanity(`${pgIds.inspectSnapshot}.tokens`, tokenCount, (n) => n > 0)
      recordBench(
        pgIds.inspectSnapshot,
        measured,
        { tokens: tokenCount, components: compCount },
        `docs/recontent.json (${tokenCount}t / ${compCount}c)`,
      )
    }

    if (matchesFilter(pgIds.inspectComponent, opts.filter)) {
      const measured = await measureProcess(
        process.execPath,
        [
          BIN_PATH,
          'inspect',
          'components',
          'Button',
          '--from',
          'docs/recontent.json',
          '--format',
          'json',
        ],
        { cwd: PLAYGROUND_DIR, runs, timeoutSec },
      )
      const payload = parseJsonStdout(measured.lastResult.stdout, pgIds.inspectComponent)
      const count = Array.isArray(payload.components) ? payload.components.length : 0
      assertSanity(`${pgIds.inspectComponent}.components`, count, (n) => n >= 1)
      recordBench(pgIds.inspectComponent, measured, { components: count }, 'Button detail')
    }
  }

  if (!opts.silent) {
    if (!opts.json) {
      console.log(
        formatTable(['Benchmark', 'Median', 'Min', 'Peak RSS', 'Notes'], rows, [
          'left',
          'right',
          'right',
          'right',
          'left',
        ]),
      )
    }

    const outcome = handleSaveAndCompare('build', opts, env, results)

    if (opts.json) {
      console.log(
        JSON.stringify(
          {
            suite: 'build',
            ...env,
            results,
            ...(outcome.saved ? { savedBaseline: outcome.saved } : {}),
            ...(outcome.comparison ? { comparison: outcome.comparison } : {}),
          },
          null,
          2,
        ),
      )
    }
  }

  return { env, results }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const opts = parseArgs(process.argv)
  await runBuildSuite(opts)
}
