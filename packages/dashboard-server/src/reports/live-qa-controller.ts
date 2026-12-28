import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { ServerResponse } from 'node:http'
import { randomUUID } from 'node:crypto'
import type { DashboardDatabase } from '../db/database.js'
import { CentralizedBugManager } from '../bugs/bug-manager.js'
import {
  QaReportStore,
  generateFinalQaReport,
  type FinalQaReport,
  type ReportTestCaseEntry,
} from './qa-report-generator.js'
import type { ExecutionLifecycleStatus } from '@vostride/agent-qa-schema'

export interface ComprehensiveQaSettings {
  // General
  comprehensiveMode: boolean
  continueOnFailure: boolean
  autoRecovery: boolean
  autonomousExploration: boolean
  autoBugDetection: boolean
  duplicateBugDetection: boolean
  autoCheckpoint: boolean
  autoReportGeneration: boolean
  // Planner
  maxActionsPerStep: number
  maxPlannerCallsPerStep: number
  previousStepsContext: number
  maxRecoveryRetries: number
  // Timeouts
  stepTimeout: string
  testTimeout: string
  navigationTimeout: string
  runTimeout: string
  // Screenshot & Evidence
  visionSupport: boolean
  largestScreenshot: string
  longestScreenshotEdge: number
  screenshotOnFailure: boolean
  screenshotBeforeAction: boolean
  screenRecording: boolean
  logcatCollection: boolean
  performanceMonitoring: boolean
  // Testing modules
  modules: {
    functional: boolean
    ui: boolean
    negative: boolean
    boundary: boolean
    accessibility: boolean
    performance: boolean
    stability: boolean
    advertisement: boolean
    permission: boolean
    network: boolean
    screenRotation: boolean
    exploratory: boolean
    memoryMonitoring: boolean
  }
}

export const RECOMMENDED_COMPREHENSIVE_QA_SETTINGS: ComprehensiveQaSettings = {
  comprehensiveMode: true,
  continueOnFailure: true,
  autoRecovery: true,
  autonomousExploration: true,
  autoBugDetection: true,
  duplicateBugDetection: true,
  autoCheckpoint: true,
  autoReportGeneration: true,
  maxActionsPerStep: 100,
  maxPlannerCallsPerStep: 100,
  previousStepsContext: 15,
  maxRecoveryRetries: 3,
  stepTimeout: '30m',
  testTimeout: '180m',
  navigationTimeout: '2m',
  runTimeout: '8h',
  visionSupport: true,
  largestScreenshot: '512k',
  longestScreenshotEdge: 1080,
  screenshotOnFailure: true,
  screenshotBeforeAction: false,
  screenRecording: false,
  logcatCollection: true,
  performanceMonitoring: true,
  modules: {
    functional: true,
    ui: true,
    negative: true,
    boundary: true,
    accessibility: true,
    performance: true,
    stability: true,
    advertisement: true,
    permission: true,
    network: true,
    screenRotation: true,
    exploratory: true,
    memoryMonitoring: true,
  },
}

export function validateComprehensiveQaSettings(
  raw: unknown,
): { ok: true; settings: ComprehensiveQaSettings } | { ok: false; error: string } {
  if (typeof raw !== 'object' || raw === null) {
    return { ok: false, error: 'Settings payload must be an object.' }
  }
  const s = raw as Partial<ComprehensiveQaSettings>
  if (typeof s.maxActionsPerStep !== 'number' || s.maxActionsPerStep < 1 || !Number.isInteger(s.maxActionsPerStep)) {
    return { ok: false, error: 'Maximum actions per step must be a positive integer.' }
  }
  if (typeof s.maxPlannerCallsPerStep !== 'number' || s.maxPlannerCallsPerStep < 1 || !Number.isInteger(s.maxPlannerCallsPerStep)) {
    return { ok: false, error: 'Maximum planner calls per step must be a positive integer.' }
  }
  if (typeof s.previousStepsContext !== 'number' || s.previousStepsContext < 0 || !Number.isInteger(s.previousStepsContext)) {
    return { ok: false, error: 'Previous steps context must be a non-negative integer.' }
  }
  if (typeof s.maxRecoveryRetries !== 'number' || s.maxRecoveryRetries < 0 || !Number.isInteger(s.maxRecoveryRetries)) {
    return { ok: false, error: 'Maximum recovery retries must be a non-negative integer.' }
  }
  if (typeof s.longestScreenshotEdge !== 'number' || s.longestScreenshotEdge < 128) {
    return { ok: false, error: 'Longest screenshot edge must be at least 128 pixels.' }
  }
  const durRe = /^\d+(?:\.\d+)?(?:ms|s|m|h)$/i
  for (const [k, v] of [
    ['stepTimeout', s.stepTimeout],
    ['testTimeout', s.testTimeout],
    ['navigationTimeout', s.navigationTimeout],
    ['runTimeout', s.runTimeout],
  ] as const) {
    if (typeof v !== 'string' || !durRe.test(v.trim())) {
      return { ok: false, error: `Invalid duration format for ${k} (e.g., "30m", "8h").` }
    }
  }
  return { ok: true, settings: s as ComprehensiveQaSettings }
}

