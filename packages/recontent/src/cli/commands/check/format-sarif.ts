import {
  ConformanceReport,
  PatternSpec,
  formatSelectorBrief,
  hasOwnedAnatomyChildren,
  patternNodeSelector,
} from '@recontentapp/core'

import { toPosix } from '../../utils/paths.js'
import { CheckStatsPayload, parseSourceLoc } from './format-shared.js'

function encodeSarifUri(filePath: string): string {
  return toPosix(filePath)
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/')
}

function buildSarifRegion(
  line?: number,
  col?: number,
): { startLine: number; startColumn?: number } | undefined {
  if (line === undefined || !Number.isFinite(line) || line < 1) {
    return undefined
  }

  const validCol = col !== undefined && Number.isFinite(col) && col >= 1 ? col : undefined

  return {
    startLine: line,
    ...(validCol !== undefined ? { startColumn: validCol } : {}),
  }
}

export function formatSarifReport(
  report: ConformanceReport,
  patterns: readonly PatternSpec[],
  version: string | undefined,
  stats?: CheckStatsPayload,
  validationErrors?: readonly string[],
  validationWarnings?: readonly string[],
): string {
  const canonicalRules = new Map<
    string,
    { id: string; shortDescription: { text: string }; help?: { text: string } }
  >()

  for (const pattern of patterns) {
    if (pattern.anatomy) {
      const anatomyId = `${pattern.id}/anatomy`
      const rootLabel = formatSelectorBrief(patternNodeSelector(pattern.anatomy))
      canonicalRules.set(anatomyId, {
        id: anatomyId,
        shortDescription: {
          text: `Component structure must conform to the "${pattern.name}" anatomy (${rootLabel}).`,
        },
        ...(pattern.description ? { help: { text: pattern.description } } : {}),
      })

      if (hasOwnedAnatomyChildren(pattern.anatomy)) {
        const ownedId = `${pattern.id}/anatomy-owned`
        canonicalRules.set(ownedId, {
          id: ownedId,
          shortDescription: {
            text: `Owned subcomponents of "${pattern.name}" must be rendered inside their parent component.`,
          },
          ...(pattern.description ? { help: { text: pattern.description } } : {}),
        })
      }
    }

    for (const rule of pattern.rules) {
      const qualifiedId = `${pattern.id}/${rule.id}`
      canonicalRules.set(qualifiedId, {
        id: qualifiedId,
        shortDescription: { text: rule.message },
        ...(rule.suggestion ? { help: { text: rule.suggestion } } : {}),
      })
    }
  }

  const usedRules = new Map<
    string,
    { id: string; shortDescription: { text: string }; help?: { text: string } }
  >()

  for (const f of report.findings) {
    const qualifiedId = f.patternId ? `${f.patternId}/${f.ruleId}` : f.ruleId

    if (!usedRules.has(qualifiedId)) {
      const canonical = canonicalRules.get(qualifiedId)

      if (canonical) {
        usedRules.set(qualifiedId, canonical)
      } else {
        usedRules.set(qualifiedId, {
          id: qualifiedId,
          shortDescription: { text: f.message },
          ...(f.suggestion ? { help: { text: f.suggestion } } : {}),
        })
      }
    }
  }

  const sarif = {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [
      {
        tool: {
          driver: {
            name: 'recontent',
            ...(version ? { version } : {}),
            rules: [...usedRules.values()],
          },
        },
        ...((validationErrors && validationErrors.length > 0) ||
        (validationWarnings && validationWarnings.length > 0)
          ? {
              invocations: [
                {
                  executionSuccessful: !(validationErrors && validationErrors.length > 0),
                  toolConfigurationNotifications: [
                    ...(validationErrors ?? []).map((msg) => ({
                      level: 'error',
                      message: { text: msg },
                    })),
                    ...(validationWarnings ?? []).map((msg) => ({
                      level: 'warning',
                      message: { text: msg },
                    })),
                  ],
                },
              ],
            }
          : {}),
        results: report.findings.map((f) => {
          const qualifiedId = f.patternId ? `${f.patternId}/${f.ruleId}` : f.ruleId
          const loc = parseSourceLoc(f.sourceLoc)
          const callSites =
            f.callSiteLocs && f.callSiteLocs.length > 0
              ? f.callSiteLocs
              : f.callSiteLoc
                ? [f.callSiteLoc]
                : []
          const rawRelatedLocations: {
            message: { text: string }
            physicalLocation: {
              artifactLocation: { uri: string }
              region?: { startLine: number; startColumn?: number }
            }
          }[] = []

          if (f.relatedLocations) {
            for (const rel of f.relatedLocations) {
              const relLoc = parseSourceLoc(rel.sourceLoc)

              if (!relLoc.file) {
                continue
              }

              const relRegion = buildSarifRegion(relLoc.line, relLoc.col)
              rawRelatedLocations.push({
                message: { text: rel.message },
                physicalLocation: {
                  artifactLocation: { uri: encodeSarifUri(relLoc.file) },
                  ...(relRegion ? { region: relRegion } : {}),
                },
              })
            }
          }

          for (const chain of callSites) {
            const leaf = chain.split(' -> ').at(-1) ?? chain
            const callLoc = parseSourceLoc(leaf)

            if (!callLoc.file) {
              continue
            }

            const callRegion = buildSarifRegion(callLoc.line, callLoc.col)
            rawRelatedLocations.push({
              message: { text: `Rendered via ${chain}` },
              physicalLocation: {
                artifactLocation: { uri: encodeSarifUri(callLoc.file) },
                ...(callRegion ? { region: callRegion } : {}),
              },
            })
          }

          const relatedLocations = rawRelatedLocations.map((entry, idx) => ({
            id: idx + 1,
            ...entry,
          }))
          const level =
            f.severity === 'error' ? 'error' : f.severity === 'warning' ? 'warning' : 'note'
          const guidance = f.suggestion ?? f.fix?.description
          const uriTarget = loc.file ?? f.file
          const region = buildSarifRegion(loc.line, loc.col)

          // SARIF 2.1.0 requires `fixes[].artifactChanges` with exact edit spans; omit `fixes`
          // and expose fix guidance in `message.text` and `properties.fix` instead.
          return {
            ruleId: qualifiedId,
            level,
            message: {
              text: guidance ? `${f.message} (${guidance})` : f.message,
            },
            fingerprints: {
              'recontent/structural/v1': f.id,
              ...(f.baselineKey ? { 'recontent/baseline/v1': f.baselineKey } : {}),
            },
            ...(uriTarget
              ? {
                  locations: [
                    {
                      physicalLocation: {
                        artifactLocation: { uri: encodeSarifUri(uriTarget) },
                        ...(region ? { region } : {}),
                      },
                    },
                  ],
                }
              : {}),
            ...(relatedLocations.length > 0 ? { relatedLocations } : {}),
            ...(f.fix ? { properties: { fix: f.fix } } : {}),
          }
        }),
        ...(stats ? { properties: { stats } } : {}),
      },
    ],
  }

  return JSON.stringify(sarif, null, 2)
}
