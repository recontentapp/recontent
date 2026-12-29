import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { performance } from 'node:perf_hooks'
import { fileURLToPath } from 'node:url'

const dirname = path.dirname(fileURLToPath(import.meta.url))

export const BENCH_DIR = dirname
export const REPO_ROOT = path.resolve(dirname, '../..')
export const CACHE_DIR = path.join(BENCH_DIR, '.cache')
export const BASELINES_DIR = path.join(CACHE_DIR, 'baselines')
export const TMP_DIR = path.join(CACHE_DIR, 'tmp')
export const BIN_PATH = path.join(REPO_ROOT, 'packages/recontent/dist/cli/bin.mjs')
export const PLAYGROUND_DIR = path.join(REPO_ROOT, 'apps/tailwind-playground')

/**
 * Deterministic 32-bit PRNG (mulberry32).
 * Returns a function yielding floats in [0, 1).
 */
export function createRng(seed = 0x5eed1234) {
  let state = seed >>> 0

  return function next() {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t

    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function pick(rng, items) {
  return items[Math.floor(rng() * items.length)]
}

export function ensureBuilt() {
  const required = [
    BIN_PATH,
    path.join(REPO_ROOT, 'packages/core/dist/index.mjs'),
    path.join(REPO_ROOT, 'packages/core/dist/node.mjs'),
    path.join(REPO_ROOT, 'packages/recontent/dist/index.mjs'),
    path.join(REPO_ROOT, 'packages/recontent/dist/plugins/index.mjs'),
  ]

  for (const file of required) {
    if (!existsSync(file)) {
      throw new Error(
        `Missing built artifact: ${path.relative(REPO_ROOT, file)}. Run "pnpm build" first.`,
      )
    }
  }
}

export function makeTempDir(prefix) {
  mkdirSync(TMP_DIR, { recursive: true })

  return mkdtempSync(path.join(TMP_DIR, `${prefix}-`))
}

export function removeDir(dir) {
  rmSync(dir, { recursive: true, force: true })
}

export function parseArgs(argv) {
  const args = argv.slice(2)
  const opts = {
    runs: 3,
    timeout: 300,
    save: undefined,
    compare: undefined,
    threshold: 5,
    filter: undefined,
    json: false,
    failOnRegression: false,
    sizes: undefined,
    presets: undefined,
    skipPlayground: false,
    suite: undefined,
    positional: [],
  }

  for (let i = 0; i < args.length; i++) {
    const arg = args[i]

    if (arg === '--runs') {
      opts.runs = Number.parseInt(args[++i], 10)
    } else if (arg.startsWith('--runs=')) {
      opts.runs = Number.parseInt(arg.slice('--runs='.length), 10)
    } else if (arg === '--timeout') {
      opts.timeout = Number.parseInt(args[++i], 10)
    } else if (arg.startsWith('--timeout=')) {
      opts.timeout = Number.parseInt(arg.slice('--timeout='.length), 10)
    } else if (arg === '--save') {
      opts.save = args[++i]
    } else if (arg.startsWith('--save=')) {
      opts.save = arg.slice('--save='.length)
    } else if (arg === '--compare') {
      opts.compare = args[++i]
    } else if (arg.startsWith('--compare=')) {
      opts.compare = arg.slice('--compare='.length)
    } else if (arg === '--threshold') {
      opts.threshold = Number.parseFloat(args[++i])
    } else if (arg.startsWith('--threshold=')) {
      opts.threshold = Number.parseFloat(arg.slice('--threshold='.length))
    } else if (arg === '--filter') {
      opts.filter = args[++i]
    } else if (arg.startsWith('--filter=')) {
      opts.filter = arg.slice('--filter='.length)
    } else if (arg === '--sizes') {
      opts.sizes = args[++i]
        .split(',')
        .map((s) => Number.parseInt(s.trim(), 10))
        .filter((n) => Number.isFinite(n) && n > 0)
    } else if (arg.startsWith('--sizes=')) {
      opts.sizes = arg
        .slice('--sizes='.length)
        .split(',')
        .map((s) => Number.parseInt(s.trim(), 10))
        .filter((n) => Number.isFinite(n) && n > 0)
    } else if (arg === '--presets') {
      opts.presets = args[++i]
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    } else if (arg.startsWith('--presets=')) {
      opts.presets = arg
        .slice('--presets='.length)
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    } else if (arg === '--suite') {
      opts.suite = args[++i]
    } else if (arg.startsWith('--suite=')) {
      opts.suite = arg.slice('--suite='.length)
    } else if (arg === '--json') {
      opts.json = true
    } else if (arg === '--fail-on-regression') {
      opts.failOnRegression = true
    } else if (arg === '--skip-playground') {
      opts.skipPlayground = true
    } else if (!arg.startsWith('-')) {
      opts.positional.push(arg)
    }
  }

  return opts
}

export function getGitInfo() {
  try {
    const sha = execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
    const status = execFileSync('git', ['status', '--porcelain'], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()

    return { sha, dirty: status.length > 0 }
  } catch {
    return { sha: 'unknown', dirty: false }
  }
}

export function getEnvironment() {
  const git = getGitInfo()
  const cpus = os.cpus()

  return {
    createdAt: new Date().toISOString(),
    gitSha: git.dirty ? `${git.sha}-dirty` : git.sha,
    nodeVersion: process.version,
    platform: `${os.platform()} ${os.arch()}`,
    cpu: cpus[0]?.model.trim() ?? 'unknown',
    cores: cpus.length,
  }
}

export function printEnvHeader(suite, env, extra = '') {
  const suffix = extra ? ` | ${extra}` : ''
  console.log(`## ${suite}`)
  console.log(
    `- **Commit:** \`${env.gitSha}\` | **Node:** \`${env.nodeVersion}\` | **CPU:** ${env.cpu} (${env.cores} cores)${suffix}\n`,
  )
}

export function median(values) {
  if (values.length === 0) {
    return 0
  }

  const sorted = [...values].toSorted((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)

  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

export function percentile(values, p) {
  if (values.length === 0) {
    return 0
  }

  const sorted = [...values].toSorted((a, b) => a - b)
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)

  return sorted[Math.max(0, idx)]
}

export function parsePeakRssMb(stderrText) {
  if (!stderrText) {
    return undefined
  }

  // macOS `/usr/bin/time -l`: "<bytes>  maximum resident set size"
  const macMatch = /^\s*(\d+)\s+maximum resident set size/m.exec(stderrText)

  if (macMatch) {
    return Number.parseInt(macMatch[1], 10) / (1024 * 1024)
  }

  // Linux `/usr/bin/time -v`: "Maximum resident set size (kbytes): <kb>"
  const linuxMatch = /Maximum resident set size \(kbytes\):\s*(\d+)/i.exec(stderrText)

  if (linuxMatch) {
    return Number.parseInt(linuxMatch[1], 10) / 1024
  }

  return undefined
}

function hasUsrBinTime() {
  return (os.platform() === 'darwin' || os.platform() === 'linux') && existsSync('/usr/bin/time')
}

function killProcessTree(child, detached, signal) {
  if (!child.pid) {
    return
  }

  if (detached) {
    try {
      process.kill(-child.pid, signal)

      return
    } catch {
      // Fall back to direct child kill if process group no longer exists.
    }
  }

  try {
    child.kill(signal)
  } catch {
    // Process already exited.
  }
}

export function runTimedOnce(cmd, args, options = {}) {
  const {
    cwd = REPO_ROOT,
    env,
    timeoutSec = 300,
    allowedExitCodes = [0],
    measureRss = true,
  } = options

  const useTime = measureRss && hasUsrBinTime()
  const spawnCmd = useTime ? '/usr/bin/time' : cmd
  const spawnArgs = useTime ? [os.platform() === 'darwin' ? '-l' : '-v', cmd, ...args] : args
  const detached = useTime && process.platform !== 'win32'
  const maxBuffer = 64 * 1024 * 1024

  return new Promise((resolve, reject) => {
    const start = performance.now()
    const child = spawn(spawnCmd, spawnArgs, {
      cwd,
      detached,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: env ? { ...process.env, ...env } : process.env,
    })

    const stdoutChunks = []
    const stderrChunks = []
    let stdoutBytes = 0
    let stderrBytes = 0
    let settled = false
    let timedOut = false
    let maxBufferExceeded = false

    function onParentSignal(sig) {
      killProcessTree(child, detached, 'SIGKILL')
      process.exit(sig === 'SIGINT' ? 130 : 143)
    }

    if (detached) {
      process.on('SIGINT', onParentSignal)
      process.on('SIGTERM', onParentSignal)
    }

    function cleanup() {
      clearTimeout(timeoutTimer)

      if (detached) {
        process.off('SIGINT', onParentSignal)
        process.off('SIGTERM', onParentSignal)
      }
    }

    function finishError(message) {
      if (settled) {
        return
      }

      settled = true
      cleanup()
      reject(new Error(message))
    }

    const timeoutTimer = setTimeout(() => {
      timedOut = true
      killProcessTree(child, detached, 'SIGKILL')
    }, timeoutSec * 1000)

    child.stdout?.on('data', (chunk) => {
      stdoutBytes += chunk.length

      if (stdoutBytes > maxBuffer) {
        maxBufferExceeded = true
        killProcessTree(child, detached, 'SIGKILL')

        return
      }

      stdoutChunks.push(chunk)
    })

    child.stderr?.on('data', (chunk) => {
      stderrBytes += chunk.length

      if (stderrBytes > maxBuffer) {
        maxBufferExceeded = true
        killProcessTree(child, detached, 'SIGKILL')

        return
      }

      stderrChunks.push(chunk)
    })

    child.on('error', (error) => {
      finishError(`Command failed (${cmd} ${args.join(' ')}): ${error.message}`)
    })

    child.on('close', (code) => {
      const elapsedMs = performance.now() - start

      if (timedOut) {
        finishError(`Command timed out after ${timeoutSec}s (${cmd} ${args.join(' ')})`)

        return
      }

      if (maxBufferExceeded) {
        finishError(`Command output exceeded maxBuffer (${cmd} ${args.join(' ')})`)

        return
      }

      if (settled) {
        return
      }

      const stdout = Buffer.concat(stdoutChunks).toString('utf8')
      const stderr = Buffer.concat(stderrChunks).toString('utf8')
      const exitCode = code ?? -1

      if (!allowedExitCodes.includes(exitCode)) {
        const stderrTail = stderr.slice(-1000)
        finishError(
          `Command exited with code ${exitCode} (expected ${allowedExitCodes.join('|')}): ${cmd} ${args.join(' ')}\n${stderrTail}`,
        )

        return
      }

      settled = true
      cleanup()
      const rssMb = useTime ? parsePeakRssMb(stderr) : undefined
      resolve({ elapsedMs, rssMb, exitCode, stdout, stderr })
    })
  })
}

export async function measureProcess(cmd, args, options = {}) {
  const { runs = 3, beforeEach, ...rest } = options
  const times = []
  const rssSamples = []
  let lastResult

  for (let i = 0; i < runs; i++) {
    if (beforeEach) {
      beforeEach(i)
    }

    const res = await runTimedOnce(cmd, args, rest)
    times.push(res.elapsedMs)

    if (res.rssMb !== undefined) {
      rssSamples.push(res.rssMb)
    }

    lastResult = res
  }

  return {
    medianMs: median(times),
    minMs: Math.min(...times),
    maxMs: Math.max(...times),
    rssMb: rssSamples.length > 0 ? median(rssSamples) : undefined,
    runs,
    lastResult,
  }
}

export async function benchMicro(name, fn, options = {}) {
  const {
    warmupMs = 200,
    targetMs = 500,
    minSamples = 10,
    maxSamples = 200,
    setup,
    verify,
  } = options

  // Warmup
  const warmupStart = performance.now()
  let warmupResult

  while (performance.now() - warmupStart < warmupMs) {
    const state = setup ? setup() : undefined
    warmupResult = await fn(state)
  }

  if (verify) {
    verify(warmupResult)
  }

  // Calibrate batch size if single op is very fast (< 1ms)
  let batchSize = 1

  if (!setup) {
    const t0 = performance.now()
    await fn(undefined)
    const singleMs = performance.now() - t0

    if (singleMs < 0.5) {
      batchSize = Math.min(200, Math.max(2, Math.ceil(2 / Math.max(singleMs, 0.005))))
    }
  }

  const samples = []
  const benchStart = performance.now()

  while (
    samples.length < minSamples ||
    (performance.now() - benchStart < targetMs && samples.length < maxSamples)
  ) {
    if (batchSize === 1) {
      const state = setup ? setup() : undefined
      const t0 = performance.now()
      await fn(state)
      samples.push(performance.now() - t0)
    } else {
      const t0 = performance.now()

      for (let b = 0; b < batchSize; b++) {
        await fn(undefined)
      }

      samples.push((performance.now() - t0) / batchSize)
    }
  }

  const medianMs = median(samples)
  const minMs = Math.min(...samples)
  const p95Ms = percentile(samples, 95)
  const opsPerSec = medianMs > 0 ? 1000 / medianMs : 0

  return {
    id: name,
    medianMs,
    minMs,
    p95Ms,
    opsPerSec,
    samples: samples.length,
    batchSize,
  }
}

export function assertSanity(label, actual, predicate) {
  const ok = typeof predicate === 'function' ? predicate(actual) : actual === predicate

  if (!ok) {
    throw new Error(`Sanity check failed for "${label}": got ${JSON.stringify(actual)}`)
  }
}

export function formatMs(ms) {
  if (ms === undefined || ms === null || Number.isNaN(ms)) {
    return '—'
  }

  if (ms >= 1000) {
    return `${(ms / 1000).toFixed(2)}s`
  }

  if (ms >= 10) {
    return `${ms.toFixed(1)}ms`
  }

  if (ms >= 1) {
    return `${ms.toFixed(2)}ms`
  }

  return `${ms.toFixed(3)}ms`
}

export function formatRss(mb) {
  if (mb === undefined || mb === null || Number.isNaN(mb)) {
    return '—'
  }

  return `${mb.toFixed(0)} MB`
}

export function formatOps(ops) {
  if (ops === undefined || ops === null || Number.isNaN(ops)) {
    return '—'
  }

  if (ops >= 1000) {
    return `${(ops / 1000).toFixed(1)}k/s`
  }

  if (ops >= 10) {
    return `${ops.toFixed(0)}/s`
  }

  return `${ops.toFixed(1)}/s`
}

export function formatTable(headers, rows, alignments = []) {
  const widths = headers.map((h, i) =>
    Math.max(h.length, ...rows.map((r) => String(r[i] ?? '').length)),
  )

  function padCell(value, width, align) {
    const str = String(value ?? '')

    return align === 'right' ? str.padStart(width) : str.padEnd(width)
  }

  const headerLine = `| ${headers.map((h, i) => padCell(h, widths[i], alignments[i])).join(' | ')} |`
  const sepLine = `| ${widths
    .map((w, i) => {
      const dashes = '-'.repeat(Math.max(3, w))

      return alignments[i] === 'right' ? `${dashes.slice(0, -1)}:` : dashes
    })
    .join(' | ')} |`
  const bodyLines = rows.map(
    (r) => `| ${r.map((cell, i) => padCell(cell, widths[i], alignments[i])).join(' | ')} |`,
  )

  return [headerLine, sepLine, ...bodyLines].join('\n')
}

export function baselinePath(suite, name) {
  if (name.endsWith('.json') || name.includes('/') || name.includes('\\')) {
    return path.resolve(name)
  }

  return path.join(BASELINES_DIR, `${suite}-${name}.json`)
}

export function saveBaseline(suite, name, env, results) {
  mkdirSync(BASELINES_DIR, { recursive: true })
  const file = baselinePath(suite, name)
  const payload = {
    suite,
    ...env,
    results,
  }
  writeFileSync(file, `${JSON.stringify(payload, null, 2)}\n`, 'utf8')

  return file
}

export function loadBaseline(suite, name) {
  const file = baselinePath(suite, name)

  if (!existsSync(file)) {
    throw new Error(`Baseline not found: ${file}`)
  }

  return JSON.parse(readFileSync(file, 'utf8'))
}

function sanityEqual(a, b) {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
}

export function compareBaselines(base, head, options = {}) {
  const { threshold = 5 } = options
  const ids = [...new Set([...Object.keys(base.results), ...Object.keys(head.results)])]
  const rows = []
  let comparableCount = 0
  let fasterCount = 0
  let slowerCount = 0
  let sanityChangedCount = 0

  for (const id of ids) {
    const b = base.results[id]
    const h = head.results[id]

    if (!b || !h) {
      rows.push([
        id,
        b ? formatMs(b.medianMs) : '—',
        h ? formatMs(h.medianMs) : '—',
        '—',
        '—',
        b ? '[removed]' : '[added]',
      ])
      continue
    }

    comparableCount++
    const pct = b.medianMs > 0 ? ((h.medianMs - b.medianMs) / b.medianMs) * 100 : 0
    const sign = pct > 0 ? '+' : ''
    const deltaStr = `${sign}${pct.toFixed(1)}%`
    const rssStr =
      b.rssMb !== undefined && h.rssMb !== undefined
        ? `${formatRss(b.rssMb)} → ${formatRss(h.rssMb)}`
        : '—'

    let status = '[same]'

    if (!sanityEqual(b.sanity, h.sanity)) {
      status = '[sanity changed!]'
      sanityChangedCount++
    } else if (pct <= -threshold) {
      status = '[faster]'
      fasterCount++
    } else if (pct >= threshold) {
      status = '[slower]'
      slowerCount++
    }

    rows.push([id, formatMs(b.medianMs), formatMs(h.medianMs), deltaStr, rssStr, status])
  }

  const table = formatTable(['Benchmark', 'Base', 'Head', 'Delta', 'Peak RSS', 'Status'], rows, [
    'left',
    'right',
    'right',
    'right',
    'right',
    'left',
  ])

  return {
    table,
    comparableCount,
    fasterCount,
    slowerCount,
    sanityChangedCount,
    hasRegression: comparableCount === 0 || slowerCount > 0 || sanityChangedCount > 0,
  }
}

export function matchesFilter(id, filter) {
  if (!filter) {
    return true
  }

  return id.toLowerCase().includes(filter.toLowerCase())
}

export function handleSaveAndCompare(suite, opts, env, results) {
  const outcome = {}

  if (opts.save) {
    const saved = saveBaseline(suite, opts.save, env, results)
    outcome.saved = path.relative(REPO_ROOT, saved)

    if (!opts.json && !opts.silent) {
      console.log(`\nSaved baseline to ${outcome.saved}`)
    }
  }

  if (opts.compare) {
    const base = loadBaseline(suite, opts.compare)
    const head = { suite, ...env, results }
    const cmp = compareBaselines(base, head, { threshold: opts.threshold })
    outcome.comparison = {
      base: opts.compare,
      baseGitSha: base.gitSha,
      headGitSha: head.gitSha,
      threshold: opts.threshold,
      comparableCount: cmp.comparableCount,
      fasterCount: cmp.fasterCount,
      slowerCount: cmp.slowerCount,
      sanityChangedCount: cmp.sanityChangedCount,
      hasRegression: cmp.hasRegression,
    }

    if (!opts.json && !opts.silent) {
      console.log(
        `\n### Comparison vs \`${opts.compare}\` (base \`${base.gitSha}\` → head \`${head.gitSha}\`, threshold ±${opts.threshold}%)\n`,
      )
      console.log(cmp.table)

      if (cmp.comparableCount === 0) {
        console.log('\nSummary: 0 comparable benchmarks (no shared benchmark IDs).')
      } else {
        console.log(
          `\nSummary: ${cmp.fasterCount} faster, ${cmp.slowerCount} slower, ${cmp.sanityChangedCount} sanity changed.`,
        )
      }
    }

    if (opts.failOnRegression && cmp.hasRegression) {
      process.exitCode = 1
    }
  }

  return outcome
}