export interface LiveQaStatusSnapshot {
  readonly runId: string | null
  readonly appName: string
  readonly appVersion: string
  readonly deviceModel: string
  readonly androidVersion: string
  readonly status: 'idle' | 'running' | 'paused' | 'stopped' | 'completed' | 'failed'
  readonly currentScreen: string | null
  readonly currentFeature: string | null
  readonly currentTestCase: string | null
  readonly currentStep: string | null
  readonly currentAiAction: string | null
  readonly liveScreenshotRef: string | null
  readonly progressPercent: number
  readonly elapsedMs: number
  readonly remainingBudgetMs: number
  readonly totalPlanned: number
  readonly completed: number
  readonly passed: number
  readonly failed: number
  readonly blocked: number
  readonly remaining: number
  readonly totalBugs: number
  readonly criticalBugs: number
  readonly highBugs: number
  readonly mediumBugs: number
  readonly lowBugs: number
  readonly screenCoveragePercent: number
  readonly featureCoveragePercent: number
  readonly elementCoveragePercent: number
  readonly recoveryAttempts: number
  readonly crashCount: number
  readonly anrCount: number
  readonly lastReportId: string | null
  readonly updatedAt: string
}

export class LiveQaController {
  private activeRunId: string | null = null
  private state: LiveQaStatusSnapshot['status'] = 'idle'
  private startedAtMs = 0
  private lastReportId: string | null = null
  private readonly listeners = new Set<ServerResponse>()

  constructor(
    private readonly db: DashboardDatabase,
    private readonly settingsFilePath: string,
  ) {}

  loadSettings(): ComprehensiveQaSettings {
    if (!existsSync(this.settingsFilePath)) {
      return structuredClone(RECOMMENDED_COMPREHENSIVE_QA_SETTINGS)
    }
    try {
      const parsed = JSON.parse(readFileSync(this.settingsFilePath, 'utf8')) as Partial<ComprehensiveQaSettings>
      return {
        ...RECOMMENDED_COMPREHENSIVE_QA_SETTINGS,
        ...parsed,
        modules: {
          ...RECOMMENDED_COMPREHENSIVE_QA_SETTINGS.modules,
          ...(parsed.modules ?? {}),
        },
      }
    } catch {
      return structuredClone(RECOMMENDED_COMPREHENSIVE_QA_SETTINGS)
    }
  }

  saveSettings(raw: unknown): { ok: true; settings: ComprehensiveQaSettings } | { ok: false; error: string } {
    const validated = validateComprehensiveQaSettings(raw)
    if (!validated.ok) return validated
    mkdirSync(dirname(this.settingsFilePath), { recursive: true })
    writeFileSync(this.settingsFilePath, JSON.stringify(validated.settings, null, 2), 'utf8')
    return validated
  }

  resetSettings(): ComprehensiveQaSettings {
    const defaults = structuredClone(RECOMMENDED_COMPREHENSIVE_QA_SETTINGS)
    mkdirSync(dirname(this.settingsFilePath), { recursive: true })
    writeFileSync(this.settingsFilePath, JSON.stringify(defaults, null, 2), 'utf8')
    return defaults
  }

