export type LoopDetectionKind =
  | 'repeated-identical-action'
  | 'screen-navigation-cycle'
  | 'repeated-failed-recovery'
  | 'no-progress-execution'
  | 'repeated-ai-plan'

export interface LoopDetectionResult {
  readonly detected: boolean
  readonly kind?: LoopDetectionKind
  readonly suggestion?: 'try-alternative' | 'abort-test'
  readonly reason?: string
}

export interface LoopGuardThresholds {
  readonly maxIdenticalActions?: number
  readonly maxNoProgressSteps?: number
  readonly maxFailedRecoveries?: number
  readonly maxIdenticalPlans?: number
}

/**
 * Tracks actions, screens, plans, and recovery attempts to detect and break infinite execution loops.
 */
export class InfiniteLoopGuard {
  private readonly actionHistory: string[] = []
  private readonly screenHistory: string[] = []
  private readonly planHistory: string[] = []
  private failedRecoveryCount = 0
  private noProgressCount = 0
  private lastScreenHash: string | undefined

  private readonly maxIdenticalActions: number
  private readonly maxNoProgressSteps: number
  private readonly maxFailedRecoveries: number
  private readonly maxIdenticalPlans: number

  constructor(thresholds: LoopGuardThresholds = {}) {
    this.maxIdenticalActions = thresholds.maxIdenticalActions ?? 3
    this.maxNoProgressSteps = thresholds.maxNoProgressSteps ?? 4
    this.maxFailedRecoveries = thresholds.maxFailedRecoveries ?? 3
    this.maxIdenticalPlans = thresholds.maxIdenticalPlans ?? 3
  }

  recordAction(actionSignature: string, screenStateHash: string): LoopDetectionResult {
    this.actionHistory.push(actionSignature)
    this.screenHistory.push(screenStateHash)

    if (this.lastScreenHash === screenStateHash) {
      this.noProgressCount += 1
    } else {
      this.noProgressCount = 0
      this.lastScreenHash = screenStateHash
    }

    // 1. Repeated identical action
    const tailActions = this.actionHistory.slice(-this.maxIdenticalActions)
    if (
      tailActions.length === this.maxIdenticalActions &&
      tailActions.every((a) => a === actionSignature)
    ) {
      return {
        detected: true,
        kind: 'repeated-identical-action',
        suggestion: 'try-alternative',
        reason: `Identical action "${actionSignature}" repeated ${this.maxIdenticalActions} times`,
      }
    }

    // 2. Navigation cycle (A -> B -> A -> B)
    if (this.screenHistory.length >= 4) {
      const len = this.screenHistory.length
      const [s0, s1, s2, s3] = [
        this.screenHistory[len - 4],
        this.screenHistory[len - 3],
        this.screenHistory[len - 2],
        this.screenHistory[len - 1],
      ]
      if (s0 !== s1 && s0 === s2 && s1 === s3) {
        return {
          detected: true,
          kind: 'screen-navigation-cycle',
          suggestion: 'try-alternative',
          reason: `Screen navigation cycle detected between "${s0}" and "${s1}"`,
        }
      }
    }

    // 3. No-progress execution
    if (this.noProgressCount >= this.maxNoProgressSteps) {
      return {
        detected: true,
        kind: 'no-progress-execution',
        suggestion: 'abort-test',
        reason: `Screen state unchanged across ${this.noProgressCount} consecutive actions`,
      }
    }

    return { detected: false }
  }

  recordPlan(planSignature: string): LoopDetectionResult {
    this.planHistory.push(planSignature)
    const tail = this.planHistory.slice(-this.maxIdenticalPlans)
    if (tail.length === this.maxIdenticalPlans && tail.every((p) => p === planSignature)) {
      return {
        detected: true,
        kind: 'repeated-ai-plan',
        suggestion: 'try-alternative',
        reason: `AI planner produced identical plan "${planSignature}" ${this.maxIdenticalPlans} times without progress`,
      }
    }
    return { detected: false }
  }

  recordRecoveryAttempt(succeeded: boolean): LoopDetectionResult {
    if (succeeded) {
      this.failedRecoveryCount = 0
      return { detected: false }
    }
    this.failedRecoveryCount += 1
    if (this.failedRecoveryCount >= this.maxFailedRecoveries) {
      return {
        detected: true,
        kind: 'repeated-failed-recovery',
        suggestion: 'abort-test',
        reason: `Recovery failed ${this.failedRecoveryCount} consecutive times`,
      }
    }
    return { detected: false }
  }
}
