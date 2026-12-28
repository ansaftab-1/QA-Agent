import { z } from 'zod'
import { DurationString } from './primitives.js'

export const COMPREHENSIVE_DEFAULTS = {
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
} as const

const DurationOrMs = z.union([DurationString, z.number().positive()])

export const ComprehensiveConfigObjectSchema = z.strictObject({
  enabled: z.boolean().optional(),
  continueOnFailure: z.boolean().optional(),
  autoRecovery: z.boolean().optional(),
  maxActionsPerStep: z.number().int().positive().optional(),
  maxPlannerCallsPerStep: z.number().int().positive().optional(),
  previousStepsContext: z.number().int().nonnegative().optional(),
  maxRecoveryRetries: z.number().int().nonnegative().optional(),
  stepTimeout: DurationString.optional(),
  testTimeout: DurationString.optional(),
  runTimeout: DurationString.optional(),
  screenshotOnFailure: z.boolean().optional(),
  autoCheckpoint: z.boolean().optional(),
  autoBugReport: z.boolean().optional(),
})

const ComprehensiveResolvedInputSchema = ComprehensiveConfigObjectSchema.extend({
  stepTimeout: DurationOrMs.optional(),
  testTimeout: DurationOrMs.optional(),
  runTimeout: DurationOrMs.optional(),
})

export const ComprehensiveConfigSchema = z.union([
  z.boolean(),
  ComprehensiveConfigObjectSchema,
])

export type ComprehensiveConfigInput = z.infer<typeof ComprehensiveConfigSchema>

export interface ResolvedComprehensiveConfig {
  readonly enabled: boolean
  readonly continueOnFailure: boolean
  readonly autoRecovery: boolean
  readonly maxActionsPerStep: number
  readonly maxPlannerCallsPerStep: number
  readonly previousStepsContext: number
  readonly maxRecoveryRetries: number
  readonly stepTimeoutMs: number
  readonly testTimeoutMs: number
  readonly runTimeoutMs: number
  readonly screenshotOnFailure: boolean
  readonly autoCheckpoint: boolean
  readonly autoBugReport: boolean
}

/**
 * Resolve comprehensive mode settings from merged `use` config.
 * Preserves standard execution behavior unless comprehensive mode is explicitly enabled.
 */
export function resolveComprehensiveConfig(
  input: unknown,
): ResolvedComprehensiveConfig | { readonly enabled: false } {
  if (input === undefined || input === false) {
    return { enabled: false }
  }
  if (input === true) {
    return { enabled: true, ...COMPREHENSIVE_DEFAULTS }
  }
  const parsed = ComprehensiveResolvedInputSchema.safeParse(input)
  if (!parsed.success || parsed.data.enabled !== true) {
    return { enabled: false }
  }
  const cfg = parsed.data
  return {
    enabled: true,
    continueOnFailure: cfg.continueOnFailure ?? COMPREHENSIVE_DEFAULTS.continueOnFailure,
    autoRecovery: cfg.autoRecovery ?? COMPREHENSIVE_DEFAULTS.autoRecovery,
    maxActionsPerStep: cfg.maxActionsPerStep ?? COMPREHENSIVE_DEFAULTS.maxActionsPerStep,
    maxPlannerCallsPerStep: cfg.maxPlannerCallsPerStep ?? COMPREHENSIVE_DEFAULTS.maxPlannerCallsPerStep,
    previousStepsContext: cfg.previousStepsContext ?? COMPREHENSIVE_DEFAULTS.previousStepsContext,
    maxRecoveryRetries: cfg.maxRecoveryRetries ?? COMPREHENSIVE_DEFAULTS.maxRecoveryRetries,
    stepTimeoutMs: cfg.stepTimeout ?? COMPREHENSIVE_DEFAULTS.stepTimeoutMs,
    testTimeoutMs: cfg.testTimeout ?? COMPREHENSIVE_DEFAULTS.testTimeoutMs,
    runTimeoutMs: cfg.runTimeout ?? COMPREHENSIVE_DEFAULTS.runTimeoutMs,
    screenshotOnFailure: cfg.screenshotOnFailure ?? COMPREHENSIVE_DEFAULTS.screenshotOnFailure,
    autoCheckpoint: cfg.autoCheckpoint ?? COMPREHENSIVE_DEFAULTS.autoCheckpoint,
    autoBugReport: cfg.autoBugReport ?? COMPREHENSIVE_DEFAULTS.autoBugReport,
  }
}
