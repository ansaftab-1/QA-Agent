import { describe, expect, it } from 'vitest'
import { generateTestId } from '@vostride/agent-qa-ids'
import {
  COMPREHENSIVE_DEFAULTS,
  TestDefinitionSchema,
  UseSchema,
  resolveComprehensiveConfig,
} from '../index.js'
import { UseOverrideSchema } from '../use-schema.js'

describe('comprehensive mode configuration foundation', () => {
  it('stays disabled by default to preserve existing project behavior', () => {
    expect(resolveComprehensiveConfig(undefined)).toEqual({ enabled: false })
    expect(resolveComprehensiveConfig(false)).toEqual({ enabled: false })
    expect(resolveComprehensiveConfig({ enabled: false, continueOnFailure: true })).toEqual({
      enabled: false,
    })
    expect(resolveComprehensiveConfig({ continueOnFailure: true })).toEqual({ enabled: false })
  })

  it('resolves all recommended defaults when comprehensive mode is explicitly enabled', () => {
    const resolved = resolveComprehensiveConfig(true)
    expect(resolved).toEqual({
      enabled: true,
      ...COMPREHENSIVE_DEFAULTS,
      continueOnFailure: true,
      autoRecovery: true,
      maxActionsPerStep: 100,
      maxPlannerCallsPerStep: 100,
      previousStepsContext: 15,
      maxRecoveryRetries: 3,
      stepTimeoutMs: 30 * 60_000,
      testTimeoutMs: 180 * 60_000,
      runTimeoutMs: 8 * 60 * 60_000,
      screenshotOnFailure: true,
      autoCheckpoint: true,
      autoBugReport: true,
    })
  })

  it('parses and overrides comprehensive settings under use.comprehensive', () => {
    const parsed = UseSchema.parse({
      comprehensive: {
        enabled: true,
        maxActionsPerStep: 150,
        maxRecoveryRetries: 5,
        stepTimeout: '45m',
        testTimeout: '240m',
        runTimeout: '12h',
        autoBugReport: false,
      },
    })
    const resolved = resolveComprehensiveConfig(parsed.comprehensive)
    expect(resolved).toMatchObject({
      enabled: true,
      continueOnFailure: true,
      maxActionsPerStep: 150,
      maxPlannerCallsPerStep: 100,
      previousStepsContext: 15,
      maxRecoveryRetries: 5,
      stepTimeoutMs: 45 * 60_000,
      testTimeoutMs: 240 * 60_000,
      runTimeoutMs: 12 * 60 * 60_000,
      autoBugReport: false,
    })
  })

  it('rejects invalid comprehensive configuration values', () => {
    expect(UseSchema.safeParse({ comprehensive: { enabled: true, maxActionsPerStep: 0 } }).success).toBe(false)
    expect(UseSchema.safeParse({ comprehensive: { enabled: true, stepTimeout: 'not-a-duration' } }).success).toBe(false)
    expect(UseOverrideSchema.safeParse({ comprehensive: { enabled: true, unknownKey: 1 } }).success).toBe(false)
  })

  it('parses step id and dependsOn prerequisites in TestDefinitionSchema', () => {
    const parsed = TestDefinitionSchema.parse({
      'test-id': generateTestId(),
      name: 'Dependency test',
      target: 'android-app',
      steps: [
        { id: 'login', step: 'Sign in' },
        { id: 'checkout', step: 'Open checkout', dependsOn: ['login', 0] },
      ],
    })
    expect(parsed.steps[0]).toEqual({ id: 'login', step: 'Sign in' })
    expect(parsed.steps[1]).toEqual({ id: 'checkout', step: 'Open checkout', dependsOn: ['login', 0] })
  })
})
