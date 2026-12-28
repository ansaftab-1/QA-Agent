import type { ExecutionLifecycleStatus } from '@vostride/agent-qa-schema'

export const COMPREHENSIVE_TESTING_MODULES = [
  'functional',
  'ui',
  'ux-usability',
  'negative',
  'boundary-value',
  'integration',
  'regression',
  'exploratory',
  'accessibility',
  'performance',
  'stability',
  'network-interruption',
  'permission',
  'screen-rotation',
  'app-restart',
  'background-foreground',
  'memory-usage',
  'crash-anr-detection',
  'data-persistence',
  'navigation',
] as const

export type TestingModuleId = (typeof COMPREHENSIVE_TESTING_MODULES)[number]

export interface PerformanceMetrics {
  readonly launchTimeMs?: number
  readonly screenLoadTimeMs?: number
  readonly actionResponseTimeMs?: number
  readonly cpuPercent?: number
  readonly memoryMb?: number
  readonly frameJankPercent?: number
  readonly crashCount: number
  readonly anrCount: number
}

export interface PerformanceThresholds {
  readonly maxLaunchTimeMs: number
  readonly maxScreenLoadTimeMs: number
  readonly maxActionResponseTimeMs: number
  readonly maxCpuPercent: number
  readonly maxMemoryMb: number
  readonly maxFrameJankPercent: number
}

export const DEFAULT_PERFORMANCE_THRESHOLDS: PerformanceThresholds = {
  maxLaunchTimeMs: 5_000,
  maxScreenLoadTimeMs: 3_000,
  maxActionResponseTimeMs: 1_500,
  maxCpuPercent: 85,
  maxMemoryMb: 512,
  maxFrameJankPercent: 15,
}

export interface ModuleCheckResult {
  readonly module: TestingModuleId
  readonly status: ExecutionLifecycleStatus | 'unsupported'
  readonly supported: boolean
  readonly summary: string
  readonly violations: readonly string[]
  readonly metrics?: Partial<PerformanceMetrics>
}

export interface DeviceCapabilityContext {
  readonly platform: 'android' | 'ios' | 'web'
  readonly supportsRotation?: boolean
  readonly supportsNetworkToggle?: boolean
  readonly supportsMemoryMetrics?: boolean
  readonly supportsCpuMetrics?: boolean
  readonly supportsFrameMetrics?: boolean
  readonly restoreSettings?: () => Promise<void>
}

/** Evaluate measurable performance metrics against configurable thresholds. */
export function evaluatePerformanceMetrics(
  metrics: PerformanceMetrics,
  thresholds: PerformanceThresholds = DEFAULT_PERFORMANCE_THRESHOLDS,
): { passed: boolean; violations: string[] } {
  const violations: string[] = []
  if (metrics.launchTimeMs !== undefined && metrics.launchTimeMs > thresholds.maxLaunchTimeMs) {
    violations.push(`Launch time ${metrics.launchTimeMs}ms > ${thresholds.maxLaunchTimeMs}ms`)
  }
  if (metrics.screenLoadTimeMs !== undefined && metrics.screenLoadTimeMs > thresholds.maxScreenLoadTimeMs) {
    violations.push(`Screen load ${metrics.screenLoadTimeMs}ms > ${thresholds.maxScreenLoadTimeMs}ms`)
  }
  if (metrics.actionResponseTimeMs !== undefined && metrics.actionResponseTimeMs > thresholds.maxActionResponseTimeMs) {
    violations.push(`Action response ${metrics.actionResponseTimeMs}ms > ${thresholds.maxActionResponseTimeMs}ms`)
  }
  if (metrics.cpuPercent !== undefined && metrics.cpuPercent > thresholds.maxCpuPercent) {
    violations.push(`CPU ${metrics.cpuPercent}% > ${thresholds.maxCpuPercent}%`)
  }
  if (metrics.memoryMb !== undefined && metrics.memoryMb > thresholds.maxMemoryMb) {
    violations.push(`Memory ${metrics.memoryMb}MB > ${thresholds.maxMemoryMb}MB`)
  }
  if (metrics.frameJankPercent !== undefined && metrics.frameJankPercent > thresholds.maxFrameJankPercent) {
    violations.push(`Frame jank ${metrics.frameJankPercent}% > ${thresholds.maxFrameJankPercent}%`)
  }
  if (metrics.crashCount > 0) violations.push(`Detected ${metrics.crashCount} crash(es)`)
  if (metrics.anrCount > 0) violations.push(`Detected ${metrics.anrCount} ANR(s)`)

  return { passed: violations.length === 0, violations }
}

/**
 * Execute a testing module check, marking unsupported platform capabilities accurately
 * and restoring modified device settings in a finally block whenever possible.
 */
export async function runTestingModuleCheck(
  module: TestingModuleId,
  ctx: DeviceCapabilityContext,
  runCheck: () => Promise<Omit<ModuleCheckResult, 'module'>>,
): Promise<ModuleCheckResult> {
  if (module === 'screen-rotation' && ctx.supportsRotation === false) {
    return {
      module,
      status: 'unsupported',
      supported: false,
      summary: 'Screen rotation is not supported on this target/device configuration',
      violations: [],
    }
  }
  if (module === 'network-interruption' && ctx.supportsNetworkToggle === false) {
    return {
      module,
      status: 'unsupported',
      supported: false,
      summary: 'Network toggling is not supported on this target/device configuration',
      violations: [],
    }
  }
  if (module === 'memory-usage' && ctx.supportsMemoryMetrics === false) {
    return {
      module,
      status: 'unsupported',
      supported: false,
      summary: 'Memory metrics are unavailable on this target/device configuration',
      violations: [],
    }
  }

  try {
    const res = await runCheck()
    return { module, ...res }
  } finally {
    if (ctx.restoreSettings) {
      await ctx.restoreSettings().catch(() => undefined)
    }
  }
}
