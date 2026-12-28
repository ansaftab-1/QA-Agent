import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { RunMemberDescriptor } from '../run/ports.js'
import type { RecoveryOutcome } from './recovery.js'
import type { ComprehensiveEvidenceRecord } from './evidence.js'
import type { CoverageReport } from './coverage.js'

export const CHECKPOINT_SCHEMA_VERSION = 1

export interface CheckpointProgress {
  readonly totalTests: number
  readonly completedCount: number
  readonly percent: number
}

export interface RunCheckpoint {
  readonly schemaVersion: number
  readonly runId: string
  readonly startedAt: number
  readonly updatedAt: number
  readonly completedTests: readonly string[]
  readonly pendingTests: readonly string[]
  readonly failedTests: readonly string[]
  readonly blockedTests: readonly string[]
  readonly completedStepKeys: readonly string[]
  readonly currentTest?: string
  readonly currentStep?: number
  readonly discoveredIssues: readonly ComprehensiveEvidenceRecord[]
  readonly recoveryHistory: readonly RecoveryOutcome[]
  readonly progress: CheckpointProgress
  readonly coverage?: CoverageReport
  readonly remainingBudgetMs?: number
}

export interface CheckpointStore {
  save(checkpoint: RunCheckpoint): void
  load(runId: string): RunCheckpoint | undefined
}

export function createFileCheckpointStore(checkpointDir: string): CheckpointStore {
  const pathFor = (runId: string) => join(checkpointDir, `${runId}.json`)
  return {
    save(checkpoint: RunCheckpoint) {
      const target = pathFor(checkpoint.runId)
      mkdirSync(dirname(target), { recursive: true })
      const temp = `${target}.tmp`
      writeFileSync(temp, JSON.stringify(checkpoint, null, 2), 'utf8')
      renameSync(temp, target)
    },
    load(runId: string): RunCheckpoint | undefined {
      const target = pathFor(runId)
      if (!existsSync(target)) return undefined
      try {
        const parsed = JSON.parse(readFileSync(target, 'utf8')) as unknown
        return validateCheckpoint(parsed)
      } catch {
        return undefined
      }
    },
  }
}

export function validateCheckpoint(raw: unknown): RunCheckpoint | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined
  const c = raw as Partial<RunCheckpoint>
  if (
    c.schemaVersion !== CHECKPOINT_SCHEMA_VERSION ||
    typeof c.runId !== 'string' ||
    !c.runId ||
    !Array.isArray(c.completedTests) ||
    !Array.isArray(c.pendingTests) ||
    !Array.isArray(c.failedTests) ||
    !Array.isArray(c.blockedTests) ||
    !Array.isArray(c.completedStepKeys)
  ) {
    return undefined
  }
  return c as RunCheckpoint
}

export interface ResumePlan {
  readonly remainingMembers: readonly RunMemberDescriptor[]
  readonly skippedDuplicateTests: readonly string[]
  readonly completedStepKeySet: ReadonlySet<string>
  readonly remainingBudgetMs?: number
}

/**
 * Compute a safe resume plan from a validated checkpoint, skipping already-completed/failed/blocked tests
 * to avoid duplicate execution and unsafe repeated actions.
 */
export function prepareResumePlan(
  checkpoint: RunCheckpoint,
  members: readonly RunMemberDescriptor[],
): ResumePlan {
  const finished = new Set<string>([
    ...checkpoint.completedTests,
    ...checkpoint.failedTests,
    ...checkpoint.blockedTests,
  ])
  const remainingMembers: RunMemberDescriptor[] = []
  const skippedDuplicateTests: string[] = []

  for (const member of members) {
    if (finished.has(member.testId)) {
      skippedDuplicateTests.push(member.testId)
    } else {
      remainingMembers.push(member)
    }
  }

  return {
    remainingMembers,
    skippedDuplicateTests,
    completedStepKeySet: new Set(checkpoint.completedStepKeys),
    ...(checkpoint.remainingBudgetMs !== undefined ? { remainingBudgetMs: checkpoint.remainingBudgetMs } : {}),
  }
}
