import type { BoundingBox, ScreenState } from '@vostride/agent-qa-schema'

export type IssueClassification =
  | 'confirmed-app-bug'
  | 'suspected-app-bug'
  | 'automation-failure'
  | 'environment-failure'
  | 'configuration-failure'
  | 'ai-model-failure'

export type DetectedBugKind =
  | 'app-crash'
  | 'anr'
  | 'app-freeze'
  | 'non-working-button'
  | 'broken-navigation'
  | 'incorrect-redirect'
  | 'missing-functionality'
  | 'blank-screen'
  | 'infinite-loading'
  | 'unexpected-error'
  | 'incorrect-validation'
  | 'permission-issue'
  | 'data-persistence'
  | 'ui-overlapping'
  | 'text-clipping'
  | 'incorrect-alignment'
  | 'performance-degradation'

export interface DetectedIssue {
  readonly kind: DetectedBugKind | 'infrastructure' | 'automation' | 'configuration' | 'ai-model'
  readonly classification: IssueClassification
  readonly confidence: number
  readonly summary: string
  readonly supportingEvidence: readonly string[]
}

export interface BugDetectionInput {
  readonly errorMessage?: string
  readonly logcat?: string
  readonly appiumResponseError?: string
  readonly screenBefore?: ScreenState
  readonly screenAfter?: ScreenState
  readonly stepDurationMs?: number
  readonly slowThresholdMs?: number
  readonly assertionFailed?: boolean
  readonly expectedScreen?: string
  readonly actionType?: string
  readonly configError?: boolean
  readonly modelError?: boolean
  readonly loadingPersisted?: boolean
}

function boxesOverlap(a: BoundingBox, b: BoundingBox): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y
}

/**
 * Analyze runtime signals (Logcat, Appium responses, UI hierarchy, assertions, and timings)
 * to separate confirmed/suspected application bugs from automation, environment, config, or AI failures.
 */
