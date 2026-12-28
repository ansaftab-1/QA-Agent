import { randomUUID } from 'node:crypto'
import type { EvidenceArtifactStorePort, SecretRedactorPort } from '../loop/ports.js'
import type { RecoveryOutcome } from './recovery.js'
import type { DetectedIssue } from './bug-detection.js'

export interface DeviceEnvironmentSnapshot {
  readonly deviceInfo?: string
  readonly androidVersion?: string
  readonly appVersion?: string
}

export interface ComprehensiveEvidenceRecord {
  readonly issueId: string
  readonly timestamp: string
  readonly testName: string
  readonly featureName?: string
  readonly currentScreen?: string
  readonly currentAction?: string
  readonly expectedResult?: string
  readonly actualResult: string
  readonly screenshotBeforeRef?: string
  readonly screenshotAfterRef?: string
  readonly uiHierarchy?: string
  readonly androidLogcat?: string
  readonly stackTrace?: string
  readonly deviceInfo?: string
  readonly androidVersion?: string
  readonly appVersion?: string
  readonly screenRecordingRef?: string
  readonly reproductionAttempts: number
  readonly recoveryOutcome?: Pick<
    RecoveryOutcome,
    'attempted' | 'recovered' | 'category' | 'blockedNonIdempotent'
  > & { readonly attemptCount: number }
  readonly detectedIssues?: readonly DetectedIssue[]
}

export interface CollectEvidenceInput {
  readonly testName: string
  readonly featureName?: string
  readonly currentScreen?: string
  readonly currentAction?: string
  readonly expectedResult?: string
  readonly actualResult: string
  readonly screenshotBefore?: Buffer
  readonly screenshotAfter?: Buffer
  readonly uiHierarchy?: string
  readonly androidLogcat?: string
  readonly stackTrace?: string
  readonly environment?: DeviceEnvironmentSnapshot
  readonly screenRecordingRef?: string
  readonly reproductionAttempts?: number
  readonly recoveryOutcome?: RecoveryOutcome
  readonly detectedIssues?: readonly DetectedIssue[]
  readonly artifactStore?: EvidenceArtifactStorePort
  readonly secretRedactor?: SecretRedactorPort
}

const SENSITIVE_PATTERNS: ReadonlyArray<{ pattern: RegExp; replacement: string }> = [
  { pattern: /\bBearer\s+[A-Za-z0-9\-._~+/]+=*/gi, replacement: 'Bearer [REDACTED_TOKEN]' },
  { pattern: /\b(sk|pk|ghp|gho|xoxb|AIza)[-_A-Za-z0-9]{10,}\b/g, replacement: '[REDACTED_SECRET]' },
  { pattern: /\b(password|passwd|secret|api_key|apikey|token|authorization)\s*[:=]\s*["']?[^\s"',;]+["']?/gi, replacement: '$1=[REDACTED]' },
  { pattern: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, replacement: '[REDACTED_EMAIL]' },
]

/**
 * Redact declared project secrets, bearer tokens, API keys, passwords, and emails from evidence strings.
 */
export function redactSensitiveEvidence(
  text: string | undefined,
  secretRedactor?: SecretRedactorPort,
): string | undefined {
  if (text === undefined) return undefined
  let redacted = secretRedactor ? secretRedactor.redactString(text) : text
  for (const { pattern, replacement } of SENSITIVE_PATTERNS) {
    redacted = redacted.replace(pattern, replacement)
  }
  return redacted
}

/**
 * Capture and redact failure evidence BEFORE recovery runs, persisting screenshots via EvidenceArtifactStorePort when provided.
 */
export function collectFailureEvidence(input: CollectEvidenceInput): ComprehensiveEvidenceRecord {
  const issueId = `iss_${randomUUID()}`
  const timestamp = new Date().toISOString()

  let screenshotBeforeRef: string | undefined
  let screenshotAfterRef: string | undefined
  if (input.artifactStore) {
    if (input.screenshotBefore) {
      screenshotBeforeRef = input.artifactStore.persistDecisionScreenshot(input.screenshotBefore).id
    }
    if (input.screenshotAfter) {
      screenshotAfterRef = input.artifactStore.persistDecisionScreenshot(input.screenshotAfter).id
    }
  }

  return {
    issueId,
    timestamp,
    testName: redactSensitiveEvidence(input.testName, input.secretRedactor) ?? input.testName,
    ...(input.featureName ? { featureName: redactSensitiveEvidence(input.featureName, input.secretRedactor) } : {}),
    ...(input.currentScreen ? { currentScreen: redactSensitiveEvidence(input.currentScreen, input.secretRedactor) } : {}),
    ...(input.currentAction ? { currentAction: redactSensitiveEvidence(input.currentAction, input.secretRedactor) } : {}),
    ...(input.expectedResult ? { expectedResult: redactSensitiveEvidence(input.expectedResult, input.secretRedactor) } : {}),
    actualResult: redactSensitiveEvidence(input.actualResult, input.secretRedactor) ?? '',
    ...(screenshotBeforeRef ? { screenshotBeforeRef } : {}),
    ...(screenshotAfterRef ? { screenshotAfterRef } : {}),
    ...(input.uiHierarchy ? { uiHierarchy: redactSensitiveEvidence(input.uiHierarchy, input.secretRedactor) } : {}),
    ...(input.androidLogcat ? { androidLogcat: redactSensitiveEvidence(input.androidLogcat, input.secretRedactor) } : {}),
    ...(input.stackTrace ? { stackTrace: redactSensitiveEvidence(input.stackTrace, input.secretRedactor) } : {}),
    ...(input.environment?.deviceInfo ? { deviceInfo: input.environment.deviceInfo } : {}),
    ...(input.environment?.androidVersion ? { androidVersion: input.environment.androidVersion } : {}),
    ...(input.environment?.appVersion ? { appVersion: input.environment.appVersion } : {}),
    ...(input.screenRecordingRef ? { screenRecordingRef: input.screenRecordingRef } : {}),
    reproductionAttempts: input.reproductionAttempts ?? 1,
    ...(input.recoveryOutcome
      ? {
          recoveryOutcome: {
            attempted: input.recoveryOutcome.attempted,
            recovered: input.recoveryOutcome.recovered,
            category: input.recoveryOutcome.category,
            blockedNonIdempotent: input.recoveryOutcome.blockedNonIdempotent,
            attemptCount: input.recoveryOutcome.attempts.length,
          },
        }
      : {}),
    ...(input.detectedIssues && input.detectedIssues.length > 0 ? { detectedIssues: input.detectedIssues } : {}),
  }
}
