import { createHash, randomUUID } from 'node:crypto'
import { redactSensitiveEvidence, type IssueClassification } from '@vostride/agent-qa-runner'
import type { DashboardSqliteDatabase } from '../db/sqlite.js'

export type BugSeverity = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW'
export type BugPriority = 'P0' | 'P1' | 'P2' | 'P3'

export interface BugRecord {
  readonly bugId: string
  readonly signature: string
  readonly runId: string
  readonly title: string
  readonly description: string
  readonly appName?: string
  readonly appPackage?: string
  readonly appVersion?: string
  readonly featureName?: string
  readonly screenName?: string
  readonly bugCategory: string
  readonly issueClassification: IssueClassification
  readonly severity: BugSeverity
  readonly priority: BugPriority
  readonly severityReason: string
  readonly preconditions: readonly string[]
  readonly stepsToReproduce: readonly string[]
  readonly expectedResult?: string
  readonly actualResult: string
  readonly screenshotBefore?: string
  readonly screenshotAfter?: string
  readonly screenRecording?: string
  readonly androidLogcat?: string
  readonly stackTrace?: string
  readonly deviceModel?: string
  readonly androidVersion?: string
  readonly timestamp: string
  readonly reproductionStatus: 'reproducible' | 'intermittent' | 'unverified'
  readonly occurrenceCount: number
  readonly recoveryStatus: string
  readonly supportingEvidence: readonly string[]
  readonly recommendedAction: string
  readonly affectedTestIds: readonly string[]
  readonly editableNotes?: string
  readonly updatedAt: string
}

export interface BugOccurrenceRecord {
  readonly id: string
  readonly bugId: string
  readonly runId: string
  readonly testCaseId: string
  readonly timestamp: string
  readonly screenshotBefore?: string
  readonly screenshotAfter?: string
  readonly androidLogcat?: string
  readonly stackTrace?: string
  readonly evidence: Record<string, unknown>
}

export interface RecordBugInput {
  readonly runId: string
  readonly testCaseId: string
  readonly title: string
  readonly description: string
  readonly appName?: string
  readonly appPackage?: string
  readonly appVersion?: string
  readonly featureName?: string
  readonly screenName?: string
  readonly bugCategory: string
  readonly issueClassification: IssueClassification
  readonly severity?: BugSeverity
  readonly priority?: BugPriority
  readonly preconditions?: readonly string[]
  readonly stepsToReproduce?: readonly string[]
  readonly failedAction?: string
  readonly expectedResult?: string
  readonly actualResult: string
  readonly screenshotBefore?: string
  readonly screenshotAfter?: string
  readonly screenRecording?: string
  readonly androidLogcat?: string
  readonly stackTrace?: string
  readonly deviceModel?: string
  readonly androidVersion?: string
  readonly timestamp?: string
  readonly reproductionStatus?: 'reproducible' | 'intermittent' | 'unverified'
  readonly recoveryStatus?: string
  readonly supportingEvidence?: readonly string[]
  readonly recommendedAction?: string
  readonly repeatedFatalCrashes?: boolean
  readonly blocksAppLaunch?: boolean
  readonly severeDataLoss?: boolean
  readonly appWideBlocking?: boolean
  readonly unrecoverableNavigation?: boolean
}

export interface BugFilter {
  readonly runId?: string
  readonly severity?: BugSeverity
  readonly priority?: BugPriority
  readonly classification?: IssueClassification
  readonly category?: string
  readonly search?: string
}

export interface BugUpdateInput {
  readonly severity?: BugSeverity
  readonly priority?: BugPriority
  readonly severityReason?: string
  readonly editableNotes?: string
  readonly reproductionStatus?: 'reproducible' | 'intermittent' | 'unverified'
}

function normalizeForSignature(text: string | undefined): string {
  if (!text) return ''
  return text
    .toLowerCase()
    .replace(/\b\d{4}-\d{2}-\d{2}[t\s]\d{2}:\d{2}:\d{2}(?:\.\d+)?z?\b/g, '<ts>')
    .replace(/\b[0-9a-f]{8,}\b/g, '<hex>')
    .replace(/\b\d+\b/g, '#')
    .replace(/\s+/g, ' ')
    .trim()
}

