import path from 'node:path'

import { describe, expect, test } from '@jest/globals'

import { runCli } from '../../../test-helpers/cli.js'

const fixtureDir = path.resolve(process.cwd(), 'fixtures/conformance')

describe('conformance fixture e2e', () => {
  test('cases/valid produces 0 findings and exits 0', () => {
    const res = runCli(['check', 'cases/valid', '--format', 'json', '--no-cache'], {
      cwd: fixtureDir,
    })

    expect(res.status).toBe(0)
    const payload = JSON.parse(res.stdout)
    expect(payload.findings).toEqual([])
    expect(payload.counts).toEqual({ error: 0, warning: 0, info: 0, dismissed: 0 })
  })

  test('full fixture check reports 0 findings in cases/valid and exact expected violations in cases/violations', () => {
    const res = runCli(['check', '--format', 'json', '--no-cache'], {
      cwd: fixtureDir,
    })

    expect(res.status).toBe(1)
    const payload = JSON.parse(res.stdout)
    const findings = payload.findings as { ruleId: string; severity: string; file?: string }[]

    expect(findings.filter((f) => f.file?.startsWith('cases/valid/'))).toEqual([])

    const byRule = new Map<string, string[]>()

    for (const f of findings) {
      const key = `${f.ruleId}:${f.severity}`
      const list = byRule.get(key) ?? []
      list.push(f.file ?? '')
      byRule.set(key, list)
    }

    // AliasedAndNamespaceViolations.tsx (including Violations 6 & 7!)
    expect(byRule.get('no-nested-dialog:error')).toContain(
      'cases/violations/AliasedAndNamespaceViolations.tsx',
    )
    expect(byRule.get('dialog-header-requires-title:warning')).toContain(
      'cases/violations/AliasedAndNamespaceViolations.tsx',
    )
    expect(byRule.get('dialog-footer-single-primary:warning')).toContain(
      'cases/violations/AliasedAndNamespaceViolations.tsx',
    )
    expect(byRule.get('no-sticker-in-dialog-footer:warning')).toContain(
      'cases/violations/AliasedAndNamespaceViolations.tsx',
    )
    expect(byRule.get('no-legacy-button-variant:warning')).toContain(
      'cases/violations/AliasedAndNamespaceViolations.tsx',
    )
    expect(byRule.get('card-footer-requires-card:error')).toContain(
      'cases/violations/AliasedAndNamespaceViolations.tsx',
    )
    expect(byRule.get('dialog-footer-requires-dialog:error')).toContain(
      'cases/violations/AliasedAndNamespaceViolations.tsx',
    )
    expect(byRule.get('dialog-footer-min-action:warning')).toContain(
      'cases/violations/AliasedAndNamespaceViolations.tsx',
    )

    // InlinedHelperViolations.tsx (2-file-deep helper inlining)
    expect(byRule.get('dialog-footer-single-primary:warning')).toContain(
      'cases/violations/InlinedHelperViolations.tsx',
    )

    // RenderPropAndStyleViolations.tsx + hardcoded-styles.css
    expect(byRule.get('card-single-primary-cta:warning')).toContain(
      'cases/violations/RenderPropAndStyleViolations.tsx',
    )
    expect(byRule.get('card-max-two-stickers:info')).toContain(
      'cases/violations/RenderPropAndStyleViolations.tsx',
    )
    expect(byRule.get('card-requires-immediate-body:info')).toContain(
      'cases/violations/RenderPropAndStyleViolations.tsx',
    )
    expect(byRule.get('no-raw-html-controls:warning')).toContain(
      'cases/violations/RenderPropAndStyleViolations.tsx',
    )
    expect(byRule.get('token-only-styles:warning')).toContain(
      'cases/violations/RenderPropAndStyleViolations.tsx',
    )
    expect(byRule.get('token-only-styles:warning')).toContain(
      'cases/violations/hardcoded-styles.css',
    )
  })
})
