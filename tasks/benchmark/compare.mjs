import { existsSync } from 'node:fs'
import path from 'node:path'

import { BASELINES_DIR, compareBaselines, loadBaseline, parseArgs } from './lib.mjs'

const opts = parseArgs(process.argv)

if (opts.positional.length < 2) {
  console.error(
    'Usage: node tasks/benchmark/compare.mjs <base> <head> [--suite micro|check|build|all] [--threshold 5] [--fail-on-regression]',
  )
  process.exit(1)
}

function resolveBaselineInput(ref, suite) {
  if (ref.endsWith('.json') || ref.includes('/') || ref.includes('\\')) {
    return loadBaseline('custom', ref)
  }

  if (suite) {
    return loadBaseline(suite, ref)
  }

  // Allow passing either exact filename stem (`micro-before`) or short name (`before` -> try all/micro/check/build)
  const direct = path.join(BASELINES_DIR, `${ref}.json`)

  if (existsSync(direct)) {
    return loadBaseline('custom', direct)
  }

  for (const candidate of ['all', 'micro', 'check', 'build']) {
    const file = path.join(BASELINES_DIR, `${candidate}-${ref}.json`)

    if (existsSync(file)) {
      return loadBaseline(candidate, ref)
    }
  }

  throw new Error(
    `Could not locate baseline "${ref}" in ${BASELINES_DIR}. Pass --suite <micro|check|build|all> or a file path.`,
  )
}

const [baseRef, headRef] = opts.positional
const base = resolveBaselineInput(baseRef, opts.suite)
const head = resolveBaselineInput(headRef, opts.suite)
const cmp = compareBaselines(base, head, { threshold: opts.threshold })

console.log(
  `## Comparison: \`${baseRef}\` (\`${base.gitSha}\`) → \`${headRef}\` (\`${head.gitSha}\`) [threshold ±${opts.threshold}%]\n`,
)
console.log(cmp.table)

if (cmp.comparableCount === 0) {
  console.log('\nSummary: 0 comparable benchmarks (no shared benchmark IDs).')
} else {
  console.log(
    `\nSummary: ${cmp.fasterCount} faster, ${cmp.slowerCount} slower, ${cmp.sanityChangedCount} sanity changed.`,
  )
}

if (opts.failOnRegression && cmp.hasRegression) {
  process.exitCode = 1
}