function extractStackSignature(stackTrace: string | undefined): string {
  if (!stackTrace) return ''
  const lines = stackTrace
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
  // Exception class + top 2 frames
  return lines.slice(0, 3).map(normalizeForSignature).join('|')
}

/**
 * Compute a deterministic duplicate-detection signature from structural failure attributes.
 * Never merges unrelated bugs based solely on title similarity.
 */
export function computeBugSignature(input: {
  appPackage?: string
  featureName?: string
  screenName?: string
  bugCategory: string
  actualResult: string
  stackTrace?: string
  failedAction?: string
  expectedResult?: string
}): string {
  const parts = [
    normalizeForSignature(input.appPackage),
    normalizeForSignature(input.featureName),
    normalizeForSignature(input.screenName),
    normalizeForSignature(input.bugCategory),
    normalizeForSignature(input.actualResult),
    extractStackSignature(input.stackTrace),
    normalizeForSignature(input.failedAction),
    normalizeForSignature(input.expectedResult),
  ]
  return createHash('sha256').update(parts.join('::')).digest('hex').slice(0, 24)
}

/**
 * Explainable, configurable severity and independent priority classification.
 */
export function classifySeverityAndPriority(input: RecordBugInput): {
  severity: BugSeverity
  priority: BugPriority
  reason: string
} {
  if (input.severity && input.priority) {
    return {
      severity: input.severity,
      priority: input.priority,
      reason: `Explicitly assigned ${input.severity} / ${input.priority}`,
    }
  }

  const cat = input.bugCategory.toLowerCase()
  const actual = input.actualResult.toLowerCase()
  let severity: BugSeverity
  let reason: string

  if (
    input.blocksAppLaunch ||
    input.severeDataLoss ||
    input.appWideBlocking ||
    input.repeatedFatalCrashes ||
    actual.includes('cannot launch') ||
    actual.includes('data loss')
  ) {
    severity = 'CRITICAL'
    reason = 'Classified CRITICAL: launch failure, severe data loss, app-wide blocker, or repeated fatal crash'
  } else if (
    cat === 'app-crash' ||
    cat === 'anr' ||
    cat === 'app-freeze' ||
    cat === 'broken-navigation' ||
    cat === 'data-persistence' ||
    input.unrecoverableNavigation
  ) {
    severity = 'HIGH'
    reason = `Classified HIGH: major workflow/navigation failure or crash/ANR (${input.bugCategory})`
  } else if (
    cat === 'incorrect-validation' ||
    cat === 'permission-issue' ||
    cat === 'incorrect-redirect' ||
    cat === 'non-working-button' ||
    cat === 'infinite-loading' ||
    cat === 'blank-screen' ||
    cat === 'unexpected-error' ||
    cat === 'ui-overlapping'
  ) {
    severity = 'MEDIUM'
    reason = `Classified MEDIUM: partial functionality, validation, or significant UI issue (${input.bugCategory})`
  } else {
    severity = 'LOW'
    reason = `Classified LOW: minor visual, clipping, alignment, or cosmetic issue (${input.bugCategory})`
  }

  if (input.severity) severity = input.severity
  const defaultPriority: Record<BugSeverity, BugPriority> = {
    CRITICAL: 'P0',
    HIGH: 'P1',
    MEDIUM: 'P2',
    LOW: 'P3',
  }
  return {
    severity,
    priority: input.priority ?? defaultPriority[severity],
    reason,
  }
}

