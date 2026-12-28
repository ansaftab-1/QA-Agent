import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { LanguageModel } from 'ai'
import type { Action, ActionResult, PlatformAdapter } from '@vostride/agent-qa-ctrl/adapter'
import { makeScreenState } from '@vostride/agent-qa-ctrl/testing'
import { createCtrlSession, SecretRedactor, SecretStore } from '@vostride/agent-qa-ctrl'
import { asRunId } from '@vostride/agent-qa-schema'
import {
  InfiniteLoopGuard,
  attemptAutomaticRecovery,
  classifyRecoveryFailure,
  collectFailureEvidence,
  createFileCheckpointStore,
  detectIssuesFromEvidence,
  isNonIdempotentOperation,
  prepareResumePlan,
  redactSensitiveEvidence,
  validateCheckpoint,
} from '../index.js'
import { startRun } from '../../run/shell.js'
import { runMemberTest, type MemberRunConfig, type MemberTest } from '../../run/member-runner.js'
import type { MemberEventSink, RunMemberDescriptor } from '../../run/ports.js'
import type { StepResult, TestResult } from '../../result.js'
import type { Planner } from '../../loop/types.js'

// Controlled simulation helpers (no physical Android device required).
function makeSimulatedAdapter(overrides: Partial<PlatformAdapter> = {}): PlatformAdapter {
  return {
    platform: 'android',
    setup: async () => {},
    cleanup: async () => {},
    observe: async () => makeScreenState({ platform: 'android' }),
    execute: async (_action: Action): Promise<ActionResult> => ({ success: true }),
    screenshot: async () => Buffer.from('simulated-png'),
    ...overrides,
  }
}

function makeSink(): MemberEventSink {
  return {
    stepStarted: vi.fn(),
    loopEmitFor: () =>
      ({
        emit: vi.fn(),
        stepFinalized: vi.fn(),
        phaseChanged: vi.fn(),
        actionPlanned: vi.fn(),
        actionVerified: vi.fn(),
        subActionRecorded: vi.fn(),
      }) as unknown as ReturnType<MemberEventSink['loopEmitFor']>,
    hookStarted: vi.fn(),
    hookFinished: vi.fn(),
    testRetryScheduled: vi.fn(),
  }
}

