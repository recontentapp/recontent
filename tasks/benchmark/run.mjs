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
}

const env = getEnvironment()

const micro = await runMicroSuite(subOpts)
console.log('')
const check = runCheckSuite(subOpts)
console.log('')
const build = runBuildSuite(subOpts)

const combined = {
  ...micro.results,
  ...check.results,
  ...build.results,
}

if (opts.json) {
  console.log(JSON.stringify({ suite: 'all', ...env, results: combined }, null, 2))
} else {
  handleSaveAndCompare('all', opts, env, combined)
}