function defaultRecommendation(input: RecordBugInput): string {
  switch (input.issueClassification) {
    case 'environment-failure':
      return 'Verify Appium server connectivity, emulator/device availability, and ADB session health.'
    case 'automation-failure':
      return 'Inspect UI hierarchy and update element locator or wait conditions.'
    case 'configuration-failure':
      return 'Review agent-qa.config.yaml, target capabilities, and environment variables.'
    case 'ai-model-failure':
      return 'Check LLM provider quota, API connectivity, and planner prompt context.'
    default:
      if (input.bugCategory === 'app-crash' || input.bugCategory === 'anr') {
        return `Inspect Android Logcat and stack trace for ${input.featureName ?? input.screenName ?? 'the affected component'}.`
      }
      return `Investigate ${input.featureName ?? input.screenName ?? 'affected flow'} against expected behavior: ${input.expectedResult ?? 'see actual result'}.`
  }
}

function rowToBugRecord(row: Record<string, unknown>): BugRecord {
  return {
    bugId: String(row['bug_id']),
    signature: String(row['signature']),
    runId: String(row['run_id']),
    title: String(row['title']),
    description: String(row['description']),
    ...(row['app_name'] ? { appName: String(row['app_name']) } : {}),
    ...(row['app_package'] ? { appPackage: String(row['app_package']) } : {}),
    ...(row['app_version'] ? { appVersion: String(row['app_version']) } : {}),
    ...(row['feature_name'] ? { featureName: String(row['feature_name']) } : {}),
    ...(row['screen_name'] ? { screenName: String(row['screen_name']) } : {}),
    bugCategory: String(row['bug_category']),
    issueClassification: String(row['issue_classification']) as IssueClassification,
    severity: String(row['severity']) as BugSeverity,
    priority: String(row['priority']) as BugPriority,
    severityReason: String(row['severity_reason']),
    preconditions: JSON.parse(String(row['preconditions_json'] ?? '[]')) as string[],
    stepsToReproduce: JSON.parse(String(row['steps_to_reproduce_json'] ?? '[]')) as string[],
    ...(row['expected_result'] ? { expectedResult: String(row['expected_result']) } : {}),
    actualResult: String(row['actual_result']),
    ...(row['screenshot_before'] ? { screenshotBefore: String(row['screenshot_before']) } : {}),
    ...(row['screenshot_after'] ? { screenshotAfter: String(row['screenshot_after']) } : {}),
    ...(row['screen_recording'] ? { screenRecording: String(row['screen_recording']) } : {}),
    ...(row['android_logcat'] ? { androidLogcat: String(row['android_logcat']) } : {}),
    ...(row['stack_trace'] ? { stackTrace: String(row['stack_trace']) } : {}),
    ...(row['device_model'] ? { deviceModel: String(row['device_model']) } : {}),
    ...(row['android_version'] ? { androidVersion: String(row['android_version']) } : {}),
    timestamp: String(row['timestamp']),
    reproductionStatus: String(row['reproduction_status']) as BugRecord['reproductionStatus'],
    occurrenceCount: Number(row['occurrence_count'] ?? 1),
    recoveryStatus: String(row['recovery_status']),
    supportingEvidence: JSON.parse(String(row['supporting_evidence_json'] ?? '[]')) as string[],
    recommendedAction: String(row['recommended_action']),
    affectedTestIds: JSON.parse(String(row['affected_test_ids_json'] ?? '[]')) as string[],
    ...(row['editable_notes'] ? { editableNotes: String(row['editable_notes']) } : {}),
    updatedAt: String(row['updated_at']),
  }
}

export class CentralizedBugManager {
  constructor(private readonly db: DashboardSqliteDatabase) {}