describe('Chunk 2 (simulated): Automatic Error Recovery', () => {
  it('recovers from an app crash by relaunching the app and verifying the retry', async () => {
    const relaunchApp = vi.fn(async () => {})
    const retryStep = vi.fn(async (): Promise<StepResult> => ({
      name: 'Open feed',
      status: 'passed',
      duration: 20,
    }))

    const outcome = await attemptAutomaticRecovery({
      adapter: makeSimulatedAdapter(),
      stepInstruction: 'Open feed',
      originalResult: {
        name: 'Open feed',
        status: 'failed',
        duration: 15,
        error: 'FATAL EXCEPTION: main process crashed',
      },
      maxRetries: 3,
      retryStep,
      hooks: { relaunchApp },
    })

    expect(outcome.category).toBe('app-crash')
    expect(outcome.attempted).toBe(true)
    expect(outcome.recovered).toBe(true)
    expect(outcome.preserveOriginalFailure).toBe(true)
    expect(relaunchApp).toHaveBeenCalledTimes(1)
    expect(retryStep).toHaveBeenCalledTimes(1)
    expect(outcome.attempts[0]).toMatchObject({
      attempt: 1,
      strategy: 'relaunch-app',
      succeeded: true,
      verifiedAfterRetry: true,
    })
  })

  it('reconnects Appium on connection/session failure', async () => {
    const reconnectSession = vi.fn(async () => {})
    const retryStep = vi.fn(async (): Promise<StepResult> => ({
      name: 'Tap profile',
      status: 'passed',
      duration: 12,
    }))

    const outcome = await attemptAutomaticRecovery({
      adapter: makeSimulatedAdapter(),
      stepInstruction: 'Tap profile',
      originalResult: {
        name: 'Tap profile',
        status: 'failed',
        duration: 10,
        error: 'Invalid session id: Appium session terminated',
      },
      maxRetries: 3,
      retryStep,
      hooks: { reconnectSession },
    })

    expect(outcome.category).toBe('expired-appium-session')
    expect(outcome.recovered).toBe(true)
    expect(reconnectSession).toHaveBeenCalledTimes(1)
  })

  it('dismisses unexpected popups/dialogs and retries', async () => {
    const dismissOverlay = vi.fn(async () => true)
    const retryStep = vi.fn(async (): Promise<StepResult> => ({
      name: 'Tap settings',
      status: 'passed',
      duration: 10,
    }))

    const outcome = await attemptAutomaticRecovery({
      adapter: makeSimulatedAdapter(),
      stepInstruction: 'Tap settings',
      originalResult: {
        name: 'Tap settings',
        status: 'failed',
        duration: 10,
        error: 'Unexpected popup blocked click',
      },
      maxRetries: 3,
      retryStep,
      hooks: { dismissOverlay },
    })

    expect(outcome.category).toBe('unexpected-popup')
    expect(outcome.recovered).toBe(true)
    expect(dismissOverlay).toHaveBeenCalledTimes(1)
  })

  it('respects configurable maxRetries limit when failures are unrecoverable', async () => {
    const retryStep = vi.fn(async (): Promise<StepResult> => ({
      name: 'Load dashboard',
      status: 'failed',
      duration: 5,
      error: 'Element not found',
    }))

    const outcome = await attemptAutomaticRecovery({
      adapter: makeSimulatedAdapter(),
      stepInstruction: 'Load dashboard',
      originalResult: {
        name: 'Load dashboard',
        status: 'failed',
        duration: 5,
        error: 'Element not found',
      },
      maxRetries: 3,
      retryStep,
    })

    expect(outcome.attempted).toBe(true)
    expect(outcome.recovered).toBe(false)
    expect(outcome.attempts).toHaveLength(3)
    expect(retryStep).toHaveBeenCalledTimes(3)
  })

  it('never blindly repeats non-idempotent operations (purchase/payment/delete)', async () => {
    expect(isNonIdempotentOperation('Submit payment for order')).toBe(true)
    expect(isNonIdempotentOperation('Open user settings')).toBe(false)

    const retryStep = vi.fn()
    const outcome = await attemptAutomaticRecovery({
      adapter: makeSimulatedAdapter(),
      stepInstruction: 'Purchase subscription and confirm order',
      originalResult: {
        name: 'Purchase subscription',
        status: 'failed',
        duration: 10,
        error: 'Temporary loading timeout',
      },
      maxRetries: 3,
      retryStep,
    })

    expect(outcome.attempted).toBe(false)
    expect(outcome.blockedNonIdempotent).toBe(true)
    expect(retryStep).not.toHaveBeenCalled()
  })

  it('classifies all key Android & Appium failure categories', () => {
    expect(classifyRecoveryFailure('Application Not Responding')).toBe('anr')
    expect(classifyRecoveryFailure('UI thread blocked / freeze')).toBe('app-freeze')
    expect(classifyRecoveryFailure('ECONNREFUSED 127.0.0.1:4723')).toBe('appium-connection-failure')
    expect(classifyRecoveryFailure('Device offline')).toBe('device-disconnection')
    expect(classifyRecoveryFailure('App is in background')).toBe('app-backgrounded')
    expect(classifyRecoveryFailure('StaleElementReferenceError')).toBe('stale-element')
    expect(classifyRecoveryFailure('Element not clickable')).toBe('element-not-clickable')
  })
})

describe('Chunk 2 (simulated): Intelligent Bug Detection & Classification', () => {
  it('separates confirmed app bugs, suspected visual bugs, automation, environment, config, and AI failures', () => {
    const crash = detectIssuesFromEvidence({
      logcat: 'FATAL EXCEPTION: main\njava.lang.NullPointerException',
      errorMessage: 'App crashed',
    })
    expect(crash[0]?.classification).toBe('confirmed-app-bug')
    expect(crash[0]?.kind).toBe('app-crash')

    const env = detectIssuesFromEvidence({
      appiumResponseError: 'ECONNREFUSED 127.0.0.1:4723',
      errorMessage: 'ECONNREFUSED',
    })
    expect(env.some((i) => i.classification === 'environment-failure')).toBe(true)

    const locator = detectIssuesFromEvidence({
      errorMessage: 'Unable to locate element',
    })
    expect(locator[0]?.classification).toBe('automation-failure')

    const cfg = detectIssuesFromEvidence({ configError: true, errorMessage: 'Invalid config' })
    expect(cfg[0]?.classification).toBe('configuration-failure')

    const ai = detectIssuesFromEvidence({ modelError: true, errorMessage: 'Rate limit exceeded' })
    expect(ai[0]?.classification).toBe('ai-model-failure')

    const visual = detectIssuesFromEvidence({
      screenAfter: {
        ...makeScreenState({ platform: 'android' }),
        elements: [
          {
            ref: 'e1' as never,
            role: 'button',
            name: 'Save',
            nameNormalized: 'save',
            text: 'Save',
            state: { enabled: true, focused: false, visible: true },
            labels: {},
            attributes: {},
            bounds: { x: 10, y: 10, width: 100, height: 40 },
          },
          {
            ref: 'e2' as never,
            role: 'button',
            name: 'Cancel',
            nameNormalized: 'cancel',
            text: 'Cancel',
            state: { enabled: true, focused: false, visible: true },
            labels: {},
            attributes: {},
            bounds: { x: 50, y: 20, width: 100, height: 40 },
          },
        ],
      },
    })
    expect(visual.some((i) => i.kind === 'ui-overlapping' && i.classification === 'suspected-app-bug')).toBe(true)
  })
})

