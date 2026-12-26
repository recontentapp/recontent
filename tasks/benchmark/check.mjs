import { appendFileSync, rmSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { generateConsumerApp } from './generate.mjs'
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

function parseCheckJson(stdout, label) {
  let payload

  try {
    payload = JSON.parse(stdout)
  } catch (error) {
    throw new Error(`Invalid JSON from "${label}": ${error.message}\n${stdout.slice(0, 400)}`, {
      cause: error,
    })
  }

  assertSanity(`${label}.kind`, payload.kind, 'check')

  return payload
}

async function captureStatsPass(args, cwd, label, timeoutSec) {
  const res = await runTimedOnce(
    process.execPath,
    [BIN_PATH, ...args, '--format', 'json', '--stats'],
    {
      cwd,
      timeoutSec,
      allowedExitCodes: [0, 1],
      measureRss: false,
    },
  )
  const payload = parseCheckJson(res.stdout, label)

  return {
    filesCollected: payload.stats?.filesCollected ?? 0,
    filesAffected: payload.stats?.filesAffected,
    errors: payload.counts?.error ?? 0,
    warnings: payload.counts?.warning ?? 0,
    timings: payload.stats?.timings ?? {},
  }
}

export async function runCheckSuite(opts) {
  ensureBuilt()
  const env = getEnvironment()
  const sizes = opts.sizes ?? [200, 1000, 3000]
  const runs = opts.runs ?? 3
  const timeoutSec = opts.timeout ?? 300

  if (!opts.json && !opts.silent) {
    printEnvHeader('Macro CLI: `recontent check`', env, `runs=${runs}`)
  }

  const results = {}
  const mainRows = []
  const phaseRows = []

  function recordBench(id, measured, sanity, phases, note = '') {
    results[id] = {
      medianMs: measured.medianMs,
      minMs: measured.minMs,
      rssMb: measured.rssMb,
      phases,
      sanity,
    }
    mainRows.push([
      id,
      formatMs(measured.medianMs),
      formatMs(measured.minMs),
      formatRss(measured.rssMb),
      note || `${sanity.filesCollected} files, ${sanity.errors}e/${sanity.warnings}w`,
    ])

    if (phases) {
      phaseRows.push([
        id,
        formatMs(phases.configMs),
        formatMs(phases.introspectionMs),
        formatMs(phases.collectMs),
        formatMs(phases.cacheMs),
        formatMs(phases.extractMs),
        formatMs(phases.evaluateMs),
      ])
    }
  }

  for (const size of sizes) {
    const prefix = `check/synthetic-${size}`
    const ids = {
      fullCold: `${prefix}/full-cold`,
      fullWarm: `${prefix}/full-warm`,
      affectedCold: `${prefix}/affected-cold`,
      affectedWarm: `${prefix}/affected-warm`,
    }

    if (!Object.values(ids).some((id) => matchesFilter(id, opts.filter))) {
      continue
    }

    const dir = makeTempDir(`check-${size}`)

    try {
      const app = await generateConsumerApp(dir, { files: size, seed: 0x2000 + size })
      const cacheDir = path.join(dir, '.recontent')

      let fullColdMedian

      if (matchesFilter(ids.fullCold, opts.filter)) {
        const stats = await captureStatsPass(
          ['check', '--from', 'ds-snapshot.json', '--no-cache'],
          dir,
          ids.fullCold,
          timeoutSec,
        )
        assertSanity(`${ids.fullCold}.filesCollected`, stats.filesCollected, (n) => n >= size * 0.9)
        assertSanity(`${ids.fullCold}.findings`, stats.errors + stats.warnings, (n) => n > 0)

        const measured = await measureProcess(
          process.execPath,
          [BIN_PATH, 'check', '--from', 'ds-snapshot.json', '--no-cache', '--format', 'summary'],
          {
            cwd: dir,
            runs,
            timeoutSec,
            allowedExitCodes: [0, 1],
          },
        )
        fullColdMedian = measured.medianMs
        recordBench(
          ids.fullCold,
          measured,
          { filesCollected: stats.filesCollected, errors: stats.errors, warnings: stats.warnings },
          stats.timings,
        )
      }

      if (matchesFilter(ids.fullWarm, opts.filter)) {
        // Seed import-edge cache
        await runTimedOnce(
          process.execPath,
          [BIN_PATH, 'check', '--from', 'ds-snapshot.json', '--format', 'summary'],
          { cwd: dir, timeoutSec, allowedExitCodes: [0, 1], measureRss: false },
        )
        const stats = await captureStatsPass(
          ['check', '--from', 'ds-snapshot.json'],
          dir,
          ids.fullWarm,
          timeoutSec,
        )
        assertSanity(`${ids.fullWarm}.filesCollected`, stats.filesCollected, (n) => n >= size * 0.9)

        const measured = await measureProcess(
          process.execPath,
          [BIN_PATH, 'check', '--from', 'ds-snapshot.json', '--format', 'summary'],
          {
            cwd: dir,
            runs,
            timeoutSec,
            allowedExitCodes: [0, 1],
          },
        )
        recordBench(
          ids.fullWarm,
          measured,
          { filesCollected: stats.filesCollected, errors: stats.errors, warnings: stats.warnings },
          stats.timings,
        )
      }

      // Mutate 1 leaf file + 1 shared wrapper for --affected benchmarks
      if (
        matchesFilter(ids.affectedCold, opts.filter) ||
        matchesFilter(ids.affectedWarm, opts.filter)
      ) {
        appendFileSync(path.join(dir, app.leafFileRel), '\n// bench leaf touch\n', 'utf8')
        appendFileSync(path.join(dir, app.wrapperFileRel), '\n// bench wrapper touch\n', 'utf8')
      }

      if (matchesFilter(ids.affectedCold, opts.filter)) {
        rmSync(cacheDir, { recursive: true, force: true })
        const stats = await captureStatsPass(
          ['check', '--from', 'ds-snapshot.json', '--affected', '--no-cache'],
          dir,
          ids.affectedCold,
          timeoutSec,
        )
        assertSanity(
          `${ids.affectedCold}.filesAffected`,
          stats.filesAffected,
          (n) => typeof n === 'number' && n >= 2,
        )

        const measured = await measureProcess(
          process.execPath,
          [
            BIN_PATH,
            'check',
            '--from',
            'ds-snapshot.json',
            '--affected',
            '--no-cache',
            '--format',
            'summary',
          ],
          {
            cwd: dir,
            runs,
            timeoutSec,
            allowedExitCodes: [0, 1],
          },
        )
        recordBench(
          ids.affectedCold,
          measured,
          {
            filesCollected: stats.filesCollected,
            filesAffected: stats.filesAffected,
            errors: stats.errors,
            warnings: stats.warnings,
          },
          stats.timings,
          `${stats.filesAffected} affected / ${stats.filesCollected} files`,
        )
      }

      if (matchesFilter(ids.affectedWarm, opts.filter)) {
        // Seed import-edge cache
        await runTimedOnce(
          process.execPath,
          [BIN_PATH, 'check', '--from', 'ds-snapshot.json', '--affected', '--format', 'summary'],
          { cwd: dir, timeoutSec, allowedExitCodes: [0, 1], measureRss: false },
        )
        const stats = await captureStatsPass(
          ['check', '--from', 'ds-snapshot.json', '--affected'],
          dir,
          ids.affectedWarm,
          timeoutSec,
        )
        assertSanity(
          `${ids.affectedWarm}.filesAffected`,
          stats.filesAffected,
          (n) => typeof n === 'number' && n >= 2,
        )

        const measured = await measureProcess(
          process.execPath,
          [BIN_PATH, 'check', '--from', 'ds-snapshot.json', '--affected', '--format', 'summary'],
          {
            cwd: dir,
            runs,
            timeoutSec,
            allowedExitCodes: [0, 1],
          },
        )
        const speedup =
          fullColdMedian && measured.medianMs > 0
            ? ` (${(fullColdMedian / measured.medianMs).toFixed(2)}× vs full)`
            : ''
        recordBench(
          ids.affectedWarm,
          measured,
          {
            filesCollected: stats.filesCollected,
            filesAffected: stats.filesAffected,
            errors: stats.errors,
            warnings: stats.warnings,
          },
          stats.timings,
          `${stats.filesAffected} affected${speedup}`,
        )
      }
    } finally {
      removeDir(dir)
    }
  }

  // In-repo real fixture: apps/tailwind-playground
  if (!opts.skipPlayground) {
    const pgIds = {
      cold: 'check/tailwind-playground/cold',
      warm: 'check/tailwind-playground/warm',
      affectedWarm: 'check/tailwind-playground/affected-warm',
    }

    if (matchesFilter(pgIds.cold, opts.filter)) {
      const stats = await captureStatsPass(
        ['check', '--no-cache'],
        PLAYGROUND_DIR,
        pgIds.cold,
        timeoutSec,
      )
      assertSanity(`${pgIds.cold}.filesCollected`, stats.filesCollected, (n) => n > 0)

      const measured = await measureProcess(
        process.execPath,
        [BIN_PATH, 'check', '--no-cache', '--format', 'summary'],
        { cwd: PLAYGROUND_DIR, runs, timeoutSec, allowedExitCodes: [0, 1] },
      )
      recordBench(
        pgIds.cold,
        measured,
        { filesCollected: stats.filesCollected, errors: stats.errors, warnings: stats.warnings },
        stats.timings,
      )
    }

    if (matchesFilter(pgIds.warm, opts.filter)) {
      // Seed cache
      await runTimedOnce(process.execPath, [BIN_PATH, 'check', '--format', 'summary'], {
        cwd: PLAYGROUND_DIR,
        timeoutSec,
        allowedExitCodes: [0, 1],
        measureRss: false,
      })
      const stats = await captureStatsPass(['check'], PLAYGROUND_DIR, pgIds.warm, timeoutSec)
      assertSanity(`${pgIds.warm}.filesCollected`, stats.filesCollected, (n) => n > 0)

      const measured = await measureProcess(
        process.execPath,
        [BIN_PATH, 'check', '--format', 'summary'],
        {
          cwd: PLAYGROUND_DIR,
          runs,
          timeoutSec,
          allowedExitCodes: [0, 1],
        },
      )
      recordBench(
        pgIds.warm,
        measured,
        { filesCollected: stats.filesCollected, errors: stats.errors, warnings: stats.warnings },
        stats.timings,
      )
    }

    if (matchesFilter(pgIds.affectedWarm, opts.filter)) {
      const targetFile = 'src/ui/button/examples/button.variants.tsx'
      // Seed cache
      await runTimedOnce(
        process.execPath,
        [BIN_PATH, 'check', '--affected-files', targetFile, '--format', 'summary'],
        { cwd: PLAYGROUND_DIR, timeoutSec, allowedExitCodes: [0, 1], measureRss: false },
      )
      const stats = await captureStatsPass(
        ['check', '--affected-files', targetFile],
        PLAYGROUND_DIR,
        pgIds.affectedWarm,
        timeoutSec,
      )
      assertSanity(
        `${pgIds.affectedWarm}.filesAffected`,
        stats.filesAffected,
        (n) => typeof n === 'number' && n >= 1,
      )

      const measured = await measureProcess(
        process.execPath,
        [BIN_PATH, 'check', '--affected-files', targetFile, '--format', 'summary'],
        { cwd: PLAYGROUND_DIR, runs, timeoutSec, allowedExitCodes: [0, 1] },
      )
      recordBench(
        pgIds.affectedWarm,
        measured,
        {
          filesCollected: stats.filesCollected,
          filesAffected: stats.filesAffected,
          errors: stats.errors,
          warnings: stats.warnings,
        },
        stats.timings,
        `${stats.filesAffected} affected / ${stats.filesCollected} files`,
      )
    }
  }

  if (!opts.silent) {
    if (!opts.json) {
      console.log('### Wall Time & Peak RSS\n')
      console.log(
        formatTable(['Benchmark', 'Median', 'Min', 'Peak RSS', 'Notes'], mainRows, [
          'left',
          'right',
          'right',
          'right',
          'left',
        ]),
      )

      if (phaseRows.length > 0) {
        console.log('\n### Phase Breakdown (`--stats --format json`)\n')
        console.log(
          formatTable(
            ['Benchmark', 'config', 'introspect', 'collect', 'cache', 'extract', 'evaluate'],
            phaseRows,
            ['left', 'right', 'right', 'right', 'right', 'right', 'right'],
          ),
        )
      }
    }

    const outcome = handleSaveAndCompare('check', opts, env, results)

    if (opts.json) {
      console.log(
        JSON.stringify(
          {
            suite: 'check',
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
  await runCheckSuite(opts)
}
