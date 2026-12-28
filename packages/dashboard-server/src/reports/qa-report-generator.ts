import { randomUUID } from 'node:crypto'
import type { CoverageReport, PerformanceMetrics } from '@vostride/agent-qa-runner'
import type { ExecutionLifecycleStatus } from '@vostride/agent-qa-schema'
import type { BugRecord } from '../bugs/bug-manager.js'
import type { DashboardSqliteDatabase } from '../db/sqlite.js'

export interface ReportTestCaseEntry {
  readonly testCaseId: string
  readonly name: string
  readonly featureName?: string
  readonly status: ExecutionLifecycleStatus
  readonly durationMs: number
  readonly error?: string
}

export interface FinalQaReportInput {
  readonly runId: string
  readonly appName: string
  readonly appVersion?: string
  readonly deviceInfo: string
  readonly startedAt: string
  readonly endedAt: string
  readonly durationMs: number
  readonly verdict: string
  readonly completionStatus: 'completed' | 'manually-stopped' | 'timeout' | 'infrastructure-failure' | 'interrupted-resumed'
  readonly testCases: readonly ReportTestCaseEntry[]
  readonly bugs: readonly BugRecord[]
  readonly coverage?: CoverageReport
  readonly performance?: PerformanceMetrics
}

export interface FinalQaReport {
  readonly reportId: string
  readonly createdAt: string
  readonly runId: string
  readonly executiveSummary: {
    readonly appName: string
    readonly appVersion: string
    readonly deviceInfo: string
    readonly startedAt: string
    readonly endedAt: string
    readonly durationMs: number
    readonly verdict: string
    readonly completionStatus: FinalQaReportInput['completionStatus']
  }
  readonly testExecutionSummary: {
    readonly totalPlanned: number
    readonly totalExecuted: number
    readonly passed: number
    readonly failed: number
    readonly blocked: number
    readonly skipped: number
    readonly untested: number
    readonly cancelled: number
    readonly timeout: number
    readonly passPercentage: number
  }
  readonly bugSummary: {
    readonly totalUniqueConfirmedBugs: number
    readonly totalSuspectedIssues: number
    readonly totalBugOccurrences: number
    readonly criticalBugs: number
    readonly highBugs: number
    readonly mediumBugs: number
    readonly lowBugs: number
    readonly totalCrashes: number
    readonly totalAnrs: number
    readonly automationFailures: number
    readonly environmentFailures: number
  }
  readonly coverageSummary: {
    readonly totalDiscoveredScreens: number
    readonly totalTestedScreens: number
    readonly totalDiscoveredFeatures: number
    readonly totalTestedFeatures: number
    readonly screenCoveragePercent: number
    readonly featureCoveragePercent: number
    readonly elementCoveragePercent: number
    readonly requestedTestCoveragePercent: number
    readonly remainingUntestedFeatures: readonly { readonly feature: string; readonly reason: string }[]
    readonly incompleteCoverageReasons: readonly string[]
  }
  readonly testCases: readonly ReportTestCaseEntry[]
  readonly confirmedBugs: readonly BugRecord[]
  readonly suspectedIssues: readonly BugRecord[]
  readonly automationFailures: readonly BugRecord[]
  readonly environmentIssues: readonly BugRecord[]
  readonly performance?: PerformanceMetrics
  readonly developerRecommendations: readonly string[]
}

