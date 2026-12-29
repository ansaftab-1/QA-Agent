// A member's run settings from one merge of the project's, the suite's and the test's `use`, flags last.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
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

export interface MemberRunSettingsOptions {
  /** Fallback comprehensive settings (e.g. from dashboard comprehensive-qa-settings.json). */
  readonly fallbackComprehensive?: unknown
}

/**
 * Reads dashboard-saved Comprehensive Android QA settings when present so runs
 * triggered from the CLI or Dashboard honor `continueOnFailure` without needing
 * duplicate edits in `agent-qa.config.yaml`.
 */
export function loadDashboardComprehensiveFallback(configDir: string): Record<string, unknown> | undefined {
  const candidates = [
    join(configDir, '.agent-qa', 'comprehensive-qa-settings.json'),
  ]
  for (const filePath of candidates) {
    if (!existsSync(filePath)) continue
    try {
      const parsed = JSON.parse(readFileSync(filePath, 'utf8')) as Record<string, unknown>
      if (parsed['comprehensiveMode'] !== true) return undefined
      return {
        enabled: true,
        continueOnFailure: parsed['continueOnFailure'] !== false,
        autoRecovery: parsed['autoRecovery'] !== false,
        ...(typeof parsed['maxActionsPerStep'] === 'number' ? { maxActionsPerStep: parsed['maxActionsPerStep'] } : {}),
        ...(typeof parsed['maxPlannerCallsPerStep'] === 'number' ? { maxPlannerCallsPerStep: parsed['maxPlannerCallsPerStep'] } : {}),
        ...(typeof parsed['previousStepsContext'] === 'number' ? { previousStepsContext: parsed['previousStepsContext'] } : {}),
        ...(typeof parsed['maxRecoveryRetries'] === 'number' ? { maxRecoveryRetries: parsed['maxRecoveryRetries'] } : {}),
      }
    } catch {
      return undefined
    }
  }
  return undefined
}

export function resolveMemberRunSettings(
  blocks: MemberUseBlocks,
  flags: Record<string, unknown>,
  options?: MemberRunSettingsOptions,
): MemberRunSettings {
  const merged = mergeUseBlocks(
    asRecord(blocks.project),
    asRecord(blocks.suite),
    asRecord(blocks.test),
    flags,
  )
  const rawComprehensive = merged['comprehensive'] ?? options?.fallbackComprehensive
  const comprehensive = resolveComprehensiveConfig(rawComprehensive)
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
