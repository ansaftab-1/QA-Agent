import type { ExecutionLifecycleStatus } from '@vostride/agent-qa-schema'
import type { DiscoveredScreen } from './exploration.js'

export type GeneratedScenarioType =
  | 'positive'
  | 'negative'
  | 'boundary'
  | 'invalid-input'
  | 'empty-input'
  | 'special-characters'
  | 'very-long-input'
  | 'rapid-repeated-interaction'
  | 'navigation-interruption'
  | 'state-persistence'
  | 'permission-denial'
  | 'recovery'

export type ExpectationSource = 'documented-requirement' | 'inferred'

export interface GeneratedTestCase {
  readonly testCaseId: string
  readonly featureName: string
  readonly scenarioType: GeneratedScenarioType
  readonly preconditions: readonly string[]
  readonly steps: readonly string[]
  readonly expectedResult: string
  readonly expectationSource: ExpectationSource
  actualResult?: string
  executionStatus: ExecutionLifecycleStatus
  evidenceRefs: string[]
}

export interface RequirementExpectation {
  readonly featureName: string
  readonly expectedResult: string
}

/**
 * Generate structured test cases for discovered screens/features across positive, negative,
 * boundary, interruption, persistence, permission, and recovery scenarios.
 */
export function generateTestCasesForScreen(
  screen: DiscoveredScreen,
  documentedRequirements: readonly RequirementExpectation[] = [],
): GeneratedTestCase[] {
  const featureName = screen.features[0] ?? screen.title
  const docReq = documentedRequirements.find(
    (r) => r.featureName.toLowerCase() === featureName.toLowerCase(),
  )
  const expectationSource: ExpectationSource = docReq ? 'documented-requirement' : 'inferred'
  const baseExpected = docReq?.expectedResult ?? `Feature "${featureName}" completes expected action without error`

  const cases: GeneratedTestCase[] = []
  let seq = 1
  const addCase = (
    scenarioType: GeneratedScenarioType,
    preconditions: readonly string[],
    steps: readonly string[],
    expectedResult: string,
    overrideSource?: ExpectationSource,
  ) => {
    cases.push({
      testCaseId: `tc_${screen.screenId}_${scenarioType}_${seq++}`,
      featureName,
      scenarioType,
      preconditions,
      steps,
      expectedResult,
      expectationSource: overrideSource ?? expectationSource,
      executionStatus: 'pending',
      evidenceRefs: [],
    })
  }

  const hasInputs = screen.elements.some((e) => e.kind === 'input-field')
  const hasButtons = screen.elements.some((e) => e.kind === 'button' || e.kind === 'clickable')
  const hasPermissions = screen.screenKinds.includes('permission')

  // 1. Core positive & negative
  addCase(
    'positive',
    [`App is on ${screen.activityOrUrl}`],
    [`Perform primary action on ${featureName}`, 'Verify expected state and data update'],
    baseExpected,
  )
  addCase(
    'negative',
    [`App is on ${screen.activityOrUrl}`],
    [`Trigger invalid state on ${featureName}`, 'Verify graceful error message without crash'],
    'Application displays validation/error feedback and remains stable',
    'inferred',
  )

  // 2. Input-specific boundary / invalid / empty / special / long
  if (hasInputs) {
    addCase('empty-input', [`App is on ${screen.activityOrUrl}`], ['Submit form with empty required fields'], 'Required field validation prevents submission', 'inferred')
    addCase('invalid-input', [`App is on ${screen.activityOrUrl}`], ['Enter malformed input and submit'], 'Input validation rejects malformed data', 'inferred')
    addCase('boundary', [`App is on ${screen.activityOrUrl}`], ['Test min and max boundary input lengths'], 'Boundary values are handled without truncation or crash', 'inferred')
    addCase('special-characters', [`App is on ${screen.activityOrUrl}`], ['Enter special/unicode characters (!@#$%^&*<>emoji)'], 'Special characters are safely escaped and persisted', 'inferred')
    addCase('very-long-input', [`App is on ${screen.activityOrUrl}`], ['Enter 1000+ character string into input field'], 'App handles oversized input without ANR or UI overflow', 'inferred')
  }

  // 3. Interaction, interruption, persistence, recovery
  if (hasButtons) {
    addCase('rapid-repeated-interaction', [`App is on ${screen.activityOrUrl}`], ['Rapidly tap primary control multiple times'], 'No duplicate submissions, freeze, or crash occurs', 'inferred')
  }
  addCase('navigation-interruption', [`App is on ${screen.activityOrUrl}`], ['Start flow, press Back mid-action, and return'], 'App recovers cleanly without broken navigation state', 'inferred')
  addCase('state-persistence', [`App is on ${screen.activityOrUrl}`], ['Update state, background/restart app, and re-verify'], 'Saved state persists across backgrounding/restart', 'inferred')
  if (hasPermissions) {
    addCase('permission-denial', [`Permission prompt shown on ${screen.activityOrUrl}`], ['Deny requested permission and continue'], 'App explains missing permission gracefully without crashing', 'inferred')
  }
  addCase('recovery', [`App is on ${screen.activityOrUrl}`], ['Simulate transient interruption and retry'], 'App recovers cleanly and resumes expected behavior', 'inferred')

  return cases
}

/**
 * Never claim a feature works merely because its screen opened: require functional assertion verification.
 */
export function evaluateGeneratedTestOutcome(input: {
  screenOpened: boolean
  functionalAssertionPassed: boolean
  actualResult: string
  evidenceRefs?: readonly string[]
}): { status: ExecutionLifecycleStatus; actualResult: string } {
  if (!input.screenOpened) {
    return { status: 'failed', actualResult: input.actualResult || 'Target screen failed to open' }
  }
  if (!input.functionalAssertionPassed) {
    return {
      status: 'failed',
      actualResult: input.actualResult || 'Screen opened, but functional verification did not pass',
    }
  }
  return { status: 'passed', actualResult: input.actualResult }
}