  /** Build live status strictly from actual database records (never fake/hardcoded progress). */
  getStatus(): LiveQaStatusSnapshot {
    const sqlite = this.db.getSqliteDatabase()
    const bugManager = new CentralizedBugManager(sqlite)

    const targetRun = this.activeRunId
      ? this.db.getRun(this.activeRunId)
      : (sqlite.prepare('SELECT * FROM runs ORDER BY created_at DESC LIMIT 1').get() as Record<string, unknown> | undefined)

    const runId = this.activeRunId ?? (targetRun ? String((targetRun as { id?: unknown }).id ?? '') || null : null)
    const bugs = runId ? bugManager.listBugs({ runId }) : bugManager.listBugs()

    const memberRows = runId
      ? (sqlite
          .prepare('SELECT test_id, name, outcome, duration_ms FROM run_members WHERE run_id = ? ORDER BY test_index ASC')
          .all(runId) as Array<Record<string, unknown>>)
      : []

    const totalPlanned = memberRows.length
    let passed = 0
    let failed = 0
    let blocked = 0
    let completed = 0
    for (const m of memberRows) {
      const outcome = String(m['outcome'] ?? 'pending')
      if (outcome === 'passed' || outcome === 'healed') {
        passed += 1
        completed += 1
      } else if (outcome === 'blocked') {
        blocked += 1
        completed += 1
      } else if (outcome === 'failed' || outcome === 'timeout' || outcome === 'cancelled' || outcome === 'skipped') {
        failed += 1
        completed += 1
      }
    }
    const remaining = Math.max(0, totalPlanned - completed)
    const progressPercent = totalPlanned === 0 ? 0 : Math.round((completed / totalPlanned) * 100)

    const latestStep = runId
      ? (sqlite
          .prepare('SELECT step_text, status FROM run_steps WHERE run_id = ? ORDER BY step_index DESC LIMIT 1')
          .get(runId) as { step_text?: string; status?: string } | undefined)
      : undefined

    const reportStore = new QaReportStore(sqlite)
    const latestReport = runId ? reportStore.getLatestForRun(runId) : undefined

    const runStatusRaw = targetRun ? String((targetRun as { status?: unknown }).status ?? 'idle') : 'idle'
    const effectiveStatus: LiveQaStatusSnapshot['status'] =
      this.state !== 'idle'
        ? this.state
        : runStatusRaw === 'running'
          ? 'running'
          : runStatusRaw === 'passed' || runStatusRaw === 'healed'
            ? 'completed'
            : runStatusRaw === 'failed' || runStatusRaw === 'timeout' || runStatusRaw === 'cancelled'
              ? 'failed'
              : 'idle'

    const elapsedMs =
      this.startedAtMs > 0 && effectiveStatus === 'running'
        ? Math.max(0, Date.now() - this.startedAtMs)
        : Number((targetRun as { duration?: unknown } | undefined)?.duration ?? 0)
    const budgetMs = 8 * 60 * 60_000

    return {
      runId,
      appName: String((targetRun as { name?: unknown } | undefined)?.name ?? 'No active application'),
      appVersion: bugs[0]?.appVersion ?? 'unknown',
      deviceModel: bugs[0]?.deviceModel ?? String((targetRun as { platform?: unknown } | undefined)?.platform ?? 'android'),
      androidVersion: bugs[0]?.androidVersion ?? 'unknown',
      status: effectiveStatus,
      currentScreen: bugs[0]?.screenName ?? null,
      currentFeature: bugs[0]?.featureName ?? null,
      currentTestCase: memberRows.find((m) => !m['outcome'])?.['name']
        ? String(memberRows.find((m) => !m['outcome'])!['name'])
        : null,
      currentStep: latestStep?.step_text ?? null,
      currentAiAction: null,
      liveScreenshotRef: bugs[0]?.screenshotAfter ?? bugs[0]?.screenshotBefore ?? null,
      progressPercent,
      elapsedMs,
      remainingBudgetMs: Math.max(0, budgetMs - elapsedMs),
      totalPlanned,
      completed,
      passed,
      failed,
      blocked,
      remaining,
      totalBugs: bugs.length,
      criticalBugs: bugs.filter((b) => b.severity === 'CRITICAL').length,
      highBugs: bugs.filter((b) => b.severity === 'HIGH').length,
      mediumBugs: bugs.filter((b) => b.severity === 'MEDIUM').length,
      lowBugs: bugs.filter((b) => b.severity === 'LOW').length,
      screenCoveragePercent: latestReport?.coverageSummary.screenCoveragePercent ?? 0,
      featureCoveragePercent: latestReport?.coverageSummary.featureCoveragePercent ?? 0,
      elementCoveragePercent: latestReport?.coverageSummary.elementCoveragePercent ?? 0,
      recoveryAttempts: bugs.filter((b) => b.recoveryStatus !== 'not-attempted').length,
      crashCount: bugs.filter((b) => b.bugCategory === 'app-crash').length,
      anrCount: bugs.filter((b) => b.bugCategory === 'anr').length,
      lastReportId: this.lastReportId ?? latestReport?.reportId ?? null,
      updatedAt: new Date().toISOString(),
    }
  }

