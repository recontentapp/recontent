import { spawn, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, test } from '@jest/globals'

import { binPath, copyFixture, makeScratchDir, runCli, useCliScratch } from '../test-helpers/cli.js'

useCliScratch()

describe('recontent (global behavior)', () => {
  test('a bare invocation prints help without the TTY banner on piped stdout and exits 0', () => {
    const result = runCli([])

    expect(result.status).toBe(0)
    expect(result.stdout).not.toContain('Design system toolchain for humans & agents')
    expect(result.stdout).toContain('Usage: recontent')
  })

  test('subcommand --help also omits the TTY banner when piped', () => {
    const checkHelp = runCli(['check', '--help'])
    const nestedHelp = runCli(['inspect', 'tokens', '--help'])

    expect(checkHelp.status).toBe(0)
    expect(checkHelp.stdout).not.toContain('Design system toolchain for humans & agents')
    expect(checkHelp.stdout).toContain('Usage: recontent check')

    expect(nestedHelp.status).toBe(0)
    expect(nestedHelp.stdout).not.toContain('Design system toolchain for humans & agents')
    expect(nestedHelp.stdout).toContain('Usage: recontent inspect tokens')
  })

  test('a usage error is a single line plus a pointer to --help, not the full help', () => {
    const result = runCli(['bogus'])

    expect(result.status).toBe(1)
    expect(result.stderr).toContain("error: unknown command 'bogus'")
    expect(result.stderr).toContain('--help')
    expect(result.stderr).not.toContain('Usage:')
  })

  test('global options work after the subcommand', () => {
    const dir = makeScratchDir('global-after')
    copyFixture('valid', dir)

    expect(runCli(['build', '--cwd', dir, '--log-level', 'debug']).status).toBe(0)
    expect(existsSync(path.join(dir, 'dist/tokens.css'))).toBe(true)
  })

  test('rejects a --cwd that is not a directory', () => {
    const result = runCli(['--cwd', '/nonexistent/recontent', 'build'])

    expect(result.status).toBe(1)
    expect(result.stderr).toContain('directory not found')
  })

  test('blames RECONTENT_LOG_LEVEL, not --log-level, for a bad environment value', () => {
    const dir = makeScratchDir('log-level-env')
    copyFixture('valid', dir)
    const result = spawnSync('node', [binPath, '--cwd', dir, 'build'], {
      encoding: 'utf8',
      env: { ...process.env, RECONTENT_LOG_LEVEL: 'loud' },
    })

    expect(result.status).toBe(1)
    expect(result.stderr).toContain('$RECONTENT_LOG_LEVEL must be "info" or "debug"')
    expect(result.stderr).not.toContain('--log-level')
  })

  test('exits cleanly without an EPIPE stack trace when stdout is closed early', async () => {
    const { code, stderr } = await new Promise<{ code: number | null; stderr: string }>(
      (resolve, reject) => {
        const child = spawn('node', [binPath, 'check', '--help'], {
          stdio: ['ignore', 'pipe', 'pipe'],
        })
        let errOut = ''
        child.stderr.on('data', (chunk: Buffer) => {
          errOut += chunk.toString('utf8')
        })
        child.stdout.once('data', () => {
          child.stdout.destroy()
        })
        child.on('error', reject)
        child.on('close', (exitCode) => {
          resolve({ code: exitCode, stderr: errOut })
        })
      },
    )

    expect(code).toBe(0)
    expect(stderr).not.toContain('EPIPE')
    expect(stderr).toBe('')
  })
})