export function generateFinalQaReport(input: FinalQaReportInput): FinalQaReport {
  const reportId = `rep_${randomUUID().slice(0, 12)}`
  const createdAt = new Date().toISOString()

  const counts: Record<ExecutionLifecycleStatus, number> = {
    pending: 0,
    running: 0,
    passed: 0,
    failed: 0,
    blocked: 0,
    skipped: 0,
    untested: 0,
    cancelled: 0,
    timeout: 0,
  }
  for (const tc of input.testCases) {
    counts[tc.status] = (counts[tc.status] ?? 0) + 1
  }

  const totalPlanned = input.testCases.length
  const totalExecuted =
    counts.passed + counts.failed + counts.cancelled + counts.timeout
  const passPercentage =
    totalExecuted === 0 ? 0 : Math.round((counts.passed / totalExecuted) * 100)

  const confirmedBugs = input.bugs.filter((b) => b.issueClassification === 'confirmed-app-bug')
  const suspectedIssues = input.bugs.filter((b) => b.issueClassification === 'suspected-app-bug')
  const automationFailures = input.bugs.filter((b) => b.issueClassification === 'automation-failure')
  const environmentIssues = input.bugs.filter(
    (b) =>
      b.issueClassification === 'environment-failure' ||
      b.issueClassification === 'configuration-failure' ||
      b.issueClassification === 'ai-model-failure',
  )

  const appIssues = [...confirmedBugs, ...suspectedIssues]
  const totalBugOccurrences = appIssues.reduce((sum, b) => sum + b.occurrenceCount, 0)
  const criticalBugs = appIssues.filter((b) => b.severity === 'CRITICAL').length
  const highBugs = appIssues.filter((b) => b.severity === 'HIGH').length
  const mediumBugs = appIssues.filter((b) => b.severity === 'MEDIUM').length
  const lowBugs = appIssues.filter((b) => b.severity === 'LOW').length
  const totalCrashes = appIssues.filter((b) => b.bugCategory === 'app-crash').length
  const totalAnrs = appIssues.filter((b) => b.bugCategory === 'anr').length

  const cov = input.coverage
  const remainingUntestedFeatures = cov?.unexploredFeatures ?? []
  const incompleteCoverageReasons: string[] = []
  if (input.completionStatus !== 'completed') {
    incompleteCoverageReasons.push(`Run ended with status: ${input.completionStatus}`)
  }
  if (counts.blocked > 0) {
    incompleteCoverageReasons.push(`${counts.blocked} test case(s) were blocked by prerequisite failures`)
  }
  if (counts.untested > 0) {
    incompleteCoverageReasons.push(`${counts.untested} test case(s) remained untested`)
  }
  if (remainingUntestedFeatures.length > 0) {
    incompleteCoverageReasons.push(`${remainingUntestedFeatures.length} feature(s)/area(s) were not yet explored`)
  }

  // Strictly evidence-based recommendations; never invent root causes.
  const recommendations = new Set<string>()
  for (const bug of confirmedBugs) {
    if (bug.recommendedAction) recommendations.add(`[${bug.severity}/${bug.priority}] ${bug.recommendedAction}`)
  }
  for (const sus of suspectedIssues) {
    recommendations.add(`[Suspected ${sus.severity}] Verify ${sus.featureName ?? sus.screenName ?? sus.title}: ${sus.actualResult}`)
  }
  if (environmentIssues.length > 0) {
    recommendations.add(`Resolve ${environmentIssues.length} environment/infrastructure issue(s) (e.g., Appium/device stability) before re-running blocked flows.`)
  }
  if (automationFailures.length > 0) {
    recommendations.add(`Review ${automationFailures.length} automation locator/wait failure(s) against current UI hierarchy.`)
  }
  if (recommendations.size === 0) {
    recommendations.add(
      totalExecuted === 0
        ? 'No test cases were executed in this run; verify test discovery and device readiness.'
        : 'No application bugs were recorded in this run based on observed evidence.',
    )
  }

  return {
    reportId,
    createdAt,
    runId: input.runId,
    executiveSummary: {
      appName: input.appName,
      appVersion: input.appVersion ?? 'unknown',
      deviceInfo: input.deviceInfo,
      startedAt: input.startedAt,
      endedAt: input.endedAt,
      durationMs: input.durationMs,
      verdict: input.verdict,
      completionStatus: input.completionStatus,
    },
    testExecutionSummary: {
      totalPlanned,
      totalExecuted,
      passed: counts.passed,
      failed: counts.failed,
      blocked: counts.blocked,
      skipped: counts.skipped,
      untested: counts.untested,
      cancelled: counts.cancelled,
      timeout: counts.timeout,
      passPercentage,
    },
    bugSummary: {
      totalUniqueConfirmedBugs: confirmedBugs.length,
      totalSuspectedIssues: suspectedIssues.length,
      totalBugOccurrences,
      criticalBugs,
      highBugs,
      mediumBugs,
      lowBugs,
      totalCrashes,
      totalAnrs,
      automationFailures: automationFailures.length,
      environmentFailures: environmentIssues.length,
    },
    coverageSummary: {
      totalDiscoveredScreens: cov?.screenCoverage.total ?? 0,
      totalTestedScreens: cov?.screenCoverage.covered ?? 0,
      totalDiscoveredFeatures: cov?.featureCoverage.total ?? 0,
      totalTestedFeatures: cov?.featureCoverage.covered ?? 0,
      screenCoveragePercent: cov?.screenCoverage.percent ?? 0,
      featureCoveragePercent: cov?.featureCoverage.percent ?? 0,
      elementCoveragePercent: cov?.elementCoverage.percent ?? 0,
      requestedTestCoveragePercent: cov?.requestedTestCoverage.percent ?? 0,
      remainingUntestedFeatures,
      incompleteCoverageReasons,
    },
    testCases: [...input.testCases],
    confirmedBugs,
    suspectedIssues,
    automationFailures,
    environmentIssues,
    ...(input.performance ? { performance: input.performance } : {}),
    developerRecommendations: [...recommendations],
  }
}

export class QaReportStore {
  constructor(private readonly db: DashboardSqliteDatabase) {}

  save(report: FinalQaReport): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO qa_reports (report_id, run_id, created_at, verdict, completion_status, report_json)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        report.reportId,
        report.runId,
        report.createdAt,
        report.executiveSummary.verdict,
        report.executiveSummary.completionStatus,
        JSON.stringify(report),
      )
  }

  get(reportId: string): FinalQaReport | undefined {
    const row = this.db
      .prepare('SELECT report_json FROM qa_reports WHERE report_id = ?')
      .get(reportId) as { report_json: string } | undefined
    return row ? (JSON.parse(row.report_json) as FinalQaReport) : undefined
  }

  getLatestForRun(runId: string): FinalQaReport | undefined {
    const row = this.db
      .prepare('SELECT report_json FROM qa_reports WHERE run_id = ? ORDER BY created_at DESC LIMIT 1')
      .get(runId) as { report_json: string } | undefined
    return row ? (JSON.parse(row.report_json) as FinalQaReport) : undefined
  }

  list(runId?: string): FinalQaReport[] {
    const rows = (
      runId
        ? this.db.prepare('SELECT report_json FROM qa_reports WHERE run_id = ? ORDER BY created_at DESC').all(runId)
        : this.db.prepare('SELECT report_json FROM qa_reports ORDER BY created_at DESC').all()
    ) as Array<{ report_json: string }>
    return rows.map((r) => JSON.parse(r.report_json) as FinalQaReport)
  }
}