describe('Chunk 2 (simulated): Evidence Collection & Redaction', () => {
  it('captures complete evidence before recovery and redacts credentials/tokens/emails', () => {
    const secretStore = new SecretStore({ API_SECRET: 'super-secret-value-123' })
    const secretRedactor = new SecretRedactor(secretStore)
    const persistDecisionScreenshot = vi.fn(() => ({
      id: 'decision-screenshot:abc',
      sha: 'a'.repeat(64),
    }))

    const record = collectFailureEvidence({
      testName: 'Checkout flow',
      featureName: 'Payments',
      currentScreen: 'CheckoutScreen',
      currentAction: 'Tap Pay with token=mySecret123',
      expectedResult: 'Order confirmed',
      actualResult: 'Failed for user@example.com with Bearer eyJhbGciOiJIUzI1NiJ9.payload and super-secret-value-123',
      screenshotBefore: Buffer.from('before'),
      screenshotAfter: Buffer.from('after'),
      uiHierarchy: '<hierarchy/>',
      androidLogcat: 'E/AndroidRuntime: password=hunter2',
      stackTrace: 'Error: crash at line 42',
      environment: {
        deviceInfo: 'Pixel 10 Pro',
        androidVersion: '16',
        appVersion: '2.4.0',
      },
      artifactStore: { persistDecisionScreenshot, getBlob: () => undefined },
      secretRedactor,
    })

    expect(record.issueId).toMatch(/^iss_/)
    expect(record.screenshotBeforeRef).toBe('decision-screenshot:abc')
    expect(record.screenshotAfterRef).toBe('decision-screenshot:abc')
    expect(record.actualResult).not.toContain('user@example.com')
    expect(record.actualResult).not.toContain('eyJhbGciOiJIUzI1NiJ9')
    expect(record.actualResult).not.toContain('super-secret-value-123')
    expect(record.androidLogcat).not.toContain('hunter2')
    expect(redactSensitiveEvidence('sk-live-1234567890abcdef')).toBe('[REDACTED_SECRET]')
  })
})

