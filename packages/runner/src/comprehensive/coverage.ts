import type { NavigationGraphSnapshot } from './exploration.js'
import type { GeneratedTestCase } from './test-generator.js'

export interface CoverageMetric {
  readonly covered: number
  readonly total: number
  readonly percent: number
}

export interface UnexploredFeatureRecord {
  readonly feature: string
  readonly reason: string
}

export interface CoverageReport {
  readonly requestedTestCoverage: CoverageMetric
  readonly featureCoverage: CoverageMetric
  readonly screenCoverage: CoverageMetric
  readonly elementCoverage: CoverageMetric
  readonly navigationCoverage: CoverageMetric
  readonly generatedTestCoverage: CoverageMetric
  /** Discovered-only coverage vs known requirements coverage are kept strictly separate. */
  readonly discoveredCoveragePercent: number
  readonly knownRequirementsCoverage?: CoverageMetric
  readonly unexploredFeatures: readonly UnexploredFeatureRecord[]
}

export interface CoverageInput {
  readonly requestedTestsTotal: number
  readonly requestedTestsExecuted: number
  readonly graph: NavigationGraphSnapshot
  readonly generatedTests: readonly GeneratedTestCase[]
  readonly knownRequiredFeatures?: readonly string[]
  readonly unexploredReasons?: ReadonlyMap<string, string>
}

function metric(covered: number, total: number): CoverageMetric {
  const safeTotal = Math.max(0, total)
  const safeCovered = Math.max(0, Math.min(covered, safeTotal))
  return {
    covered: safeCovered,
    total: safeTotal,
    percent: safeTotal === 0 ? 0 : Math.round((safeCovered / safeTotal) * 100),
  }
}

/**
 * Calculate real-time coverage across requested tests, features, screens, elements,
 * navigation paths, and generated test cases using actual execution records.
 */
export function calculateCoverage(input: CoverageInput): CoverageReport {
  const requestedTestCoverage = metric(input.requestedTestsExecuted, input.requestedTestsTotal)
  const featureCoverage = metric(
    input.graph.testedFeatures.length,
    input.graph.discoveredFeatures.length,
  )
  const screenCoverage = metric(
    input.graph.testedScreenIds.length,
    input.graph.discoveredScreens.length,
  )

  const allElements = input.graph.discoveredScreens.flatMap((s) => s.elements)
  const testedElements = allElements.filter((e) => e.tested)
  const elementCoverage = metric(testedElements.length, allElements.length)

  const totalEdges = input.graph.navigationPaths.length + input.graph.failedNavigationPaths.length
  const navigationCoverage = metric(input.graph.navigationPaths.length, totalEdges)

  const executedGenerated = input.generatedTests.filter(
    (t) => t.executionStatus !== 'pending' && t.executionStatus !== 'untested',
  )
  const generatedTestCoverage = metric(executedGenerated.length, input.generatedTests.length)

  const discoveredCoveragePercent = Math.round(
    (featureCoverage.percent + screenCoverage.percent + elementCoverage.percent) / 3,
  )

  const testedFeatureLower = new Set(input.graph.testedFeatures.map((f) => f.toLowerCase()))
  let knownRequirementsCoverage: CoverageMetric | undefined
  const unexploredFeatures: UnexploredFeatureRecord[] = []

  if (input.knownRequiredFeatures && input.knownRequiredFeatures.length > 0) {
    let knownCovered = 0
    for (const req of input.knownRequiredFeatures) {
      if (testedFeatureLower.has(req.toLowerCase())) {
        knownCovered += 1
      } else {
        unexploredFeatures.push({
          feature: req,
          reason: input.unexploredReasons?.get(req) ?? 'Not yet reached or tested in current run',
        })
      }
    }
    knownRequirementsCoverage = metric(knownCovered, input.knownRequiredFeatures.length)
  }

  for (const area of input.graph.unexploredAreas) {
    unexploredFeatures.push({
      feature: area,
      reason: 'Untested interactive elements remaining on discovered screen',
    })
  }

  return {
    requestedTestCoverage,
    featureCoverage,
    screenCoverage,
    elementCoverage,
    navigationCoverage,
    generatedTestCoverage,
    discoveredCoveragePercent,
    ...(knownRequirementsCoverage ? { knownRequirementsCoverage } : {}),
    unexploredFeatures,
  }
}
