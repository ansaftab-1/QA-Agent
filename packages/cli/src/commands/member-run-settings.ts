// A member's run settings from one merge of the project's, the suite's and the test's `use`, flags last.
import {
  resolveComprehensiveConfig,
  type ResolvedComprehensiveConfig,
} from '@vostride/agent-qa-core'
import { mergeUseBlocks } from '../config.js'

export interface MemberUseBlocks {
  readonly project?: unknown
  readonly suite?: unknown
  readonly test?: unknown
}

export interface MemberRunSettings {
  retries: number
  testTimeout?: number
  stepTimeout?: number
  comprehensive: ResolvedComprehensiveConfig | { readonly enabled: false }
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

export function resolveMemberRunSettings(
  blocks: MemberUseBlocks,
  flags: Record<string, unknown>,
): MemberRunSettings {
  const merged = mergeUseBlocks(
    asRecord(blocks.project),
    asRecord(blocks.suite),
    asRecord(blocks.test),
    flags,
  )
  const comprehensive = resolveComprehensiveConfig(merged['comprehensive'])
  const retries = merged['retries']
  const timeoutBlock = asRecord(merged['timeout'])
  const testTimeout = timeoutBlock?.['test']
  const stepTimeout = timeoutBlock?.['step']

  const resolvedRetries =
    typeof retries === 'number' && Number.isInteger(retries) && retries >= 0
      ? retries
      : comprehensive.enabled
        ? comprehensive.maxRecoveryRetries
        : 0

  const resolvedTestTimeout =
    typeof testTimeout === 'number' && Number.isFinite(testTimeout) && testTimeout > 0
      ? testTimeout
      : comprehensive.enabled
        ? comprehensive.testTimeoutMs
        : undefined

  const resolvedStepTimeout =
    typeof stepTimeout === 'number' && Number.isFinite(stepTimeout) && stepTimeout > 0
      ? stepTimeout
      : comprehensive.enabled
        ? comprehensive.stepTimeoutMs
        : undefined

  return {
    retries: resolvedRetries,
    ...(resolvedTestTimeout !== undefined ? { testTimeout: resolvedTestTimeout } : {}),
    ...(resolvedStepTimeout !== undefined ? { stepTimeout: resolvedStepTimeout } : {}),
    comprehensive,
  }
}
