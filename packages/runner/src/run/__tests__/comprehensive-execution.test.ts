import { describe, expect, it, vi } from 'vitest'
import {
  EXECUTION_LIFECYCLE_STATUSES,
  asRunId,
  mapExecutionStatusToMemberOutcome,
  mapExecutionStatusToRunStatus,
} from '@vostride/agent-qa-schema'
import type { Action, ActionResult, PlatformAdapter } from '@vostride/agent-qa-ctrl/adapter'
import { makeScreenState } from '@vostride/agent-qa-ctrl/testing'
import type { LanguageModel } from 'ai'
import { startRun } from '../shell.js'
import { runMemberTest, type MemberRunConfig, type MemberTest } from '../member-runner.js'
import type { MemberEventSink, RunConfig, RunMemberDescriptor } from '../ports.js'
import type { StepResult, TestResult } from '../../result.js'
import { deriveMemberOutcome } from '../verdict.js'
import { createCtrlSession, SecretRedactor, SecretStore } from '@vostride/agent-qa-ctrl'
import type { Planner, StepContext as RunnerStepContext } from '../../loop/types.js'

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

function makeFakeAdapter(): PlatformAdapter {
  return {
    platform: 'android',
    setup: async () => {},
    cleanup: async () => {},
    observe: async () => makeScreenState({ platform: 'android' }),
    execute: async (_action: Action): Promise<ActionResult> => ({ success: true }),
    screenshot: async () => Buffer.from('png'),
  }
}

function makeBaseMemberConfig(overrides: Partial<MemberRunConfig> = {}): MemberRunConfig {
  const adapter = makeFakeAdapter()
  const session = createCtrlSession(adapter)
  const secretStore = new SecretStore({})
  const secretRedactor = new SecretRedactor(secretStore)
  const planner: Planner = {
    planStep: async () => ({ done: true, reasoning: 'ok' }),
  } as unknown as Planner
  return {
    bound: { adapter, session, dispose: () => {} } as unknown as MemberRunConfig['bound'],
    planner,
    plannerModel: {} as LanguageModel,
    verifierModel: {} as LanguageModel,
    sink: makeSink(),
    testIndex: 0,
    abortSignal: new AbortController().signal,
    secretStore,
    secretRedactor,
    resolveSecrets: (text) => text,
    ...overrides,
  }
}

function makeMember(index: number, failFastGroup?: string): RunMemberDescriptor {
  return {
    testId: `t_comprehensive-test-${index}-aaa-bbb-ccc-ddd-eee-fff`,
    testIndex: index,
    name: `Test ${index + 1}`,
    filePath: `tests/test-${index + 1}.yaml`,
    ...(failFastGroup ? { failFastGroup } : {}),
  }
}

function makeTestResult(name: string, status: TestResult['status'], error?: string): TestResult {
  return {
    name,
    filePath: `tests/${name}.yaml`,
    status,
    steps: [
      {
        name: 'Step 1',
        status: status === 'passed' ? 'passed' : status === 'cancelled' ? 'cancelled' : 'failed',
        duration: 10,
        ...(error ? { error } : {}),
      },
    ],
    duration: 10,
    ...(error ? { failureSummary: error } : {}),
  }
}

function makeRunConfig(overrides: Partial<RunConfig>): RunConfig {
  return {
    runId: asRunId('r_comprehensive-test-run-aaa-bbb-ccc-ddd-eee-fff'),
    scope: { tier: 'product', key: 'android-app' },
    executionContext: 'local-headless',
    configDigests: { testConfigDigest: 'a'.repeat(64), suiteConfigDigest: 'b'.repeat(64) },
    buildOrdinal: 1,
    members: [],
    executor: async (member) => makeTestResult(member.name, 'passed'),
    ...overrides,
  }
}