describe('Chunk 2 (simulated): Durable Checkpoint & Resume', () => {
  it('persists checkpoints to disk and resumes without re-running completed tests', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'agent-qa-ckpt-'))
    try {
      const store = createFileCheckpointStore(dir)
      const members: RunMemberDescriptor[] = [0, 1, 2].map((i) => ({
        testId: `t_ckpt-test-${i}-aaa-bbb-ccc-ddd-eee-fff`,
        testIndex: i,
        name: `Test ${i + 1}`,
        filePath: `tests/t${i + 1}.yaml`,
      }))

      // First run completes Test 1 & 2, save checkpoint, simulate Test 3 pending in saved checkpoint
      store.save({
        schemaVersion: 1,
        runId: 'r_ckpt-run-1',
        startedAt: Date.now() - 5000,
        updatedAt: Date.now(),
        completedTests: [members[0]!.testId],
        failedTests: [members[1]!.testId],
        blockedTests: [],
        pendingTests: [members[2]!.testId],
        completedStepKeys: [`${members[0]!.testId}:0`],
        discoveredIssues: [],
        recoveryHistory: [],
        progress: { totalTests: 3, completedCount: 2, percent: 67 },
        remainingBudgetMs: 60_000,
      })

      const loaded = store.load('r_ckpt-run-1')
      expect(validateCheckpoint(loaded)).toBeDefined()
      const plan = prepareResumePlan(loaded!, members)
      expect(plan.skippedDuplicateTests).toEqual([members[0]!.testId, members[1]!.testId])
      expect(plan.remainingMembers.map((m) => m.testId)).toEqual([members[2]!.testId])

      const executedOnResume: string[] = []
      const session = startRun({
        runId: asRunId('r_ckpt-run-1'),
        scope: { tier: 'product', key: 'android' },
        executionContext: 'local-headless',
        configDigests: { testConfigDigest: 'a'.repeat(64), suiteConfigDigest: 'b'.repeat(64) },
        buildOrdinal: 1,
        members,
        continueOnFailure: true,
        checkpointStore: store,
        resumeFromCheckpoint: loaded,
        executor: async (member): Promise<TestResult> => {
          executedOnResume.push(member.testId)
          return {
            name: member.name,
            filePath: member.filePath,
            status: 'passed',
            steps: [{ name: 'Step 1', status: 'passed', duration: 5 }],
            duration: 5,
          }
        },
      })

      await session.done
      expect(executedOnResume).toEqual([members[2]!.testId])
      const finalCkpt = store.load('r_ckpt-run-1')
      expect(finalCkpt?.completedTests).toContain(members[2]!.testId)
      expect(finalCkpt?.progress.percent).toBe(100)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('Chunk 2 (simulated): Infinite Loop Prevention', () => {
  it('detects repeated identical actions, navigation cycles, no-progress, and failed recoveries', () => {
    const guard = new InfiniteLoopGuard({
      maxIdenticalActions: 3,
      maxNoProgressSteps: 4,
      maxFailedRecoveries: 2,
      maxIdenticalPlans: 2,
    })

    expect(guard.recordAction('tap:e1', 'h1').detected).toBe(false)
    expect(guard.recordAction('tap:e1', 'h2').detected).toBe(false)
    const actionLoop = guard.recordAction('tap:e1', 'h3')
    expect(actionLoop).toMatchObject({
      detected: true,
      kind: 'repeated-identical-action',
      suggestion: 'try-alternative',
    })

    const navGuard = new InfiniteLoopGuard()
    navGuard.recordAction('nav:a', 'screenA')
    navGuard.recordAction('nav:b', 'screenB')
    navGuard.recordAction('nav:a', 'screenA')
    const cycle = navGuard.recordAction('nav:b', 'screenB')
    expect(cycle).toMatchObject({
      detected: true,
      kind: 'screen-navigation-cycle',
    })

    expect(guard.recordPlan('plan:click-ok').detected).toBe(false)
    expect(guard.recordPlan('plan:click-ok')).toMatchObject({
      detected: true,
      kind: 'repeated-ai-plan',
    })

    expect(guard.recordRecoveryAttempt(false).detected).toBe(false)
    expect(guard.recordRecoveryAttempt(false)).toMatchObject({
      detected: true,
      kind: 'repeated-failed-recovery',
      suggestion: 'abort-test',
    })
  })
})

describe('Chunk 2 (simulated): Continued Execution After Unrecoverable Failure', () => {
  it('collects evidence, exhausts recovery retries, and continues remaining independent steps', async () => {
    const adapter = makeSimulatedAdapter()
    const session = createCtrlSession(adapter)
    const secretStore = new SecretStore({})
    const secretRedactor = new SecretRedactor(secretStore)
    const planner = { planStep: async () => ({ done: true, reasoning: 'ok' }) } as unknown as Planner

    const recordedEvidence: unknown[] = []
    const recordedRecoveries: unknown[] = []
    const executedSteps: string[] = []

    const memberTest: MemberTest = {
      testId: 't_cont-test-aaa-bbb-ccc-ddd-eee-fff-ggg-hhh',
      name: 'Unrecoverable Failure Continuation',
      filePath: 'tests/cont.yaml',
      steps: ['Broken Step', 'Independent Step'],
    }

    const executeStep = vi.fn(async (instruction: string): Promise<StepResult> => {
      executedSteps.push(instruction)
      if (instruction === 'Broken Step') {
        return { name: instruction, status: 'failed', duration: 5, error: 'Element not found' }
      }
      return { name: instruction, status: 'passed', duration: 5 }
    })

    const config: MemberRunConfig = {
      bound: { adapter, session, dispose: () => {} } as unknown as MemberRunConfig['bound'],
      planner,
      plannerModel: {} as LanguageModel,
      verifierModel: {} as LanguageModel,
      sink: makeSink(),
      testIndex: 0,
      abortSignal: new AbortController().signal,
      secretStore,
      secretRedactor,
      resolveSecrets: (t) => t,
      continueOnFailure: true,
      autoRecovery: true,
      maxRecoveryRetries: 2,
      onFailureEvidence: (ev) => recordedEvidence.push(ev),
      onRecoveryOutcome: (rec) => recordedRecoveries.push(rec),
      executeStep,
    }

    const result = await runMemberTest(memberTest, config)
    expect(result.status).toBe('failed')
    expect(recordedEvidence).toHaveLength(1)
    expect(recordedRecoveries).toHaveLength(1)
    expect(executedSteps).toEqual(['Broken Step', 'Broken Step', 'Broken Step', 'Independent Step'])
    expect(result.steps.map((s) => s.status)).toEqual(['failed', 'passed'])
  })
})