  /**
   * Persist a detected issue immediately to SQLite, deduplicating by structural signature
   * while preserving every individual occurrence and evidence record.
   */
  recordBug(raw: RecordBugInput): BugRecord {
    const timestamp = raw.timestamp ?? new Date().toISOString()
    const actualResult = redactSensitiveEvidence(raw.actualResult) ?? raw.actualResult
    const androidLogcat = redactSensitiveEvidence(raw.androidLogcat)
    const stackTrace = redactSensitiveEvidence(raw.stackTrace)
    const description = redactSensitiveEvidence(raw.description) ?? raw.description

    const signature = computeBugSignature({
      appPackage: raw.appPackage,
      featureName: raw.featureName,
      screenName: raw.screenName,
      bugCategory: raw.bugCategory,
      actualResult,
      stackTrace,
      failedAction: raw.failedAction,
      expectedResult: raw.expectedResult,
    })

    const existing = this.db
      .prepare('SELECT * FROM qa_bugs WHERE signature = ? AND run_id = ? LIMIT 1')
      .get(signature, raw.runId) as Record<string, unknown> | undefined

    if (existing) {
      const existingBug = rowToBugRecord(existing)
      const nextCount = existingBug.occurrenceCount + 1
      const affected = new Set(existingBug.affectedTestIds)
      affected.add(raw.testCaseId)
      const nextRepro = nextCount >= 2 ? 'reproducible' : existingBug.reproductionStatus
      const nextSeverity =
        nextCount >= 3 && (existingBug.bugCategory === 'app-crash' || existingBug.bugCategory === 'anr')
          ? 'CRITICAL'
          : existingBug.severity

      this.db
        .prepare(
          `UPDATE qa_bugs
           SET occurrence_count = ?, affected_test_ids_json = ?, reproduction_status = ?, severity = ?, updated_at = ?
           WHERE bug_id = ?`,
        )
        .run(
          nextCount,
          JSON.stringify([...affected]),
          nextRepro,
          nextSeverity,
          timestamp,
          existingBug.bugId,
        )

      this.insertOccurrence({
        bugId: existingBug.bugId,
        runId: raw.runId,
        testCaseId: raw.testCaseId,
        timestamp,
        screenshotBefore: raw.screenshotBefore,
        screenshotAfter: raw.screenshotAfter,
        androidLogcat,
        stackTrace,
        evidence: {
          actualResult,
          supportingEvidence: raw.supportingEvidence ?? [],
        },
      })

      return this.getBug(existingBug.bugId)!
    }

    const bugId = `bug_${randomUUID().slice(0, 12)}`
    const { severity, priority, reason } = classifySeverityAndPriority(raw)
    const recommendedAction = raw.recommendedAction ?? defaultRecommendation(raw)

    this.db
      .prepare(
        `INSERT INTO qa_bugs (
          bug_id, signature, run_id, title, description, app_name, app_package, app_version,
          feature_name, screen_name, bug_category, issue_classification, severity, priority,
          severity_reason, preconditions_json, steps_to_reproduce_json, expected_result,
          actual_result, screenshot_before, screenshot_after, screen_recording, android_logcat,
          stack_trace, device_model, android_version, timestamp, reproduction_status,
          occurrence_count, recovery_status, supporting_evidence_json, recommended_action,
          affected_test_ids_json, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        bugId,
        signature,
        raw.runId,
        redactSensitiveEvidence(raw.title) ?? raw.title,
        description,
        raw.appName ?? null,
        raw.appPackage ?? null,
        raw.appVersion ?? null,
        raw.featureName ?? null,
        raw.screenName ?? null,
        raw.bugCategory,
        raw.issueClassification,
        severity,
        priority,
        reason,
        JSON.stringify(raw.preconditions ?? []),
        JSON.stringify(raw.stepsToReproduce ?? []),
        raw.expectedResult ?? null,
        actualResult,
        raw.screenshotBefore ?? null,
        raw.screenshotAfter ?? null,
        raw.screenRecording ?? null,
        androidLogcat ?? null,
        stackTrace ?? null,
        raw.deviceModel ?? null,
        raw.androidVersion ?? null,
        timestamp,
        raw.reproductionStatus ?? 'reproducible',
        1,
        raw.recoveryStatus ?? 'not-attempted',
        JSON.stringify(raw.supportingEvidence ?? []),
        recommendedAction,
        JSON.stringify([raw.testCaseId]),
        timestamp,
      )

    this.insertOccurrence({
      bugId,
      runId: raw.runId,
      testCaseId: raw.testCaseId,
      timestamp,
      screenshotBefore: raw.screenshotBefore,
      screenshotAfter: raw.screenshotAfter,
      androidLogcat,
      stackTrace,
      evidence: {
        actualResult,
        supportingEvidence: raw.supportingEvidence ?? [],
      },
    })

    return this.getBug(bugId)!
  }

  private insertOccurrence(occ: Omit<BugOccurrenceRecord, 'id'>): void {
    this.db
      .prepare(
        `INSERT INTO qa_bug_occurrences (
          id, bug_id, run_id, test_case_id, timestamp, screenshot_before, screenshot_after,
          android_logcat, stack_trace, evidence_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        `occ_${randomUUID().slice(0, 12)}`,
        occ.bugId,
        occ.runId,
        occ.testCaseId,
        occ.timestamp,
        occ.screenshotBefore ?? null,
        occ.screenshotAfter ?? null,
        occ.androidLogcat ?? null,
        occ.stackTrace ?? null,
        JSON.stringify(occ.evidence),
      )
  }

  getBug(bugId: string): BugRecord | undefined {
    const row = this.db
      .prepare('SELECT * FROM qa_bugs WHERE bug_id = ?')
      .get(bugId) as Record<string, unknown> | undefined
    return row ? rowToBugRecord(row) : undefined
  }

  getOccurrences(bugId: string): BugOccurrenceRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM qa_bug_occurrences WHERE bug_id = ? ORDER BY timestamp ASC')
      .all(bugId) as Record<string, unknown>[]
    return rows.map((r) => ({
      id: String(r['id']),
      bugId: String(r['bug_id']),
      runId: String(r['run_id']),
      testCaseId: String(r['test_case_id']),
      timestamp: String(r['timestamp']),
      ...(r['screenshot_before'] ? { screenshotBefore: String(r['screenshot_before']) } : {}),
      ...(r['screenshot_after'] ? { screenshotAfter: String(r['screenshot_after']) } : {}),
      ...(r['android_logcat'] ? { androidLogcat: String(r['android_logcat']) } : {}),
      ...(r['stack_trace'] ? { stackTrace: String(r['stack_trace']) } : {}),
      evidence: JSON.parse(String(r['evidence_json'] ?? '{}')) as Record<string, unknown>,
    }))
  }