export function detectIssuesFromEvidence(input: BugDetectionInput): readonly DetectedIssue[] {
  const issues: DetectedIssue[] = []
  const err = (input.errorMessage ?? '').toLowerCase()
  const logs = (input.logcat ?? '').toLowerCase()
  const appium = (input.appiumResponseError ?? '').toLowerCase()

  // 1. Configuration / AI model / Environment / Automation separation (never auto-label as app bug)
  if (input.configError || err.includes('invalid config') || err.includes('missing env')) {
    issues.push({
      kind: 'configuration',
      classification: 'configuration-failure',
      confidence: 0.95,
      summary: input.errorMessage ?? 'Configuration error detected',
      supportingEvidence: ['config-validation-signal'],
    })
  }
  if (input.modelError || err.includes('rate limit') || err.includes('api key') || err.includes('model refused')) {
    issues.push({
      kind: 'ai-model',
      classification: 'ai-model-failure',
      confidence: 0.95,
      summary: input.errorMessage ?? 'AI model failure detected',
      supportingEvidence: ['model-error-signal'],
    })
  }
  if (
    err.includes('econnrefused') ||
    err.includes('device offline') ||
    appium.includes('econnrefused') ||
    appium.includes('session not created')
  ) {
    issues.push({
      kind: 'infrastructure',
      classification: 'environment-failure',
      confidence: 0.95,
      summary: input.appiumResponseError ?? input.errorMessage ?? 'Appium/device environment failure',
      supportingEvidence: ['appium-environment-signal'],
    })
  }

  // 2. Confirmed Application Bugs (crashes, ANRs, freezes, assertion failures)
  if (logs.includes('fatal exception') || logs.includes('has died') || err.includes('crash')) {
    issues.push({
      kind: 'app-crash',
      classification: 'confirmed-app-bug',
      confidence: 0.98,
      summary: 'Application crash detected in runtime logs/response',
      supportingEvidence: ['logcat:fatal-exception'],
    })
  }
  if (logs.includes('anr in ') || err.includes('application not responding') || err.includes('anr')) {
    issues.push({
      kind: 'anr',
      classification: 'confirmed-app-bug',
      confidence: 0.98,
      summary: 'Application Not Responding (ANR) detected',
      supportingEvidence: ['logcat:anr'],
    })
  }
  if (err.includes('freeze') || err.includes('ui thread blocked')) {
    issues.push({
      kind: 'app-freeze',
      classification: 'confirmed-app-bug',
      confidence: 0.9,
      summary: 'Application UI freeze detected',
      supportingEvidence: ['freeze-signal'],
    })
  }

  // 3. UI Hierarchy & Screen State Checks
  const after = input.screenAfter
  if (after) {
    const visibleElements = after.elements
    if (visibleElements.length === 0 && after.tree.trim().length === 0) {
      issues.push({
        kind: 'blank-screen',
        classification: input.assertionFailed ? 'confirmed-app-bug' : 'suspected-app-bug',
        confidence: input.assertionFailed ? 0.92 : 0.7,
        summary: 'Blank screen detected with zero visible UI elements',
        supportingEvidence: ['ui-hierarchy:empty'],
      })
    }

    // Text clipping / UI overlapping heuristics (classified as suspected unless confirmed by assertion)
    for (let i = 0; i < visibleElements.length; i++) {
      const el = visibleElements[i]!
      if (el.bounds && (el.bounds.width <= 0 || el.bounds.height <= 0) && (el.text ?? '').length > 0) {
        issues.push({
          kind: 'text-clipping',
          classification: 'suspected-app-bug',
          confidence: 0.65,
          summary: `Potential text clipping on element "${el.text}" (zero-sized bounds)`,
          supportingEvidence: ['ui-bounds:zero-dimension'],
        })
        break
      }
      const viewportWidth = after.metadata?.viewportWidth
      if (el.bounds && viewportWidth !== undefined && (el.bounds.x < 0 || el.bounds.x + el.bounds.width > viewportWidth)) {
        issues.push({
          kind: 'incorrect-alignment',
          classification: 'suspected-app-bug',
          confidence: 0.6,
          summary: `Element "${el.text ?? el.ref}" extends outside viewport bounds`,
          supportingEvidence: ['ui-bounds:viewport-overflow'],
        })
        break
      }
      for (let j = i + 1; j < Math.min(visibleElements.length, i + 15); j++) {
        const other = visibleElements[j]!
        if (
          el.bounds &&
          other.bounds &&
          el.role === 'button' &&
          other.role === 'button' &&
          boxesOverlap(el.bounds, other.bounds)
        ) {
          issues.push({
            kind: 'ui-overlapping',
            classification: 'suspected-app-bug',
            confidence: 0.65,
            summary: `Interactive elements "${el.text ?? el.ref}" and "${other.text ?? other.ref}" overlap`,
            supportingEvidence: ['ui-bounds:overlap'],
          })
          break
        }
      }
    }
  }

  // 4. Functional / Navigation / Loading / Permission / Validation / Persistence checks
  if (input.loadingPersisted) {
    issues.push({
      kind: 'infinite-loading',
      classification: 'confirmed-app-bug',
      confidence: 0.9,
      summary: 'Loading indicator persisted without completing',
      supportingEvidence: ['loading-timeout'],
    })
  }
  if (input.expectedScreen && input.screenAfter && !(input.screenAfter.url ?? '').includes(input.expectedScreen)) {
    issues.push({
      kind: 'incorrect-redirect',
      classification: 'confirmed-app-bug',
      confidence: 0.88,
      summary: `Expected screen "${input.expectedScreen}" but landed on "${input.screenAfter.url}"`,
      supportingEvidence: ['navigation-mismatch'],
    })
  }
  if (err.includes('permission') && (err.includes('denied') || err.includes('missing'))) {
    issues.push({
      kind: 'permission-issue',
      classification: 'suspected-app-bug',
      confidence: 0.75,
      summary: input.errorMessage ?? 'Permission handling failure',
      supportingEvidence: ['permission-error'],
    })
  }
  if (err.includes('validation') || err.includes('invalid input not rejected')) {
    issues.push({
      kind: 'incorrect-validation',
      classification: 'confirmed-app-bug',
      confidence: 0.88,
      summary: input.errorMessage ?? 'Incorrect input validation behavior',
      supportingEvidence: ['validation-assertion'],
    })
  }
  if (err.includes('not persisted') || err.includes('data lost')) {
    issues.push({
      kind: 'data-persistence',
      classification: 'confirmed-app-bug',
      confidence: 0.9,
      summary: input.errorMessage ?? 'Data persistence failure across state change',
      supportingEvidence: ['persistence-assertion'],
    })
  }
  if (input.assertionFailed && input.actionType === 'tap') {
    issues.push({
      kind: 'non-working-button',
      classification: 'confirmed-app-bug',
      confidence: 0.85,
      summary: input.errorMessage ?? 'Button tap produced no expected state transition',
      supportingEvidence: ['tap-assertion-failed'],
    })
  } else if (err.includes('not found') || err.includes('unable to locate')) {
    // Selector/locator miss without crash/assertion is classified as automation-failure unless corroborated
    issues.push({
      kind: 'automation',
      classification: 'automation-failure',
      confidence: 0.75,
      summary: input.errorMessage ?? 'Element locator failed to match UI hierarchy',
      supportingEvidence: ['locator-not-found'],
    })
  }

  // 5. Performance degradation
  const slowThreshold = input.slowThresholdMs ?? 15_000
  if (input.stepDurationMs !== undefined && input.stepDurationMs > slowThreshold) {
    issues.push({
      kind: 'performance-degradation',
      classification: 'suspected-app-bug',
      confidence: 0.7,
      summary: `Step took ${Math.round(input.stepDurationMs)}ms (exceeded ${slowThreshold}ms threshold)`,
      supportingEvidence: ['timing-measurement'],
    })
  }

  return issues
}
