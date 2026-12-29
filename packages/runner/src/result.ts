import type {
  ExecutionLifecycleStatus,
  InfrastructureOutcome,
  MemberTestOutcome,
  RecordingEntry,
  StepEvidence,
} from '@vostride/agent-qa-schema'
import type {
  AccessibilityViolation,
  ConsoleLogEntry,
  NetworkLogEntry,
} from '@vostride/agent-qa-ctrl'
import type { Action } from '@vostride/agent-qa-schema'

export type StepStatus =
  | 'passed'
  | 'failed'
  | 'healed'
  | 'skipped'
  | 'cancelled'
  | 'blocked'
  | 'untested'
  | 'timeout'
export type TestStatus =
  | 'passed'
  | 'failed'
  | 'skipped'
  | 'cancelled'
  | 'blocked'
  | 'untested'
  | 'timeout'

export type BusStepStatus = 'passed' | 'failed' | 'healed' | 'skipped' | 'cancelled'

/** Map extended StepStatus onto the bus event status vocabulary for backward compatibility. */
export function toBusStepStatus(status: StepStatus): BusStepStatus {
  switch (status) {
    case 'passed':
    case 'failed':
    case 'healed':
    case 'skipped':
    case 'cancelled':
      return status
    case 'blocked':
    case 'timeout':
      return 'failed'
    case 'untested':
      return 'skipped'
  }
}

export interface StepAnnotation {
  clickPoint?: { x: number; y: number }
  boundingBox?: { x: number; y: number; width: number; height: number }
  failureHighlight?: { x: number; y: number; width: number; height: number }
  type: 'click' | 'fill' | 'tap' | 'hover' | 'scroll' | 'swipe' | 'pinch' | 'navigate' | 'other'
  viewport?: { width: number; height: number }
  startPoint?: { x: number; y: number }
  endPoint?: { x: number; y: number }
  direction?: 'up' | 'down' | 'left' | 'right'
  pinchScale?: 'in' | 'out'
}

export interface TokenUsage {
  promptTokens: number
  completionTokens: number
  totalTokens: number
}

export interface SubActionTrace {
  index: number
  observation: string
  reasoning: string
  plannedAction: Action
  result: 'success' | 'failure' | 'no-input'
  error?: string
  noInputSent?: { currentState: string }
  screenStateBefore: string
  screenStateAfter?: string
  screenContextBefore?: string
  screenContextAfter?: string
  confidence?: number
  verifierReasoning?: string
  cached: boolean
  tokenUsage?: TokenUsage
  phaseDurations?: {
    observe?: number
    plan?: number
    execute?: number
    verify?: number
  }
  screenshotBefore?: Buffer
  screenshotAfter?: Buffer
  annotation?: StepAnnotation
  data?: unknown
}

export interface StepTrace {
  observation: string
  reasoning: string
  plannedAction: Action
  result: 'success' | 'failure'
  error?: string
  screenStateBefore: string
  screenStateAfter?: string
  screenContextBefore?: string
  screenContextAfter?: string
  confidence?: number
  verifierReasoning?: string
  tokenUsage?: TokenUsage
  phaseDurations?: {
    observe?: number
    plan?: number
    execute?: number
    verify?: number
  }
  subActions?: SubActionTrace[]
}

export interface StepPhaseEvent {
  phase: 'observe' | 'plan' | 'execute' | 'verify'
  subActionIndex?: number
  phaseOrdinal?: number
  text?: string
  confidence?: number
  action?: unknown
  success?: boolean
  duration?: number
}

export interface RecordedStepBug {
  readonly id: string
  readonly page: string
  readonly step: string
  readonly error: string
  readonly screenshotRef?: string
  readonly timestamp: string
}

export interface StepResult {
  id?: string
  name: string
  status: StepStatus
  duration: number
  action?: Action
  observation?: string
  error?: string
  screenshot?: Buffer
  screenshotBefore?: Buffer
  trace?: StepTrace
  // Built as the loop runs; the legacy `trace` is projected from this, never the reverse.
  evidence?: StepEvidence
  retryCount?: number
  capturedVariables?: Record<string, string>
  annotation?: StepAnnotation
  accessibilityViolations?: AccessibilityViolation[]
  consoleLogs?: ConsoleLogEntry[]
  networkLogs?: NetworkLogEntry[]
  variableSnapshot?: Record<string, { value: string; source: string }>
  originalStepName?: string
  lifecycleStatus?: ExecutionLifecycleStatus
  blockedBy?: readonly string[]
  recordedBugs?: RecordedStepBug[]
  pagesVisited?: string[]
}

export interface TestResult {
  runId?: string
  name: string
  filePath: string
  status: TestStatus
  lifecycleStatus?: ExecutionLifecycleStatus
  steps: StepResult[]
  duration: number
  metadata?: Record<string, unknown>
  retryCount?: number
  recording?: RecordingEntry
  failureSummary?: string
  // Refused on its remote before it started; its fail-fast group runs on, each member records it.
  remoteRefusal?: true
  // The infrastructure, not the app, ended this failed result.
  infrastructure?: InfrastructureOutcome
  // Another attempt could not change this result, so it ends a suite's retries.
  noRetry?: true
  // Every attempt before this one, in order, each detached from the attempts after it.
  earlierAttempts?: EarlierAttempt[]
  // This attempt's own duration, set beside a `duration` that spans every attempt.
  lastAttemptDuration?: number
}

export interface EarlierAttempt {
  attempt: number
  outcome: MemberTestOutcome
  // Absent for an attempt the member was skipped in.
  result?: Omit<TestResult, 'earlierAttempts'>
}