  listBugs(filter: BugFilter = {}): BugRecord[] {
    const clauses: string[] = []
    const params: Array<string | number> = []
    if (filter.runId) { clauses.push('run_id = ?'); params.push(filter.runId) }
    if (filter.severity) { clauses.push('severity = ?'); params.push(filter.severity) }
    if (filter.priority) { clauses.push('priority = ?'); params.push(filter.priority) }
    if (filter.classification) { clauses.push('issue_classification = ?'); params.push(filter.classification) }
    if (filter.category) { clauses.push('bug_category = ?'); params.push(filter.category) }
    if (filter.search) {
      clauses.push('(title LIKE ? OR description LIKE ? OR actual_result LIKE ? OR feature_name LIKE ?)')
      const q = `%${filter.search}%`
      params.push(q, q, q, q)
    }

    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : ''
    const rows = this.db
      .prepare(`SELECT * FROM qa_bugs ${where} ORDER BY timestamp DESC`)
      .all(...params) as Record<string, unknown>[]
    return rows.map(rowToBugRecord)
  }

  updateBug(bugId: string, patch: BugUpdateInput): BugRecord | undefined {
    const current = this.getBug(bugId)
    if (!current) return undefined
    const now = new Date().toISOString()
    this.db
      .prepare(
        `UPDATE qa_bugs
         SET severity = ?, priority = ?, severity_reason = ?, editable_notes = ?, reproduction_status = ?, updated_at = ?
         WHERE bug_id = ?`,
      )
      .run(
        patch.severity ?? current.severity,
        patch.priority ?? current.priority,
        patch.severityReason ?? current.severityReason,
        patch.editableNotes ?? current.editableNotes ?? null,
        patch.reproductionStatus ?? current.reproductionStatus,
        now,
        bugId,
      )
    return this.getBug(bugId)
  }
}
