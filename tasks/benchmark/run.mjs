import { runBuildSuite } from './build.mjs'
import { runCheckSuite } from './check.mjs'
import { getEnvironment, handleSaveAndCompare, parseArgs } from './lib.mjs'
import { runMicroSuite } from './micro.mjs'

const opts = parseArgs(process.argv)
const subOpts = {
  ...opts,
  save: undefined,
  compare: undefined,
  json: false,
  silent: opts.json,
}

const env = getEnvironment()

const micro = await runMicroSuite(subOpts)

if (!opts.json) {
  console.log('')
}

const check = await runCheckSuite(subOpts)

if (!opts.json) {
  console.log('')
}

const build = await runBuildSuite(subOpts)

const combined = {
  ...micro.results,
  ...check.results,
  ...build.results,
}

const outcome = handleSaveAndCompare('all', opts, env, combined)

if (opts.json) {
  console.log(
    JSON.stringify(
      {
        suite: 'all',
        ...env,
        results: combined,
        ...(outcome.saved ? { savedBaseline: outcome.saved } : {}),
        ...(outcome.comparison ? { comparison: outcome.comparison } : {}),
      },
      null,
      2,
    ),
  )
}