describe('comprehensive continuous execution', () => {
  it('runs all 5 tests (Pass, Fail, Pass, Fail, Pass) without skipping and finishes failed', async () => {
    const outcomesByIndex: Array<'passed' | 'failed'> = ['passed', 'failed', 'passed', 'failed', 'passed']
    const attempted: string[] = []
    const members = outcomesByIndex.map((_, i) => makeMember(i, 'suite-group'))

    const session = startRun(
      makeRunConfig({
        members,
        continueOnFailure: true,
        executor: async (member, ctx) => {
          attempted.push(member.name)
          const desired = outcomesByIndex[ctx.testIndex]!
          return makeTestResult(
            member.name,
            desired,
            desired === 'failed' ? `App bug in ${member.name}` : undefined,
          )
        },
      }),
    )

    const completion = await session.done
    expect(attempted).toEqual(['Test 1', 'Test 2', 'Test 3', 'Test 4', 'Test 5'])
    expect(completion.verdict).toBe('failed')
    expect(completion.handoff.tests.map((t) => t.outcome)).toEqual([
      'passed',
      'failed',
      'passed',
      'failed',
      'passed',
    ])
    expect(completion.handoff.tests.filter((t) => t.outcome === 'passed')).toHaveLength(3)
    expect(completion.handoff.tests.filter((t) => t.outcome === 'failed')).toHaveLength(2)
    expect(completion.handoff.tests.filter((t) => t.outcome === 'skipped')).toHaveLength(0)
  })

  it('preserves fail-fast skipping when continueOnFailure is not enabled (backward compatibility)', async () => {
    const attempted: string[] = []
    const members = [0, 1, 2].map((i) => makeMember(i, 'suite-group'))

    const session = startRun(
      makeRunConfig({
        members,
        executor: async (member, ctx) => {
          attempted.push(member.name)
          return makeTestResult(member.name, ctx.testIndex === 1 ? 'failed' : 'passed', 'boom')
        },
      }),
    )

    const completion = await session.done
    expect(attempted).toEqual(['Test 1', 'Test 2'])
    expect(completion.verdict).toBe('failed')
    expect(completion.handoff.tests.map((t) => t.outcome)).toEqual(['passed', 'failed', 'skipped'])
  })

  it('marks dependent steps BLOCKED when prerequisite fails while continuing independent steps', async () => {
    const executedSteps: string[] = []
    const memberTest: MemberTest = {
      testId: 't_dep-test-aaa-bbb-ccc-ddd-eee-fff-ggg-hhh',
      name: 'Dependency Test',
      filePath: 'tests/dep.yaml',
      steps: [
        { id: 'login', step: 'Login to app' },
        { id: 'profile', step: 'Open profile', dependsOn: ['login'] },
        { id: 'settings', step: 'Open public settings' },
      ],
    }

    const executeStep = vi.fn(async (instruction: string, _ports: unknown, _ctx: RunnerStepContext): Promise<StepResult> => {
      executedSteps.push(instruction)
      if (instruction === 'Login to app') {
        return { name: instruction, status: 'failed', duration: 5, error: 'Invalid credentials' }
      }
      return { name: instruction, status: 'passed', duration: 5 }
    })

    const result = await runMemberTest(
      memberTest,
      makeBaseMemberConfig({
        continueOnFailure: true,
        executeStep,
      }),
    )

    expect(executedSteps).toEqual(['Login to app', 'Open public settings'])
    expect(result.status).toBe('failed')
    expect(result.steps.map((s) => s.status)).toEqual(['failed', 'blocked', 'passed'])
    expect(result.steps[1]?.blockedBy).toEqual(['login'])
    expect(result.steps[1]?.error).toContain('login')
    expect(deriveMemberOutcome(result)).toBe('failed')
  })

  it('catches step exceptions, preserves error info, and continues independent steps', async () => {
    const executedSteps: string[] = []
    const memberTest: MemberTest = {
      testId: 't_exc-test-aaa-bbb-ccc-ddd-eee-fff-ggg-hhh',
      name: 'Exception Test',
      filePath: 'tests/exc.yaml',
      steps: ['Step A', 'Step B'],
    }

    const executeStep = vi.fn(async (instruction: string): Promise<StepResult> => {
      executedSteps.push(instruction)
      if (instruction === 'Step A') {
        throw new Error('Unexpected Appium socket crash')
      }
      return { name: instruction, status: 'passed', duration: 5 }
    })

    const result = await runMemberTest(
      memberTest,
      makeBaseMemberConfig({
        continueOnFailure: true,
        executeStep,
      }),
    )

    expect(executedSteps).toEqual(['Step A', 'Step B'])
    expect(result.status).toBe('failed')
    expect(result.steps[0]?.status).toBe('failed')
    expect(result.steps[0]?.error).toContain('Unexpected Appium socket crash')
    expect(result.steps[1]?.status).toBe('passed')
  })

  it('supports manual cancellation and records remaining steps untested in comprehensive mode', async () => {
    const controller = new AbortController()
    const memberTest: MemberTest = {
      testId: 't_cancel-test-aaa-bbb-ccc-ddd-eee-fff-ggg-hhh',
      name: 'Cancel Test',
      filePath: 'tests/cancel.yaml',
      steps: ['Step 1', 'Step 2', 'Step 3'],
    }

    const executeStep = vi.fn(async (instruction: string): Promise<StepResult> => {
      if (instruction === 'Step 1') {
        controller.abort()
        return { name: instruction, status: 'cancelled', duration: 5, error: 'Cancelled by user' }
      }
      return { name: instruction, status: 'passed', duration: 5 }
    })

    const result = await runMemberTest(
      memberTest,
      makeBaseMemberConfig({
        abortSignal: controller.signal,
        recordUntestedSteps: true,
        executeStep,
      }),
    )

    expect(result.status).toBe('cancelled')
    expect(result.steps.map((s) => s.status)).toEqual(['cancelled', 'untested', 'untested'])
  })

  it('enforces overall runTimeoutMs and finishes with timeout verdict', async () => {
    const members = [0, 1].map((i) => makeMember(i))
    const session = startRun(
      makeRunConfig({
        members,
        continueOnFailure: true,
        runTimeoutMs: 20,
        executor: async (member, ctx) => {
          await new Promise<void>((resolve) => {
            if (ctx.abortSignal.aborted) return resolve()
            ctx.abortSignal.addEventListener('abort', () => resolve(), { once: true })
          })
          return makeTestResult(member.name, 'cancelled')
        },
      }),
    )

    const completion = await session.done
    expect(completion.verdict).toBe('timeout')
  })

  it('maps all 9 lifecycle statuses without marking blocked or untested as passed', () => {
    expect(EXECUTION_LIFECYCLE_STATUSES).toEqual([
      'pending',
      'running',
      'passed',
      'failed',
      'blocked',
      'skipped',
      'untested',
      'cancelled',
      'timeout',
    ])
    expect(mapExecutionStatusToRunStatus('blocked')).toBe('failed')
    expect(mapExecutionStatusToRunStatus('untested')).toBe('failed')
    expect(mapExecutionStatusToRunStatus('timeout')).toBe('timeout')
    expect(mapExecutionStatusToRunStatus('cancelled')).toBe('cancelled')
    expect(mapExecutionStatusToMemberOutcome('blocked')).toBe('failed')
    expect(mapExecutionStatusToMemberOutcome('untested')).toBe('failed')
    expect(mapExecutionStatusToMemberOutcome('skipped')).toBe('skipped')
  })
})
