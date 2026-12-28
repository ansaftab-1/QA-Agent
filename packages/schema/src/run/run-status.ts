export type RunStatus = 'passed' | 'failed' | 'healed' | 'timeout' | 'cancelled'

export const EXECUTION_LIFECYCLE_STATUSES = [
  'pending',
  'running',
  'passed',
  'failed',
  'blocked',
  'skipped',
  'untested',
  'cancelled',
  'timeout',
] as const

export type ExecutionLifecycleStatus = (typeof EXECUTION_LIFECYCLE_STATUSES)[number]

/** Map a granular lifecycle status into the terminal aggregate RunStatus vocabulary. */
export function mapExecutionStatusToRunStatus(status: ExecutionLifecycleStatus): RunStatus {
  switch (status) {
    case 'passed':
      return 'passed'
    case 'timeout':
      return 'timeout'
    case 'cancelled':
      return 'cancelled'
    case 'failed':
    case 'blocked':
    case 'untested':
    case 'pending':
    case 'running':
      return 'failed'
    case 'skipped':
      return 'passed'
  }
}

/** Map a granular lifecycle status into MemberTestOutcome without marking blocked/untested as passed. */
export function mapExecutionStatusToMemberOutcome(
  status: ExecutionLifecycleStatus,
): RunStatus | 'skipped' {
  switch (status) {
    case 'skipped':
      return 'skipped'
    default:
      return mapExecutionStatusToRunStatus(status)
  }
}

export type ExecutionContext = 'local-interactive' | 'local-headless' | 'ci' | 'cloud'

// A value, so more than one zod schema can enumerate it without its own copy.
export const EXECUTION_CONTEXT_VALUES = [
  'local-interactive',
  'local-headless',
  'ci',
  'cloud',
] as const satisfies readonly ExecutionContext[]