  private broadcast(): void {
    const payload = `data: ${JSON.stringify(this.getStatus())}\n\n`
    for (const res of this.listeners) {
      try {
        res.write(payload)
      } catch {
        this.listeners.delete(res)
      }
    }
  }

  attachStream(res: ServerResponse): void {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    })
    this.listeners.add(res)
    res.write(`data: ${JSON.stringify(this.getStatus())}\n\n`)
    res.on('close', () => {
      this.listeners.delete(res)
    })
  }

  startComprehensive(appName = 'Android Comprehensive QA'): { ok: true; status: LiveQaStatusSnapshot } | { ok: false; error: string } {
    if (this.state === 'running') {
      return { ok: false, error: 'A comprehensive QA session is already running.' }
    }
    const now = new Date().toISOString()
    this.startedAtMs = Date.now()
    this.activeRunId = this.db.insertRun({
      id: `r_comp-${randomUUID().slice(0, 8)}`,
      name: appName,
      status: 'running',
      duration: 0,
      startedAt: now,
      endedAt: now,
      platform: 'android',
    })
    this.state = 'running'
    this.broadcast()
    return { ok: true, status: this.getStatus() }
  }

  pause(): { ok: true; status: LiveQaStatusSnapshot } | { ok: false; error: string } {
    if (this.state !== 'running') {
      return { ok: false, error: 'No active running session to pause.' }
    }
    this.state = 'paused'
    this.broadcast()
    return { ok: true, status: this.getStatus() }
  }

  resume(): { ok: true; status: LiveQaStatusSnapshot } | { ok: false; error: string } {
    if (this.state !== 'paused' && this.state !== 'stopped') {
      return { ok: false, error: 'No paused or interrupted session to resume.' }
    }
    this.state = 'running'
    if (this.startedAtMs === 0) this.startedAtMs = Date.now()
    this.broadcast()
    return { ok: true, status: this.getStatus() }
  }

  stopAndFinalize(): { ok: true; status: LiveQaStatusSnapshot; report: FinalQaReport | null } {
    const sqlite = this.db.getSqliteDatabase()
    const runId = this.activeRunId ?? this.getStatus().runId
    this.state = 'stopped'
    let report: FinalQaReport | null = null

    if (runId) {
      const bugManager = new CentralizedBugManager(sqlite)
      const reportStore = new QaReportStore(sqlite)
      const run = this.db.getRun(runId)
      const bugs = bugManager.listBugs({ runId })
      const memberRows = sqlite
        .prepare('SELECT test_id, test_index, name, outcome, duration_ms, failure_summary FROM run_members WHERE run_id = ? ORDER BY test_index ASC')
        .all(runId) as Array<Record<string, unknown>>
      const testCases: ReportTestCaseEntry[] = memberRows.map((m) => ({
        testCaseId: m['test_id'] ? String(m['test_id']) : `test-${Number(m['test_index'] ?? 0)}`,
        name: m['name'] ? String(m['name']) : `Test ${Number(m['test_index'] ?? 0) + 1}`,
        status: (m['outcome'] ? String(m['outcome']) : 'untested') as ExecutionLifecycleStatus,
        durationMs: Number(m['duration_ms'] ?? 0),
        ...(m['failure_summary'] ? { error: String(m['failure_summary']) } : {}),
      }))

      report = generateFinalQaReport({
        runId,
        appName: run?.name ?? 'Android QA Run',
        deviceInfo: run?.platform ?? 'android',
        startedAt: run?.startedAt ?? new Date().toISOString(),
        endedAt: new Date().toISOString(),
        durationMs: this.startedAtMs > 0 ? Date.now() - this.startedAtMs : (run?.duration ?? 0),
        verdict: bugs.some((b) => b.issueClassification === 'confirmed-app-bug') ? 'failed' : 'cancelled',
        completionStatus: 'manually-stopped',
        testCases,
        bugs,
      })
      reportStore.save(report)
      this.lastReportId = report.reportId
    }

    this.broadcast()
    return { ok: true, status: this.getStatus(), report }
  }
}

export function defaultComprehensiveSettingsPath(dbPath: string): string {
  if (dbPath === ':memory:') {
    return join(process.cwd(), '.agent-qa', 'comprehensive-settings.json')
  }
  return join(dirname(dbPath), 'comprehensive-settings.json')
}
